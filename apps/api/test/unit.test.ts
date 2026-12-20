import { describe, expect, it } from "vitest";
import { convertWith } from "../src/lib/units";
import { findCycle } from "../src/services/bom";
import { resequence, WO_TRANSITIONS } from "../src/services/workorders";
import { parseCsv, sign, toCsv, verifySignature, withRetry, IntegrationError, createShipment } from "../src/lib/adapters";
import { assertApprovalLimit } from "../src/services/procurement";
import { can } from "../src/lib/permissions";

const table = [{ fromCode: "KG", toCode: "G", factor: 1000 }, { fromCode: "BOX", toCode: "PCS", factor: 12 }];

describe("unit conversions", () => {
  it("converts direct, inverse and identity", () => {
    expect(convertWith(table, 2.5, "KG", "G")).toBe(2500);
    expect(convertWith(table, 150, "G", "KG")).toBeCloseTo(0.15);
    expect(convertWith(table, 3, "BOX", "PCS")).toBe(36);
    expect(convertWith(table, 7, "PCS", "PCS")).toBe(7);
  });
  it("rejects undefined conversions", () => expect(() => convertWith(table, 1, "KG", "PCS")).toThrow(/No unit conversion/));
});

describe("BOM cycle detection", () => {
  it("finds a cycle path", () => {
    const g = new Map([["A", ["B"]], ["B", ["C"]], ["C", ["A"]]]);
    expect(findCycle(g, "A")).toEqual(["A", "B", "C", "A"]);
  });
  it("accepts a DAG with shared components", () => {
    const g = new Map([["A", ["B", "C"]], ["B", ["D"]], ["C", ["D"]]]);
    expect(findCycle(g, "A")).toBeNull();
  });
});

describe("work order state machine", () => {
  it("only allows the documented forward path", () => {
    expect(WO_TRANSITIONS.DRAFT).toContain("PLANNED");
    expect(WO_TRANSITIONS.DRAFT).not.toContain("IN_PROGRESS");
    expect(WO_TRANSITIONS.COMPLETED).toEqual([]);
    expect(WO_TRANSITIONS.CANCELLED).toEqual([]);
  });
});

describe("finite-capacity resequencing", () => {
  it("never exceeds daily capacity and honours priority", () => {
    const d = new Date("2027-01-01");
    const plan = resequence([{ id: "low", priority: 3, plannedStart: d, qty: 80 }, { id: "high", priority: 1, plannedStart: d, qty: 80 }, { id: "mid", priority: 2, plannedStart: d, qty: 80 }], 100, d);
    expect(plan.map((p) => p.id)).toEqual(["high", "mid", "low"]);
    expect(plan[0].plannedStart.toISOString().slice(0, 10)).toBe("2027-01-01");
    expect(plan[2].plannedEnd.toISOString().slice(0, 10)).toBe("2027-01-03");
  });
});

describe("CSV", () => {
  it("parses quotes, escaped quotes and CRLF", () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""\n')).toEqual([["a", "b"], ["x, y", 'he said "hi"']]);
  });
  it("neutralises formula injection on export", () => {
    expect(toCsv([{ a: "=HYPERLINK(1)", b: "-5" }], ["a", "b"])).toBe("a,b\n'=HYPERLINK(1),-5");
  });
});

describe("integration helpers", () => {
  it("verifies HMAC signatures in constant time", () => {
    const sig = sign("secret", "{}");
    expect(verifySignature("secret", "{}", sig)).toBe(true);
    expect(verifySignature("secret", "{}", "bad")).toBe(false);
    expect(verifySignature("secret", "{}", undefined)).toBe(false);
  });
  it("retries transient errors but not permanent ones", async () => {
    let calls = 0;
    await expect(withRetry(async () => { calls++; if (calls < 3) throw new IntegrationError("t", true); return "ok"; }, 3, 1)).resolves.toBe("ok");
    calls = 0;
    await expect(withRetry(async () => { calls++; throw new IntegrationError("perm", false); }, 3, 1)).rejects.toThrow("perm");
    expect(calls).toBe(1);
  });
  it("sandbox shipment is deterministic per dispatch (retry-safe)", async () => {
    const a = await createShipment({ dispatchId: "d1", carrier: "SANDBOX-EXPRESS", qty: 1, destination: "x" });
    const b = await createShipment({ dispatchId: "d1", carrier: "SANDBOX-EXPRESS", qty: 1, destination: "x" });
    expect(a.trackingNumber).toBe(b.trackingNumber);
    await expect(createShipment({ dispatchId: "d1", carrier: "SANDBOX-FAIL", qty: 1, destination: "x" })).rejects.toThrow();
  });
});

describe("authorization rules", () => {
  const u = (role: any, approvalLimit: number | null) => ({ id: "u", email: "", name: "", role, supplierId: null, approvalLimit, warehouseIds: [] });
  it("enforces approval limits", () => {
    expect(() => assertApprovalLimit(u("FINANCE_OFFICER", 1000), 999)).not.toThrow();
    expect(() => assertApprovalLimit(u("FINANCE_OFFICER", 1000), 1001)).toThrow(/approval limit/);
    expect(() => assertApprovalLimit(u("PROCUREMENT_OFFICER", null), 1)).toThrow();
    expect(() => assertApprovalLimit(u("ADMIN", null), 1e9)).not.toThrow();
  });
  it("permission matrix", () => {
    expect(can("SUPPLIER", "po:acknowledge")).toBe(true);
    expect(can("SUPPLIER", "po:approve")).toBe(false);
    expect(can("WAREHOUSE_OPERATOR", "quality:release")).toBe(false);
    expect(can("QUALITY_INSPECTOR", "quality:release")).toBe(true);
  });
});
