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
