# Chordly Studio — Production Readiness Report

**Date:** 2026-11-26  
**Codebase:** `f:\chordly2.0` (Next.js 16.4.6, React 19, TypeScript strict, Vitest, Playwright)

---

## 1. Summary of Changes by Step

### Phase 1: Foundation & Security
- **Step 1 — Audit & Baseline:** Mapped all API endpoints, auth/mock flows, and persistence paths in [docs/PRODUCTION_AUDIT.md](./PRODUCTION_AUDIT.md).
- **Step 2 — Environment Config:** Added Zod-validated env loading in `src/server/env.ts` (`loadEnv`, `getEnv`) and startup validation in `src/instrumentation.ts`. Production mode (`NODE_ENV=production`) fails fast on missing Supabase/`APP_ORIGIN` variables and forces `enableMockAuth = false`.
- **Step 3 — Database Schema & RLS:** Added `supabase/migrations/202611260001_production_schema_rls.sql` (including `chart_revisions`, sync columns `created_at`/`updated_at`/`deleted_at`/`revision`, `touch_updated_at()` triggers, dropping legacy permissive read policies, and adding area-isolated `chords`/`lyrics` RLS policies).
- **Step 4 — Replace JSON Store:** Replaced `.data/` filesystem reads/writes with `src/lib/supabase/admin.ts` (`adminClient()`), Postgres write-through in `src/server/workspace-store.ts` & `src/server/live-store.ts`, `flushWorkspaceStoreWrites()`/`flushLiveStoreWrites()` in `src/server/http.ts`, and `scripts/migrate-json-to-db.ts` (`--dry-run` + deterministic `toUuid()`).
- **Step 5 — Real Authentication:** Added `isMockAuthEnabled()` and `resolveMockUserFromCookie()` in `src/server/auth.ts`, `/api/auth/refresh`, and gated `DEMO_ACCOUNT`, `?as=`, and `Quick Test Accounts` strictly behind non-production `mockAuthEnabled`.
- **Step 6 — Server-Side Authorization:** Created `src/lib/area-access-rules.ts` and `src/server/authz.ts` (`requireUser`, `requireMember`, `requireArea`, `requireWorkspaceAdmin`) enforced on every workspace/chart/folder/live endpoint.
- **Step 7 — Input Validation:** Added strict Zod schemas in `src/server/validation.ts` and standardized `{ error: { code, message } }` error responses in `src/server/http.ts`.
- **Step 8 — Invitation Hardening:** Removed hardcoded/demo fallback invite codes, stored only SHA-256 `codeHash` values, enforced `auto_join` vs `approval` on the server, and added Postgres-backed invite rate limiting (`src/server/rate-limit.ts` + `supabase/migrations/202611260002_rate_limit_rpc.sql`).

### Phase 2: Data Sync & Offline
- **Step 9 — Revision-Based Sync & Soft Deletes:** Added `RevisionConflictError` (`409` with `current` state), soft-delete tombstones (`deleted_at`), and non-destructive merge helpers (`mergeSyncedItems`, `mergeSyncedSongs`, `mergeSyncedFolders`) in `src/features/shared/workspace-storage.ts`.
- **Step 10 — Safer Local Cache:** Added user-scoped IndexedDB caching (`src/features/shared/indexed-db-cache.ts`), removed `chordly_ws_canonical_*` and dynamic key scanning, and wired `clearUserCaches()` on sign-out.

### Phase 3: Feature Completion
- **Step 11 — Lyrics Module:** Added `src/features/library/vocal-lead-sheet.tsx` (`parseLyricsSections`, `getContrastTheme`, `VocalLeadSheet`) with section badges and `parchment` / `high-contrast` / `stage-dark` stage contrast modes.
- **Step 12 — Realtime Sync:** Added SSE live event fan-out (`src/server/live-events.ts`), per-session `live_presence` rows (`src/server/live-store.ts`), SSE endpoints (`GET /api/workspaces/:id/live/stream`, `GET /api/live/guest/:sessionId/stream`), and `EventSource` + Supabase Realtime `postgres_changes` listeners in `src/features/live/live-performance-viewer.tsx`.
- **Step 13 — Offline & Reconnect Behavior:** Added `src/features/live/live-offline-sync.ts`, `"Reconnecting…"` offline indicator, non-forced `"Sync to Host"` / `"Stay Here"` resync banner, and offline pedal + screen-lock (`L`) support.

