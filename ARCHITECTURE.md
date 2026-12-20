# Architecture

![Architecture](docs/diagrams/architecture.png)

## Service boundaries & data ownership

| Service | Owns | Writes DB? | Notes |
|---|---|---|---|
| **Express API** (`apps/api`) | Every business entity (suppliers, POs, ledger, BOMs, work orders, quality, dispatch, incidents, audit, jobs) | Yes — sole writer | All rules enforced here; Prisma schema + migrations live here |
| **FastAPI** (`services/analytics`) | Nothing — derived planning/analytics only | **No** — connections open with `default_transaction_read_only=on`; production uses a read-only role | Verifies the same JWT; re-checks the user is active and has the role |
| **Web** (`apps/web`) | UI state only | — | Static export; never trusted for authorization |
| **Worker** (`src/worker.ts`) | Job execution | Yes (via domain services) | Runs as its own container locally; in-process (`RUN_WORKER_INLINE`) on Render free |

No authoritative data is duplicated: analytics reads the live tables, and the dashboard computes KPIs with SQL at request time (optionally cached 30 s in Redis).

## Backend layering

```
modules/*.ts    HTTP: routing, Zod validation, permission + resource checks, response shape
services/*.ts   Domain logic in Prisma interactive transactions (procurement, workorders, bom, incidents, scoring, dashboard)
lib/inventory   postLedger / reserve / unreserve / reverseLedger / reconciliation — the only code that changes stock
lib/jobs        PostgreSQL queue (FOR UPDATE SKIP LOCKED, backoff, max attempts, stuck-job recovery)
middleware      request id, JWT auth, idempotency replay, central error handler
```

Response envelope: `{ data, meta? }` or `{ error: { code, message, details?, requestId } }`. All routes are under `/api/v1`.

## Inventory ledger design

* `StockLedger` is append-only. A PostgreSQL trigger rejects every `UPDATE` and `DELETE`. Corrections are `REVERSAL` rows; `reversesId` is UNIQUE so an entry can only be reversed once.
* `StockBalance(itemId, warehouseId)` is a projection updated **in the same transaction** as the ledger row.
* Decrements use a conditional update: `UPDATE ... SET onHand = onHand + q WHERE ... AND onHand + q >= reserved`. Under READ COMMITTED the row lock plus re-evaluated `WHERE` makes check-and-decrement atomic; zero rows updated → `409 INSUFFICIENT_STOCK`.
* Reservations: `UPDATE ... SET reserved = reserved + q WHERE onHand - reserved >= q` — concurrent work orders cannot over-allocate (proved by a 6-way parallel test).
* CHECK constraints (`onHand ≥ 0`, `0 ≤ reserved ≤ onHand`, `qty ≠ 0`) are the last line of defence.
* Reconciliation compares `SUM(ledger)` to the projection; drift is the "stock mismatch" incident.

## Production workflow

![Work order states](docs/diagrams/workorder-states.png)

`transitionWorkOrder()` locks the WO row (`SELECT … FOR UPDATE`), checks the transition table, then:
* **→ MATERIALS_RESERVED**: reserves every BOM component (unit-converted, scrap included). Any shortage throws, rolling back reservations already made in the transaction (all-or-nothing).
* **RELEASED → IN_PROGRESS**: consumes reservations into `ISSUE` ledger rows + `MaterialIssue` records.
* **→ COMPLETED**: creates an FG batch, posts `PRODUCTION_OUTPUT` at rolled-up material cost, opens a FINAL inspection (batch is `PENDING` until quality releases it).
* **ON_HOLD** resumes only to the state it paused from; **CANCELLED/FAILED** release reservations.

## MRP algorithm (Python)

Pure function `run_mrp(MrpInput)`, validated by Pydantic (unknown references, negative quantities, cycles):
1. Low-level codes so components are netted after every parent.
2. Gross = independent demand (open customer orders, optional moving-average forecast) + dependent demand from parents' planned orders.
3. Projected available = on hand − reserved − safety stock, plus scheduled receipts (open PO lines, open WOs) when due.
4. Net shortfalls → planned orders (lot-for-lot, min lot). PRODUCE if a BOM exists, else PURCHASE. Production lead time = max(item lead time, ⌈qty / capacity per day⌉).
5. Release dates in the past are flagged late → shortage report.
6. Items with no net requirement whose projected position is below ROP → REORDER.
Every recommendation carries a plain-language explanation; assumptions are returned with the plan. `bench.py` checks material conservation and runtime (500 FG / 1,500 raw / 5,000 orders in ~0.3 s).

## Integration architecture

| Integration | Mechanism | Safety |
|---|---|---|
| Mock supplier API | Real HTTP call to `/sandbox/supplier/quote` (API-key auth) | 1.5 s timeout, 3 retries with backoff on 5xx/timeouts only, 502 after exhaustion |
| Supplier ASN webhook | `POST /integrations/webhooks/supplier-asn` | HMAC-SHA256 (timing-safe), UNIQUE(source, externalId) → duplicates acknowledged, processing via job queue |
| SandboxShip carrier | In-process adapter | Deterministic tracking number per dispatch (retry-safe); `SANDBOX-FAIL` carrier → 502, no stock moved |
| CSV import/export | JSON body with CSV text | Per-row Zod validation report, in-file + existing duplicate detection, whole-file SHA-256 replay guard, formula-injection escaping on export |
| Barcode / QR | `BarcodeDetector` camera + manual entry, `qrcode` generation | Server resolves code → batch / item / bin / PO |

Everything labelled **SANDBOX** in the UI and API; no third-party service is contacted.

## Reliability & observability

Structured JSON logs (pino / Python logging) with request IDs echoed in `X-Request-Id`; `/health` (liveness) and `/ready` (DB check) on both services; graceful shutdown (SIGTERM closes the HTTP server, stops the worker, disconnects pools); central error handler never returns stack traces; rate limiting (global + login); idempotency keys; job retry with exponential backoff and a controlled `POST /jobs/:id/retry` recovery path; Redis failure falls back to direct computation.

## Technical decisions & trade-offs

| Decision | Why | Trade-off |
|---|---|---|
| Prisma 7 with `@prisma/adapter-pg` | No native query-engine binary, small images, works on free hosts | Raw SQL still used for row locks and conditional updates |
| Ledger + projection rather than computed balances | O(1) availability checks with locking | Projection can drift if bypassed — mitigated by trigger, single write path, reconciliation |
| PostgreSQL job queue instead of Redis/BullMQ | Render free has no background workers or free Redis; DB is already authoritative | Lower throughput; fine for this domain |
| Refresh token in localStorage, access token in memory | Frontend (Cloudflare) and API (Render) are different sites; third-party cookies unreliable | XSS could steal the refresh token — mitigated by rotation + reuse detection, strict CSP-friendly static build |
| One item per customer order; dispatch carries shipment fields | Keeps scope focused on manufacturing flows | Multi-line orders need an `OrderLine` table |
| Issue == consumption (backflush at start) | Simpler WIP accounting | No partial issue per operation |
| Quality gate at batch level for dispatch | Matches the handbook requirement | Pending incoming batches are still reservable for production |

## Limitations

See [docs/FINAL_ASSESSMENT_REPORT.md](docs/FINAL_ASSESSMENT_REPORT.md#known-limitations).
