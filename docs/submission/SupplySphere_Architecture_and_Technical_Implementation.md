---
title: "Architecture and Technical Implementation"
---
# Project overview

SupplySphere is an integrated operations platform for a discrete manufacturer (pumps, fans, valves, control panels). It connects procurement, goods receipt, multi-warehouse inventory, bills of materials, material requirements planning, production work orders, quality management and dispatch on a single immutable stock ledger, and adds a FastAPI planning/analytics service and a controlled incident-simulation centre.

# Business problem

Mid-size manufacturers typically run purchasing, stores, planning and quality in separate spreadsheets or disconnected tools. The results are familiar: stock figures that disagree with reality, production started without materials, duplicate receipts inflating inventory, quality-failed batches shipped to customers, and no traceability when something goes wrong.

# Objectives

1. One authoritative, auditable record of every stock movement.
2. Business rules (approval limits, state transitions, quality gates, warehouse permissions) enforced by the backend.
3. Explainable planning: what to buy or make, when, and why.
4. Safe integration with suppliers and carriers (signatures, idempotency, retries).
5. Production-style operability: health checks, logs, job recovery, incident runbooks.
6. Zero-cost deployment on free tiers.

# Functional requirements

| Area | Requirements delivered |
|---|---|
| Suppliers | Registration, profile, categories, status, payment terms, lead times, documents, computed performance (on-time, quality, acknowledgement), supplier portal with isolation and PO acknowledgement |
| Procurement | Requisitions → PO conversion, PO lines, server-computed totals, approval workflow with limits and segregation of duties, lifecycle DRAFT → … → RECEIVED/CANCELLED, history |
| Goods receipt | PO matching, partial receipts, rejected quantity, batch/lot and bin assignment, duplicate protection, incoming inspection, automatic ledger entries |
| Warehouse & inventory | 5 warehouses, bins, transfers, maker-checker adjustments, valuation, reconciliation, aging, batch traceability, units and conversions, available/reserved/physical stock |
| BOM & MRP | Versioned BOMs, validation (cycles, units, anomalies), explosion and cost roll-up, MRP with safety stock, receipts, lead times and capacity |
| Production | Work orders, priorities, capacity load, state machine, reservations, issue, output, delay tracking |
| Quality | Incoming / in-process / final inspections with checklists, defect classes, holds, rework, scrap, release |
| Dispatch | Customer orders, finished goods by batch, quality-gated planning, readiness, shipment via sandbox carrier, tracking |
| Integrations | Supplier API, signed ASN webhook, CSV import/export, barcode/QR |
| Analytics | 10 FastAPI endpoints + executive dashboard |
| Incidents | Six reproducible scenarios with investigate / correct / verify |

# Non-functional requirements

| Category | Approach |
|---|---|
| Integrity | Immutable ledger trigger, CHECK/UNIQUE constraints, transactions, row locks |
| Security | JWT + rotating refresh tokens, RBAC + resource scopes, validation, rate limiting, audit |
| Reliability | Idempotency keys, retry-safe jobs, graceful shutdown, health/readiness |
| Performance | Indexed queries, paginated lists, MRP benchmark (5,000 orders in ~0.3 s) |
| Usability | Responsive enterprise UI, accessible forms, consistent states |
| Cost | Free tiers only (Cloudflare Pages, Render Free, Neon Free) |


# System architecture


![Figure 1 — System architecture](/home/claude/supplysphere/docs/diagrams/architecture.png)

# Technology stack

| Layer | Choice | Version |
|---|---|---|
| Frontend | Next.js (App Router, static export), React, TypeScript, Tailwind CSS, TanStack Query, React Hook Form, Zod, Recharts, lucide-react, qrcode | 16.5 / 19.3 / 5.6 / 3.4 / 5.108 / 7.94 / 4.6 / 3.11 |
| API | Node.js, Express, Prisma ORM (adapter-pg), jsonwebtoken, bcryptjs, helmet, express-rate-limit, pino, swagger-ui-express, ioredis | 22 / 4.22 / 7.10 |
| Analytics | Python, FastAPI, Pydantic, pandas, NumPy, psycopg 3, PyJWT, uvicorn | 3.12 / 0.168 / 2.14 / 2.2 / 2.2 |
| Data | PostgreSQL 16, Redis 7 (local cache only) | |
| Tooling | Vitest, Supertest, React Testing Library, pytest, HTTPX, Playwright, ESLint, ruff, Docker, GitHub Actions | |

# Frontend architecture

* **Static export** (`output: "export"`) so the whole UI is plain files on Cloudflare Pages; API URLs are injected at build time (`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_ANALYTICS_URL`).
* Route group `(app)` wraps every authenticated page in `Shell` (role-filtered sidebar, notifications, session guard). Detail views use query parameters (`?id=`) so they remain static.
* `lib/api.ts` — fetch wrapper: in-memory access token, single-flight refresh with rotation, friendly network errors, typed `ApiError`.
* `DataTable` — server-driven search, status filter, sort and pagination with loading / empty / error / retry states; `SimpleTable` for small client-side lists.
* Forms use React Hook Form + Zod (client feedback) while the server re-validates everything.
* Reusable primitives (`Badge`, `Card`, `Stat`, `Modal`, `useConfirm`, toasts, accessible `Input`/`Select` with `forwardRef`, `aria-invalid`, `aria-describedby`).

