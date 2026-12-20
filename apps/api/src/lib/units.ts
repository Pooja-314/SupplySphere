import type { Tx } from "./prisma";
import { prisma } from "./prisma";
import { badRequest } from "./http";

export type ConversionTable = { fromCode: string; toCode: string; factor: number }[];

/** Pure conversion: direct, inverse, or identity. Throws if no path is defined. */
export function convertWith(table: ConversionTable, qty: number, from: string, to: string): number {
  if (from === to) return qty;
  const d = table.find((c) => c.fromCode === from && c.toCode === to);
  if (d) return qty * d.factor;
  const inv = table.find((c) => c.fromCode === to && c.toCode === from);
  if (inv) return qty / inv.factor;
  throw badRequest(`No unit conversion from ${from} to ${to}`);
}

export async function loadConversions(db: Tx | typeof prisma = prisma): Promise<ConversionTable> {
  return (await db.unitConversion.findMany()).map((c) => ({ fromCode: c.fromCode, toCode: c.toCode, factor: Number(c.factor) }));
}
