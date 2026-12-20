import { prisma, Tx } from "./prisma";
import { logger } from "./logger";

/**
 * PostgreSQL-backed job queue (works on Render free tier without Redis).
 * Claim uses FOR UPDATE SKIP LOCKED so multiple workers never take the same job.
 * Handlers must be idempotent: a job can run again after a crash mid-flight.
 */
export type Handler = (payload: any) => Promise<void>;
const handlers = new Map<string, Handler>();
export const registerJob = (type: string, h: Handler) => handlers.set(type, h);

export async function enqueue(db: Tx | typeof prisma, type: string, payload: object, dedupeKey?: string, delayMs = 0) {
  if (dedupeKey) {
    const existing = await db.job.findUnique({ where: { dedupeKey } });
    if (existing) return existing;
  }
  return db.job.create({ data: { type, payload, dedupeKey, runAt: new Date(Date.now() + delayMs) } });
}

export async function runOnce(): Promise<boolean> {
  // Recover jobs stuck RUNNING (worker died) for > 5 minutes.
  await prisma.$executeRaw`UPDATE "Job" SET status = 'QUEUED', "lockedAt" = NULL WHERE status = 'RUNNING' AND "lockedAt" < now() - interval '5 minutes'`;
  const [job] = await prisma.$queryRaw<{ id: string; type: string; payload: any; attempts: number; maxAttempts: number }[]>`
    UPDATE "Job" SET status = 'RUNNING', "lockedAt" = now(), attempts = attempts + 1
    WHERE id = (SELECT id FROM "Job" WHERE status = 'QUEUED' AND "runAt" <= now() ORDER BY "runAt" FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING id, type, payload, attempts, "maxAttempts"`;
  if (!job) return false;
  const h = handlers.get(job.type);
  try {
    if (!h) throw new Error(`No handler for job type ${job.type}`);
    await h(job.payload);
    await prisma.job.update({ where: { id: job.id }, data: { status: "DONE", lockedAt: null, lastError: null } });
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    const failed = job.attempts >= job.maxAttempts;
    const backoff = Math.min(60_000, 1000 * 2 ** job.attempts);
    await prisma.job.update({
      where: { id: job.id },
      data: { status: failed ? "FAILED" : "QUEUED", lockedAt: null, lastError: msg, runAt: new Date(Date.now() + backoff) },
    });
    logger.warn({ jobId: job.id, type: job.type, attempts: job.attempts, failed, err: msg }, "job failed");
  }
  return true;
}

let timer: NodeJS.Timeout | undefined;
let stopping = false;
export function startWorker(intervalMs = 2000) {
  stopping = false;
  const loop = async () => {
    try {
      while (!stopping && (await runOnce()));
    } catch (e) {
      logger.error({ err: (e as Error).message }, "worker loop error");
    }
    if (!stopping) timer = setTimeout(loop, intervalMs);
  };
  void loop();
}
export function stopWorker() {
  stopping = true;
  if (timer) clearTimeout(timer);
}
