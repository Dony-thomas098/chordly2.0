# Chordly 2.0 — Architecture, Features & Module Specification

## 1. Overview & Architecture Philosophy

**Chordly Studio** is a collaborative music ministry and worship band application designed for live performance, chord chart authoring, vocal lead sheet preparation, setlist management, and multi-device band synchronization.

It is built around three core architectural tenets:
1. **Instrument & Vocal Role Isolation**: Musicians (instrumentalists) and vocalists (singers) work from distinct specialized views (Chords vs. Lyrics), enforced both in the UI and server-side via [src/lib/area-access-rules.ts](./src/lib/area-access-rules.ts), [src/server/authz.ts](./src/server/authz.ts), and Supabase Postgres RLS.
2. **Workspace & Band Boundaries**: Strict isolation between personal workspaces and collaborative band workspaces, with revision-based sync (`409` conflict detection), soft-delete tombstones, and cascading workspace deletion.
3. **Resilient Offline-First Client & Server Persistence**: User-scoped IndexedDB/localStorage caching paired with Supabase Postgres persistence and real-time SSE + Supabase Realtime (`postgres_changes`) synchronization.

---

## 2. Technology Stack

- **Framework**: Next.js 16.4.6 (App Router, Turbopack, React 19)
- **Language**: TypeScript (Strict typing, `next typegen`)
- **Styling**: CSS Modules with Dark Studio Theme
- **Backend & Storage**:
  - Supabase Auth & PostgreSQL (`supabase/migrations/`) with `adminClient()` write-through (`src/server/workspace-store.ts`, `src/server/live-store.ts`)
  - User-scoped IndexedDB & `localStorage` offline cache (`src/features/shared/indexed-db-cache.ts`, `src/features/shared/workspace-storage.ts`)
- **Observability & Security**:
  - Structured JSON logger (`src/server/logger.ts`), Sentry Envelope reporting (`src/server/sentry.ts`, `src/components/client-error-reporter.tsx`), `/api/health`, `/api/telemetry/error`
  - CSP, HSTS, origin-locked CORS, `Sec-Fetch-Site` + `Origin` CSRF checks, HTTPS-only cookies
- **Testing**:
  - Vitest (31 active test files + 1 live-Supabase integration suite, 225+ tests)
  - Playwright (6 end-to-end specs in `e2e/chordly.spec.ts`)

---

## 3. Directory & File Structure

```text
chordly2.0/
├── .github/workflows/ci.yml              # PR & main CI pipeline (typecheck, lint, vitest)
├── docs/
│   ├── BACKUP_AND_RESTORE.md             # Postgres backup, PITR, pg_dump/pg_restore runbook
│   ├── GITHUB_SETUP.md                   # Git init & branch protection setup guide
│   ├── PRODUCTION_AUDIT.md               # Initial audit & route inventory
│   ├── PRODUCTION_READINESS_REPORT.md    # 20-step production readiness report
│   └── RELEASE_CHECKLIST.md              # Staging & production launch checklist
├── e2e/
│   └── chordly.spec.ts                   # Playwright E2E critical & compliance flows
├── scripts/
│   ├── migrate-json-to-db.ts             # Idempotent legacy .data JSON -> Postgres migration
│   └── verify-release-checklist.mjs      # Live HTTP release checklist smoke verifier
├── supabase/migrations/
│   ├── 202611260001_production_schema_rls.sql
│   └── 202611260002_rate_limit_rpc.sql
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── [...path]/route.ts        # Main REST & SSE API router
│   │   │   ├── account/route.ts          # Account deletion (DELETE /api/account)
│   │   │   ├── account/export/route.ts   # Personal data export (GET /api/account/export)
│   │   │   ├── health/route.ts           # Health check (GET /api/health)
│   │   │   └── telemetry/error/route.ts  # Browser error reporting (POST /api/telemetry/error)
│   │   ├── auth/callback/route.ts        # Supabase OAuth / email callback
│   │   ├── library/page.tsx              # /library route
│   │   ├── library/[folderId]/page.tsx   # /library/[folderId] route
│   │   ├── live/[sessionId]/page.tsx     # /live/[sessionId] route
│   │   ├── privacy/page.tsx              # Privacy Policy page
│   │   ├── setlists/[id]/page.tsx        # /setlists/[id] route
│   │   ├── songs/[id]/page.tsx           # /songs/[id] route
│   │   ├── terms/page.tsx                # Terms of Service page
│   │   ├── layout.tsx                    # Root layout + ClientErrorReporter
│   │   └── page.tsx                      # Root page composing StudioAppShell
│   ├── components/
│   │   └── client-error-reporter.tsx     # Global window.onerror / unhandledrejection reporter
│   ├── features/
│   │   ├── auth/                         # AuthScreen & styles
│   │   ├── band/                         # Create/Join Band, Manage Band, area access helpers
│   │   ├── library/                      # LibraryView, ChordEditor, ChordViewer, VocalLeadSheet
│   │   ├── live/                         # LivePerformanceViewer, LiveSessionManager, offline sync
│   │   ├── setlists/                     # SetlistView, SetlistPresent
│   │   └── shared/                       # StudioProvider, StudioAppShell, HomePage, Sidebar, storage
│   ├── lib/
│   │   ├── area-access-rules.ts          # Shared RBAC & area permission rules
│   │   └── supabase/                     # admin.ts, browser.ts, server.ts
│   └── server/                           # env, auth, authz, http, logger, sentry, rate-limit, stores
└── tests/                                # 32 Vitest suites (31 active + 1 gated integration)
```