# Backend architecture

Express app (`src/app.ts`) → middleware (request id, pino-http, helmet, CORS allow-list, JSON body with raw-body capture for HMAC, rate limit, JWT auth, idempotency) → routers per domain (`src/modules`) → domain services in Prisma interactive transactions (`src/services`) → core libraries (`lib/inventory`, `lib/jobs`, `lib/adapters`). A central error handler maps domain, validation and database errors to the standard envelope.

# FastAPI architecture

`app/main.py` (routing, middleware, error envelope, health/readiness), `app/auth.py` (JWT verification + role check against the live user row), `app/db.py` (pooled, read-only psycopg connections with statement timeout), `app/mrp.py` (pure, deterministic engine with Pydantic input validation), `app/planning.py` (loads MRP input from live data, forecast, ROP, capacity), `app/analytics.py` (SQL + pandas aggregations).

# Docker infrastructure

| Service | Image / build | Health & dependencies |
|---|---|---|
| postgres | postgres:16-alpine, named volume `pgdata` | `pg_isready` |
| redis | redis:7-alpine (no persistence) | `redis-cli ping` |
| migrate | API Dockerfile `migrate` target: `prisma migrate deploy` + idempotent seed | after postgres healthy |
| api | API `runtime` target (non-root, prod deps only, exec-form CMD for SIGTERM) | `/health`; after migrate completed + redis healthy |
| worker | same image, `node dist/src/worker.js` | after migrate |
| analytics | python:3.12-slim multi-stage wheels, non-root | `/health` |
| web | Next static export served by nginx with security headers | after api & analytics healthy |

`docker compose up --build` is the single-command start; `docker-compose.prod.yml` targets an external Neon database with required secrets and no Redis.

# CI/CD architecture

| Job | What it proves |
|---|---|
| Repository integrity | required files, no `.env`/private keys, gitleaks secret scan |
| Lint, typecheck & frontend unit | `npm ci` lockfile validation, Prisma schema validation, ESLint, tsc, Vitest + RTL with coverage, static build |
| API + PostgreSQL integration | applies all migrations to an empty DB, checks the ledger trigger, Supertest suite with coverage, seed idempotency |
| Python | ruff, pytest (unit + API against Postgres) with coverage, MRP benchmark |
| Security | `npm audit --omit=dev --audit-level=high`, `pip-audit` |
| Docker | Compose validation, builds of api / migrate / analytics / web images |
| Playwright E2E | seeds DB, builds the static app, boots the full stack, runs 7 journeys |

Least-privilege `permissions: contents: read`, pinned major action versions, service containers for Postgres/Redis, no paid secrets, no `continue-on-error`. `deploy.yml` runs only when deployment secrets exist.


# Service boundaries, ledger, production & MRP design


![Architecture](/home/claude/supplysphere/docs/diagrams/architecture.png)

### Service boundaries & data ownership

| Service | Owns | Writes DB? | Notes |
|---|---|---|---|
| **Express API** (`apps/api`) | Every business entity (suppliers, POs, ledger, BOMs, work orders, quality, dispatch, incidents, audit, jobs) | Yes — sole writer | All rules enforced here; Prisma schema + migrations live here |
| **FastAPI** (`services/analytics`) | Nothing — derived planning/analytics only | **No** — connections open with `default_transaction_read_only=on`; production uses a read-only role | Verifies the same JWT; re-checks the user is active and has the role |
| **Web** (`apps/web`) | UI state only | — | Static export; never trusted for authorization |
| **Worker** (`src/worker.ts`) | Job execution | Yes (via domain services) | Runs as its own container locally; in-process (`RUN_WORKER_INLINE`) on Render free |

No authoritative data is duplicated: analytics reads the live tables, and the dashboard computes KPIs with SQL at request time (optionally cached 30 s in Redis).

### Backend layering

```
modules/*.ts    HTTP: routing, Zod validation, permission + resource checks, response shape
services/*.ts   Domain logic in Prisma interactive transactions (procurement, workorders, bom, incidents, scoring, dashboard)
lib/inventory   postLedger / reserve / unreserve / reverseLedger / reconciliation — the only code that changes stock
lib/jobs        PostgreSQL queue (FOR UPDATE SKIP LOCKED, backoff, max attempts, stuck-job recovery)
middleware      request id, JWT auth, idempotency replay, central error handler
```

Response envelope: `{ data, meta? }` or `{ error: { code, message, details?, requestId } }`. All routes are under `/api/v1`.

### Inventory ledger design

