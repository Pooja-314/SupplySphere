# Deployment (strictly ₹0 / $0)

![Deployment](docs/diagrams/deployment.png)

| Component | Provider (free plan) | Verified limits (Dec 2026) |
|---|---|---|
| Frontend | Cloudflare Pages Free | 500 builds / month, 1 concurrent build, 20,000 files / site, unlimited static requests & bandwidth |
| Express API | Render Free Web Service (Docker) | 750 free instance-hours per workspace per month; spins down after 15 min without traffic, ~1 min cold start; ephemeral filesystem; free services suspended for the rest of the month if hours run out; **no free background workers** |
| FastAPI | Render Free Web Service (Docker) | shares the same 750 hours |
| PostgreSQL | Neon Free | 1 GB storage / project, 100 CU-hours / project / month, scale-to-zero after 5 min (fixed), 5 GB egress, no credit card |
| Redis | not deployed | local Docker only; the app runs fully without it |
| Background jobs | PostgreSQL queue, in-process (`RUN_WORKER_INLINE=true`) | runs only while the API is awake |

Sources: render.com/docs/free, neon.com/faqs/free-plan-limits-and-quotas, developers.cloudflare.com/pages/platform/limits.

**Never select a paid instance type, never add a payment method.** `render.yaml` declares only `plan: free`, `autoDeploy: false`, and no Render Postgres (free Render Postgres expires after 30 days — don't use it). Two free services that stay awake 24/7 would need ~1,440 h > 750 h; normal idle spin-down keeps usage inside the allowance — do **not** add keep-alive pingers.

## 1. Neon (database)
1. Create a project (Postgres 16) and database `supplysphere`. Copy both connection strings: **pooled** (`-pooler` host, for the API) and **direct** (for migrations). Both end in `?sslmode=require`.
2. Create a read-only role for analytics:
   ```sql
   CREATE ROLE analytics_ro LOGIN PASSWORD '…';
   GRANT CONNECT ON DATABASE supplysphere TO analytics_ro;
   GRANT USAGE ON SCHEMA public TO analytics_ro;
   GRANT SELECT ON ALL TABLES IN SCHEMA public TO analytics_ro;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO analytics_ro;
   ```
3. Apply migrations from your machine or CI: `cd apps/api && DATABASE_URL=<direct> npx prisma migrate deploy`.
4. Optional demo data (demo environments only): `DATABASE_URL=<direct> npm run db:seed -w apps/api`.

Connection management: the API pool is capped at 5 (`apps/api/src/lib/prisma.ts`), analytics at 3; Neon's pooler fans in. Render → Neon is ordinary outbound TLS on 5432 (Neon is external to Render; Render bills outbound bandwidth against the free allowance). First query after Neon scale-to-zero adds ~0.5–1 s.

## 2. Render (API + analytics)
1. New → Blueprint → select the repo (uses `render.yaml`).
2. Set `sync:false` vars: `DATABASE_URL` (Neon pooled, API), `DATABASE_URL` (analytics read-only role), `CORS_ORIGINS` (your Pages URL). `JWT_ACCESS_SECRET` is generated once and shared with analytics.
3. Health checks use `/ready`. HTTPS is provided by Render.
4. Copy each service's **Deploy Hook** URL for GitHub Actions.

## 3. Cloudflare Pages (frontend)
Build command `npm ci && npm run build -w apps/web`, output directory `apps/web/out`, env vars `NEXT_PUBLIC_API_URL=https://supplysphere-api.onrender.com/api/v1`, `NEXT_PUBLIC_ANALYTICS_URL=https://supplysphere-analytics.onrender.com/api/v1`, `NODE_VERSION=22`. `public/_headers` sets security and caching headers.

## 4. GitHub Actions deploy (optional)
`.github/workflows/deploy.yml` runs on tags / manual dispatch and **skips cleanly** unless these secrets exist: `NEON_DIRECT_DATABASE_URL`, `RENDER_DEPLOY_HOOK_API`, `RENDER_DEPLOY_HOOK_ANALYTICS`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`; variables `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_ANALYTICS_URL`, `API_HEALTH_URL`, `CF_PAGES_PROJECT`. Order: migrate → deploy hooks → build → Pages publish → smoke test. CI never depends on it.

## Production configuration
See `.env.production.example` and `docker-compose.prod.yml` (external DB, no Redis, secrets required via `${VAR:?}`, memory limits, worker inline). Production differences: `NODE_ENV=production`, `DB_SSL=true`, strict `CORS_ORIGINS`, generated secrets, no seed.

## Backup & restore
```bash
pg_dump  "$DIRECT_DATABASE_URL" -Fc -f supplysphere-$(date +%F).dump      # export
pg_restore --clean --no-owner -d "$TARGET_DATABASE_URL" supplysphere-2026-12-20.dump
```
Neon also offers point-in-time restore within the free plan's restore window and branching (create a branch from a timestamp, verify, then promote). Test restores on a branch first. The ledger trigger is restored with the schema; `pg_restore` of data works because COPY does not fire UPDATE triggers.

## Monitoring
Render logs (structured JSON with `requestId`), `/health` + `/ready`, Settings page in the app (API/DB/cache/analytics status, failed jobs with retry), Neon usage dashboard for CU-hours/storage.

## Status
The application is **deployment-ready but not deployed** by the author: no Render/Neon/Cloudflare credentials were available in the build environment. No live URL is claimed.
