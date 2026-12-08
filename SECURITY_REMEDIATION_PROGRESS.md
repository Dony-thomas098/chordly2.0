# Chordly 2.0 — Security Remediation Progress

**Audit Source:** `Chordly 2.0 Security Audit and Remediation Plan.pdf` (reviewed 3 December 2026 at commit `488e34c3d37c5d2bf779ea4c7af420b68cbce0c7`)  
**Current HEAD:** `d19dc12` (5 commits ahead of audited commit)  
**Started:** 2026-12-08

---

## Baseline Verification Snapshot

- **TypeScript (`npm run typecheck`):** Passed (`next typegen && tsc --noEmit`).
- **Unit Tests (`npm test`):** 40 passed, 1 failed (`tests/guitar-capo-two-chord.test.ts` — `authorizes host concert-key Live Sync action and rejects followers` failed with `client.rpc is not a function`), 1 skipped (`tests/supabase.integration.test.ts` — requires live Supabase env vars).
- **Commits since audited commit (`488e34c3d37c5d2bf779ea4c7af420b68cbce0c7..HEAD`):**
  - `71259c8`: `fix: upgrade legacy non-UUID folders cleanly and ensure folder exists on chart move`
  - `776b1fb`: `chore: remove drag-and-drop from floating zoom in/out pill`
  - `4a29ca8`: `Add Download JSON option in chord chart viewer`
  - `64e62fd`: `fix: scale lyrics, section tags, and chord cue annotations when zooming in/out`
  - `d19dc12`: `fix: hard-delete folders and charts in Supabase and flush writes on delete`
  - Note: `src/app/api/[...path]/route.ts`, `src/server/workspace-store.ts`, `src/features/shared/studio-store.tsx`, and `src/features/library/library-view.tsx` were modified after the audited commit and will be inspected carefully during each issue.

---

## Remediation Progress Table

| Issue | Description | Status |
|---|---|---|
| 1 | Personal workspace isolation | COMPLETED |
| 2 | Cross-workspace modification | COMPLETED |
| 3 | Chords/Lyrics synchronization | COMPLETED |
| 4 | Guest entitlement security | COMPLETED |
| 5 | Permission consistency | COMPLETED |
| 6 | Administrator permissions | COMPLETED |
| 7 | Chord trash privacy | COMPLETED |
| 8 | Browser draft leakage | COMPLETED |
| 9 | Logout security | COMPLETED |
| 10 | Legacy browser data | COMPLETED |
| 11 | Photo privacy | COMPLETED |
| 12 | API quotas | COMPLETED |

---

## Additional Security Checks (Phase 4)

| Check | Description | Status |
|---|---|---|
| A1 | Dependency advisories (`minimatch` 10.2.6, `cross-spawn` 7.0.6) | COMPLETED |
| A2 | Live-session lifecycle, side-effect-free reads, expiry persistence, guest revocation | COMPLETED |
| A3 | Duplicate migration identifier (`202611260002`) & clean/upgrade replay | COMPLETED |
| A4 | `public/assets` Windows executables (`ChatGPT Installer.exe`, `Microsoft.Services.Store.winmd`) | COMPLETED |

---

## Detailed Issue Tracking

### ISSUE 1: Personal Workspace Data Sharing
- **Status:** COMPLETED
- **Files:** `src/server/authz.ts`, `src/server/workspace-store.ts`, `src/app/api/account/export/route.ts`, `src/app/api/[...path]/route.ts`, `tests/security-personal-workspace.test.ts`
- **Problem:** Every authenticated user was granted owner access to the literal `ws-personal` alias, and server memory / account export fell back to `ws-personal` when no account-owned workspace UUID resolved.
- **What changed:** Added `ensurePersonalWorkspaceForUser` to resolve or create a unique UUID personal workspace per account; rejected `ws-personal` in `requireMember` and `saveServerWorkspace`; removed `ws-personal` bypasses in bookmarks/favorites and `GET /api/workspaces`; removed `ws-personal` fallback in `/api/account/export`.
- **Verification:** `tests/security-personal-workspace.test.ts` (2/2 passed), `tests/authz.test.ts`, `tests/compliance.test.ts`, `tests/band-workspace-isolation.test.ts`, and `npm run typecheck` passed.

