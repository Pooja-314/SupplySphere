import { describe, expect, it } from "vitest";
import { api, as, ids, prisma } from "./helpers";

async function approvedPo(qty = 100, unitPrice = 10, warehouse = "WH-RAW", supplier = "SUP-001") {
  const body = { supplierId: await ids.supplier(supplier), warehouseId: await ids.wh(warehouse), expectedDate: new Date(Date.now() + 5 * 864e5).toISOString(), lines: [{ itemId: await ids.item("RM-STL-SHEET"), qty, unitPrice }] };
  const po = await api().post("/api/v1/procurement/purchase-orders").set(await as("procurement")).send(body);
  expect(po.status).toBe(201);
  await api().post(`/api/v1/procurement/purchase-orders/${po.body.data.id}/submit`).set(await as("procurement")).expect(200);
  await api().post(`/api/v1/procurement/purchase-orders/${po.body.data.id}/approve`).set(await as("finance")).expect(200);
  return po.body.data;
}

describe("procurement", () => {
  it("computes PO totals server-side and walks the lifecycle", async () => {
    const po = await approvedPo(10, 12.5);
    expect(Number(po.total)).toBe(125);
    const full = await api().get(`/api/v1/procurement/purchase-orders/${po.id}`).set(await as("procurement"));
    expect(full.body.data.status).toBe("APPROVED");
    expect(full.body.data.history.map((h: any) => h.action)).toEqual(["PO_CREATED", "PO_SUBMIT", "PO_APPROVE"]);
  });

  it("enforces approval limits and segregation of duties", async () => {
    const body = { supplierId: await ids.supplier("SUP-001"), warehouseId: await ids.wh("WH-RAW"), expectedDate: new Date().toISOString(), lines: [{ itemId: await ids.item("RM-AL-ROD"), qty: 2000, unitPrice: 245 }] };
    const po = (await api().post("/api/v1/procurement/purchase-orders").set(await as("finance")).send(body)).status;
    expect(po).toBe(403); // finance cannot create POs
    const created = await api().post("/api/v1/procurement/purchase-orders").set(await as("admin")).send(body);
    await api().post(`/api/v1/procurement/purchase-orders/${created.body.data.id}/submit`).set(await as("admin")).expect(200);
    const r = await api().post(`/api/v1/procurement/purchase-orders/${created.body.data.id}/approve`).set(await as("procurement"));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("APPROVAL_LIMIT_EXCEEDED"); // 490,000 > 250,000
    const own = await api().post("/api/v1/procurement/purchase-orders").set(await as("procurement")).send({ ...body, lines: [{ ...body.lines[0], qty: 1 }] });
    await api().post(`/api/v1/procurement/purchase-orders/${own.body.data.id}/submit`).set(await as("procurement"));
    const self = await api().post(`/api/v1/procurement/purchase-orders/${own.body.data.id}/approve`).set(await as("procurement"));
    expect(self.status).toBe(403);
    expect(self.body.error.message).toMatch(/Segregation/);
  });

  it("rejects invalid transitions and invalid input", async () => {
    const po = await approvedPo();
    const r = await api().post(`/api/v1/procurement/purchase-orders/${po.id}/submit`).set(await as("procurement"));
    expect(r.status).toBe(409);
    const bad = await api().post("/api/v1/procurement/purchase-orders").set(await as("procurement")).send({ supplierId: "x", warehouseId: "y", expectedDate: "nope", lines: [] });
    expect(bad.status).toBe(422);
  });

  it("isolates supplier data: other suppliers' POs are invisible", async () => {
    const po = await approvedPo();
    const own = await api().get(`/api/v1/procurement/purchase-orders/${po.id}`).set(await as("supplier"));
    expect(own.status).toBe(200);
    const other = await api().get(`/api/v1/procurement/purchase-orders/${po.id}`).set(await as("supplier2"));
    expect(other.status).toBe(404);
    const list = await api().get(`/api/v1/procurement/purchase-orders?supplierId=${po.supplierId}`).set(await as("supplier2"));
    expect(list.body.data.every((p: any) => p.supplierId !== po.supplierId)).toBe(true);
    expect((await api().post(`/api/v1/procurement/purchase-orders/${po.id}/acknowledge`).set(await as("supplier2"))).status).toBe(404);
    expect((await api().post(`/api/v1/procurement/purchase-orders/${po.id}/acknowledge`).set(await as("supplier"))).status).toBe(200);
    const sup2 = await ids.supplier("SUP-001");
    expect((await api().get(`/api/v1/suppliers/${sup2}`).set(await as("supplier2"))).status).toBe(404);
  });

  it("goods receipt: partial then complete, with ledger, batch and inspection", async () => {
    const po = await approvedPo(100);
    const line = (await prisma.purchaseOrderLine.findFirstOrThrow({ where: { poId: po.id } })).id;
    const before = Number((await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: { itemId: await ids.item("RM-STL-SHEET"), warehouseId: await ids.wh("WH-RAW") } } })).onHand);
    const r1 = await api().post("/api/v1/procurement/goods-receipts").set(await as("warehouse")).send({ poId: po.id, deliveryNote: `DN-T-${po.id}-1`, lines: [{ poLineId: line, receivedQty: 45, rejectedQty: 5 }] });
    expect(r1.status).toBe(201);
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe("PARTIALLY_RECEIVED");
    const ledger = await prisma.stockLedger.findMany({ where: { refId: r1.body.data.id } });
    expect(ledger.map((l) => Number(l.qty))).toEqual([40]);
    expect(await prisma.qualityInspection.count({ where: { batchId: r1.body.data.lines[0].batchId, type: "INCOMING" } })).toBe(1);
    const over = await api().post("/api/v1/procurement/goods-receipts").set(await as("warehouse")).send({ poId: po.id, deliveryNote: `DN-T-${po.id}-X`, lines: [{ poLineId: line, receivedQty: 61 }] });
    expect(over.body.error.code).toBe("OVER_RECEIPT");
    await api().post("/api/v1/procurement/goods-receipts").set(await as("warehouse")).send({ poId: po.id, deliveryNote: `DN-T-${po.id}-2`, lines: [{ poLineId: line, receivedQty: 60 }] }).expect(201);
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe("RECEIVED");
    const after = Number((await prisma.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: { itemId: await ids.item("RM-STL-SHEET"), warehouseId: await ids.wh("WH-RAW") } } })).onHand);
    expect(after - before).toBe(100);
  });

  it("rejects duplicate goods receipts (same delivery note) with no inventory effect", async () => {
    const po = await approvedPo(50);
    const line = (await prisma.purchaseOrderLine.findFirstOrThrow({ where: { poId: po.id } })).id;
    const body = { poId: po.id, deliveryNote: `DN-DUP-${po.id}`, lines: [{ poLineId: line, receivedQty: 10 }] };
    await api().post("/api/v1/procurement/goods-receipts").set(await as("warehouse")).send(body).expect(201);
    const dup = await api().post("/api/v1/procurement/goods-receipts").set(await as("warehouse")).send(body);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE_RECEIPT");
    const rows = await prisma.stockLedger.findMany({ where: { refType: "GoodsReceipt", refId: { in: (await prisma.goodsReceipt.findMany({ where: { poId: po.id } })).map((g) => g.id) } } });
    expect(rows).toHaveLength(1);
  });

  it("replays an Idempotency-Key retry instead of re-executing", async () => {
    const po = await approvedPo(50);
    const line = (await prisma.purchaseOrderLine.findFirstOrThrow({ where: { poId: po.id } })).id;
    const key = `idem-${po.id}`;
    const body = { poId: po.id, deliveryNote: `DN-IDEM-${po.id}`, lines: [{ poLineId: line, receivedQty: 5 }] };
    const a = await api().post("/api/v1/procurement/goods-receipts").set(await as("warehouse")).set("Idempotency-Key", key).send(body);
    await new Promise((r) => setTimeout(r, 100));
    const b = await api().post("/api/v1/procurement/goods-receipts").set(await as("warehouse")).set("Idempotency-Key", key).send(body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers["idempotent-replay"]).toBe("true");
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(await prisma.goodsReceipt.count({ where: { poId: po.id } })).toBe(1);
  });

  it("warehouse operators cannot receive into unassigned warehouses", async () => {
    const po = await approvedPo(10, 10, "WH-CHN");
    const line = (await prisma.purchaseOrderLine.findFirstOrThrow({ where: { poId: po.id } })).id;
    const r = await api().post("/api/v1/procurement/goods-receipts").set(await as("warehouse")).send({ poId: po.id, deliveryNote: "DN-CHN-1", lines: [{ poLineId: line, receivedQty: 1 }] });
    expect(r.status).toBe(403);
  });

  it("cannot order from a suspended supplier", async () => {
    const r = await api().post("/api/v1/procurement/purchase-orders").set(await as("procurement")).send({ supplierId: await ids.supplier("SUP-012"), warehouseId: await ids.wh("WH-RAW"), expectedDate: new Date().toISOString(), lines: [{ itemId: await ids.item("RM-STL-SHEET"), qty: 1, unitPrice: 1 }] });
    expect(r.body.error.code).toBe("SUPPLIER_SUSPENDED");
  });

  it("converts a requisition into a draft PO", async () => {
    const req = await api().post("/api/v1/procurement/requisitions").set(await as("procurement")).send({ itemId: await ids.item("RM-GASKET"), qty: 300, neededBy: new Date(Date.now() + 864e6).toISOString() });
    const po = await api().post(`/api/v1/procurement/requisitions/${req.body.data.id}/convert`).set(await as("procurement")).send({ warehouseId: await ids.wh("WH-RAW") });
    expect(po.status).toBe(201);
    expect(po.body.data.status).toBe("DRAFT");
    expect((await api().post(`/api/v1/procurement/requisitions/${req.body.data.id}/convert`).set(await as("procurement")).send({ warehouseId: await ids.wh("WH-RAW") })).status).toBe(409);
  });
});
