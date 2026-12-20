import { describe, expect, it } from "vitest";
import { api, as, ids, prisma } from "./helpers";
import { postLedger } from "../src/lib/inventory";

async function woFor(sku: string, qty: number, warehouse = "WH-MAIN") {
  const r = await api().post("/api/v1/production/work-orders").set(await as("planner")).send({
    productId: await ids.item(sku), warehouseId: await ids.wh(warehouse), workCenterId: await ids.wc("WC-MACH"), qty, plannedStart: new Date().toISOString(), plannedEnd: new Date(Date.now() + 864e5).toISOString(),
  });
  expect(r.status).toBe(201);
  return r.body.data.id as string;
}
const move = async (id: string, to: string, extra: object = {}) => api().post(`/api/v1/production/work-orders/${id}/transition`).set(await as("planner")).send({ to, ...extra });

describe("BOM", () => {
  it("explodes multi-level BOMs with unit conversion, scrap and cost roll-up", async () => {
    const r = await api().get(`/api/v1/boms/product/${await ids.item("FG-PUMP-05")}/explode?qty=10`).set(await as("planner"));
    expect(r.status).toBe(200);
    const byS = Object.fromEntries(r.body.data.lines.map((l: any) => [l.sku, l]));
    expect(byS["RM-BEARING-6204"].totalQty).toBe(20);
    expect(byS["RM-BOLT-M8"].totalQty).toBe(61.2); // 6 * 1.02 * 10
    expect(byS["RM-PAINT-BLUE"].totalQty).toBe(1.575); // 150 ML -> 0.15 L * 1.05 * 10
    expect(byS["RM-IMPELLER-BLANK"].level).toBe(2); // via CMP-IMPELLER-A sub-assembly
    const leafCost = r.body.data.lines.filter((l: any) => l.type === "RAW").reduce((s: number, l: any) => s + l.extendedCost, 0);
    expect(r.body.data.materialCost).toBeCloseTo(leafCost, 0);
  });

  it("prevents circular dependencies on activation", async () => {
    const pump = await ids.item("FG-PUMP-05");
    const impellerBom = await prisma.bom.findUniqueOrThrow({ where: { code: "BOM-IMPELLER-A" } });
    const v = await api().post(`/api/v1/boms/${impellerBom.id}/versions`).set(await as("planner")).send({ components: [{ itemId: pump, qty: 1, unitCode: "PCS" }] });
    expect(v.status).toBe(201);
    const act = await api().post(`/api/v1/boms/versions/${v.body.data.id}/activate`).set(await as("planner"));
    expect(act.status).toBe(409);
    expect(act.body.error.details.map((d: any) => d.code)).toContain("CIRCULAR_DEPENDENCY");
  });

  it("flags quantity anomalies and unit mismatches", async () => {
    const bom = await prisma.bom.findUniqueOrThrow({ where: { code: "BOM-VALVE-1IN" } });
    const v = await api().post(`/api/v1/boms/${bom.id}/versions`).set(await as("planner")).send({ components: [{ itemId: await ids.item("RM-AL-ROD"), qty: 3.5, unitCode: "KG" }, { itemId: await ids.item("RM-GASKET"), qty: 2, unitCode: "KG" }] });
    const val = await api().get(`/api/v1/boms/versions/${v.body.data.id}/validate`).set(await as("planner"));
    expect(val.body.data.valid).toBe(false);
    expect(val.body.data.issues.map((i: any) => i.code).sort()).toEqual(["QTY_ANOMALY", "UNIT_MISMATCH"]);
  });
});