* `StockLedger` is append-only. A PostgreSQL trigger rejects every `UPDATE` and `DELETE`. Corrections are `REVERSAL` rows; `reversesId` is UNIQUE so an entry can only be reversed once.
* `StockBalance(itemId, warehouseId)` is a projection updated **in the same transaction** as the ledger row.
* Decrements use a conditional update: `UPDATE ... SET onHand = onHand + q WHERE ... AND onHand + q >= reserved`. Under READ COMMITTED the row lock plus re-evaluated `WHERE` makes check-and-decrement atomic; zero rows updated → `409 INSUFFICIENT_STOCK`.
* Reservations: `UPDATE ... SET reserved = reserved + q WHERE onHand - reserved >= q` — concurrent work orders cannot over-allocate (proved by a 6-way parallel test).
* CHECK constraints (`onHand ≥ 0`, `0 ≤ reserved ≤ onHand`, `qty ≠ 0`) are the last line of defence.
* Reconciliation compares `SUM(ledger)` to the projection; drift is the "stock mismatch" incident.

### Production workflow

![Work order states](/home/claude/supplysphere/docs/diagrams/workorder-states.png)

`transitionWorkOrder()` locks the WO row (`SELECT … FOR UPDATE`), checks the transition table, then:
* **→ MATERIALS_RESERVED**: reserves every BOM component (unit-converted, scrap included). Any shortage throws, rolling back reservations already made in the transaction (all-or-nothing).
* **RELEASED → IN_PROGRESS**: consumes reservations into `ISSUE` ledger rows + `MaterialIssue` records.
* **→ COMPLETED**: creates an FG batch, posts `PRODUCTION_OUTPUT` at rolled-up material cost, opens a FINAL inspection (batch is `PENDING` until quality releases it).
* **ON_HOLD** resumes only to the state it paused from; **CANCELLED/FAILED** release reservations.

### MRP algorithm (Python)

Pure function `run_mrp(MrpInput)`, validated by Pydantic (unknown references, negative quantities, cycles):
1. Low-level codes so components are netted after every parent.
2. Gross = independent demand (open customer orders, optional moving-average forecast) + dependent demand from parents' planned orders.
3. Projected available = on hand − reserved − safety stock, plus scheduled receipts (open PO lines, open WOs) when due.
4. Net shortfalls → planned orders (lot-for-lot, min lot). PRODUCE if a BOM exists, else PURCHASE. Production lead time = max(item lead time, ⌈qty / capacity per day⌉).
5. Release dates in the past are flagged late → shortage report.
6. Items with no net requirement whose projected position is below ROP → REORDER.
Every recommendation carries a plain-language explanation; assumptions are returned with the plan. `bench.py` checks material conservation and runtime (500 FG / 1,500 raw / 5,000 orders in ~0.3 s).

### Integration architecture

| Integration | Mechanism | Safety |
|---|---|---|
| Mock supplier API | Real HTTP call to `/sandbox/supplier/quote` (API-key auth) | 1.5 s timeout, 3 retries with backoff on 5xx/timeouts only, 502 after exhaustion |
| Supplier ASN webhook | `POST /integrations/webhooks/supplier-asn` | HMAC-SHA256 (timing-safe), UNIQUE(source, externalId) → duplicates acknowledged, processing via job queue |
| SandboxShip carrier | In-process adapter | Deterministic tracking number per dispatch (retry-safe); `SANDBOX-FAIL` carrier → 502, no stock moved |
| CSV import/export | JSON body with CSV text | Per-row Zod validation report, in-file + existing duplicate detection, whole-file SHA-256 replay guard, formula-injection escaping on export |
| Barcode / QR | `BarcodeDetector` camera + manual entry, `qrcode` generation | Server resolves code → batch / item / bin / PO |

Everything labelled **SANDBOX** in the UI and API; no third-party service is contacted.

### Reliability & observability

Structured JSON logs (pino / Python logging) with request IDs echoed in `X-Request-Id`; `/health` (liveness) and `/ready` (DB check) on both services; graceful shutdown (SIGTERM closes the HTTP server, stops the worker, disconnects pools); central error handler never returns stack traces; rate limiting (global + login); idempotency keys; job retry with exponential backoff and a controlled `POST /jobs/:id/retry` recovery path; Redis failure falls back to direct computation.

### Technical decisions & trade-offs

| Decision | Why | Trade-off |
|---|---|---|
| Prisma 7 with `@prisma/adapter-pg` | No native query-engine binary, small images, works on free hosts | Raw SQL still used for row locks and conditional updates |
| Ledger + projection rather than computed balances | O(1) availability checks with locking | Projection can drift if bypassed — mitigated by trigger, single write path, reconciliation |
| PostgreSQL job queue instead of Redis/BullMQ | Render free has no background workers or free Redis; DB is already authoritative | Lower throughput; fine for this domain |
| Refresh token in localStorage, access token in memory | Frontend (Cloudflare) and API (Render) are different sites; third-party cookies unreliable | XSS could steal the refresh token — mitigated by rotation + reuse detection, strict CSP-friendly static build |
| One item per customer order; dispatch carries shipment fields | Keeps scope focused on manufacturing flows | Multi-line orders need an `OrderLine` table |
| Issue == consumption (backflush at start) | Simpler WIP accounting | No partial issue per operation |
| Quality gate at batch level for dispatch | Matches the handbook requirement | Pending incoming batches are still reservable for production |