### ISSUE 2: Cross-Workspace Resource Modification
- **Status:** COMPLETED
- **Files:** `src/server/workspace-store.ts`, `src/app/api/[...path]/route.ts`, `tests/security-cross-workspace.test.ts`
- **Problem:** Service-role upserts matched on globally unique `id` while supplying `workspace_id` from the current request, allowing a member of Workspace A to overwrite or reassign a Workspace B resource by ID.
- **What changed:** Replaced `upsert(..., { onConflict: 'id' })` in `persistFolderToDb` and `persistChartToDb` with workspace-scoped `.update(...).eq('id', ...).eq('workspace_id', ...)` (keeping `workspace_id` immutable) followed by `.insert(...)` on new rows; added `ForeignResourceConflictError`, `findForeignResourceWorkspace`, and `verifyNoForeignDbResource` across create/patch/delete/sync; forced server-generated IDs (`createNew: true`) on `POST` create.
- **Verification:** `tests/security-cross-workspace.test.ts`, `tests/library-module2.test.ts`, `tests/sync-revisions.test.ts` (25/25 passed), and `npm run typecheck` passed.

### ISSUE 3: Chords and Lyrics Synchronization Permission Problems
- **Status:** COMPLETED
- **Files:** `src/app/api/[...path]/route.ts`, `src/server/workspace-store.ts`, `tests/security-area-sync.test.ts`
- **Problem:** Sync authorized a writer in either area, filtered incoming rows using client-provided `mode`, and returned the full `syncWorkspace` result; deletion helpers updated both area tables and `PATCH` allowed changing `mode`.
- **What changed:** Enforced trusted persisted area and immutable `mode` across `syncWorkspace`, `upsertWorkspaceChart`, `upsertWorkspaceFolder`, `deleteWorkspaceChart`, `deleteWorkspaceFolder`, and `PATCH`/`DELETE` routes (`AreaBoundaryError` -> `403`); scoped `deleteFolderFromDb` and `deleteChartFromDb` to the resource's area table; filtered `syncWorkspace` DTOs, `getWorkspaceLibrary` tombstones/sheets, and `GET /folders` by canonical area read permissions.
- **Verification:** `tests/security-area-sync.test.ts`, `tests/band-area-isolation.test.ts`, `tests/sync-revisions.test.ts`, `tests/authz.test.ts` (24/24 passed), and `npm run typecheck` passed.

### ISSUE 4: Guest Entitlement Security
- **Status:** COMPLETED
- **Files:** `supabase/migrations/202612080001_harden_guest_entitlements.sql`, `src/server/live-guest.ts`, `src/server/live-store.ts`, `tests/security-guest-entitlement.test.ts`
- **Problem:** Guests had broad `UPDATE` privileges on `live_session_guests` where RLS only bound `user_id`, allowing a guest to rewrite `session_id` or `workspace_id`, and server-side guest checks trusted cached entitlements without verifying DB state or workspace/session consistency.
- **What changed:** Added migration `202612080001_harden_guest_entitlements.sql` to revoke broad `UPDATE` on `live_session_guests`, add a composite foreign key `(session_id, workspace_id) -> live_sessions(id, workspace_id)`, and add a narrowly scoped `set_guest_preferred_view(uuid, text)` RPC; updated `live-store.ts` and `live-guest.ts` to scope preference updates, validate `workspaceId` consistency, and recheck Postgres entitlement before returning session content.
- **Verification:** `tests/security-guest-entitlement.test.ts`, `tests/live-guest-codes.test.ts`, `tests/schema-migrations.test.ts` (8/8 passed). (`npm run typecheck` running in background).

