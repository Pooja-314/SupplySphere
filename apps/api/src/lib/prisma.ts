import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "../generated/prisma/client";
import { config } from "../config";

const adapter = new PrismaPg({
  connectionString: config.DATABASE_URL,
  // Neon free tier: keep the pool small; Neon's pooler handles fan-in.
  max: config.NODE_ENV === "production" ? 5 : 10,
  ssl: config.DB_SSL === "true" ? { rejectUnauthorized: true } : undefined,
});

export const prisma = new PrismaClient({ adapter });
// JSON-safe Decimal and BigInt everywhere (API responses, audit snapshots).
(Prisma.Decimal.prototype as any).toJSON = function () { return Number(this.toString()); };
(BigInt.prototype as any).toJSON = function () { return this.toString(); };

export type Tx = Prisma.TransactionClient;
export { Prisma };

/** Serializable-safe number conversion for Decimal/BigInt values. */
export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
export const round3 = (n: number) => Math.round(n * 1000) / 1000;
