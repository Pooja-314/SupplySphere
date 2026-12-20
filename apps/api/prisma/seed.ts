/**
 * Deterministic, idempotent demo seed.
 *  - Default: does nothing if demo data already exists.
 *  - `--reset`: TRUNCATEs all tables (TRUNCATE bypasses the ledger's row trigger) and re-seeds.
 * All stock movements go through the real services so the ledger, balances and documents agree.
 */
import bcrypt from "bcryptjs";
import { prisma, num } from "../src/lib/prisma";
import { postLedger, setLedgerClock } from "../src/lib/inventory";
import { createPo, receiveGoods, transitionPo } from "../src/services/procurement";
import { transitionWorkOrder } from "../src/services/workorders";
import { correctIncident, simulate, verifyIncident } from "../src/services/incidents";
import { registerHandlers } from "../src/jobs";
import { runOnce } from "../src/lib/jobs";
import { CHECKLISTS } from "../src/modules/quality";
import { CUSTOMERS, FINISHED, RAW, SUPPLIERS, BOMS } from "./demo-data";

export const DEMO_PASSWORD = "Demo@12345";
const DAY = 864e5;
let seed = 20261220;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const daysAgo = (d: number) => new Date(Date.now() - d * DAY);

async function reset() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
}

export async function main(opts: { reset?: boolean; quiet?: boolean } = {}) {
  if (opts.reset) await reset();
  else if (await prisma.user.findUnique({ where: { email: "admin@supplysphere.demo" } })) {
    if (!opts.quiet) console.log("Demo data already present — skipping (use --reset to rebuild).");
    return;
  }
  seed = 20261220;
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const tx = prisma;

  // ---- Org
  const pune = await tx.plant.create({ data: { code: "PNQ", name: "Pune Assembly Plant" } });
  const chn = await tx.plant.create({ data: { code: "MAA", name: "Chennai Fabrication Plant" } });
  const depts: Record<string, string> = {};
  for (const d of ["Procurement", "Stores", "Production", "Quality", "Finance", "IT"]) depts[d] = (await tx.department.create({ data: { plantId: pune.id, name: d } })).id;

  for (const [code, name] of [["PCS", "Pieces"], ["KG", "Kilogram"], ["G", "Gram"], ["M", "Metre"], ["CM", "Centimetre"], ["L", "Litre"], ["ML", "Millilitre"], ["BOX", "Box of 12"]]) await tx.unit.create({ data: { code, name } });
  for (const [fromCode, toCode, factor] of [["KG", "G", 1000], ["M", "CM", 100], ["L", "ML", 1000], ["BOX", "PCS", 12]] as const) await tx.unitConversion.create({ data: { fromCode, toCode, factor } });

  const whDefs = [["WH-RAW", "Raw Material Store", pune], ["WH-MAIN", "Production Stores", pune], ["WH-FG", "Finished Goods Warehouse", pune], ["WH-CHN", "Chennai Plant Store", chn], ["WH-3PL", "3PL Distribution Hub", chn]] as const;
  const wh: Record<string, string> = {};
  for (const [code, name, plant] of whDefs) {
    const w = await tx.warehouse.create({ data: { code, name, plantId: plant.id } });
    wh[code] = w.id;
    for (let i = 1; i <= 6; i++) await tx.bin.create({ data: { warehouseId: w.id, code: `${code.slice(3)}-${String.fromCharCode(64 + Math.ceil(i / 2))}-${String(i).padStart(2, "0")}`, zone: String.fromCharCode(64 + Math.ceil(i / 2)) } });
  }
  await tx.warehouse.create({ data: { code: "SIM", name: "Incident Simulation Sandbox (excluded from KPIs)", plantId: pune.id, isSandbox: true } });

  // ---- Suppliers
  const sup: Record<string, string> = {};
  for (const { baseline: _b, ...s } of SUPPLIERS) sup[s.code] = (await tx.supplier.create({ data: { ...s, status: s.status as any } })).id;
  for (const code of ["SUP-001", "SUP-002", "SUP-004"]) {
    await tx.supplierDocument.create({ data: { supplierId: sup[code], name: "ISO 9001:2015 certificate", docType: "CERTIFICATE", expiresAt: new Date(Date.now() + 300 * DAY) } });
    await tx.supplierDocument.create({ data: { supplierId: sup[code], name: "Signed supply agreement", docType: "CONTRACT" } });
  }

  // ---- Users (one per role, plus a second supplier user for isolation demos)
  const mk = (email: string, name: string, role: any, extra: object = {}) => tx.user.create({ data: { email, name, role, passwordHash: hash, plantId: pune.id, ...extra } });
  const admin = await mk("admin@supplysphere.demo", "Asha Admin", "ADMIN", { departmentId: depts.IT });
  const procurement = await mk("procurement@supplysphere.demo", "Priya Procurement", "PROCUREMENT_OFFICER", { approvalLimit: 250000, departmentId: depts.Procurement });
  await mk("supplier@supplysphere.demo", "Sanjay (Bharat Steel)", "SUPPLIER", { supplierId: sup["SUP-001"], plantId: null });
  await mk("supplier2@supplysphere.demo", "Meena (Coastal Polymers)", "SUPPLIER", { supplierId: sup["SUP-002"], plantId: null });
  const warehouse = await mk("warehouse@supplysphere.demo", "Wasim Warehouse", "WAREHOUSE_OPERATOR", { departmentId: depts.Stores });
  for (const code of ["WH-RAW", "WH-MAIN", "WH-FG"]) await tx.userWarehouse.create({ data: { userId: warehouse.id, warehouseId: wh[code] } });
  const planner = await mk("planner@supplysphere.demo", "Pooja Planner", "PRODUCTION_PLANNER", { departmentId: depts.Production });
  const quality = await mk("quality@supplysphere.demo", "Qasim Quality", "QUALITY_INSPECTOR", { departmentId: depts.Quality });
  const finance = await mk("finance@supplysphere.demo", "Farah Finance", "FINANCE_OFFICER", { approvalLimit: 1000000, departmentId: depts.Finance });
  const ctxOf = (u: { id: string; email: string; name: string; role: any; approvalLimit?: any }) => ({ requestId: "seed", user: { id: u.id, email: u.email, name: u.name, role: u.role, supplierId: null, approvalLimit: u.approvalLimit === undefined || u.approvalLimit === null ? null : Number(u.approvalLimit), warehouseIds: [] } });
  const A = ctxOf(admin), P = ctxOf(procurement), F = ctxOf(finance), Q = ctxOf(quality), PL = ctxOf(planner);

  // ---- Items
  const item: Record<string, { id: string; cost: number; unit: string }> = {};
  for (const { supplier, profile: _p, ...r } of RAW) item[r.sku] = { id: (await tx.item.create({ data: { ...r, type: "RAW", preferredSupplierId: sup[supplier] } })).id, cost: r.standardCost, unit: r.unitCode };
  for (const c of [{ sku: "CMP-IMPELLER-A", name: "Machined impeller assembly", unitCode: "PCS", standardCost: 0, reorderPoint: 20, safetyStock: 10, leadTimeDays: 2 }, { sku: "CMP-CTRL-UNIT", name: "Controller sub-assembly", unitCode: "PCS", standardCost: 0, reorderPoint: 10, safetyStock: 5, leadTimeDays: 2 }])
    item[c.sku] = { id: (await tx.item.create({ data: { ...c, type: "COMPONENT" } })).id, cost: 0, unit: c.unitCode };
  for (const f of FINISHED) item[f.sku] = { id: (await tx.item.create({ data: { ...f, type: "FINISHED" } })).id, cost: f.standardCost, unit: "PCS" };
  const simFg = await tx.item.create({ data: { sku: "SIM-FG-01", name: "Sandbox assembly (incident simulation)", type: "FINISHED", unitCode: "PCS", standardCost: 1000 } });

  // ---- BOMs: 9 BOMs, 10 versions (PUMP-05 has an obsolete v1)
  const bomVersion: Record<string, string> = {};
  for (const b of BOMS) {
    const bom = await tx.bom.create({ data: { code: b.code, productId: item[b.product].id } });
    if (b.oldVersion) await tx.bomVersion.create({ data: { bomId: bom.id, version: 1, status: "OBSOLETE", effectiveFrom: daysAgo(200), effectiveTo: daysAgo(60), notes: "Original design", components: { create: b.oldVersion.map(([sku, qty, unitCode]) => ({ itemId: item[sku].id, qty, unitCode })) } } });
    const v = await tx.bomVersion.create({ data: { bomId: bom.id, version: b.oldVersion ? 2 : 1, status: "ACTIVE", effectiveFrom: daysAgo(b.oldVersion ? 60 : 180), notes: b.oldVersion ? "Switched to sealed bearing; reduced bolts" : "Released design", components: { create: b.components.map(([sku, qty, unitCode, scrapPct]) => ({ itemId: item[sku].id, qty, unitCode, scrapPct: scrapPct ?? 0 })) } } });
    bomVersion[b.product] = v.id;
  }
  // Roll up standard costs for components/finished goods with BOMs (leaf = raw standard cost).
  const conv = await tx.unitConversion.findMany();
  const toStock = (qty: number, from: string, to: string) => from === to ? qty : (() => { const d = conv.find((c) => c.fromCode === from && c.toCode === to); if (d) return qty * num(d.factor); const i = conv.find((c) => c.fromCode === to && c.toCode === from)!; return qty / num(i.factor); })();
  for (const b of BOMS) {
    const cost = b.components.reduce((s, [sku, qty, unit, scrap]) => s + toStock(qty, unit, item[sku].unit) * (1 + (scrap ?? 0) / 100) * item[sku].cost, 0);
    item[b.product].cost = Math.round(cost * 100) / 100;
    if (b.product.startsWith("CMP")) await tx.item.update({ where: { id: item[b.product].id }, data: { standardCost: item[b.product].cost } });
  }
  const simBom = await tx.bom.create({ data: { code: "SIM-BOM-01", productId: simFg.id } });
  await tx.bomVersion.create({ data: { bomId: simBom.id, version: 1, status: "ACTIVE", effectiveFrom: daysAgo(30), notes: "Sandbox BOM", components: { create: [{ itemId: item["RM-BOLT-M8"].id, qty: 4, unitCode: "PCS" }, { itemId: item["RM-STL-SHEET"].id, qty: 1.5, unitCode: "KG" }] } } });

  // ---- Work centers
  const wc: Record<string, string> = {};
  for (const [code, name, cap] of [["WC-ASSY-1", "Pump assembly line 1", 60], ["WC-ASSY-2", "Fan & blower line", 80], ["WC-MACH", "CNC machining cell", 120], ["WC-ELEC", "Electrical panel bay", 25]] as const) wc[code] = (await tx.workCenter.create({ data: { code, name, capacityPerDay: cap } })).id;
  await tx.workCenter.create({ data: { code: "SIM-WC", name: "Sandbox work center", capacityPerDay: 100 } });

  // ---- Opening balances (180 days ago): mix of low-stock and overstocked
  setLedgerClock(() => daysAgo(180));
  for (const r of RAW) {
    const factor = r.profile === "low" ? 0.15 : r.profile === "over" ? 8 : 2.5 + rnd() * 2;
    const raw = Math.round(r.reorderPoint * factor);
    if (raw > 0) await postLedger(tx, { itemId: item[r.sku].id, warehouseId: wh["WH-RAW"], qty: raw, type: "OPENING", refType: "Opening", refId: "OPENING-2026", unitCost: r.standardCost, note: "Opening balance (migration)" });
    // Production stores hold the BOM components
    await postLedger(tx, { itemId: item[r.sku].id, warehouseId: wh["WH-MAIN"], qty: Math.round(r.reorderPoint * (r.profile === "low" ? 0.8 : 3 + rnd())), type: "OPENING", refType: "Opening", refId: "OPENING-2026", unitCost: r.standardCost });
    if (r.profile !== "low" && rnd() > 0.6) await postLedger(tx, { itemId: item[r.sku].id, warehouseId: wh["WH-CHN"], qty: Math.round(r.reorderPoint * (0.5 + rnd())), type: "OPENING", refType: "Opening", refId: "OPENING-2026", unitCost: r.standardCost });
  }
  for (const c of ["CMP-IMPELLER-A", "CMP-CTRL-UNIT"]) await postLedger(tx, { itemId: item[c].id, warehouseId: wh["WH-MAIN"], qty: 80, type: "OPENING", refType: "Opening", refId: "OPENING-2026", unitCost: item[c].cost });
  // Legacy finished-goods batches (released before system go-live)
  const fgBatches: { id: string; sku: string; wh: string }[] = [];
  for (const [i, f] of FINISHED.slice(0, 9).entries()) {
    const b = await tx.batch.create({ data: { code: `FG-LEGACY-${String(i + 1).padStart(3, "0")}`, itemId: item[f.sku].id, qualityStatus: "RELEASED", mfgDate: daysAgo(150 - i * 10) } });
    setLedgerClock(() => daysAgo(150 - i * 10));
    await postLedger(tx, { itemId: item[f.sku].id, warehouseId: wh["WH-FG"], qty: 40 + Math.round(rnd() * 60), type: "PRODUCTION_OUTPUT", refType: "LegacyProduction", refId: b.code, unitCost: item[f.sku].cost, batchId: b.id, note: "Legacy production batch (pre-go-live)" });
    fgBatches.push({ id: b.id, sku: f.sku, wh: wh["WH-FG"] });
  }

  // ---- Purchase orders (20) and goods receipts (15)
  const plan: { status: string; receipts: number; late?: boolean }[] = [
    ...Array(5).fill(0).map((_, i) => ({ status: "RECEIVED", receipts: 2, late: i % 2 === 1 })),
    { status: "PARTIALLY_RECEIVED", receipts: 2 }, { status: "PARTIALLY_RECEIVED", receipts: 1, late: true }, { status: "PARTIALLY_RECEIVED", receipts: 1 }, { status: "PARTIALLY_RECEIVED", receipts: 1 },
    { status: "ACKNOWLEDGED", receipts: 0, late: true }, { status: "ACKNOWLEDGED", receipts: 0 }, { status: "APPROVED", receipts: 0, late: true }, { status: "APPROVED", receipts: 0 },
    { status: "PENDING_APPROVAL", receipts: 0 }, { status: "PENDING_APPROVAL", receipts: 0 }, { status: "PENDING_APPROVAL", receipts: 0 },
    { status: "DRAFT", receipts: 0 }, { status: "DRAFT", receipts: 0 }, { status: "DRAFT", receipts: 0 }, { status: "CANCELLED", receipts: 0 },
  ];
  const supplierCodes = SUPPLIERS.filter((s) => s.status !== "SUSPENDED").map((s) => s.code);
  let grCount = 0, failedIncoming = 0;
  for (const [i, p] of plan.entries()) {
    const created = 170 - i * 8;
    const scode = supplierCodes[i % supplierCodes.length];
    const candidates = RAW.filter((r) => r.supplier === scode && r.profile !== "low");
    const lines = (candidates.length ? candidates : RAW.filter((r) => r.profile !== "low").slice(i % 18, (i % 18) + 2)).slice(0, 2).map((r) => ({ itemId: item[r.sku].id, qty: Math.round(r.reorderPoint * (1 + rnd())), unitPrice: Math.round(r.standardCost * (0.95 + rnd() * 0.1) * 100) / 100 }));
    const expected = p.receipts ? daysAgo(created - 12) : p.late ? daysAgo(4 + i % 5) : new Date(Date.now() + (5 + i) * DAY);
    setLedgerClock(() => daysAgo(created));
    const po = await createPo(tx as any, P, { supplierId: sup[scode], warehouseId: wh[i % 4 === 3 ? "WH-CHN" : "WH-RAW"], expectedDate: expected, lines });
    await tx.purchaseOrder.update({ where: { id: po.id }, data: { createdAt: daysAgo(created) } });
    if (p.status === "DRAFT") continue;
    await transitionPo(tx as any, P, po.id, "submit");
    if (p.status === "PENDING_APPROVAL") continue;
    await transitionPo(tx as any, F, po.id, "approve");
    if (p.status === "CANCELLED") { await transitionPo(tx as any, P, po.id, "cancel", "Requirement withdrawn"); continue; }
    if (p.status !== "APPROVED") await transitionPo(tx as any, { requestId: "seed", user: { ...A.user, role: "SUPPLIER", supplierId: sup[scode] } } as any, po.id, "acknowledge");
    for (let r = 0; r < p.receipts; r++) {
      const at = p.late ? new Date(expected.getTime() + (3 + r * 4) * DAY) : new Date(expected.getTime() - (2 - r) * DAY);
      setLedgerClock(() => at);
      const fresh = await tx.purchaseOrderLine.findMany({ where: { poId: po.id } });
      const lastReceipt = r === p.receipts - 1 && p.status === "RECEIVED";
      const rlines = fresh.map((l, li) => {
        const open = num(l.qty) - num(l.receivedQty);
        const reject = grCount % 5 === 2 && li === 0 ? Math.max(1, Math.round(open * 0.05)) : 0;
        const accepted = lastReceipt ? open : Math.max(1, Math.floor(open * 0.55));
        return { poLineId: l.id, receivedQty: accepted + reject, rejectedQty: reject };
      }).filter((l) => l.receivedQty > 0);
      const gr = await receiveGoods(tx as any, A, { poId: po.id, deliveryNote: `DN-${2400 + grCount}`, lines: rlines });
      await tx.goodsReceipt.update({ where: { id: gr.id }, data: { receivedAt: at } });
      grCount++;
      // Incoming inspections: most pass, some fail (hold), a few stay pending for the demo
      const insps = await tx.qualityInspection.findMany({ where: { batchId: { in: gr.lines.map((l) => l.batchId) } } });
      for (const insp of insps) {
        if (grCount > 13) continue; // leave latest receipts pending inspection
        const fail = grCount % 6 === 3 && failedIncoming < 3;
        if (fail) failedIncoming++;
        await recordInspection(insp.id, fail, Q.user.id, at);
      }
    }
  }

  async function recordInspection(id: string, fail: boolean, inspectorId: string, at: Date) {
    const insp = await tx.qualityInspection.findUniqueOrThrow({ where: { id }, include: { batch: true } });
    const checks = CHECKLISTS[insp.type];
    await tx.qualityResult.createMany({ data: checks.map((c, i) => ({ inspectionId: id, ...c, measured: fail && i === 1 ? "Out of tolerance (+0.4 mm)" : "Conforms", passed: !(fail && i === 1) })) });
    await tx.qualityInspection.update({ where: { id }, data: { status: fail ? "FAILED" : "PASSED", defectClass: fail ? "MAJOR" : "NONE", defectsFound: fail ? 3 : 0, inspectorId, inspectedAt: at, notes: fail ? "Dimensional nonconformance on sample" : "Accepted" } });
    if (fail) {
      await tx.qualityHold.create({ data: { batchId: insp.batchId, inspectionId: id, reason: `${insp.type} inspection ${insp.number} failed (MAJOR)`, createdAt: at } });
      await tx.batch.update({ where: { id: insp.batchId }, data: { qualityStatus: "HOLD" } });
    } else await tx.batch.update({ where: { id: insp.batchId }, data: { qualityStatus: "RELEASED" } });
  }

  // ---- Work orders (8)
  const woPlan: [string, string, number, string, number, number][] = [
    // product, work center, qty, target status, start offset (days from today), priority
    ["FG-PUMP-05", "WC-ASSY-1", 20, "COMPLETED", -40, 2],
    ["FG-FAN-12", "WC-ASSY-2", 30, "COMPLETED", -25, 3],
    ["FG-VALVE-1IN", "WC-MACH", 50, "COMPLETED", -12, 2],
    ["FG-PUMP-10", "WC-ASSY-1", 15, "IN_PROGRESS", -2, 1],
    ["FG-CTRL-PANEL", "WC-ELEC", 8, "ON_HOLD", -1, 2],
    ["FG-FAN-16", "WC-ASSY-2", 20, "MATERIALS_RESERVED", 2, 3],
    ["FG-HEATER-2KW", "WC-ELEC", 12, "PLANNED", 5, 4],
    ["FG-PUMP-20", "WC-ASSY-1", 10, "DRAFT", 9, 3],
  ];
  const finalInspections: string[] = [];
  for (const [i, [sku, wcode, qty, target, off, prio]] of woPlan.entries()) {
    const start = new Date(Date.now() + off * DAY);
    setLedgerClock(() => start);
    const wo = await tx.workOrder.create({ data: { number: `WO-2026-${String(101 + i)}`, productId: item[sku].id, bomVersionId: bomVersion[sku], warehouseId: wh["WH-MAIN"], workCenterId: wc[wcode], qty, priority: prio, plannedStart: start, plannedEnd: new Date(start.getTime() + 3 * DAY), createdById: planner.id, createdAt: new Date(start.getTime() - 3 * DAY) } });
    await tx.workOrderEvent.create({ data: { workOrderId: wo.id, toStatus: "DRAFT", userId: planner.id, note: "Created", createdAt: new Date(start.getTime() - 3 * DAY) } });
    const path = ["PLANNED", "MATERIALS_RESERVED", "RELEASED", "IN_PROGRESS", "COMPLETED"];
    const stop = target === "ON_HOLD" ? "RELEASED" : target;
    if (target === "DRAFT") continue;
    for (const s of path) {
      await transitionWorkOrder(tx as any, PL, wo.id, s as any, s === "COMPLETED" ? { producedQty: qty - (i === 1 ? 2 : 1), scrapQty: i === 1 ? 2 : 1 } : {});
      if (s === stop) break;
    }
    if (target === "ON_HOLD") await transitionWorkOrder(tx as any, PL, wo.id, "ON_HOLD", { note: "Waiting for PLC firmware from vendor" });
    if (target === "IN_PROGRESS") await tx.workOrder.update({ where: { id: wo.id }, data: { producedQty: 6 } });
    if (target === "COMPLETED") {
      const insp = await tx.qualityInspection.findFirstOrThrow({ where: { type: "FINAL", batch: { workOrderId: wo.id } } });
      finalInspections.push(insp.id);
    }
  }
  setLedgerClock(null);
  // Final inspections: two pass, one fails → hold
  for (const [i, id] of finalInspections.entries()) await recordInspection(id, i === 2, Q.user.id, daysAgo(10 - i * 3));
  const producedReleased = await tx.batch.findMany({ where: { workOrderId: { not: null }, qualityStatus: "RELEASED" } });
  for (const b of producedReleased) fgBatches.push({ id: b.id, sku: FINISHED.find((f) => item[f.sku].id === b.itemId)!.sku, wh: wh["WH-MAIN"] });

  // ---- Customers, orders (10), dispatches (8)
  const cust: string[] = [];
  for (const c of CUSTOMERS) cust.push((await tx.customer.create({ data: c })).id);
  const orders: { id: string; batch: (typeof fgBatches)[number]; qty: number }[] = [];
  for (let i = 0; i < 10; i++) {
    const batch = fgBatches[i % fgBatches.length];
    const f = FINISHED.find((x) => x.sku === batch.sku)!;
    const qty = 5 + Math.round(rnd() * 10);
    const o = await tx.customerOrder.create({ data: { number: `SO-2026-${String(501 + i)}`, customerId: cust[i % cust.length], itemId: item[f.sku].id, qty, unitPrice: Math.round(f.standardCost * 1.35), dueDate: new Date(Date.now() + (i - 4) * 3 * DAY), createdAt: daysAgo(30 - i * 2) } });
    orders.push({ id: o.id, batch, qty });
  }
  const dispatchPlan = ["DELIVERED", "DELIVERED", "DELIVERED", "SHIPPED", "SHIPPED", "READY", "PLANNED_LATE", "DELAYED"];
  const { createShipment } = await import("../src/lib/adapters");
  for (const [i, st] of dispatchPlan.entries()) {
    const o = orders[i];
    const planned = st === "PLANNED_LATE" || st === "DELAYED" ? daysAgo(2 + i % 3) : st === "READY" ? new Date(Date.now() + DAY) : daysAgo(20 - i * 2);
    const d = await tx.dispatch.create({ data: { number: `DSP-2026-${String(801 + i)}`, customerOrderId: o.id, batchId: o.batch.id, warehouseId: o.batch.wh, qty: o.qty, plannedDate: planned, carrier: i % 2 ? "SANDBOX-FREIGHT" : "SANDBOX-EXPRESS", status: st === "PLANNED_LATE" ? "PLANNED" : st === "DELAYED" ? "DELAYED" : st === "READY" ? "READY" : "PLANNED" } });
    if (st === "DELIVERED" || st === "SHIPPED") {
      const shippedAt = new Date(planned.getTime() + (i === 4 ? 3 : 0) * DAY);
      setLedgerClock(() => shippedAt);
      const s = await createShipment({ dispatchId: d.id, carrier: d.carrier!, qty: o.qty, destination: "" });
      await postLedger(tx, { itemId: (await tx.batch.findUniqueOrThrow({ where: { id: o.batch.id } })).itemId, warehouseId: o.batch.wh, qty: -o.qty, type: "DISPATCH", refType: "Dispatch", refId: d.id, batchId: o.batch.id, userId: warehouse.id });
      setLedgerClock(null);
      await tx.dispatch.update({ where: { id: d.id }, data: { status: st, shippedAt, deliveredAt: st === "DELIVERED" ? new Date(shippedAt.getTime() + 2 * DAY) : null, trackingNumber: s.trackingNumber } });
      await tx.customerOrder.update({ where: { id: o.id }, data: { dispatchedQty: o.qty, status: "DISPATCHED" } });
    }
  }

  // ---- Requisitions
  for (const [i, sku] of ["RM-BEARING-6204", "RM-PCB-CTRL", "RM-SEAL-NBR"].entries()) await tx.purchaseRequisition.create({ data: { number: `PR-2026-${String(301 + i)}`, itemId: item[sku].id, qty: 200 + i * 50, neededBy: new Date(Date.now() + (10 + i * 5) * DAY), requestedById: planner.id } });

  // ---- Six incident scenarios (2 resolved, 1 investigating, 3 open)
  const keys = ["STOCK_MISMATCH", "FAILED_WORK_ORDER", "INCORRECT_BOM", "SUPPLIER_DELAY", "DUPLICATE_GOODS_RECEIPT", "PRODUCTION_QUEUE_BACKLOG"];
  for (const [i, k] of keys.entries()) {
    const inc = await prisma.$transaction((t) => simulate(t, A as any, k), { timeout: 30000 });
    await tx.incident.update({ where: { id: inc.id }, data: { detectedAt: daysAgo(12 - i * 2), assignedToId: [warehouse.id, planner.id, planner.id, procurement.id, warehouse.id, planner.id][i] } });
    if (i === 0 || i === 4) {
      await prisma.$transaction(async (t) => { await correctIncident(t, A as any, { ...inc, status: "OPEN" }); await verifyIncident(t, A as any, inc); }, { timeout: 30000 });
    } else if (i === 2) {
      await tx.incidentEvent.create({ data: { incidentId: inc.id, kind: "NOTE", message: "MRP gross requirement for RM-BOLT-M8 spiked 10x; comparing BOM revisions.", userId: planner.id } });
      await tx.incident.update({ where: { id: inc.id }, data: { status: "INVESTIGATING" } });
    }
  }

  // ---- Notifications & background jobs (computes supplier scores from real receipt history)
  await tx.notification.create({ data: { userId: finance.id, title: "3 purchase orders awaiting approval", body: "Review pending approvals in Procurement." } });
  registerHandlers();
  await tx.job.create({ data: { type: "LOW_STOCK_SCAN", payload: {}, dedupeKey: "seed-low-stock" } });
  for (const id of Object.values(sup)) await tx.job.create({ data: { type: "RECALC_SUPPLIER_SCORE", payload: { supplierId: id }, dedupeKey: `seed-score-${id}` } });
  while (await runOnce());
  // Suppliers without receipt history keep a baseline score from their onboarding audit.
  for (const s of SUPPLIERS) await tx.supplier.updateMany({ where: { code: s.code, performanceScore: 0 }, data: { performanceScore: s.baseline, qualityRating: s.baseline, deliveryReliability: s.baseline } });
  if (!opts.quiet) console.log(`Seed complete: ${await tx.purchaseOrder.count()} POs, ${grCount} receipts, ${await tx.workOrder.count()} WOs, ${await tx.stockLedger.count()} ledger rows, ${await tx.incident.count()} incidents.`);
}

if (/seed\.(ts|js)$/.test(process.argv[1] ?? "")) {
  main({ reset: process.argv.includes("--reset") })
    .then(() => prisma.$disconnect())
    .catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
}