---

## 4. Verification & Automated Test Suites

The repository contains **31 active Vitest test suites** (**225 tests passing**), **1 live-Supabase integration suite** (`tests/supabase.integration.test.ts`, 2 tests skipped without live DB env vars), and **1 Playwright E2E suite** (**6 tests passing**).

| Test Suite | Focus Area |
| :--- | :--- |
| [tests/auth.test.ts](./tests/auth.test.ts) | Mock auth gating, cookie resolution, production unreachable checks |
| [tests/authz.test.ts](./tests/authz.test.ts) | Server-side `requireUser`, `requireMember`, `requireArea`, `requireWorkspaceAdmin` |
| [tests/validation.test.ts](./tests/validation.test.ts) | Strict Zod validation schemas and malformed payload rejection |
| [tests/http.test.ts](./tests/http.test.ts) | Standard `{ error: { code, message } }` responses and `handle()` |
| [tests/env.test.ts](./tests/env.test.ts) | Fail-fast production env validation and `enableMockAuth` override |
| [tests/schema-migrations.test.ts](./tests/schema-migrations.test.ts) | Postgres schema, triggers, and area-isolated RLS migration checks |
| [tests/no-file-store.test.ts](./tests/no-file-store.test.ts) | Verifies no `node:fs` / `.data` file-store remains in `src/` |
| [tests/invitations-hardening.test.ts](./tests/invitations-hardening.test.ts) | Invite rate limiting, hashed codes, `auto_join` vs `approval` |
| [tests/invitation-preview.test.ts](./tests/invitation-preview.test.ts) | Pre-redemption invitation preview resolution |
| [tests/sync-revisions.test.ts](./tests/sync-revisions.test.ts) | `409` revision conflicts, soft-delete tombstones, merge logic |
| [tests/local-cache-isolation.test.ts](./tests/local-cache-isolation.test.ts) | User-scoped IndexedDB/localStorage cache isolation & sign-out cleanup |
| [tests/lyrics-module.test.ts](./tests/lyrics-module.test.ts) | `VocalLeadSheet` section parsing & stage contrast modes |
| [tests/live-store.test.ts](./tests/live-store.test.ts) | Live session state, per-session `live_presence`, SSE event publishing |
| [tests/live-offline-reconnect.test.ts](./tests/live-offline-reconnect.test.ts) | Offline navigation, reconnect prompt, non-forced host sync |
| [tests/live-guest-codes.test.ts](./tests/live-guest-codes.test.ts) | 8-character guest live join codes |
| [tests/live-lyric-section.test.ts](./tests/live-lyric-section.test.ts) | Live lyric section tracking |
| [tests/quick-set-live-sync.test.ts](./tests/quick-set-live-sync.test.ts) | Quick-set live session creation and song transitions |
| [tests/band-area-isolation.test.ts](./tests/band-area-isolation.test.ts) | Singer/instrument area isolation |
| [tests/band-workspace-isolation.test.ts](./tests/band-workspace-isolation.test.ts) | Personal vs band workspace separation |
| [tests/band-permissions-transfer.test.ts](./tests/band-permissions-transfer.test.ts) | Ownership transfer and permission updates |
| [tests/workspace-deletion.test.ts](./tests/workspace-deletion.test.ts) | Workspace deletion and full cascade (charts, folders, members, invites, live) |
| [tests/chord-editor-module3.test.ts](./tests/chord-editor-module3.test.ts) | Bar-based chord editor, transposition, undo/redo |
| [tests/library-module2.test.ts](./tests/library-module2.test.ts) | Folder tree, search, favorites, bulk actions |
| [tests/setlist-module.test.ts](./tests/setlist-module.test.ts) | Setlist creation, ordering, present mode |
| [tests/song-tab-bar.test.ts](./tests/song-tab-bar.test.ts) | Multi-song tab bar management |
| [tests/nav-state.test.ts](./tests/nav-state.test.ts) | Deep linking and back-navigation history |
| [tests/routes.test.ts](./tests/routes.test.ts) | Real App Router path parsing (`/library`, `/songs`, `/setlists`, `/live`) |
| [tests/architecture-no-cycles.test.ts](./tests/architecture-no-cycles.test.ts) | Verifies zero circular imports across `src/` |
| [tests/ci-workflow.test.ts](./tests/ci-workflow.test.ts) | Validates `.github/workflows/ci.yml` quality gates |
| [tests/observability-security.test.ts](./tests/observability-security.test.ts) | `/api/health`, structured logs, Sentry, CORS/CSRF, security headers, telemetry |
| [tests/compliance.test.ts](./tests/compliance.test.ts) | `/privacy`, `/terms`, `GET /api/account/export`, `DELETE /api/account` |
| [tests/supabase.integration.test.ts](./tests/supabase.integration.test.ts) | Live Supabase RLS & storage integration (runs when env vars are set) |
| [e2e/chordly.spec.ts](./e2e/chordly.spec.ts) | Playwright E2E flows (6 tests: auth, band/invite, charts/setlists, live sync, RBAC, compliance) |

To run all verification suites:
```bash
npm run typecheck
npx vitest run --fileParallelism=false
npx playwright test
```
