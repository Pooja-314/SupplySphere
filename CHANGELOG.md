# Changelog

All notable changes follow [Keep a Changelog](https://keepachangelog.com) and SemVer.

## [1.0.0] — 2026-12-20
### Added
- Express/TypeScript API (96 routes, `/api/v1`) with Prisma 7 + PostgreSQL: suppliers, requisitions, PO lifecycle with approval limits, goods receipt with batches and duplicate protection, immutable stock ledger, transfers, maker-checker adjustments, reconciliation, BOM versioning/validation/explosion, work-order state machine with atomic reservations, quality inspections/holds, finished goods and dispatch with SandboxShip, integrations (supplier API, signed ASN webhook, CSV, barcode/QR), PostgreSQL job queue, audit log, notifications, six-scenario incident simulation.
- Authentication with JWT + rotating refresh tokens, RBAC (7 roles), supplier isolation, warehouse scoping, segregation of duties.
- FastAPI service: explainable MRP engine, forecast baseline, reorder points, capacity, 10 analytics endpoints.
- Next.js 16 static frontend with 24 pages.
- Docker multi-stage images, Compose (dev + prod), Render blueprint (free), Cloudflare Pages config.
- CI (integrity, gitleaks, lint, types, unit, integration, Python, audits, Docker, Playwright) and optional deploy workflow.
- Deterministic idempotent demo seed; full documentation and submission PDFs.

### Security
- Upgraded to Next.js 16.5 / React 19, express 4.22.3, zod 4.6.7, FastAPI 0.168 / PyJWT 2.15.1 to clear production dependency advisories.
