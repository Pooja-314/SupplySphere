# Testing

| Suite | Tool | Location | Count | Coverage |
|---|---|---|---|---|
| API unit + Supertest + PostgreSQL integration | Vitest, Supertest | `apps/api/test` | 84 | 87.7 % statements |
| Python MRP unit + FastAPI API tests | pytest, HTTPX TestClient | `services/analytics/tests` | 25 | 96 % |
| Frontend unit | Vitest, React Testing Library | `apps/web/test` | 13 | 49.5 % (components/lib) |
| End-to-end | Playwright | `apps/web/e2e` | 7 journeys | full stack |
| MRP benchmark | `bench.py` | `services/analytics` | 3 sizes | conservation check |

Raw outputs of the latest local run: `docs/evidence/*.txt`.

## Running
```bash
# PostgreSQL test DB must exist; migrations applied
export TEST_DATABASE_URL=postgresql://USER:PASS@localhost:5432/supplysphere_test
npm test -w apps/api            # global setup reseeds the DB deterministically
npm test -w apps/web
cd services/analytics && pytest --cov=app && python bench.py
cd apps/web && npx playwright test   # boots API, analytics and static web (seed the DB first)
```

## Critical cases covered
**Inventory** — negative stock rejected (409, balance unchanged); 6 parallel reservations of 3 against 10 → exactly 3 succeed; ledger UPDATE/DELETE blocked by trigger; reversal once only; transfers atomic; reconciliation balanced; unit conversions (KG↔G, CM→M, BOX→PCS, missing path).
**Procurement** — server-computed totals; approval limit & self-approval blocked; partial → complete receipt with ledger/batch/inspection; over-receipt; duplicate delivery note → 409 with exactly one ledger row; Idempotency-Key replay; warehouse scope; suspended supplier.
**Production** — multi-level explosion values (scrap + ML→L conversion + sub-assembly); circular BOM rejected; anomaly/unit validation; full DRAFT→COMPLETED with reservation deltas, issue rows, output, final inspection, event history; invalid transitions 409 and quality role 403; hold/resume; two WOs racing for material: one 200, one 409 with zero partial reservations.
**Quality/dispatch** — failed inspection → hold; held and pending batches not dispatchable; only quality inspector releases; scrap writes off via ledger; hold placed after "ready" blocks shipping; ship idempotent; carrier failure → 502, no stock moved.
**Security** — 401 missing/invalid token; 403 by role; refresh rotation + reuse revokes family; logout; supplier isolation (404); no stack traces in errors.
**Integrations** — bad HMAC 401; duplicate webhook acknowledged once, job applied once; unknown PO → FAILED event; job backoff → FAILED → controlled retry; CSV row errors, duplicates, header errors, file replay; CSV export; supplier API retry then 502.
**Incidents** — each of six scenarios: reproduce → inspection unhealthy → correct → verify healthy → RESOLVED with timeline and audit; second correction refused; simulations never touch non-sandbox warehouses; permission enforced.
**Contract** — every Express route documented in OpenAPI and vice versa.

## CI
`.github/workflows/ci.yml`: integrity + gitleaks · lint/typecheck/web unit/build · API tests with Postgres + Redis services and migration validation · Python lint/tests/benchmark · npm/pip audit · Docker builds + Compose validation · Playwright E2E. No `continue-on-error`, no skipped tests.
