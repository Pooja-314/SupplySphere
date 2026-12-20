import { describe, expect, it } from "vitest";
import { api, app, as, prisma } from "./helpers";
import { ROUTES, openapi } from "../src/openapi";

/** Walk Express' router stack and list every registered "METHOD /path". */
function routes(stack: any[], prefix = ""): string[] {
  const out: string[] = [];
  for (const l of stack) {
    if (l.route) {
      for (const m of Object.keys(l.route.methods)) {
        const paths = Array.isArray(l.route.path) ? l.route.path : [l.route.path];
        for (const p of paths) {
          // expand :param(a|b) alternations into literal paths
          const alt = p.match(/:(\w+)\(([^)]+)\)/);
          const variants = alt ? alt[2].split("|").map((v: string) => p.replace(alt[0], v)) : [p];
          for (const v of variants) out.push(`${m.toUpperCase()} ${(prefix + v).replace(/\/$/, "").replace(/:(\w+)/g, "{$1}") || "/"}`);
        }
      }
    } else if (l.name === "router" && l.handle?.stack) {
      const src: string = l.regexp?.source ?? "";
      const seg = src.replace("^\\/", "/").replace("\\/?(?=\\/|$)", "").replace(/\\\//g, "/").replace(/\?\(\?=.*$/, "").replace(/^\^/, "");
      out.push(...routes(l.handle.stack, prefix + (seg === "/" ? "" : seg)));
    }
  }
  return out;
}

describe("OpenAPI contract", () => {
  it("documents exactly the routes registered under /api/v1", () => {
    const registered = new Set(routes((app as any)._router.stack).filter((r) => r.includes(" /api/v1/")).map((r) => r.replace(" /api/v1", " ")).filter((r) => !r.endsWith("/openapi.json")));
    const documented = new Set(ROUTES.map(([m, p]) => `${m.toUpperCase()} ${p}`));
    expect([...registered].filter((r) => !documented.has(r))).toEqual([]);
    expect([...documented].filter((r) => !registered.has(r))).toEqual([]);
  });
  it("serves the spec and Swagger UI", async () => {
    const spec = await api().get("/api/v1/openapi.json");
    expect(spec.body.openapi).toBe("3.0.3");
    expect(Object.keys(spec.body.paths).length).toBe(Object.keys(openapi.paths).length);
    expect((await api().get("/api/docs/")).status).toBe(200);
  });
  it("unknown routes return the standard error envelope", async () => {
    const r = await api().get("/api/v1/nope").set(await as("admin"));
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("ROUTE_NOT_FOUND");
    expect(r.headers["x-request-id"]).toBeTruthy();
  });
});

describe("executive dashboard", () => {
  it("returns KPIs computed from records (inventory value matches ledger-backed balances)", async () => {
    const r = await api().get("/api/v1/dashboard/summary").set(await as("finance"));
    expect(r.status).toBe(200);
    const d = r.body.data;
    const [{ v }] = await prisma.$queryRaw<{ v: number }[]>`SELECT SUM(b."onHand" * i."standardCost")::float AS v FROM "StockBalance" b JOIN "Item" i ON i.id = b."itemId" JOIN "Warehouse" w ON w.id = b."warehouseId" WHERE NOT w."isSandbox"`;
    expect(d.inventory.value).toBeCloseTo(v, 2);
    expect(d.suppliers).toHaveLength(12);
    expect(d.production.workOrdersByStatus.length).toBeGreaterThan(3);
    expect(d.quality.rejectionRatePct).toBeGreaterThan(0);
    expect(d.procurement.totalSpend).toBeGreaterThan(0);
  });
  it("is denied to supplier users", async () => {
    expect((await api().get("/api/v1/dashboard/summary").set(await as("supplier"))).status).toBe(403);
  });
});

describe("users & audit", () => {
  it("admin manages users; changes are audited; self-demotion blocked", async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { email: "warehouse@supplysphere.demo" } });
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@supplysphere.demo" } });
    const r = await api().patch(`/api/v1/users/${u.id}`).set(await as("admin")).send({ approvalLimit: 1000 });
    expect(r.status).toBe(200);
    expect(r.body.data.passwordHash).toBeUndefined();
    expect((await api().patch(`/api/v1/users/${admin.id}`).set(await as("admin")).send({ active: false })).status).toBe(400);
    const logs = await api().get(`/api/v1/audit-logs?entity=User&entityId=${u.id}`).set(await as("finance"));
    expect(logs.body.data[0].action).toBe("USER_UPDATED");
  });
});
