import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z, ZodTypeAny } from "zod";

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}
export const notFound = (what: string) => new AppError(404, "NOT_FOUND", `${what} not found`);
export const conflict = (code: string, msg: string, details?: unknown) => new AppError(409, code, msg, details);
export const forbidden = (msg = "You do not have permission for this action") => new AppError(403, "FORBIDDEN", msg);
export const badRequest = (msg: string, details?: unknown) => new AppError(400, "BAD_REQUEST", msg, details);

export const ah =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) =>
    fn(req, res, next).catch(next);

export function parse<T extends ZodTypeAny>(s: T, v: unknown): z.infer<T> {
  const r = s.safeParse(v);
  if (!r.success) throw new AppError(422, "VALIDATION_ERROR", "Request validation failed", r.error.flatten());
  return r.data;
}

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  sort: z.string().regex(/^[a-zA-Z]+$/).optional(),
  order: z.enum(["asc", "desc"]).default("desc"),
  status: z.string().max(200).optional(),
});
export type PageQuery = z.infer<typeof pageQuery>;

export function pageArgs(p: PageQuery, allowedSort: string[], defaultSort = "createdAt") {
  const field = p.sort && allowedSort.includes(p.sort) ? p.sort : defaultSort;
  return { skip: (p.page - 1) * p.pageSize, take: p.pageSize, orderBy: { [field]: p.order } };
}
export const paged = (res: Response, data: unknown[], total: number, p: PageQuery) =>
  res.json({ data, meta: { page: p.page, pageSize: p.pageSize, total, totalPages: Math.ceil(total / p.pageSize) } });

export const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ data });

export const code = (prefix: string) =>
  `${prefix}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
