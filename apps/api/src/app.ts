import express from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import pinoHttp from "pino-http";
import swaggerUi from "swagger-ui-express";
import { config } from "./config";
import { prisma } from "./lib/prisma";
import { logger } from "./lib/logger";
import { cacheStatus } from "./lib/cache";
import { errorHandler, idempotency, requestId } from "./middleware/common";
import { authenticate } from "./middleware/auth";
import { openapi } from "./openapi";
import { router as auth } from "./modules/auth";
import { router as users } from "./modules/users";
import { router as suppliers } from "./modules/suppliers";
import { router as procurement } from "./modules/procurement";
import { router as inventory } from "./modules/inventory";
import { router as bom } from "./modules/bom";
import { router as workorders } from "./modules/workorders";
import { router as quality } from "./modules/quality";
import { router as dispatch } from "./modules/dispatch";
import { router as integrations, sandboxRouter, webhookRouter } from "./modules/integrations";
import { router as incidents } from "./modules/incidents";
import { router as ops } from "./modules/ops";
import { AppError } from "./lib/http";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(requestId);
  app.use(pinoHttp({ logger, genReqId: (req) => (req as any).requestId, customProps: (req) => ({ requestId: (req as any).requestId }), autoLogging: { ignore: (req) => req.url?.startsWith("/health") ?? false } }));
  app.use(helmet());
  const origins = config.CORS_ORIGINS.split(",").map((s) => s.trim());
  app.use(cors({ origin: (o, cb) => cb(null, !o || origins.includes(o) || origins.includes("*")), credentials: false, exposedHeaders: ["X-Request-Id", "Idempotent-Replay"] }));
  app.use(express.json({ limit: "1mb", verify: (req, _res, buf) => { (req as any).rawBody = buf.toString("utf8"); } }));

  app.get("/health", (_req, res) => res.json({ status: "ok", uptime: process.uptime() }));
  app.get("/ready", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ready", database: "up", cache: cacheStatus() });
    } catch {
      res.status(503).json({ status: "not_ready", database: "down" });
    }
  });
  app.get("/api/v1/openapi.json", (_req, res) => res.json(openapi));
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openapi as any));

  const v1 = express.Router();
  v1.use(rateLimit({ windowMs: 60_000, limit: config.RATE_LIMIT_MAX, standardHeaders: "draft-7", legacyHeaders: false, message: { error: { code: "RATE_LIMITED", message: "Too many requests" } } }));
  v1.use("/auth", auth);
  v1.use("/integrations/webhooks", webhookRouter);
  const protectedRoutes = express.Router();
  protectedRoutes.use(authenticate, idempotency);
  protectedRoutes.use("/users", users);
  protectedRoutes.use("/suppliers", suppliers);
  protectedRoutes.use("/procurement", procurement);
  protectedRoutes.use("/inventory", inventory);
  protectedRoutes.use("/boms", bom);
  protectedRoutes.use("/production", workorders);
  protectedRoutes.use("/quality", quality);
  protectedRoutes.use("/sales", dispatch);
  protectedRoutes.use("/integrations", integrations);
  protectedRoutes.use("/incidents", incidents);
  protectedRoutes.use("/", ops);
  v1.use(protectedRoutes);
  app.use("/api/v1", v1);
  app.use("/sandbox", sandboxRouter);

  app.use((req, _res, next) => next(new AppError(404, "ROUTE_NOT_FOUND", `No route ${req.method} ${req.path}`)));
  app.use(errorHandler);
  return app;
}
