# Demo guide (5–6 minutes)

Start: `docker compose up --build`, open http://localhost:3000. Password for every account: `Demo@12345`. Click a role on the login page to fill it in.

Seeded data: 12 suppliers (one on probation, one suspended), 5 warehouses × 6 bins (+ SIM sandbox), 25 raw materials, 2 sub-assemblies, 15 finished products, 9 BOMs / 10 versions, 20 POs in every status (partial deliveries, pending approvals, late deliveries), 15 goods receipts, 8 work orders (completed, in progress, on hold, reserved, planned, draft), 12 production batches, 25+ inspections (4 failed → holds), 10 customer orders, 8 dispatches (delivered, shipped, ready, late, delayed), 6 incidents, ~140 ledger rows spanning six months.

| # | Step | Login | Where / what to show |
|---|---|---|---|
| 1 | Executive dashboard | admin | KPIs, spend trend, PO status, supplier bars, low-stock alerts, late deliveries — all live SQL |
| 2 | Supplier performance | admin | Suppliers → Bharat Steel: on-time %, quality %, ack rate from real receipts; documents; status change |
| 3 | Purchase order creation | procurement | Purchase orders → New → 2 lines → Submit. Log in as **finance** → Approve. (Try approving as procurement: segregation of duties / limit error) |
| 4 | Supplier acknowledgement | supplier | Portal shows only Bharat Steel POs → Acknowledge |
| 5 | Goods receipt | warehouse | Goods receipts → Receive goods → pick the PO, delivery note `DN-DEMO-1`, partial qty with 2 rejected → toast "posted to the ledger". Repeat same note → **409 duplicate** |
| 6 | Inventory ledger | warehouse | Inventory ledger shows new `RECEIPT` row (+green); Warehouses → reconciliation "all balances match" |
| 7 | BOM inspection | planner | BOMs → BOM-PUMP-05: v1 obsolete / v2 active, Validate, explosion with sub-assembly and cost |
| 8 | MRP shortage | planner | MRP → Run: recommendations with ⓘ explanation, Shortages tab, Assumptions tab → Raise PR |
| 9 | Work order creation | planner | Work orders → New (FG-VALVE-1IN, WH-MAIN, qty 5) |
| 10 | Material reservation | planner | Open it → Planned → **Reserve materials** (materials table turns "Reserved") |
| 11 | Production progress | planner | Released → Start & issue materials → Report progress → Completed (produced 5) → output batch PENDING |
| 12 | Quality inspection | quality | Quality → pending FINAL inspection → Inspect → untick one check → FAIL → batch on hold. Holds tab → Disposition (only quality may release) |
| 13 | Finished goods | warehouse | Finished goods: held batch shows 🔒 not dispatchable |
| 14 | Dispatch | warehouse | Dispatch → Plan (choose a RELEASED batch) → Ready → Ship → tracking number (SandboxShip). Choosing a held batch → **409 BATCH_BLOCKED** |
| 15 | Incident investigation | admin | Incidents → open *Supplier delay* (OPEN) → live inspection (defect present + root cause) → Apply correction → Verify → RESOLVED; timeline + audit trail. Or **Simulate incident** for any of the 6 scenarios |
| 16 | Analytics | finance | Analytics → suppliers & spend, inventory aging/turnover, yield/downtime/efficiency, fulfilment/quality (FastAPI) |

Extra: Users & permissions (matrix, warehouse scopes), Audit history (before/after JSON), Integration center (supplier API with simulated failure, CSV import report, barcode/QR), Swagger at :4000/api/docs and :8000/docs.

Reset the demo at any time: `docker compose run --rm migrate sh -c "node dist/prisma/seed.js --reset"` (or `npm run db:seed -w apps/api -- --reset`).
