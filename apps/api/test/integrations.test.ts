import { describe, expect, it, afterAll } from "vitest";
import type { AddressInfo } from "node:net";
import { api, app, as, ids, prisma } from "./helpers";
import { sign } from "../src/lib/adapters";
import { runOnce } from "../src/lib/jobs";
import { registerHandlers } from "../src/jobs";

registerHandlers();
const secret = process.env.SUPPLIER_WEBHOOK_SECRET!;
const server = app.listen(0);
process.env.SANDBOX_SUPPLIER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const postAsn = (body: object, sig?: string) => {
  const raw = JSON.stringify(body);
  return api().post("/api/v1/integrations/webhooks/supplier-asn").set("Content-Type", "application/json").set("X-Signature", sig ?? sign(secret, raw)).send(raw);
};

describe("supplier ASN webhook", () => {
  it("rejects bad signatures", async () => {
    const r = await postAsn({ eventId: "ASN-BAD", poNumber: "x", shipDate: "2027-01-01", expectedDelivery: "2027-01-03" }, "deadbeef");
    expect(r.status).toBe(401);
  });

  it("is idempotent on duplicate delivery and the job applies the ASN once", async () => {
    const po = await prisma.purchaseOrder.findFirstOrThrow({ where: { status: "ACKNOWLEDGED", warehouse: undefined } as any });
    const body = { eventId: `ASN-${po.id}`, poNumber: po.number, shipDate: "2027-01-02", expectedDelivery: "2027-01-09" };
    const a = await postAsn(body);
    expect(a.status).toBe(202);
    const b = await postAsn(body);
    expect(b.status).toBe(200);
    expect(b.body.data.duplicate).toBe(true);
    expect(await prisma.integrationEvent.count({ where: { source: "SUPPLIER_ASN", externalId: body.eventId } })).toBe(1);
    expect(await prisma.job.count({ where: { type: "PROCESS_ASN", payload: { equals: { eventId: a.body.data.eventId } } } })).toBe(1);
    while (await runOnce());
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).expectedDate.toISOString().slice(0, 10)).toBe("2027-01-09");
    expect((await prisma.integrationEvent.findFirstOrThrow({ where: { externalId: body.eventId } })).status).toBe("PROCESSED");
  });

  it("unknown PO is recorded as a failed event without endless retries", async () => {
    const body = { eventId: "ASN-UNKNOWN-1", poNumber: "PO-DOES-NOT-EXIST", shipDate: "2027-01-02", expectedDelivery: "2027-01-09" };
    await postAsn(body).expect(202);
    while (await runOnce());
    const ev = await prisma.integrationEvent.findFirstOrThrow({ where: { externalId: body.eventId } });
    expect(ev.status).toBe("FAILED");
    expect(ev.error).toMatch(/Unknown PO/);
  });
});

describe("job queue reliability", () => {
  it("retries with backoff, marks FAILED after max attempts, and supports controlled retry", async () => {
    const job = await prisma.job.create({ data: { type: "NO_SUCH_HANDLER", payload: {}, maxAttempts: 2 } });
    await runOnce();
    expect((await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("QUEUED");
    await prisma.job.update({ where: { id: job.id }, data: { runAt: new Date(0) } });
    while (await runOnce());
    const failed = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(failed.status).toBe("FAILED");
    expect(failed.lastError).toMatch(/No handler/);
    const r = await api().post(`/api/v1/jobs/${job.id}/retry`).set(await as("admin"));
    expect(r.body.data.status).toBe("QUEUED");
    expect((await api().post(`/api/v1/jobs/${job.id}/retry`).set(await as("admin"))).status).toBe(409);
    await prisma.job.update({ where: { id: job.id }, data: { status: "DONE" } });
  });
});

describe("CSV import / export", () => {
  const csv = ["sku,name,type,unitCode,standardCost,reorderPoint", "RM-CSV-01,Steel bracket,RAW,PCS,12.5,100", "RM-CSV-01,Duplicate row,RAW,PCS,1,1", "bad sku,X,RAW,PCS,abc,1", "RM-CSV-02,Bad unit,RAW,BARREL,5,1", "RM-STL-SHEET,Exists,RAW,KG,1,1"].join("\n");
  it("reports invalid rows with reasons on dry run", async () => {
    const r = await api().post("/api/v1/integrations/import/items").set(await as("procurement")).send({ csv, dryRun: true });
    expect(r.status).toBe(200);
    expect(r.body.data.validRows).toBe(1);
    expect(r.body.data.invalidRows).toBe(4);
    const msgs = r.body.data.errors.flatMap((e: any) => e.errors).join(" | ");
    expect(msgs).toMatch(/duplicate within file/);
    expect(msgs).toMatch(/already exists/);
    expect(msgs).toMatch(/unknown unit/);
    expect(msgs).toMatch(/standardCost/);
    expect(await prisma.item.count({ where: { sku: "RM-CSV-01" } })).toBe(0);
  });
  it("imports valid rows and detects a duplicate file import", async () => {
    const r = await api().post("/api/v1/integrations/import/items").set(await as("procurement")).send({ csv, dryRun: false });
    expect(r.status).toBe(201);
    expect(r.body.data.imported).toBe(1);
    const again = await api().post("/api/v1/integrations/import/items").set(await as("procurement")).send({ csv, dryRun: false });
    expect(again.body.error.code).toBe("DUPLICATE_IMPORT");
  });
  it("rejects a CSV without required columns", async () => {
    const r = await api().post("/api/v1/integrations/import/items").set(await as("procurement")).send({ csv: "sku,name\nA,B" });
    expect(r.body.error.code).toBe("INVALID_HEADER");
  });
  it("exports CSV", async () => {
    const r = await api().get("/api/v1/integrations/export/stock").set(await as("procurement"));
    expect(r.headers["content-type"]).toMatch(/text\/csv/);
    expect(r.text.split("\n")[0]).toBe("warehouse,sku,name,onHand,reserved,available");
    expect((await api().get("/api/v1/integrations/export/users").set(await as("procurement"))).status).toBe(422);
  });
});

describe("sandbox supplier API + scanning", () => {
  it("returns a quote through the HTTP adapter", async () => {
    const r = await api().post("/api/v1/integrations/supplier-quote").set(await as("procurement")).send({ supplierId: await ids.supplier("SUP-003"), itemId: await ids.item("RM-BOLT-M8"), qty: 5000 });
    expect(r.status).toBe(200);
    expect(r.body.data.sandbox).toBe(true);
    expect(r.body.data.quote.unitPrice).toBeGreaterThan(0);
    expect(r.body.data.attempts).toBe(1);
  });
  it("retries transient supplier failures then fails safely with 502", async () => {
    const r = await api().post("/api/v1/integrations/supplier-quote").set(await as("procurement")).send({ supplierId: await ids.supplier("SUP-003"), itemId: await ids.item("RM-BOLT-M8"), qty: 10, simulate: "error" });
    expect(r.status).toBe(502);
    expect(r.body.error.message).toMatch(/after 3 attempt/);
  });
  it("resolves scanned codes", async () => {
    const batch = await prisma.batch.findFirstOrThrow();
    const r = await api().get(`/api/v1/integrations/scan/${batch.code}`).set(await as("warehouse"));
    expect(r.body.data.type).toBe("BATCH");
    expect((await api().get("/api/v1/integrations/scan/NOPE-404").set(await as("warehouse"))).status).toBe(404);
  });
});
