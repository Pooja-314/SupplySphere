import type { Request } from "express";
import type { Tx } from "./prisma";
import { prisma } from "./prisma";

const plain = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v ?? null)));

export function audit(
  db: Tx | typeof prisma,
  req: Pick<Request, "user" | "requestId"> | null,
  action: string,
  entity: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
) {
  return db.auditLog.create({
    data: { userId: req?.user?.id, requestId: req?.requestId, action, entity, entityId, before: plain(before), after: plain(after) },
  });
}

export function notify(db: Tx | typeof prisma, userIds: string[], title: string, body: string) {
  if (!userIds.length) return Promise.resolve({ count: 0 });
  return db.notification.createMany({ data: userIds.map((userId) => ({ userId, title, body })) });
}