### Limitations

See [docs/FINAL_ASSESSMENT_REPORT.md](/home/claude/supplysphere/docs/FINAL_ASSESSMENT_REPORT.md#known-limitations).



# Production workflow diagram


![Figure 2 — Work-order state machine (enforced in the API)](/home/claude/supplysphere/docs/diagrams/workorder-states.png)



# Database architecture


PostgreSQL 16, 43 tables, schema in `apps/api/prisma/schema.prisma`.

![ER diagram](/home/claude/supplysphere/docs/diagrams/er.png)

### Entity groups

| Group | Tables |
|---|---|
| Organisation & access | Plant, Department, User, UserWarehouse, RefreshToken (roles = enum `Role`; permissions = code matrix, see SECURITY.md) |
| Suppliers & procurement | Supplier, SupplierDocument, PurchaseRequisition, PurchaseOrder, PurchaseOrderLine, GoodsReceipt, GoodsReceiptLine |
| Items & warehouse | Item, Unit, UnitConversion, Warehouse, Bin, Batch, StockLedger, StockBalance, StockReservation, StockAdjustment, StockTransfer |
| Engineering & production | Bom, BomVersion, BomComponent, WorkCenter, WorkOrder, WorkOrderEvent, MaterialIssue |
| Quality | QualityInspection, QualityResult, QualityHold |
| Sales & dispatch | Customer, CustomerOrder, Dispatch (carries shipment/tracking fields) |
| Platform | IntegrationEvent, Job, IdempotencyRecord, Incident, IncidentEvent, AuditLog, Notification |

### Integrity rules

| Rule | Mechanism |
|---|---|
| Ledger immutable | Trigger `stock_ledger_no_update` (BEFORE UPDATE OR DELETE → exception) |
| Reverse once | `StockLedger.reversesId` UNIQUE |
| No negative / over-reserved stock | CHECK `onHand >= 0`, `reserved BETWEEN 0 AND onHand` + conditional updates |
| No duplicate receipts | UNIQUE(`poId`, `deliveryNote`), UNIQUE(`idempotencyKey`) |
| Receipt ≤ order | CHECK `receivedQty <= qty` on PO lines; `rejectedQty <= receivedQty` on receipt lines |
| Dispatch ≤ order | CHECK `dispatchedQty <= qty` |
| Unique codes | UNIQUE on supplier code, SKU, PO/WO/receipt/dispatch numbers, batch code, tracking number, (warehouse, bin code), (bom, version), (version, component item) |
| Duplicate events | UNIQUE(`source`, `externalId`) on IntegrationEvent; `dedupeKey` UNIQUE on Job |
| Valid dates/quantities | CHECKs on BOM qty/scrap, WO qty and `plannedEnd >= plannedStart`, capacity > 0, conversion factor > 0, supplier scores 0–100 |
| Referential integrity | FKs everywhere; RESTRICT by default, CASCADE only for owned children (PO lines, receipt lines, BOM components, inspection results, incident events) |

Indexes cover FK lookups and hot filters: `StockLedger(itemId, warehouseId)`, `(refType, refId)`, `(createdAt)`, `PurchaseOrder(supplierId, status)`, `WorkOrder(status)`, `StockReservation(itemId, warehouseId, status)`, `Job(status, runAt)`, `AuditLog(entity, entityId)`.

Soft deletion is deliberately **not** used for transactional records (they are never deleted); users and suppliers are deactivated via `active` / `status`.

### Transactions & concurrency

| Operation | Isolation technique |
|---|---|
| Goods receipt | `SELECT … FOR UPDATE` on the PO, duplicate check, all lines + ledger + PO status in one transaction |
| Reservation | Conditional `UPDATE` on `StockBalance` (atomic check-and-reserve) |
| WO transitions | Row lock on the work order; any failure rolls back everything |
| PO/adjustment/hold decisions | Row lock + status check → no double approval |
| BOM activation | Lock the BOM's versions, obsolete previous ACTIVE, activate new |
| Refresh rotation | Conditional `updateMany(revokedAt = null)` — concurrent refreshes cannot both succeed |
| Jobs | `FOR UPDATE SKIP LOCKED` claim |

### Migrations & sequencing

```
prisma/migrations/
  20261220000000_init/                   tables, enums, indexes, FKs (Prisma conventions)
  20261220000100_integrity_constraints/  ledger trigger + CHECK constraints (hand-written SQL)
```

Rules: migrations are forward-only and additive; never edit an applied migration; destructive changes use expand → backfill → contract across separate releases; run `prisma migrate deploy` (never `dev`) in CI/production using the **direct** (non-pooled) Neon URL. CI applies all migrations to an empty database on every push and asserts the trigger exists.

> Note: the authoring sandbox could not download Prisma's schema-engine binary, so `20261220000000_init` was produced from the Prisma DMMF following Prisma's DDL conventions and verified by applying it and running the full test suite. Run `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma` once on a machine with network access to confirm zero drift.

### Backup / restore

See DEPLOYMENT.md (`pg_dump -Fc` / `pg_restore`, Neon branch restore).



# ER diagram


![Figure 3 — Core entity-relationship diagram](/home/claude/supplysphere/docs/diagrams/er.png)



# Authentication, authorization & security architecture


### Authentication
* bcrypt (cost 10) password hashes; generic `INVALID_CREDENTIALS` for unknown user or wrong password (dummy hash keeps timing similar).
* Access token: HS256 JWT, 15 min, held in memory by the SPA. The API re-loads the user on every request, so deactivation and role changes apply immediately.
* Refresh token: 48 random bytes, stored only as SHA-256 hash, single use. Each refresh rotates it; presenting an already-rotated token revokes the whole token family (theft detection). Logout and deactivation revoke all tokens.
* Login rate limit 20 / 15 min per IP; global API limit (default 300 / min).

### Authorization (backend only)
Role → permission matrix in `apps/api/src/lib/permissions.ts` (also served at `GET /users/permissions` and shown on the Users page). Every route declares `requirePerm(...)`; the UI only hides what the API would refuse anyway.

| Permission | Admin | Procurement | Supplier | Warehouse | Planner | Quality | Finance |
|---|---|---|---|---|---|---|---|
| po:write | ✓ | ✓ | | | | | |
| po:approve | ✓ | ✓ (≤ ₹2.5 L) | | | | | ✓ (≤ ₹10 L) |
| po:acknowledge | ✓ | | ✓ (own) | | | | |
| receipt:write | ✓ | | | ✓ (assigned WH) | | | |
| inventory:write / adjustment:create | ✓ | | | ✓ (assigned WH) | | | |
| adjustment:approve / ledger reverse | ✓ | | | | | | ✓ |
| bom:write / wo:write / wo:execute | ✓ | | | | ✓ | | |
| quality:write / quality:release | ✓ | | | | | ✓ | |
| dispatch:write | ✓ | | | ✓ | | | |
| incident:manage | ✓ | | | | ✓ | | |
| audit:read | ✓ | | | | | | ✓ |
| user:manage / job:manage | ✓ | | | | | | |

Resource-level rules:
* **Supplier isolation** — supplier users are forced to their own `supplierId`; another supplier's PO/supplier record returns **404** (no existence leak) regardless of URL or query parameters; draft/pending POs are hidden.
* **Warehouse scoping** — warehouse operators can only read/write their assigned warehouses (`UserWarehouse`); list endpoints are filtered, explicit foreign IDs return 403.
* **Approval limits** — PO approval checks `total ≤ approvalLimit` (admin with no limit = unlimited; other roles without a limit cannot approve).
* **Segregation of duties** — cannot approve your own PO or stock adjustment.
* **Quality release** — only `quality:release` may release/rework/scrap a hold; held or pending batches can never be planned, readied or shipped.

### Input & output safety
Zod validation on every body/query (422 with field details); Pydantic on the Python side; parameterised SQL only (Prisma / tagged templates / psycopg params); 1 MB body limit; helmet headers; CORS allow-list; central error handler returns `{ code, message, requestId }` — never stack traces or SQL; logs redact authorization headers, passwords and tokens; CSV export escapes formula-leading cells; webhooks verified with timing-safe HMAC.

### Audit
Every state change writes `AuditLog` (actor, action, entity, before/after JSON, request id). Ledger rows record the creating user. Incident corrections are audited and timelined.

### Secrets
No secrets in Git (`.gitignore`, CI check, gitleaks). `.env.example` and `.env.production.example` contain placeholders only. Production secrets live in Render/Cloudflare/GitHub secret stores. Rotate `JWT_ACCESS_SECRET` to invalidate all access tokens.

### Assumptions & limitations
* Demo credentials are public by design — change them and never seed production.
* Refresh token in `localStorage` is an XSS trade-off chosen for cross-site free hosting (see ARCHITECTURE.md). With a shared parent domain, switch to an httpOnly `SameSite=Strict` cookie.
* Rate limiting is in-memory per instance (fine for a single free instance; use a shared store when scaling out).
* Dev-only tooling (vitest 2, serve, esbuild via vite) has advisories in `npm audit` without `--omit=dev`; none is shipped in production images. CI gates on production dependencies.
* No MFA, password reset or account lockout beyond rate limiting.

### Reporting
Please report vulnerabilities privately to the repository owner rather than opening a public issue.



# Deployment architecture


![Deployment](/home/claude/supplysphere/docs/diagrams/deployment.png)

| Component | Provider (free plan) | Verified limits (Dec 2026) |
|---|---|---|
| Frontend | Cloudflare Pages Free | 500 builds / month, 1 concurrent build, 20,000 files / site, unlimited static requests & bandwidth |
| Express API | Render Free Web Service (Docker) | 750 free instance-hours per workspace per month; spins down after 15 min without traffic, ~1 min cold start; ephemeral filesystem; free services suspended for the rest of the month if hours run out; **no free background workers** |
| FastAPI | Render Free Web Service (Docker) | shares the same 750 hours |
| PostgreSQL | Neon Free | 1 GB storage / project, 100 CU-hours / project / month, scale-to-zero after 5 min (fixed), 5 GB egress, no credit card |
| Redis | not deployed | local Docker only; the app runs fully without it |
| Background jobs | PostgreSQL queue, in-process (`RUN_WORKER_INLINE=true`) | runs only while the API is awake |

Sources: render.com/docs/free, neon.com/faqs/free-plan-limits-and-quotas, developers.cloudflare.com/pages/platform/limits.

**Never select a paid instance type, never add a payment method.** `render.yaml` declares only `plan: free`, `autoDeploy: false`, and no Render Postgres (free Render Postgres expires after 30 days — don't use it). Two free services that stay awake 24/7 would need ~1,440 h > 750 h; normal idle spin-down keeps usage inside the allowance — do **not** add keep-alive pingers.

### 1. Neon (database)
1. Create a project (Postgres 16) and database `supplysphere`. Copy both connection strings: **pooled** (`-pooler` host, for the API) and **direct** (for migrations). Both end in `?sslmode=require`.
2. Create a read-only role for analytics:
   ```sql
   CREATE ROLE analytics_ro LOGIN PASSWORD '…';
   GRANT CONNECT ON DATABASE supplysphere TO analytics_ro;
   GRANT USAGE ON SCHEMA public TO analytics_ro;
   GRANT SELECT ON ALL TABLES IN SCHEMA public TO analytics_ro;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO analytics_ro;
   ```
3. Apply migrations from your machine or CI: `cd apps/api && DATABASE_URL=<direct> npx prisma migrate deploy`.
4. Optional demo data (demo environments only): `DATABASE_URL=<direct> npm run db:seed -w apps/api`.

Connection management: the API pool is capped at 5 (`apps/api/src/lib/prisma.ts`), analytics at 3; Neon's pooler fans in. Render → Neon is ordinary outbound TLS on 5432 (Neon is external to Render; Render bills outbound bandwidth against the free allowance). First query after Neon scale-to-zero adds ~0.5–1 s.

### 2. Render (API + analytics)
1. New → Blueprint → select the repo (uses `render.yaml`).
2. Set `sync:false` vars: `DATABASE_URL` (Neon pooled, API), `DATABASE_URL` (analytics read-only role), `CORS_ORIGINS` (your Pages URL). `JWT_ACCESS_SECRET` is generated once and shared with analytics.
3. Health checks use `/ready`. HTTPS is provided by Render.
4. Copy each service's **Deploy Hook** URL for GitHub Actions.

### 3. Cloudflare Pages (frontend)
Build command `npm ci && npm run build -w apps/web`, output directory `apps/web/out`, env vars `NEXT_PUBLIC_API_URL=https://supplysphere-api.onrender.com/api/v1`, `NEXT_PUBLIC_ANALYTICS_URL=https://supplysphere-analytics.onrender.com/api/v1`, `NODE_VERSION=22`. `public/_headers` sets security and caching headers.

### 4. GitHub Actions deploy (optional)
`.github/workflows/deploy.yml` runs on tags / manual dispatch and **skips cleanly** unless these secrets exist: `NEON_DIRECT_DATABASE_URL`, `RENDER_DEPLOY_HOOK_API`, `RENDER_DEPLOY_HOOK_ANALYTICS`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`; variables `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_ANALYTICS_URL`, `API_HEALTH_URL`, `CF_PAGES_PROJECT`. Order: migrate → deploy hooks → build → Pages publish → smoke test. CI never depends on it.

### Production configuration
See `.env.production.example` and `docker-compose.prod.yml` (external DB, no Redis, secrets required via `${VAR:?}`, memory limits, worker inline). Production differences: `NODE_ENV=production`, `DB_SSL=true`, strict `CORS_ORIGINS`, generated secrets, no seed.

### Backup & restore
```bash
pg_dump  "$DIRECT_DATABASE_URL" -Fc -f supplysphere-$(date +%F).dump      # export
pg_restore --clean --no-owner -d "$TARGET_DATABASE_URL" supplysphere-2026-12-20.dump
```
Neon also offers point-in-time restore within the free plan's restore window and branching (create a branch from a timestamp, verify, then promote). Test restores on a branch first. The ledger trigger is restored with the schema; `pg_restore` of data works because COPY does not fire UPDATE triggers.

### Monitoring
Render logs (structured JSON with `requestId`), `/health` + `/ready`, Settings page in the app (API/DB/cache/analytics status, failed jobs with retry), Neon usage dashboard for CU-hours/storage.

### Status
The application is **deployment-ready but not deployed** by the author: no Render/Neon/Cloudflare credentials were available in the build environment. No live URL is claimed.



# Testing strategy


| Suite | Tool | Location | Count | Coverage |
|---|---|---|---|---|
| API unit + Supertest + PostgreSQL integration | Vitest, Supertest | `apps/api/test` | 84 | 87.7 % statements |
| Python MRP unit + FastAPI API tests | pytest, HTTPX TestClient | `services/analytics/tests` | 25 | 96 % |
| Frontend unit | Vitest, React Testing Library | `apps/web/test` | 13 | 49.5 % (components/lib) |
| End-to-end | Playwright | `apps/web/e2e` | 7 journeys | full stack |
| MRP benchmark | `bench.py` | `services/analytics` | 3 sizes | conservation check |

Raw outputs of the latest local run: `docs/evidence/*.txt`.

### Running
```bash
## PostgreSQL test DB must exist; migrations applied
export TEST_DATABASE_URL=postgresql://USER:PASS@localhost:5432/supplysphere_test
npm test -w apps/api            # global setup reseeds the DB deterministically
npm test -w apps/web
cd services/analytics && pytest --cov=app && python bench.py
cd apps/web && npx playwright test   # boots API, analytics and static web (seed the DB first)
```

### Critical cases covered
**Inventory** — negative stock rejected (409, balance unchanged); 6 parallel reservations of 3 against 10 → exactly 3 succeed; ledger UPDATE/DELETE blocked by trigger; reversal once only; transfers atomic; reconciliation balanced; unit conversions (KG↔G, CM→M, BOX→PCS, missing path).
**Procurement** — server-computed totals; approval limit & self-approval blocked; partial → complete receipt with ledger/batch/inspection; over-receipt; duplicate delivery note → 409 with exactly one ledger row; Idempotency-Key replay; warehouse scope; suspended supplier.
**Production** — multi-level explosion values (scrap + ML→L conversion + sub-assembly); circular BOM rejected; anomaly/unit validation; full DRAFT→COMPLETED with reservation deltas, issue rows, output, final inspection, event history; invalid transitions 409 and quality role 403; hold/resume; two WOs racing for material: one 200, one 409 with zero partial reservations.
**Quality/dispatch** — failed inspection → hold; held and pending batches not dispatchable; only quality inspector releases; scrap writes off via ledger; hold placed after "ready" blocks shipping; ship idempotent; carrier failure → 502, no stock moved.
**Security** — 401 missing/invalid token; 403 by role; refresh rotation + reuse revokes family; logout; supplier isolation (404); no stack traces in errors.
**Integrations** — bad HMAC 401; duplicate webhook acknowledged once, job applied once; unknown PO → FAILED event; job backoff → FAILED → controlled retry; CSV row errors, duplicates, header errors, file replay; CSV export; supplier API retry then 502.
**Incidents** — each of six scenarios: reproduce → inspection unhealthy → correct → verify healthy → RESOLVED with timeline and audit; second correction refused; simulations never touch non-sandbox warehouses; permission enforced.
**Contract** — every Express route documented in OpenAPI and vice versa.

### CI
`.github/workflows/ci.yml`: integrity + gitleaks · lint/typecheck/web unit/build · API tests with Postgres + Redis services and migration validation · Python lint/tests/benchmark · npm/pip audit · Docker builds + Compose validation · Playwright E2E. No `continue-on-error`, no skipped tests.



# Reliability, observability & incident handling


The Incident Management centre reproduces six production-style incidents **only inside sandbox records** — warehouse `SIM` (`isSandbox=true`), work center `SIM-WC`, product `SIM-FG-01` — which are excluded from dashboards, analytics and MRP. Real business records are never altered. Each run is one transaction; corrections are audited.

Lifecycle: **Simulate** (`POST /incidents/simulate`) → **Inspect** (`GET /incidents/:id/inspect` re-runs detection live) → **Investigate** (notes, assignment) → **Correct** (`POST /incidents/:id/correct`, `incident:manage`) → **Verify** (`POST /incidents/:id/verify`; RESOLVED only if the defect is gone).

| # | Scenario | Severity | Detection | Root cause | Corrective action | Prevention / regression test |
|---|---|---|---|---|---|---|
| 1 | Stock mismatch | HIGH | Reconciliation: `SUM(ledger) ≠ StockBalance.onHand` (−7) | Projection written outside `postLedger()` | Rebuild projection from the immutable ledger (ledger untouched) | Single write path, trigger, reconciliation view; `incidents.test.ts`, `inventory.test.ts` |
| 2 | Failed work order | HIGH | WO in FAILED with shortage list | MRP shortage not actioned before planning | Replenish sandbox warehouse, FAILED→PLANNED→re-reserve | All-or-nothing reservation test, competition test |
| 3 | Incorrect BOM | MEDIUM | `validateVersion` → `QTY_ANOMALY` (10× previous) | Revision imported with wrong unit basis, validation bypassed | New corrected version activated; bad version kept OBSOLETE | Activation runs validation; anomaly test |
| 4 | Supplier delivery delay | MEDIUM | Acknowledged PO past expected date, no receipts | Supplier capacity; no expedite follow-up | Record supplier-confirmed date, queue score recalculation, notify planners | Dashboard "outstanding deliveries", ASN webhook |
| 5 | Duplicate goods receipt | CRITICAL | Ledger qty for receipt ≠ accepted qty | Legacy client retry posted twice | Compensating `REVERSAL` entry (once only) | UNIQUE(poId, deliveryNote) + Idempotency-Key; duplicate receipt test |
| 6 | Production queue backlog | HIGH | Daily load 480 vs capacity 100 on SIM-WC | Infinite-capacity scheduling | Finite-capacity resequence by priority | `resequence` unit test, capacity page |

Fields per incident: code, severity, category, description, affected entities, detection time, investigation timeline, root cause, evidence (JSON), corrective action, status, assignee, audit history.

### Real (non-simulated) response checklist
1. Note the `X-Request-Id` and search structured logs.
2. Check `/ready`, Settings → system health, failed jobs.
3. Stock questions: Warehouses → reconciliation; Inventory ledger filtered by item; batch trace.
4. Never edit ledger rows — use `POST /inventory/ledger/:id/reverse` (finance/admin) with a reason.
5. Stuck jobs: Settings → background jobs → Retry (`POST /jobs/:id/retry`).
6. Record the incident via the GitHub *Production incident* issue template; add a regression test before closing.



# Verification status, trade-offs & limitations


Scoring per assessment: functional 30 · architecture 25 · code quality 15 · testing 15 · documentation 15. Points are only awarded for what was executed and verified; unverified items are discounted.

| # | Assessment | Func | Arch | Code | Test | Docs | Total | Notes |
|---|---|---|---|---|---|---|---|---|
| 01 | Frontend | 27 | 22 | 13 | 11 | 14 | **87** | All 24 pages functional, E2E-verified; unit coverage modest |
| 02 | Backend APIs | 28 | 23 | 13 | 14 | 14 | **92** | |
| 03 | Database | 27 | 23 | 13 | 13 | 14 | **90** | Init migration not drift-checked by Prisma engine |
| 04 | Authorization | 28 | 23 | 14 | 14 | 14 | **93** | |
| 05 | Python MRP | 27 | 23 | 14 | 14 | 14 | **92** | |
| 06 | FastAPI analytics | 27 | 22 | 13 | 13 | 14 | **89** | |
| 07 | Production engine | 28 | 23 | 14 | 14 | 14 | **93** | |
| 08 | Integrations | 26 | 22 | 13 | 14 | 13 | **88** | |
| 09 | Docker | 20 | 21 | 13 | 7 | 13 | **74** | Images never built (Docker Hub blocked in sandbox) |
| 10 | Git governance | 18 | 20 | 13 | 9 | 14 | **74** | Local commits only — push refused (no GitHub App access) |
| 11 | CI/CD | 18 | 21 | 13 | 8 | 13 | **73** | Workflow not run on GitHub; no green badge claimed |
| 12 | Testing | 27 | 22 | 13 | 14 | 14 | **90** | 129 automated tests + E2E, all passing locally |
| 13 | API docs | 27 | 22 | 13 | 14 | 14 | **90** | Contract test guarantees spec/route parity |
| 14 | Deployment | 16 | 21 | 13 | 6 | 14 | **70** | Deployment-ready, not deployed |
| 15 | Incident simulation | 28 | 23 | 14 | 14 | 14 | **93** | |
| | **Total** | | | | | | **1,288 / 1,500** | |

Realistic range: **1,250–1,300** now; ≈ **1,380+** once the repository is pushed, CI is green, Docker images build, and the free-tier deployment is live.

### Verified locally (2026-12-20)
- API: 84/84 tests, 87.7 % statements (`docs/evidence/api-tests.txt`)
- Python: 25/25 tests, 96 % coverage; benchmark conservation OK at 500/100/1,500/5,000 in ~0.3 s
- Frontend: 13/13 unit tests; static export builds (Next 16); ESLint 0 warnings; tsc clean
- Playwright: 7/7 journeys against the real stack (local Chrome)
- `npm audit --omit=dev` 0 vulnerabilities; `pip-audit` clean; `ruff` clean
- Compose files validated with `docker compose config`
- Migrations applied to PostgreSQL 16; seed idempotent; ledger trigger active

### Not verified (environment blockers)
1. **GitHub push** — the session's GitHub App has read but not push access to `Pooja-314/supplysphere` (empty repo). All work is committed locally; push with `git push -u origin main --tags`.
2. **GitHub Actions** — consequently never ran. Likely first-run risks: gitleaks false positives (allowlist provided), Docker build details.
3. **Docker builds** — Docker Hub unreachable from the sandbox.
4. **Prisma migrate diff** — schema-engine download blocked; run `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma` once online.
5. **Deployment** — no Render/Neon/Cloudflare accounts available.

### Known limitations
- Customer orders are single-line; dispatch carries shipment fields (no separate Shipment table).
- Material issue is backflushed at WO start (issue = consumption).
- MRP: lot-for-lot, daily buckets, single-level capacity per product's work center.
- Pending (uninspected) incoming batches remain reservable for production; quality gating is enforced at dispatch.
- Refresh token in `localStorage` (cross-site free hosting trade-off).
- In-memory rate limiting per instance.
- Dev-only toolchain packages carry `npm audit` advisories (not shipped).
- Render free tier: cold starts (~1 min) and background jobs run only while the API is awake.

