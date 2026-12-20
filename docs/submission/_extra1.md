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
