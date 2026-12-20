import { describe, expect, it } from "vitest";
import { api, as, ids, prisma } from "./helpers";
import { postLedger } from "../src/lib/inventory";

const passAll = { sampleSize: 5, defectsFound: 0, defectClass: "NONE", results: [{ checkName: "Functional test", criteria: "Passes", measured: "OK", passed: true }] };
const failOne = { sampleSize: 5, defectsFound: 2, defectClass: "MAJOR", results: [{ checkName: "Functional test", criteria: "Passes", measured: "Leak at seal", passed: false }] };

async function fgBatch(qty = 20) {
  const itemId = await ids.item("FG-HEATER-2KW");
  const warehouseId = await ids.wh("WH-FG");
  const batch = await prisma.batch.create({ data: { code: `FG-T-${Date.now().toString(36).toUpperCase()}`, itemId } });
  await prisma.$transaction((tx) => postLedger(tx, { itemId, warehouseId, qty, type: "PRODUCTION_OUTPUT", refType: "Test", refId: batch.id, batchId: batch.id }));
  const insp = await api().post("/api/v1/quality/inspections").set(await as("quality")).send({ batchId: batch.id, type: "FINAL", sampleSize: 5 });
  const order = await api().post("/api/v1/sales/customer-orders").set(await as("admin")).send({ customerId: (await prisma.customer.findFirstOrThrow()).id, itemId, qty: 10, unitPrice: 4000, dueDate: new Date(Date.now() + 864e6).toISOString() });
  return { batch, inspectionId: insp.body.data.id as string, orderId: order.body.data.id as string, warehouseId };
}

describe("quality management", () => {
  it("failed inspection creates a hold; held batch cannot be dispatched", async () => {
    const t = await fgBatch();
    const r = await api().post(`/api/v1/quality/inspections/${t.inspectionId}/result`).set(await as("quality")).send(failOne);
    expect(r.body.data.status).toBe("FAILED");
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: t.batch.id } })).qualityStatus).toBe("HOLD");
    expect(await prisma.qualityHold.count({ where: { batchId: t.batch.id, status: "ACTIVE" } })).toBe(1);
    const d = await api().post("/api/v1/sales/dispatches").set(await as("warehouse")).send({ customerOrderId: t.orderId, batchId: t.batch.id, warehouseId: t.warehouseId, qty: 5, plannedDate: new Date().toISOString() });
    expect(d.status).toBe(409);
    expect(d.body.error.code).toBe("BATCH_BLOCKED");
  });

  it("pending (uninspected) batches are not dispatchable either", async () => {
    const t = await fgBatch();
    const d = await api().post("/api/v1/sales/dispatches").set(await as("warehouse")).send({ customerOrderId: t.orderId, batchId: t.batch.id, warehouseId: t.warehouseId, qty: 1, plannedDate: new Date().toISOString() });
    expect(d.body.error.code).toBe("BATCH_BLOCKED");
  });

  it("only authorized users can release holds", async () => {
    const t = await fgBatch();
    await api().post(`/api/v1/quality/inspections/${t.inspectionId}/result`).set(await as("quality")).send(failOne);
    const hold = await prisma.qualityHold.findFirstOrThrow({ where: { batchId: t.batch.id } });
    expect((await api().post(`/api/v1/quality/holds/${hold.id}/resolve`).set(await as("warehouse")).send({ action: "RELEASE", note: "I want to ship it" })).status).toBe(403);
    expect((await api().post(`/api/v1/quality/holds/${hold.id}/resolve`).set(await as("planner")).send({ action: "RELEASE", note: "I want to ship it" })).status).toBe(403);
    const ok = await api().post(`/api/v1/quality/holds/${hold.id}/resolve`).set(await as("quality")).send({ action: "RELEASE", note: "MRB: use as is after re-test" });
    expect(ok.status).toBe(200);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: t.batch.id } })).qualityStatus).toBe("RELEASED");
    expect((await api().post(`/api/v1/quality/holds/${hold.id}/resolve`).set(await as("quality")).send({ action: "RELEASE", note: "again again" })).status).toBe(409);
  });

  it("scrap writes off batch stock via the ledger", async () => {
    const t = await fgBatch(12);
    await api().post(`/api/v1/quality/inspections/${t.inspectionId}/result`).set(await as("quality")).send(failOne);
    const hold = await prisma.qualityHold.findFirstOrThrow({ where: { batchId: t.batch.id } });
    await api().post(`/api/v1/quality/holds/${hold.id}/resolve`).set(await as("quality")).send({ action: "SCRAP", note: "Seal leak not repairable" }).expect(200);
    const sum = await prisma.stockLedger.aggregate({ where: { batchId: t.batch.id }, _sum: { qty: true } });
    expect(Number(sum._sum.qty)).toBe(0);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: t.batch.id } })).qualityStatus).toBe("REJECTED");
  });

  it("validates inspection input and prevents double recording", async () => {
    const t = await fgBatch();
    expect((await api().post(`/api/v1/quality/inspections/${t.inspectionId}/result`).set(await as("quality")).send({ ...passAll, defectsFound: 9 })).status).toBe(422);
    await api().post(`/api/v1/quality/inspections/${t.inspectionId}/result`).set(await as("quality")).send(passAll).expect(200);
    expect((await api().post(`/api/v1/quality/inspections/${t.inspectionId}/result`).set(await as("quality")).send(passAll)).status).toBe(409);
  });
});

