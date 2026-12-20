import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().default(7),
  JWT_ACCESS_TTL: z.string().default("15m"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  REDIS_URL: z.string().optional(),
  SUPPLIER_WEBHOOK_SECRET: z.string().min(8).default("dev-webhook-secret"),
  RUN_WORKER_INLINE: z.enum(["true", "false"]).default("false"),
  RATE_LIMIT_MAX: z.coerce.number().default(300),
  LOG_LEVEL: z.string().default("info"),
  DB_SSL: z.enum(["true", "false"]).default("false"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Fail fast at boot; print only variable names, never values.
  console.error("Invalid environment:", Object.keys(parsed.error.flatten().fieldErrors).join(", "));
  process.exit(1);
}
export const config = parsed.data;
export const isProd = config.NODE_ENV === "production";
