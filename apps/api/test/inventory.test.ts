import { describe, expect, it } from "vitest";
import { api, as, freshItem, ids, prisma } from "./helpers";
import { reserve } from "../src/lib/inventory";

describe("inventory ledger", () => {
  it("stock cannot become negative (approved adjustment beyond on-hand is rejected)", async () => {
    const { itemId, warehouseId } = await freshItem("WH-RAW", 5);
    const a = await api().post("/api/v1/inventory/adjustments").set(await as("warehouse")).send({ itemId, warehouseId, qty: -6, reason: "Count variance test" });
    expect(a.status).toBe(201);
    const r = await api().post(`/api/v1/inventory/adjustments/${a.body.data.id}/approve`).set(await as("finance"));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("INSUFFICIENT_STOCK");
    const bal = await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: { itemId, warehouseId } } });
    expect(Number(bal.onHand)).toBe(5);
  });

  it("adjustments are maker-checker and post exactly one ledger entry", async () => {
    const { itemId, warehouseId } = await freshItem("WH-RAW", 10);
    const a = await api().post("/api/v1/inventory/adjustments").set(await as("admin")).send({ itemId, warehouseId, qty: -2, reason: "Damaged in handling" });
    expect((await api().post(`/api/v1/inventory/adjustments/${a.body.data.id}/approve`).set(await as("admin"))).status).toBe(403);
    expect((await api().post(`/api/v1/inventory/adjustments/${a.body.data.id}/approve`).set(await as("finance"))).status).toBe(200);
    expect((await api().post(`/api/v1/inventory/adjustments/${a.body.data.id}/approve`).set(await as("finance"))).status).toBe(409);
    const rows = await prisma.stockLedger.findMany({ where: { refType: "StockAdjustment", refId: a.body.data.id } });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].qty)).toBe(-2);
  });

  it("concurrent reservations cannot over-allocate", async () => {
    const { itemId, warehouseId } = await freshItem("WH-MAIN", 10);
    const results = await Promise.all(Array.from({ length: 6 }, () => prisma.$transaction((tx) => reserve(tx, itemId, warehouseId, 3))));
    expect(results.filter(Boolean)).toHaveLength(3);
    const bal = await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: { itemId, warehouseId } } });
    expect(Number(bal.reserved)).toBe(9);
  });

  it("ledger rows are immutable at the database level", async () => {
    const row = await prisma.stockLedger.findFirstOrThrow();
    await expect(prisma.$executeRaw`UPDATE "StockLedger" SET qty = 999 WHERE id = ${row.id}`).rejects.toThrow(/immutable/);
    await expect(prisma.$executeRaw`DELETE FROM "StockLedger" WHERE id = ${row.id}`).rejects.toThrow(/immutable/);
  });

  it("errors are corrected with a single compensating reversal", async () => {
    const { itemId } = await freshItem("WH-RAW", 7);
    const row = await prisma.stockLedger.findFirstOrThrow({ where: { itemId } });
    const r = await api().post(`/api/v1/inventory/ledger/${row.id}/reverse`).set(await as("finance")).send({ note: "Opening posted in error" });
    expect(r.status).toBe(201);
    expect(Number(r.body.data.qty)).toBe(-7);
    expect((await api().post(`/api/v1/inventory/ledger/${row.id}/reverse`).set(await as("finance")).send({ note: "Second attempt" })).body.error.code).toBe("ALREADY_REVERSED");
  });

  it("ledger stays consistent with balances (reconciliation)", async () => {
    const r = await api().get("/api/v1/inventory/reconciliation").set(await as("warehouse"));
    expect(r.status).toBe(200);
    const nonSandbox = [];
    const sim = await ids.wh("SIM");
    for (const m of r.body.data.mismatches) if (m.warehouseId !== sim) nonSandbox.push(m);
    expect(nonSandbox).toEqual([]);
  });

  it("transfers move stock atomically between warehouses", async () => {
    const { itemId, warehouseId } = await freshItem("WH-RAW", 20);
    const to = await ids.wh("WH-MAIN");
    const r = await api().post("/api/v1/inventory/transfers").set(await as("warehouse")).send({ itemId, fromWarehouseId: warehouseId, toWarehouseId: to, qty: 8 });
    expect(r.status).toBe(201);
    const bals = await prisma.stockBalance.findMany({ where: { itemId } });
    expect(bals.map((b) => Number(b.onHand)).sort((a, b) => a - b)).toEqual([8, 12]);
    const over = await api().post("/api/v1/inventory/transfers").set(await as("warehouse")).send({ itemId, fromWarehouseId: warehouseId, toWarehouseId: to, qty: 100 });
    expect(over.status).toBe(409);
  });

  it("warehouse permissions are enforced for scoped operators", async () => {
    const { itemId } = await freshItem("WH-CHN", 5);
    const chn = await ids.wh("WH-CHN");
    const r = await api().post("/api/v1/inventory/adjustments").set(await as("warehouse")).send({ itemId, warehouseId: chn, qty: 1, reason: "Not my warehouse" });
    expect(r.status).toBe(403);
    const stock = await api().get(`/api/v1/inventory/stock?warehouseId=${chn}`).set(await as("warehouse"));
    expect(stock.status).toBe(403);
    const list = await api().get("/api/v1/inventory/warehouses").set(await as("warehouse"));
    expect(list.body.data.map((w: any) => w.code).sort()).toEqual(["WH-FG", "WH-MAIN", "WH-RAW"]);
  });

  it("unit conversion endpoint", async () => {
    const r = await api().get("/api/v1/inventory/units/convert?qty=250&from=CM&to=M").set(await as("planner"));
    expect(r.body.data.result).toBe(2.5);
  });

  it("paginates, filters and sorts lists", async () => {
    const r = await api().get("/api/v1/inventory/items?type=RAW&pageSize=5&page=2&sort=sku&order=asc").set(await as("planner"));
    expect(r.status).toBe(200);
    expect(r.body.data).toHaveLength(5);
    expect(r.body.meta.page).toBe(2);
    expect(r.body.data.every((i: any) => i.type === "RAW")).toBe(true);
    expect((await api().get("/api/v1/inventory/items?pageSize=1000").set(await as("planner"))).status).toBe(422);
  });
});
