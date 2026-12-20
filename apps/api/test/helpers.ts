import request from "supertest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";

export const app = createApp();
export const api = () => request(app);
export { prisma };

const tokens: Record<string, string> = {};
export const ROLES = ["admin", "procurement", "supplier", "supplier2", "warehouse", "planner", "quality", "finance"] as const;
export async function token(who: (typeof ROLES)[number]) {
  if (tokens[who]) return tokens[who];
  const r = await api().post("/api/v1/auth/login").send({ email: `${who}@supplysphere.demo`, password: "Demo@12345" });
  if (r.status !== 200) throw new Error(`login ${who} failed: ${r.status}`);
  return (tokens[who] = r.body.data.accessToken);
}
export const as = async (who: (typeof ROLES)[number]) => ({ Authorization: `Bearer ${await token(who)}` });

export const ids = {
  wh: async (code: string) => (await prisma.warehouse.findUniqueOrThrow({ where: { code } })).id,
  item: async (sku: string) => (await prisma.item.findUniqueOrThrow({ where: { sku } })).id,
  supplier: async (code: string) => (await prisma.supplier.findUniqueOrThrow({ where: { code } })).id,
  wc: async (code: string) => (await prisma.workCenter.findUniqueOrThrow({ where: { code } })).id,
};

let n = 0;
/** Fresh raw item with a known balance in a warehouse — isolates stock-sensitive tests from seed data. */
export async function freshItem(warehouseCode: string, qty: number) {
  const { postLedger } = await import("../src/lib/inventory");
  const item = await prisma.item.create({ data: { sku: `T-${Date.now().toString(36).toUpperCase()}-${n++}`, name: "Test item", type: "RAW", unitCode: "PCS", standardCost: 10 } });
  const warehouseId = await ids.wh(warehouseCode);
  if (qty) await prisma.$transaction((tx) => postLedger(tx, { itemId: item.id, warehouseId, qty, type: "OPENING", refType: "Test", refId: "t" }));
  return { itemId: item.id, warehouseId };
}
