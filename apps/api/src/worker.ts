import "./config";
import { prisma } from "./lib/prisma";
import { logger } from "./lib/logger";
import { enqueue, startWorker, stopWorker } from "./lib/jobs";
import { registerHandlers } from "./jobs";

registerHandlers();
startWorker();
logger.info("SupplySphere worker started");

// Periodic low-stock scan; dedupe key per hour keeps it idempotent across restarts.
const tick = () => enqueue(prisma, "LOW_STOCK_SCAN", {}, `low-stock:${new Date().toISOString().slice(0, 13)}`).catch((e) => logger.warn({ err: e.message }, "enqueue failed"));
void tick();
const interval = setInterval(tick, 15 * 60_000);

function shutdown() {
  clearInterval(interval);
  stopWorker();
  void prisma.$disconnect().finally(() => process.exit(0));
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
