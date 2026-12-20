import { describe, expect, it } from "vitest";
import { api, as, prisma } from "./helpers";

const SCENARIOS = ["STOCK_MISMATCH", "FAILED_WORK_ORDER", "INCORRECT_BOM", "SUPPLIER_DELAY", "DUPLICATE_GOODS_RECEIPT", "PRODUCTION_QUEUE_BACKLOG"];

describe("incident simulation (regression suite)", () => {
  it("seed contains all six scenarios", async () => {
    const r = await api().get("/api/v1/incidents?pageSize=50").set(await as("planner"));
    const seeded = new Set(r.body.data.map((i: any) => i.scenario));
    for (const s of SCENARIOS) expect(seeded.has(s)).toBe(true);
  });

  for (const scenario of SCENARIOS) {
    it(`${scenario}: reproduce → inspect → correct → verify`, async () => {
      const sim = await api().post("/api/v1/incidents/simulate").set(await as("admin")).send({ scenario });
      expect(sim.status).toBe(201);
      const id = sim.body.data.id;
      expect(sim.body.data.affectedEntities.length).toBeGreaterThan(0);

      const before = await api().get(`/api/v1/incidents/${id}/inspect`).set(await as("planner"));
      expect(before.body.data.healthy).toBe(false);
      expect(before.body.data.rootCause.length).toBeGreaterThan(20);

      await api().post(`/api/v1/incidents/${id}/investigate`).set(await as("planner")).send({ note: "Inspected affected records" }).expect(200);
      const fix = await api().post(`/api/v1/incidents/${id}/correct`).set(await as("admin"));
      expect(fix.status).toBe(200);
      const v = await api().post(`/api/v1/incidents/${id}/verify`).set(await as("admin"));
      expect(v.body.data.healthy).toBe(true);

      const detail = await api().get(`/api/v1/incidents/${id}`).set(await as("planner"));
      expect(detail.body.data.status).toBe("RESOLVED");
      expect(detail.body.data.events.map((e: any) => e.kind)).toEqual(["DETECTED", "NOTE", "CORRECTED", "VERIFIED"]);
      expect(detail.body.data.auditTrail.map((a: any) => a.action)).toEqual(expect.arrayContaining(["INCIDENT_SIMULATED", "INCIDENT_CORRECTED", "INCIDENT_RESOLVED"]));
      // A second correction is refused
      expect((await api().post(`/api/v1/incidents/${id}/correct`).set(await as("admin"))).status).toBe(409);
    });
  }

  it("simulations never touch non-sandbox warehouses", async () => {
    const sim = await prisma.warehouse.findUniqueOrThrow({ where: { code: "SIM" } });
    const leaked = await prisma.stockLedger.count({ where: { refType: { in: ["IncidentSim", "IncidentCorrection"] }, warehouseId: { not: sim.id } } });
    expect(leaked).toBe(0);
  });

  it("only incident:manage may simulate or correct", async () => {
    expect((await api().post("/api/v1/incidents/simulate").set(await as("quality")).send({ scenario: "STOCK_MISMATCH" })).status).toBe(403);
    expect((await api().post("/api/v1/incidents/simulate").set(await as("admin")).send({ scenario: "NOPE" })).status).toBe(422);
  });

  it("correcting a healthy incident is refused", async () => {
    const sim = await api().post("/api/v1/incidents/simulate").set(await as("admin")).send({ scenario: "STOCK_MISMATCH" });
    await api().post(`/api/v1/incidents/${sim.body.data.id}/correct`).set(await as("admin")).expect(200);
    const again = await api().post(`/api/v1/incidents/${sim.body.data.id}/correct`).set(await as("admin"));
    expect(again.body.error.code).toBe("NOTHING_TO_CORRECT");
  });
});
