# SupplySphere

**Procurement, Warehouse, Production Planning & Quality Management Platform** — Project 15 submission.

[![CI](https://github.com/Pooja-314/supplysphere/actions/workflows/ci.yml/badge.svg)](https://github.com/Pooja-314/supplysphere/actions/workflows/ci.yml)

SupplySphere runs a manufacturer's supply chain on one immutable stock ledger: suppliers and purchase orders, goods receipt with batch/lot tracking, multi-warehouse inventory, versioned BOMs, a Python MRP engine, a backend-enforced work-order state machine, quality inspections whose holds block dispatch, sandbox integrations, a FastAPI analytics service, and a controlled incident simulation centre.

![Executive dashboard](docs/screenshots/02-dashboard.png)

## Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (static export), React 19, TypeScript, Tailwind, TanStack Query, React Hook Form + Zod, Recharts |
| Business API | Node.js 22, Express 4, TypeScript, Prisma 7 (driver adapter, no Rust engine), PostgreSQL 16, JWT + refresh rotation, Swagger UI |
| Planning & analytics | Python 3.12, FastAPI, Pydantic 2, pandas, NumPy |
| Infra | Docker (multi-stage), Docker Compose, Redis (local cache only), PostgreSQL job queue, GitHub Actions |
| Tests | Vitest, Supertest, React Testing Library, pytest + HTTPX TestClient, Playwright |

## Quick start (Docker)

```bash
cp .env.example .env          # optional; compose has safe local defaults
docker compose up --build
```

| Service | URL |
|---|---|
| Web app | http://localhost:3000 |
| API + Swagger UI | http://localhost:4000/api/docs |
| Analytics + OpenAPI | http://localhost:8000/docs |

The `migrate` container applies migrations and runs the idempotent demo seed before the API starts.

## Quick start (without Docker)

```bash
npm ci
npm run prisma:generate -w apps/api
cd apps/api && npx prisma migrate deploy && npm run db:seed && npm run dev      # :4000
cd services/analytics && pip install -r requirements-dev.txt && uvicorn app.main:app --port 8000
cd apps/web && npm run dev                                                         # :3000
```

## Demo accounts

All accounts use password **`Demo@12345`**. ⚠️ Synthetic demo data — change every password and never run the seed against a real deployment.

| Role | Email |
|---|---|
| Administrator | admin@supplysphere.demo |
| Procurement officer (limit ₹2.5 L) | procurement@supplysphere.demo |
| Finance officer (limit ₹10 L) | finance@supplysphere.demo |
| Warehouse operator (WH-RAW, WH-MAIN, WH-FG only) | warehouse@supplysphere.demo |
| Production planner | planner@supplysphere.demo |
| Quality inspector | quality@supplysphere.demo |
| Supplier — Bharat Steel (portal) | supplier@supplysphere.demo |
| Supplier — Coastal Polymers (isolation demo) | supplier2@supplysphere.demo |

## Repository layout

```
apps/api/            Express API — src/modules (HTTP), src/services (domain), src/lib (ledger, jobs, auth), prisma/ (schema, migrations, seed)
apps/web/            Next.js app — src/app/(app)/* (24 pages), src/components, e2e/ (Playwright)
services/analytics/  FastAPI — app/mrp.py (pure engine), planning.py, analytics.py, tests/, bench.py
docs/                diagrams, screenshots, api (OpenAPI + Postman), evidence (test runs), submission (PDFs)
.github/             CI, deploy workflow, CODEOWNERS, templates
```

## Documentation

[ARCHITECTURE](ARCHITECTURE.md) · [DATABASE_DESIGN](DATABASE_DESIGN.md) · [SECURITY](SECURITY.md) · [API_DOCUMENTATION](API_DOCUMENTATION.md) · [DEPLOYMENT](DEPLOYMENT.md) · [TESTING](TESTING.md) · [DEMO_GUIDE](DEMO_GUIDE.md) · [INCIDENT_RUNBOOK](INCIDENT_RUNBOOK.md) · [CONTRIBUTING](CONTRIBUTING.md) · [CHANGELOG](CHANGELOG.md) · [Assessment traceability](docs/ASSESSMENT_TRACEABILITY_MATRIX.md) · [Self-assessment](docs/FINAL_ASSESSMENT_REPORT.md)

Submission PDFs: `docs/submission/SupplySphere_Architecture_and_Technical_Implementation.pdf`, `docs/submission/SupplySphere_Project_Overview_and_Demonstration_Guide.pdf`.

## Verified locally

84 API tests (87.7 % coverage), 25 Python tests (96 %), 13 frontend unit tests, 7 Playwright E2E journeys, lint/typecheck clean, `npm audit --omit=dev` and `pip-audit` clean. Raw outputs: [docs/evidence](docs/evidence). Docker image builds and the GitHub Actions run could not be executed in the authoring environment — see [docs/FINAL_ASSESSMENT_REPORT.md](docs/FINAL_ASSESSMENT_REPORT.md).