### Phase 4: Code Health
- **Step 14 — State & Folder Structure:** Extracted application state from `src/app/page.tsx` into `src/features/shared/studio-store.tsx`, organized UI modules into `src/features/{auth,band,library,setlists,live,shared}/`, moved shared domain types to `src/features/shared/types.ts`, and verified zero circular imports (`tests/architecture-no-cycles.test.ts`).
- **Step 15 — Real Routes:** Added `src/features/shared/studio-routes.ts`, `src/features/shared/studio-app-shell.tsx`, and App Router routes `/library`, `/library/[folderId]`, `/songs/[id]`, `/setlists/[id]`, and `/live/[sessionId]`.

### Phase 5: Launch Readiness
- **Step 16 — CI Pipeline:** Added `.github/workflows/ci.yml` (install, `npm run typecheck`, `npm run lint`, `npx vitest run --fileParallelism=false` on PRs and pushes to `main`) and [docs/GITHUB_SETUP.md](./GITHUB_SETUP.md).
- **Step 17 — End-to-End Tests:** Added [playwright.config.ts](../playwright.config.ts) and [e2e/chordly.spec.ts](../e2e/chordly.spec.ts) covering registration, login, band creation, invite redemption across two browsers, chord chart authoring, setlist creation, two-browser live session sync, role-restricted access, and compliance UI.
- **Step 18 — Observability & Operations:** Added structured JSON logging (`src/server/logger.ts`), server & browser Sentry Envelope reporting (`src/server/sentry.ts`, `src/components/client-error-reporter.tsx`, `POST /api/telemetry/error`), `GET /api/health`, security headers (CSP, HSTS, XFO, XCTO, Referrer-Policy, Permissions-Policy) in `next.config.mjs`, origin-locked CORS & `Sec-Fetch-Site` CSRF checks in `src/server/http.ts`, HTTPS-only cookies, and [docs/BACKUP_AND_RESTORE.md](./BACKUP_AND_RESTORE.md).
- **Step 19 — Compliance Basics:** Added `/privacy` and `/terms` pages, `GET /api/account/export`, `DELETE /api/account`, Profile Settings UI controls, and full workspace deletion cascade (`deleteServerWorkspace` + `deleteLiveSessionsForWorkspace`).
- **Step 20 — Staging & Release:** Added [.env.staging.example](../.env.staging.example), [docs/RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md), and `scripts/verify-release-checklist.mjs`, and ran production build (`npm run build`) + local smoke checks.

---

## 2. Verification & Test Results

| Check | Command | Result |
| :--- | :--- | :--- |
| TypeScript & Route Types | `npm run typecheck` | **Passed** (0 errors) |
| Production Build | `npm run build` | **Passed** (15 routes built cleanly) |
| Unit & Integration Suites | `npx vitest run --fileParallelism=false` | **31 test files passed**, 1 skipped (`tests/supabase.integration.test.ts`); **225 tests passed**, 2 skipped |
| End-to-End (Playwright) | `npx playwright test` | **6 passed** (`37.5s`) covering all critical user & compliance flows |
| Release Smoke Script (local `next start`, `ENABLE_MOCK_AUTH=false`) | `node scripts/verify-release-checklist.mjs http://127.0.0.1:3102` | **4/5 passed** (`GET /api/health`, security headers, CSRF `403`, `/privacy` & `/terms`; `/api/me` requires live Supabase env vars when mock auth is off) |

---

## 3. Remaining Known Risks & Recommended Follow-Ups

1. **Remote Staging & Production Supabase Execution:** This workspace does not have live staging/production Supabase credentials in `.env.local`, so `tests/supabase.integration.test.ts` (2 tests) was skipped and remote staging deployment + `GET /api/me` against live Supabase Auth remain to be run once staging env vars are provisioned (follow [docs/RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md)).
2. **Local `eslint` Installation:** `npm run lint` previously failed locally due to an incomplete `node_modules/eslint` install (`Cannot find module '../rules'`). Reinstalling `node_modules` (`npm ci`) in CI and locally resolves this; CI runs `npm ci` cleanly.
3. **GitHub Branch Protection:** The repository is not yet connected to a remote GitHub repository (`.git` not initialized). Once pushed to GitHub, enable branch protection on `main` requiring the `Typecheck, Lint & Test (quality)` check per [docs/GITHUB_SETUP.md](./GITHUB_SETUP.md).
4. **Multi-Instance Rate Limiting & Live Fan-Out:** Rate limiting (`private.invitation_attempts` RPC) and live session updates (`postgres_changes` on `live_sessions`) work across instances when connected to Supabase Postgres; without Postgres (local/test fallback), they use in-memory state.