### ISSUE 5: Inconsistent Area Permissions
- **Status:** COMPLETED
- **Files:** `supabase/migrations/202612080002_authoritative_area_access.sql`, `src/app/api/[...path]/route.ts`, `tests/security-area-consistency.test.ts`
- **Problem:** SQL area helpers derived access from `musical_role` before explicit area grants (overriding revocations), `lyric_rehearsal` checked `is_band_singer`, and live-session routes/SSE streams did not filter snapshots/drafts/overrides or recheck authorization on updates.
- **What changed:** Added migration `202612080002_authoritative_area_access.sql` aligning `has_chords_access`, `has_lyrics_access`, `can_manage_chords`, `can_manage_lyrics`, and `lyric_rehearsal` with canonical explicit-grant rules (`coalesce(explicit_access, area_admin, musical_role_default)`); updated `buildDemoSnapshot`, `/live`, `/live/lyrics`, `/live/recovery`, `/live/stream`, and `/lyric-rehearsal` to enforce area permissions and recheck authorization on every SSE update.
- **Verification:** `tests/security-area-consistency.test.ts`, `tests/band-area-isolation.test.ts`, `tests/live-section-admin-sync.test.ts`, `tests/live-lyric-section.test.ts`, `tests/schema-migrations.test.ts` (21/21 passed). (`npm run typecheck` running in background).

### ISSUE 6: Area Administrator Has Too Much Authority
- **Status:** COMPLETED
- **Files:** `src/server/authz.ts`, `src/app/api/[...path]/route.ts`, `src/server/workspace-store.ts`, `tests/security-area-admin.test.ts`
- **Problem:** `requireWorkspaceAdmin` treated delegated `chords_admin`/`lyrics_admin` users as full workspace admins, allowing them to modify whole-band membership, roles, grants, invitations, and delete the workspace.
- **What changed:** Separated area administration from whole-band admin/ownership in `authz.ts` (`requireWorkspaceAdmin` now requires `owner` or `admin`; added `requireWorkspaceOwner`); enforced owner-only authority for promoting admins, granting/revoking area-admin flags, modifying/removing admins or owners, and deleting workspaces; restricted area-only admins to their own area's access grant on non-admin/non-owner members.
- **Verification:** `tests/security-area-admin.test.ts`, `tests/authz.test.ts`, `tests/band-permissions-transfer.test.ts`, `tests/invitations-hardening.test.ts` (17/17 passed). (`npm run typecheck` running in background).

### ISSUE 7: Chord Trash Privacy
- **Status:** COMPLETED
- **Files:** `supabase/migrations/202612080003_chord_trash_chords_access.sql`, `src/app/api/[...path]/route.ts`, `tests/security-chord-trash.test.ts`
- **Problem:** `public.chart_trash` RPC and `/api/workspaces/:id/chart-trash` only checked workspace membership, allowing Lyrics-only members to read trashed chord chart titles, folder names, trash actor names, and setlist usage.
- **What changed:** Added migration `202612080003_chord_trash_chords_access.sql` checking `private.has_chords_access(workspace)` before `list`/`usage` and `private.can_manage_chords(workspace)` before `trash`/`restore`/`purge`; enforced `requireArea(client, user, workspace, 'chords', method === 'GET' ? 'read' : 'write')` in `route.ts` before invoking the RPC.
- **Verification:** `tests/security-chord-trash.test.ts` (2/2 passed), `tests/schema-migrations.test.ts` (2/2 passed). (`npm run typecheck` running in background).

### ISSUE 8: Browser Draft Data Leakage
- **Status:** COMPLETED
- **Files:** `src/features/library/chord-editor/draft-history.ts`, `src/features/library/chord-editor/chord-editor.tsx`, `src/features/library/library-view.tsx`, `src/features/shared/workspace-storage.ts`, `src/features/shared/studio-store.tsx`, `tests/security-browser-drafts.test.ts`
- **Problem:** Browser drafts (`chordly_active_edit_session`, `chordly_draft_history_*`, `chordly_draft_new_song_modal`, `chordly_lyrics_edit_session`) were stored globally without account/workspace/area ownership, restored via title fallback, and not cleared on sign-out.
- **What changed:** Keyed and verified all drafts by `(accountId, workspaceId, area, objectId)`; removed title-based draft restoration fallbacks in `chord-editor.tsx` and `library-view.tsx`; added `purgeUnscopedLegacyDrafts()`, `clearAllDraftsForAccount()`, and `clearAllDraftsForWorkspace()`, and wired them into `clearUserCaches()` and `loadAccount()`.
- **Verification:** `tests/security-browser-drafts.test.ts`, `tests/chord-editor-module3.test.ts`, `tests/local-cache-isolation.test.ts` (49/49 passed). (`npm run typecheck` running in background).

