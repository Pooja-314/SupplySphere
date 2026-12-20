import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { config } from "../config";
import { prisma } from "../lib/prisma";
import { AppError, ah, ok, parse } from "../lib/http";
import { authenticate } from "../middleware/auth";
import { permissionsFor } from "../lib/permissions";
import { audit } from "../lib/audit";

export const router = Router();
const DUMMY_HASH = bcrypt.hashSync(crypto.randomUUID(), 10);
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: config.NODE_ENV === "test" ? 1000 : 20, standardHeaders: "draft-7", legacyHeaders: false });

async function issue(userId: string, familyId: string = crypto.randomUUID()) {
  const refreshToken = crypto.randomBytes(48).toString("base64url");
  const rt = await prisma.refreshToken.create({
    data: { userId, familyId, tokenHash: sha(refreshToken), expiresAt: new Date(Date.now() + config.JWT_REFRESH_TTL_DAYS * 864e5) },
  });
  const accessToken = jwt.sign({ sub: userId }, config.JWT_ACCESS_SECRET, { algorithm: "HS256", expiresIn: config.JWT_ACCESS_TTL as any });
  return { accessToken, refreshToken, refreshTokenId: rt.id };
}

const publicUser = (u: { id: string; email: string; name: string; role: any; supplierId: string | null }) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, supplierId: u.supplierId, permissions: permissionsFor(u.role),
});

router.post("/login", loginLimiter, ah(async (req, res) => {
  const b = parse(z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }), req.body);
  const u = await prisma.user.findUnique({ where: { email: b.email.toLowerCase() } });
  // Same error and similar timing for unknown user vs bad password.
  const okPw = await bcrypt.compare(b.password, u?.passwordHash ?? DUMMY_HASH);
  if (!u || !okPw || !u.active) throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  const t = await issue(u.id);
  await audit(prisma, { user: { id: u.id } as any, requestId: req.requestId }, "LOGIN", "User", u.id);
  ok(res, { accessToken: t.accessToken, refreshToken: t.refreshToken, user: publicUser(u) });
}));

/** Rotation: each refresh token is single-use. Reuse of a rotated token revokes the whole family. */
router.post("/refresh", ah(async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(20).max(200) }), req.body);
  const rt = await prisma.refreshToken.findUnique({ where: { tokenHash: sha(refreshToken) }, include: { user: true } });
  if (!rt) throw new AppError(401, "INVALID_REFRESH", "Refresh token invalid");
  if (rt.revokedAt) {
    await prisma.refreshToken.updateMany({ where: { familyId: rt.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    throw new AppError(401, "REFRESH_REUSED", "Refresh token reuse detected; session revoked");
  }
  if (rt.expiresAt < new Date() || !rt.user.active) throw new AppError(401, "INVALID_REFRESH", "Refresh token expired");
  const t = await issue(rt.userId, rt.familyId);
  // Conditional update guards against two concurrent refreshes both succeeding.
  const r = await prisma.refreshToken.updateMany({ where: { id: rt.id, revokedAt: null }, data: { revokedAt: new Date(), replacedBy: t.refreshTokenId } });
  if (r.count === 0) {
    await prisma.refreshToken.updateMany({ where: { familyId: rt.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    throw new AppError(401, "REFRESH_REUSED", "Refresh token reuse detected; session revoked");
  }
  ok(res, { accessToken: t.accessToken, refreshToken: t.refreshToken, user: publicUser(rt.user) });
}));

router.post("/logout", ah(async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(20).max(200) }), req.body);
  const rt = await prisma.refreshToken.findUnique({ where: { tokenHash: sha(refreshToken) } });
  if (rt) await prisma.refreshToken.updateMany({ where: { familyId: rt.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  ok(res, { loggedOut: true });
}));

router.get("/me", authenticate, ah(async (req, res) => {
  ok(res, { ...publicUser(req.user!), warehouseIds: req.user!.warehouseIds, approvalLimit: req.user!.approvalLimit });
}));
