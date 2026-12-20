# API documentation

| Resource | Location |
|---|---|
| Swagger UI (live) | `http://localhost:4000/api/docs` |
| OpenAPI JSON (live) | `GET /api/v1/openapi.json` · committed copy `docs/api/openapi.json` |
| Postman collection | `docs/api/SupplySphere.postman_collection.json` (run **Auth → Log in** first; token is stored automatically) |
| Analytics / MRP (FastAPI) | `http://localhost:8000/docs` (Swagger) · `/redoc` |

The spec is generated from one route table (`apps/api/src/openapi.ts`). `test/api-contract.test.ts` walks Express' router and fails if any route is undocumented or any documented route does not exist. Regenerate files with `npm run openapi -w apps/api`.

## Versioning
All endpoints live under `/api/v1`. Breaking changes ship as `/api/v2` alongside v1; additive fields are non-breaking.

## Authentication
```http
POST /api/v1/auth/login
{ "email": "planner@supplysphere.demo", "password": "Demo@12345" }
→ 200 { "data": { "accessToken": "eyJ…", "refreshToken": "q3…", "user": { "role": "PRODUCTION_PLANNER", "permissions": ["wo:execute", …] } } }

Authorization: Bearer <accessToken>        # all other endpoints (also accepted by the analytics service)
POST /api/v1/auth/refresh { "refreshToken": "…" }   # rotates; reusing an old token → 401 REFRESH_REUSED
POST /api/v1/auth/logout  { "refreshToken": "…" }
```

## Pagination, filtering, sorting
List endpoints accept `page`, `pageSize` (≤100), `q`, `status` (comma list allowed for work orders), `sort`, `order=asc|desc`:
```http
GET /api/v1/production/work-orders?status=PLANNED,IN_PROGRESS&sort=priority&order=asc&page=1&pageSize=20
→ { "data": [ … ], "meta": { "page": 1, "pageSize": 20, "total": 37, "totalPages": 2 } }
```

## Errors
```json
{ "error": { "code": "INSUFFICIENT_STOCK", "message": "Not enough unreserved stock for this movement",
             "details": { "requested": 6, "onHand": 5, "reserved": 0 }, "requestId": "3b8c…" } }
```
| Status | Typical codes |
|---|---|
| 400 | BAD_REQUEST, INVALID_JSON, BAD_IDEMPOTENCY_KEY |
| 401 | UNAUTHENTICATED, INVALID_TOKEN, INVALID_CREDENTIALS, REFRESH_REUSED, INVALID_SIGNATURE |
| 403 | FORBIDDEN, APPROVAL_LIMIT_EXCEEDED |
| 404 | NOT_FOUND (also returned for other suppliers' records) |
| 409 | INVALID_TRANSITION, INSUFFICIENT_STOCK, INSUFFICIENT_MATERIAL, DUPLICATE_RECEIPT, OVER_RECEIPT, BATCH_BLOCKED, BOM_INVALID, ALREADY_REVERSED, DUPLICATE_IMPORT |
| 422 | VALIDATION_ERROR (Zod field errors) |
| 502 | CARRIER_ERROR, SUPPLIER_API_FAILED |

## Key examples

**Create & approve a PO**
```http
POST /api/v1/procurement/purchase-orders
{ "supplierId": "…", "warehouseId": "…", "expectedDate": "2027-01-10", "lines": [{ "itemId": "…", "qty": 100, "unitPrice": 42.5 }] }
POST /api/v1/procurement/purchase-orders/{id}/submit
POST /api/v1/procurement/purchase-orders/{id}/approve      # as finance (limit + not creator)
```

**Goods receipt (idempotent)**
```http
POST /api/v1/procurement/goods-receipts
Idempotency-Key: gr-6f1c…
{ "poId": "…", "deliveryNote": "DN-1001", "lines": [{ "poLineId": "…", "receivedQty": 50, "rejectedQty": 2 }] }
→ 201 receipt; repeat with same key → 201 replay (Idempotent-Replay: true); same delivery note, new key → 409 DUPLICATE_RECEIPT
```

**Work-order transition**
```http
POST /api/v1/production/work-orders/{id}/transition { "to": "MATERIALS_RESERVED" }
→ 409 INSUFFICIENT_MATERIAL { details: { shortages: [{ sku, qty, available, shortage }] } }
```

**Quality result & hold release**
```http
POST /api/v1/quality/inspections/{id}/result { "sampleSize": 10, "defectsFound": 2, "defectClass": "MAJOR", "results": [ … ] }   # → batch HOLD
POST /api/v1/quality/holds/{id}/resolve { "action": "RELEASE", "note": "MRB use-as-is" }                                      # quality:release only
```

**MRP (FastAPI)**
```http
GET  /api/v1/mrp/plan?horizonDays=60&includeForecast=true
POST /api/v1/mrp/run   { "today": "2027-01-04", "items": [...], "boms": {...}, "demands": [...], "receipts": [...] }
GET  /api/v1/analytics/supplier-performance?page=1&pageSize=20
```
Analytics endpoints: supplier-performance, inventory-aging, inventory-turnover, production-yield, production-downtime, order-fulfillment, quality-rejection, stock-shortage, procurement-expenditure (`groupBy=month|supplier|category`), production-efficiency. Planning: mrp/plan, mrp/run, mrp/shortages, planning/forecast, planning/reorder-points, planning/capacity.

## Webhooks
`POST /api/v1/integrations/webhooks/supplier-asn` with header `X-Signature: hex(HMAC_SHA256(SUPPLIER_WEBHOOK_SECRET, rawBody))`.
```json
{ "eventId": "ASN-0001", "poNumber": "PO-20261220-AB12C", "shipDate": "2027-01-02", "expectedDelivery": "2027-01-05" }
```
`202` first delivery (queued `PROCESS_ASN` job updates the PO expected date); `200 {duplicate:true}` for re-deliveries; `401` for bad signatures. Unknown PO → event `FAILED` (no retry storm).

Sandbox supplier API (simulating the supplier side): `POST /sandbox/supplier/quote` with `X-Api-Key: sandbox-supplier-key`, `simulate=ok|error|timeout`.
