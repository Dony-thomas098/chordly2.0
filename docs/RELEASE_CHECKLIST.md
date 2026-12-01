# Chordly Studio — Staging & Production Release Checklist

Run this checklist against the **staging** environment before promoting any release to **production**.

## 1. Environment Variables Set
- [ ] `NODE_ENV=production` is set.
- [ ] `APP_ORIGIN` matches the exact HTTPS origin (`https://staging.chordly.studio` or production domain).
- [ ] `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`), and `SUPABASE_SERVICE_ROLE_KEY` point to the **dedicated staging database** (never shared with production).
- [ ] Startup validation passes (`src/instrumentation.ts` → `getEnv()`).

## 2. Database Migrations Applied
- [ ] `supabase/migrations/202611260001_production_schema_rls.sql` applied to the target database.
- [ ] `supabase/migrations/202611260002_rate_limit_rpc.sql` applied (`private.invitation_attempts` + `check_and_record_invitation_attempt` RPC).
- [ ] Legacy JSON migration (`npx tsx scripts/migrate-json-to-db.ts --dry-run` then live, if migrating legacy `.data`) completed without errors.

## 3. Mock Auth Off
- [ ] `ENABLE_MOCK_AUTH=false` (enforced automatically by `loadEnv()` when `NODE_ENV=production`).
- [ ] `GET /api/me` returns `"mockAuthEnabled": false`.
- [ ] `Quick Test Accounts` and `?as=` persona switching are absent from `/`.

## 4. RLS & Security Controls Verified
- [ ] Legacy permissive read policies (`folder_read`, `chart_read`, `setlist_read`, `setlist_item_read`) are dropped.
- [ ] Area-isolated RLS policies for `chords` and `lyrics` are active in Postgres.
- [ ] Security headers (`Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`) are present on responses.
- [ ] Foreign-origin `POST` requests are rejected with `403 invalid_origin`.

## 5. Backups On
- [ ] Automated daily backups (and PITR for production) are enabled in **Supabase Dashboard → Database → Backups**.
- [ ] Procedure in [docs/BACKUP_AND_RESTORE.md](./BACKUP_AND_RESTORE.md) is verified.

## 6. Monitoring On
- [ ] `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` are configured for staging/production.
- [ ] `LOG_LEVEL=info` structured JSON logs are active.
- [ ] `GET /api/health` returns `200 OK` with `"status": "ok"` and `"database": "connected"`.

## 7. Automated & Smoke Tests Passed
- [ ] `npm run typecheck` passes with 0 errors.
- [ ] `npx vitest run --fileParallelism=false` passes all unit/integration suites.
- [ ] `npx playwright test` passes all E2E suites.
- [ ] `node scripts/verify-release-checklist.mjs <TARGET_URL>` passes all live HTTP checks against staging.
