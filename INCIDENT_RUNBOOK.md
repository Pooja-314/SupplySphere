# Incident runbook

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

## Real (non-simulated) response checklist
1. Note the `X-Request-Id` and search structured logs.
2. Check `/ready`, Settings → system health, failed jobs.
3. Stock questions: Warehouses → reconciliation; Inventory ledger filtered by item; batch trace.
4. Never edit ledger rows — use `POST /inventory/ledger/:id/reverse` (finance/admin) with a reason.
5. Stuck jobs: Settings → background jobs → Retry (`POST /jobs/:id/retry`).
6. Record the incident via the GitHub *Production incident* issue template; add a regression test before closing.
