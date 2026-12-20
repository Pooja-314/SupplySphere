# Database design

PostgreSQL 16, 43 tables, schema in `apps/api/prisma/schema.prisma`.

![ER diagram](docs/diagrams/er.png)

## Entity groups

| Group | Tables |
|---|---|
| Organisation & access | Plant, Department, User, UserWarehouse, RefreshToken (roles = enum `Role`; permissions = code matrix, see SECURITY.md) |
| Suppliers & procurement | Supplier, SupplierDocument, PurchaseRequisition, PurchaseOrder, PurchaseOrderLine, GoodsReceipt, GoodsReceiptLine |
| Items & warehouse | Item, Unit, UnitConversion, Warehouse, Bin, Batch, StockLedger, StockBalance, StockReservation, StockAdjustment, StockTransfer |
| Engineering & production | Bom, BomVersion, BomComponent, WorkCenter, WorkOrder, WorkOrderEvent, MaterialIssue |
| Quality | QualityInspection, QualityResult, QualityHold |
| Sales & dispatch | Customer, CustomerOrder, Dispatch (carries shipment/tracking fields) |
| Platform | IntegrationEvent, Job, IdempotencyRecord, Incident, IncidentEvent, AuditLog, Notification |

## Integrity rules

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

## Transactions & concurrency

| Operation | Isolation technique |
|---|---|
| Goods receipt | `SELECT … FOR UPDATE` on the PO, duplicate check, all lines + ledger + PO status in one transaction |
| Reservation | Conditional `UPDATE` on `StockBalance` (atomic check-and-reserve) |
| WO transitions | Row lock on the work order; any failure rolls back everything |
| PO/adjustment/hold decisions | Row lock + status check → no double approval |
| BOM activation | Lock the BOM's versions, obsolete previous ACTIVE, activate new |
| Refresh rotation | Conditional `updateMany(revokedAt = null)` — concurrent refreshes cannot both succeed |
| Jobs | `FOR UPDATE SKIP LOCKED` claim |

## Migrations & sequencing

```
prisma/migrations/
  20261220000000_init/                   tables, enums, indexes, FKs (Prisma conventions)
  20261220000100_integrity_constraints/  ledger trigger + CHECK constraints (hand-written SQL)
```

Rules: migrations are forward-only and additive; never edit an applied migration; destructive changes use expand → backfill → contract across separate releases; run `prisma migrate deploy` (never `dev`) in CI/production using the **direct** (non-pooled) Neon URL. CI applies all migrations to an empty database on every push and asserts the trigger exists.

> Note: the authoring sandbox could not download Prisma's schema-engine binary, so `20261220000000_init` was produced from the Prisma DMMF following Prisma's DDL conventions and verified by applying it and running the full test suite. Run `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma` once on a machine with network access to confirm zero drift.

## Backup / restore

See DEPLOYMENT.md (`pg_dump -Fc` / `pg_restore`, Neon branch restore).
