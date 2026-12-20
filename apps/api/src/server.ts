import { config } from "./config";
import { createApp } from "./app";
import { prisma } from "./lib/prisma";
import { logger } from "./lib/logger";
import { closeCache } from "./lib/cache";
import { startWorker, stopWorker } from "./lib/jobs";
import { registerHandlers } from "./jobs";

const server = createApp().listen(config.PORT, () => logger.info({ port: config.PORT }, "SupplySphere API listening"));

// Render free tier has no background workers: run the PG queue in-process when asked.
if (config.RUN_WORKER_INLINE === "true") {
  registerHandlers();
  startWorker();
}

function shutdown(signal: string) {
  logger.info({ signal }, "shutting down");
  stopWorker();
  server.close(async () => {
    await prisma.$disconnect();
    await closeCache();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