describe("work order engine", () => {
  it("runs DRAFT → COMPLETED with atomic reservation, issue, output and final inspection", async () => {
    const id = await woFor("FG-VALVE-1IN", 4);
    expect((await move(id, "PLANNED")).status).toBe(200);
    const rod = await ids.item("RM-AL-ROD"), main = await ids.wh("WH-MAIN");
    const bal0 = await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: { itemId: rod, warehouseId: main } } });
    expect((await move(id, "MATERIALS_RESERVED")).status).toBe(200);
    const bal1 = await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: { itemId: rod, warehouseId: main } } });
    expect(Number(bal1.reserved) - Number(bal0.reserved)).toBeCloseTo(1.484, 3); // 0.35*1.06*4
    await move(id, "RELEASED").then((r) => expect(r.status).toBe(200));
    await move(id, "IN_PROGRESS").then((r) => expect(r.status).toBe(200));
    const issues = await prisma.stockLedger.findMany({ where: { refType: "WorkOrder", refId: id, type: "ISSUE" } });
    expect(issues).toHaveLength(3);
    expect(await prisma.materialIssue.count({ where: { workOrderId: id } })).toBe(3);
    const bal2 = await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: { itemId: rod, warehouseId: main } } });
    expect(Number(bal2.reserved)).toBeCloseTo(Number(bal0.reserved), 3);
    expect(Number(bal2.onHand)).toBeCloseTo(Number(bal0.onHand) - 1.484, 3);
    await api().post(`/api/v1/production/work-orders/${id}/progress`).set(await as("planner")).send({ producedQty: 2 }).expect(200);
    const done = await move(id, "COMPLETED", { producedQty: 4 });
    expect(done.status).toBe(200);
    const out = await prisma.stockLedger.findFirstOrThrow({ where: { refId: id, type: "PRODUCTION_OUTPUT" } });
    expect(Number(out.qty)).toBe(4);
    const batch = await prisma.batch.findFirstOrThrow({ where: { workOrderId: id } });
    expect(batch.qualityStatus).toBe("PENDING");
    expect(await prisma.qualityInspection.count({ where: { batchId: batch.id, type: "FINAL" } })).toBe(1);
    const detail = await api().get(`/api/v1/production/work-orders/${id}`).set(await as("planner"));
    expect(detail.body.data.events.map((e: any) => e.toStatus)).toEqual(["DRAFT", "PLANNED", "MATERIALS_RESERVED", "RELEASED", "IN_PROGRESS", "IN_PROGRESS", "COMPLETED"]);
  });

  it("enforces transitions on the backend", async () => {
    const id = await woFor("FG-VALVE-1IN", 1);
    const r = await move(id, "IN_PROGRESS");
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("INVALID_TRANSITION");
    expect((await api().post(`/api/v1/production/work-orders/${id}/transition`).set(await as("quality")).send({ to: "PLANNED" })).status).toBe(403);
  });

  it("hold/resume returns to the paused state and cancel releases reservations", async () => {
    const id = await woFor("FG-VALVE-1IN", 2);
    await move(id, "PLANNED"); await move(id, "MATERIALS_RESERVED");
    await move(id, "ON_HOLD", { note: "Fixture maintenance" }).then((r) => expect(r.status).toBe(200));
    expect((await move(id, "RELEASED")).body.error.code).toBe("INVALID_RESUME");
    expect((await move(id, "MATERIALS_RESERVED")).status).toBe(200);
    await move(id, "CANCELLED").then((r) => expect(r.status).toBe(200));
    expect(await prisma.stockReservation.count({ where: { workOrderId: id, status: "ACTIVE" } })).toBe(0);
  });

  it("prevents over-allocation when work orders compete for limited material (all-or-nothing)", async () => {
    const wh = await ids.wh("WH-3PL");
    const product = await ids.item("FG-VALVE-1IN");
    // Only enough components for one 10-unit order: rod 3.71, gasket 20, label 10
    await prisma.$transaction(async (tx) => {
      for (const [sku, q] of [["RM-AL-ROD", 4], ["RM-GASKET", 20], ["RM-LABEL-RATING", 10]] as const) await postLedger(tx, { itemId: await ids.item(sku), warehouseId: wh, qty: q, type: "OPENING", refType: "Test", refId: "compete" });
    });
    const a = await woFor("FG-VALVE-1IN", 10, "WH-3PL"), b = await woFor("FG-VALVE-1IN", 10, "WH-3PL");
    await move(a, "PLANNED"); await move(b, "PLANNED");
    const [ra, rb] = await Promise.all([move(a, "MATERIALS_RESERVED"), move(b, "MATERIALS_RESERVED")]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const loser = ra.status === 409 ? a : b;
    expect(await prisma.stockReservation.count({ where: { workOrderId: loser } })).toBe(0); // rolled back fully
    const bals = await prisma.stockBalance.findMany({ where: { warehouseId: wh } });
    for (const x of bals) expect(Number(x.reserved)).toBeLessThanOrEqual(Number(x.onHand));
    expect(product).toBeTruthy();
  });

  it("reports capacity load per work center", async () => {
    const r = await api().get("/api/v1/production/capacity?days=7").set(await as("planner"));
    expect(r.status).toBe(200);
    expect(r.body.data[0].days).toHaveLength(7);
  });
});
