import { describe, expect, it } from "vitest";
import { api, as } from "./helpers";

describe("authentication", () => {
  it("logs in with valid credentials and returns permissions", async () => {
    const r = await api().post("/api/v1/auth/login").send({ email: "planner@supplysphere.demo", password: "Demo@12345" });
    expect(r.status).toBe(200);
    expect(r.body.data.user.role).toBe("PRODUCTION_PLANNER");
    expect(r.body.data.user.permissions).toContain("wo:execute");
    expect(r.body.data.user.passwordHash).toBeUndefined();
  });

  it("rejects bad password with a generic error", async () => {
    const r = await api().post("/api/v1/auth/login").send({ email: "planner@supplysphere.demo", password: "wrong" });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("INVALID_CREDENTIALS");
  });

  it("validates input (422) and rejects malformed JSON (400)", async () => {
    expect((await api().post("/api/v1/auth/login").send({ email: "nope" })).status).toBe(422);
    const bad = await api().post("/api/v1/auth/login").set("Content-Type", "application/json").send("{bad");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("INVALID_JSON");
  });

  it("returns 401 without/with invalid token", async () => {
    expect((await api().get("/api/v1/inventory/items")).status).toBe(401);
    expect((await api().get("/api/v1/inventory/items").set("Authorization", "Bearer abc")).status).toBe(401);
  });

  it("rotates refresh tokens and revokes the family on reuse", async () => {
    const login = await api().post("/api/v1/auth/login").send({ email: "quality@supplysphere.demo", password: "Demo@12345" });
    const first = login.body.data.refreshToken;
    const r1 = await api().post("/api/v1/auth/refresh").send({ refreshToken: first });
    expect(r1.status).toBe(200);
    const second = r1.body.data.refreshToken;
    expect(second).not.toBe(first);
    const reuse = await api().post("/api/v1/auth/refresh").send({ refreshToken: first });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe("REFRESH_REUSED");
    // the whole family, including the newer token, is now revoked
    expect((await api().post("/api/v1/auth/refresh").send({ refreshToken: second })).status).toBe(401);
  });

  it("logout revokes the refresh token", async () => {
    const login = await api().post("/api/v1/auth/login").send({ email: "finance@supplysphere.demo", password: "Demo@12345" });
    await api().post("/api/v1/auth/logout").send({ refreshToken: login.body.data.refreshToken }).expect(200);
    expect((await api().post("/api/v1/auth/refresh").send({ refreshToken: login.body.data.refreshToken })).status).toBe(401);
  });

  it("returns 403 for missing permission and never leaks internals", async () => {
    const r = await api().get("/api/v1/users").set(await as("warehouse"));
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).not.toMatch(/stack|prisma/i);
    expect(r.body.error.requestId).toBeTruthy();
  });

  it("health and readiness endpoints", async () => {
    expect((await api().get("/health")).body.status).toBe("ok");
    const ready = await api().get("/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.database).toBe("up");
  });
});
