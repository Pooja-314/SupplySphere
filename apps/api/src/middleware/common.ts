import type { ErrorRequestHandler, NextFunction, Request, Response } from "express";
import crypto from "node:crypto";
import { AppError } from "../lib/http";
import { prisma, Prisma } from "../lib/prisma";
import { logger } from "../lib/logger";

export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header("X-Request-Id");
  req.requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  next();
}

/**
 * Generic idempotency for authenticated POSTs: a repeated Idempotency-Key from the same user on the
 * same route replays the stored response instead of executing the operation again.
 */
export async function idempotency(req: Request, res: Response, next: NextFunction) {
  const key = req.header("Idempotency-Key");
  if (req.method !== "POST" || !key || !req.user) return next();
  if (!/^[\w-]{8,100}$/.test(key)) return next(new AppError(400, "BAD_IDEMPOTENCY_KEY", "Idempotency-Key must be 8-100 chars [A-Za-z0-9_-]"));
  const scoped = `${req.user.id}:${key}`;
  const route = `${req.method} ${req.baseUrl}${req.path}`;
  const hit = await prisma.idempotencyRecord.findUnique({ where: { key: scoped } }).catch(() => null);
  if (hit) {
    if (hit.route !== route) return next(new AppError(422, "IDEMPOTENCY_KEY_REUSED", "Idempotency-Key was used for a different request"));
    res.setHeader("Idempotent-Replay", "true");
    return res.status(hit.statusCode).json(hit.body);
  }
  const json = res.json.bind(res);
  res.json = (body: any) => {
    if (res.statusCode < 500) {
      prisma.idempotencyRecord.create({ data: { key: scoped, userId: req.user!.id, route, statusCode: res.statusCode, body: JSON.parse(JSON.stringify(body)) } }).catch(() => undefined);
    }
    return json(body);
  };
  next();
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let e: AppError;
  if (err instanceof AppError) e = err;
  else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") e = new AppError(409, "DUPLICATE", "A record with these unique values already exists", { target: err.meta?.target });
  else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") e = new AppError(404, "NOT_FOUND", "Record not found");
  else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") e = new AppError(422, "INVALID_REFERENCE", "A referenced record does not exist");
  else if (err?.type === "entity.parse.failed") e = new AppError(400, "INVALID_JSON", "Malformed JSON body");
  else if (err?.type === "entity.too.large") e = new AppError(413, "PAYLOAD_TOO_LARGE", "Request body too large");
  else if (/check constraint|violates check/i.test(String(err?.message))) e = new AppError(409, "CONSTRAINT_VIOLATION", "Operation violates a data integrity rule");
  else if (/immutable/i.test(String(err?.message))) e = new AppError(409, "LEDGER_IMMUTABLE", "Stock ledger entries cannot be modified");
  else e = new AppError(500, "INTERNAL_ERROR", "An unexpected error occurred");
  if (e.status >= 500) logger.error({ requestId: req.requestId, err: { message: err?.message, stack: err?.stack } }, "unhandled error");
  // Never leak stack traces or internals to clients.
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details, requestId: req.requestId } });
};
