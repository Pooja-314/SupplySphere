# Security

## Authentication
* bcrypt (cost 10) password hashes; generic `INVALID_CREDENTIALS` for unknown user or wrong password (dummy hash keeps timing similar).
* Access token: HS256 JWT, 15 min, held in memory by the SPA. The API re-loads the user on every request, so deactivation and role changes apply immediately.
* Refresh token: 48 random bytes, stored only as SHA-256 hash, single use. Each refresh rotates it; presenting an already-rotated token revokes the whole token family (theft detection). Logout and deactivation revoke all tokens.
* Login rate limit 20 / 15 min per IP; global API limit (default 300 / min).

## Authorization (backend only)
Role → permission matrix in `apps/api/src/lib/permissions.ts` (also served at `GET /users/permissions` and shown on the Users page). Every route declares `requirePerm(...)`; the UI only hides what the API would refuse anyway.

| Permission | Admin | Procurement | Supplier | Warehouse | Planner | Quality | Finance |
|---|---|---|---|---|---|---|---|
| po:write | ✓ | ✓ | | | | | |
| po:approve | ✓ | ✓ (≤ ₹2.5 L) | | | | | ✓ (≤ ₹10 L) |
| po:acknowledge | ✓ | | ✓ (own) | | | | |
| receipt:write | ✓ | | | ✓ (assigned WH) | | | |
| inventory:write / adjustment:create | ✓ | | | ✓ (assigned WH) | | | |
| adjustment:approve / ledger reverse | ✓ | | | | | | ✓ |
| bom:write / wo:write / wo:execute | ✓ | | | | ✓ | | |
| quality:write / quality:release | ✓ | | | | | ✓ | |
| dispatch:write | ✓ | | | ✓ | | | |
| incident:manage | ✓ | | | | ✓ | | |
| audit:read | ✓ | | | | | | ✓ |
| user:manage / job:manage | ✓ | | | | | | |

Resource-level rules:
* **Supplier isolation** — supplier users are forced to their own `supplierId`; another supplier's PO/supplier record returns **404** (no existence leak) regardless of URL or query parameters; draft/pending POs are hidden.
* **Warehouse scoping** — warehouse operators can only read/write their assigned warehouses (`UserWarehouse`); list endpoints are filtered, explicit foreign IDs return 403.
* **Approval limits** — PO approval checks `total ≤ approvalLimit` (admin with no limit = unlimited; other roles without a limit cannot approve).
* **Segregation of duties** — cannot approve your own PO or stock adjustment.
* **Quality release** — only `quality:release` may release/rework/scrap a hold; held or pending batches can never be planned, readied or shipped.

## Input & output safety
Zod validation on every body/query (422 with field details); Pydantic on the Python side; parameterised SQL only (Prisma / tagged templates / psycopg params); 1 MB body limit; helmet headers; CORS allow-list; central error handler returns `{ code, message, requestId }` — never stack traces or SQL; logs redact authorization headers, passwords and tokens; CSV export escapes formula-leading cells; webhooks verified with timing-safe HMAC.

## Audit
Every state change writes `AuditLog` (actor, action, entity, before/after JSON, request id). Ledger rows record the creating user. Incident corrections are audited and timelined.

## Secrets
No secrets in Git (`.gitignore`, CI check, gitleaks). `.env.example` and `.env.production.example` contain placeholders only. Production secrets live in Render/Cloudflare/GitHub secret stores. Rotate `JWT_ACCESS_SECRET` to invalidate all access tokens.

## Assumptions & limitations
* Demo credentials are public by design — change them and never seed production.
* Refresh token in `localStorage` is an XSS trade-off chosen for cross-site free hosting (see ARCHITECTURE.md). With a shared parent domain, switch to an httpOnly `SameSite=Strict` cookie.
* Rate limiting is in-memory per instance (fine for a single free instance; use a shared store when scaling out).
* Dev-only tooling (vitest 2, serve, esbuild via vite) has advisories in `npm audit` without `--omit=dev`; none is shipped in production images. CI gates on production dependencies.
* No MFA, password reset or account lockout beyond rate limiting.

## Reporting
Please report vulnerabilities privately to the repository owner rather than opening a public issue.