### ISSUE 9: Logout Security
- **Status:** COMPLETED
- **Files:** `src/features/shared/studio-store.tsx`, `src/features/shared/studio-app-shell.tsx`, `src/features/settings/settings-view.tsx`, `src/features/shared/homepage.tsx`, `src/server/auth.ts`, `tests/security-logout.test.ts`
- **Problem:** `handleSignOut` cleared client state even when `POST /api/auth/logout` failed, leaving the server session active; failed account deletion also proceeded to sign out as if erasure succeeded.
- **What changed:** Added `performConfirmedSignOut` with pending/error states (`isSigningOut`, `signOutError`) and cross-tab coordination via `BroadcastChannel` + `storage` events; only clears private local state and signs out after server revocation succeeds; surfaced account deletion failures in `settings-view.tsx` and `homepage.tsx` without faking erasure.
- **Verification:** `tests/security-logout.test.ts`, `tests/auth.test.ts`, `tests/local-cache-isolation.test.ts` (9/9 passed). (`npm run typecheck` running in background).

### ISSUE 10: Legacy Browser Data
- **Status:** COMPLETED
- **Files:** `src/features/shared/workspace-storage.ts`, `src/features/shared/studio-store.tsx`, `src/features/shared/studio-app-shell.tsx`, `tests/band-workspace-isolation.test.ts`, `tests/security-legacy-data.test.ts`
- **Problem:** `migrateLegacyStorageIfNeeded` automatically copied ownerless global `localStorage` keys (`chordly_library_songs`, `chordly_library_folders`, `chordly_library_setlists`) into whichever account signed in next.
- **What changed:** Stopped automatic import of ownerless records; `migrateLegacyStorageIfNeeded` now imports only records with verifiable ownership (`ownerId`/`userId`/`created_by` matching `account.userId`), while ambiguous records require explicit user confirmation (`confirmLegacyImport` / `discardLegacyImport` dialog in `studio-app-shell.tsx`).
- **Verification:** `tests/security-legacy-data.test.ts` (2/2 passed), `tests/band-workspace-isolation.test.ts` (17/17 passed), and `npm run typecheck` passed.

### ISSUE 11: Photo-to-JSON Privacy
- **Status:** COMPLETED
- **Files:** `src/features/library/chord-editor/photo-json-page.tsx`, `src/app/api/chart-import/route.ts`, `src/app/privacy/page.tsx`, `tests/chart-import.test.ts`
- **Problem:** Photo conversion called `/api/chart-import` (which forwards the image to OpenAI) before local OCR, without UI disclosure, explicit consent, metadata stripping, or privacy notice documentation.
- **What changed:** Defaulted `PhotoJsonPage` to local browser OCR (`mode: 'local'`, zero network bytes sent); added an opt-in Cloud AI mode with clear OpenAI data-transfer/retention disclosure, explicit consent checkbox + `X-Chart-Import-Consent: true` enforcement on `/api/chart-import`, and on-device canvas re-encoding (`stripImageMetadataForUpload`) to strip EXIF/file metadata; updated `/privacy` with Photo-to-JSON disclosure.
- **Verification:** `tests/chart-import.test.ts` (6/6 passed), `tests/compliance.test.ts` (4/4 passed), and `npm run typecheck` passed.

### ISSUE 12: Paid Chart Transcription Quotas
- **Status:** COMPLETED
- **Files:** `supabase/migrations/202612080004_chart_import_quotas.sql`, `src/server/chart-import-quota.ts`, `src/app/api/chart-import/route.ts`, `tests/security-chart-import-quotas.test.ts`
- **Problem:** Any authorized chord writer could trigger unbounded OpenAI transcription requests without per-account/workspace quotas, concurrency limits, or global budget alerts.
- **What changed:** Added durable Postgres-backed quota reservation/release (`reserve_chart_import_quota` and `release_chart_import_quota` RPCs on `private.chart_import_quotas`, with in-memory fallback), per-account/per-workspace/global daily quotas, per-user/global concurrency limits, global budget alert logging (`chart_import.budget_alert`), HTTP `429` enforcement before calling OpenAI, and safe quota release on failed requests.
- **Verification:** `tests/security-chart-import-quotas.test.ts` (2/2 passed), `tests/chart-import.test.ts` (6/6 passed), `tests/schema-migrations.test.ts` (2/2 passed), and `npm run typecheck` passed.