describe("dispatch", () => {
  it("plans, readies and ships a released batch; ship is idempotent", async () => {
    const t = await fgBatch(20);
    await api().post(`/api/v1/quality/inspections/${t.inspectionId}/result`).set(await as("quality")).send(passAll).expect(200);
    const over = await api().post("/api/v1/sales/dispatches").set(await as("warehouse")).send({ customerOrderId: t.orderId, batchId: t.batch.id, warehouseId: t.warehouseId, qty: 11, plannedDate: new Date().toISOString() });
    expect(over.body.error.code).toBe("OVER_DISPATCH");
    const d = await api().post("/api/v1/sales/dispatches").set(await as("warehouse")).send({ customerOrderId: t.orderId, batchId: t.batch.id, warehouseId: t.warehouseId, qty: 10, plannedDate: new Date().toISOString() });
    expect(d.status).toBe(201);
    expect((await api().post(`/api/v1/sales/dispatches/${d.body.data.id}/ship`).set(await as("warehouse"))).body.error.code).toBe("NOT_READY");
    await api().post(`/api/v1/sales/dispatches/${d.body.data.id}/ready`).set(await as("warehouse")).expect(200);
    const s1 = await api().post(`/api/v1/sales/dispatches/${d.body.data.id}/ship`).set(await as("warehouse"));
    expect(s1.status).toBe(200);
    expect(s1.body.data.shipment.trackingNumber).toMatch(/^SBX/);
    const s2 = await api().post(`/api/v1/sales/dispatches/${d.body.data.id}/ship`).set(await as("warehouse"));
    expect(s2.body.data.idempotent).toBe(true);
    const out = await prisma.stockLedger.findMany({ where: { refType: "Dispatch", refId: d.body.data.id } });
    expect(out).toHaveLength(1);
    expect(Number(out[0].qty)).toBe(-10);
    expect((await prisma.customerOrder.findUniqueOrThrow({ where: { id: t.orderId } })).status).toBe("DISPATCHED");
    const track = await api().get(`/api/v1/sales/dispatches/${d.body.data.id}/tracking`).set(await as("warehouse"));
    expect(track.body.data.provider).toBe("SANDBOX");
  });

  it("re-verifies quality at ship time (hold placed after planning blocks shipment)", async () => {
    const t = await fgBatch(20);
    await api().post(`/api/v1/quality/inspections/${t.inspectionId}/result`).set(await as("quality")).send(passAll);
    const d = await api().post("/api/v1/sales/dispatches").set(await as("warehouse")).send({ customerOrderId: t.orderId, batchId: t.batch.id, warehouseId: t.warehouseId, qty: 5, plannedDate: new Date().toISOString() });
    await api().post(`/api/v1/sales/dispatches/${d.body.data.id}/ready`).set(await as("warehouse")).expect(200);
    const insp = await api().post("/api/v1/quality/inspections").set(await as("quality")).send({ batchId: t.batch.id, type: "IN_PROCESS", sampleSize: 3 });
    await api().post(`/api/v1/quality/inspections/${insp.body.data.id}/result`).set(await as("quality")).send(failOne);
    const s = await api().post(`/api/v1/sales/dispatches/${d.body.data.id}/ship`).set(await as("warehouse"));
    expect(s.body.error.code).toBe("BATCH_BLOCKED");
    expect(await prisma.stockLedger.count({ where: { refType: "Dispatch", refId: d.body.data.id } })).toBe(0);
  });

  it("carrier failure is reported safely and moves no stock", async () => {
    const t = await fgBatch(20);
    await api().post(`/api/v1/quality/inspections/${t.inspectionId}/result`).set(await as("quality")).send(passAll);
    const d = await api().post("/api/v1/sales/dispatches").set(await as("warehouse")).send({ customerOrderId: t.orderId, batchId: t.batch.id, warehouseId: t.warehouseId, qty: 5, plannedDate: new Date().toISOString(), carrier: "SANDBOX-FAIL" });
    await api().post(`/api/v1/sales/dispatches/${d.body.data.id}/ready`).set(await as("warehouse"));
    const s = await api().post(`/api/v1/sales/dispatches/${d.body.data.id}/ship`).set(await as("warehouse"));
    expect(s.status).toBe(502);
    expect(s.body.error.code).toBe("CARRIER_ERROR");
    expect((await prisma.dispatch.findUniqueOrThrow({ where: { id: d.body.data.id } })).status).toBe("READY");
  });
});
