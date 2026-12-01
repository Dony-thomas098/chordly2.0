# Chordly 2.0 — Production Audit & Baseline (Step 1)

This document maps every API route handled by `src/app/api/[...path]/route.ts` (and delegated helpers), lists all mock credentials, verification personas, and guest/demo profile fallbacks across `src/` and `tests/`, and records the baseline typecheck and test suite results.

---

## 1. API Route Map (`src/app/api/[...path]/route.ts`)

`src/app/api/[...path]/route.ts` exports `GET`, `POST`, `PATCH`, `DELETE` via `dispatch(request, context)` (`runtime = 'nodejs'`). Every non-`GET` request calls `requireOrigin(request)`. Path segments are parsed as `[root, id, resource, subject, operation]` (max length 5).

### 1.1 Auth & Identity Routes

| Method | Path | Handler / Backend | Data Read | Data Written |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | `authOperation()` (`src/server/auth.ts`) -> Supabase `auth.signUp` | Request JSON (`email`, `password`), `process.env.APP_ORIGIN` | Supabase Auth user |
| `POST` | `/api/auth/resend-confirmation` | `authOperation()` -> Supabase `auth.resend` | Request JSON (`email`), `process.env.APP_ORIGIN` | Supabase Auth email dispatch |
| `POST` | `/api/auth/login` | `authOperation()` -> `findFakeAccount()` or Supabase `auth.signInWithPassword` | Request JSON (`email`, `password`), `FAKE_ACCOUNTS` | Sets or deletes `chordly_mock_user` cookie; Supabase Auth session cookies |
| `POST` | `/api/auth/google` | `authOperation()` -> Supabase `auth.signInWithOAuth` | `process.env.APP_ORIGIN` | OAuth redirect URL |
| `POST` | `/api/auth/email-link` | `authOperation()` -> Supabase `auth.signInWithOtp` | Request JSON (`email`), `process.env.APP_ORIGIN` | OTP email dispatch |
| `POST` | `/api/auth/logout` | `authOperation()` -> Supabase `auth.signOut` | `chordly_mock_user` cookie | Deletes `chordly_mock_user` cookie; clears local Supabase session |
| `POST` | `/api/auth/reset` | `authOperation()` -> Supabase `auth.resetPasswordForEmail` | Request JSON (`email`) | Password reset email dispatch |
| `POST` | `/api/auth/confirm` | `authOperation()` -> Supabase `auth.verifyOtp` | Request JSON (`type`, `token_hash`) | Verifies OTP / updates auth session |
| `POST` | `/api/auth/password` | `authOperation()` -> `identity()` + Supabase `auth.updateUser` | Request JSON (`password`), Supabase user | Updates user password in Supabase Auth |
| `GET` | `/api/me` | Inline in `route.ts` | `chordly_mock_user` cookie, or Supabase `auth.getUser()` + `profiles` table | None (returns `{ profile, email, guest }`) |

### 1.2 Invitation Routes

| Method | Path | Handler / Backend | Data Read | Data Written |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/invitations/preview?code=...` | Inline in `route.ts` | Query `code`, demo/hardcoded prefix check, Supabase `band_invitations` + `workspaces`, `.data/workspaces/invitations.json` (`findServerInvitationByCode`), `.data/workspaces/workspaces.json` (`getServerWorkspace`) | None |
| `GET` | `/api/invitations/request-status?id=...` | Inline in `route.ts` | Query `id`, `.data/workspaces/membership_requests.json` (`loadRequestsFile`), `.data/workspaces/workspaces.json` (`getServerWorkspace`) | None |
| `POST` | `/api/invitations/redeem` | Inline in `route.ts` | Request JSON (`code`, `musicalRole`), `mockUser` or Supabase `auth.getUser()`, Supabase RPC `redeem_band_invitation`, `.data/workspaces/invitations.json`, `.data/workspaces/workspaces.json` | Increments `uses` in `invitations.json` (`incrementServerInvitationUses`) and writes pending request to `membership_requests.json` (`saveServerMembershipRequest`), or executes Supabase RPC |

### 1.3 Workspace Root & Metadata Routes

> **Note on Dual Routing**: For `/api/workspaces/:id/...`, `route.ts` checks `isServerWorkspace` (lines 358–373), which matches `ws-*`, `demo-*`, workspaces in `.data/workspaces/`, or any request with `resource` in `['folders', 'charts', 'lyrics', 'library', 'sync', 'invitations', 'members', 'leave']` (plus `requests`, `member-directory`, `live` inside the `isServerWorkspace` block). Many Supabase-backed routes later in the file (lines 1009–1710) are only reached when `isServerWorkspace` is `false` (i.e., UUID workspace IDs for resources not listed in `isServerWorkspace`, or when `id` is omitted).

| Method | Path | Handler / Backend | Data Read | Data Written |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/workspaces` | Supabase path (lines 1458–1567) + server-store merge | Supabase `workspaces` & `workspace_members`, `.data/workspaces/workspace_members.json` (`getApprovedWorkspacesForUser`), `.data/workspaces/workspaces.json` (`loadWorkspacesFile`) | Deletes test workspaces owned by user in Supabase `workspaces` |
| `POST` | `/api/workspaces` | `isServerWorkspace`-adjacent branch (lines 303–353) | Request JSON (`name`, `organization`, `description`, `membershipPolicy`, `musicalRole`, `instrument`), `mockUser` / Supabase user | Creates workspace in `.data/workspaces/workspaces.json` (`saveServerWorkspace`) and owner member in `workspace_members.json` (`addServerWorkspaceMember`) |
| `POST` | `/api/workspaces` (unreachable when lines 303–353 match) | Supabase RPC `workspace_command` (`action: 'create'`) at line 1568 | Request JSON (`workspaceInputs.create`) | Supabase `workspaces` |
| `GET` | `/api/workspaces/:id` | Supabase `workspaces` (line 1570) | `workspaces` table by `id` | None |
| `PATCH` | `/api/workspaces/:id` | Supabase RPC `workspace_command` (`action: 'rename'`) (line 1571) | Request JSON (`workspaceInputs.rename`) | Supabase `workspaces` |
| `DELETE` | `/api/workspaces/:id` | `isServerWorkspace` (line 386) or Supabase (line 1572) | `.data/workspaces/*` or Supabase `workspaces` & `workspace_members` | Deletes workspace from `.data/workspaces/` (`deleteServerWorkspace`) and/or Supabase `workspaces` |
| `POST` | `/api/workspaces/:id/sync` | `syncWorkspace()` (lines 354, 396) | Request JSON (local folders/charts), `.data/workspaces/<id>.json` | Merges & writes `.data/workspaces/<id>.json` |
| `POST` | `/api/workspaces/:id/leave` | `isServerWorkspace` (line 375) or Supabase (line 1623) | `mockUser` / Supabase user | Removes member from `workspace_members.json` (`removeServerWorkspaceMember`) and/or Supabase `workspace_members` + `workspace_command('leave')` |

### 1.4 Library, Charts, Folders & Favorites Routes

| Method | Path | Handler / Backend | Data Read | Data Written |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/workspaces/:id/library` | `getWorkspaceLibrary(id, 'chords')` (line 390) or Supabase `workspaces`/`folders`/`charts` (line 1585) | `.data/workspaces/<id>.json` or Supabase `workspace_members`, `workspaces`, `folders`, `charts` | None |
| `GET` | `/api/workspaces/:id/charts/search?q=...` | `isServerWorkspace` (line 401) or Supabase RPC `search_workspace_charts` / `charts`+`folders` (line 1150) | `.data/workspaces/<id>.json` or Supabase `charts` & `folders` | None |
| `GET` | `/api/workspaces/:id/charts` | `isServerWorkspace` (line 426) or Supabase `charts` (line 1617) | `.data/workspaces/<id>.json` or Supabase `charts` | None |
| `GET` | `/api/workspaces/:id/charts/:chartId` | `isServerWorkspace` (line 420) or Supabase `charts` (line 1641) | `.data/workspaces/<id>.json` or Supabase `charts` | None |
| `POST` | `/api/workspaces/:id/charts` | `isServerWorkspace` (line 428) or Supabase RPC `workspace_command('create-chart')` (line 1636) | Request JSON, `workspace_members.json` (admin check if `chart_id` set), `.data/workspaces/<id>.json` | Upserts chart in `.data/workspaces/<id>.json` (`upsertWorkspaceChart`) or Supabase |
| `PATCH` | `/api/workspaces/:id/charts/:chartId` | `isServerWorkspace` (line 449) or Supabase RPC `workspace_command('update-chart')` (line 1643) | Request JSON, `.data/workspaces/<id>.json`, `workspace_members.json` (admin check if `chart_id` changes) | Upserts chart in `.data/workspaces/<id>.json` or Supabase |
| `DELETE` | `/api/workspaces/:id/charts/:chartId` | `isServerWorkspace` (line 475) or Supabase RPC `chart_trash('purge')` (line 1411) | `.data/workspaces/<id>.json` or Supabase | Deletes chart from `.data/workspaces/<id>.json` (`deleteWorkspaceChart`) or purges in Supabase |
| `GET` | `/api/workspaces/:id/chart-trash` / `/:chartId` | Supabase RPC `chart_trash` (line 1401) | Supabase `charts` | None |
| `POST` | `/api/workspaces/:id/chart-trash/:chartId` | Supabase RPC `chart_trash` (`trash` / `restore`) (line 1401) | Request JSON (`action`) | Updates `trashed_at` in Supabase `charts` |
| `GET` | `/api/workspaces/:id/folders` | `isServerWorkspace` (line 481) or Supabase `folders` (line 1616) | `.data/workspaces/<id>.json` or Supabase `folders` | None |
| `POST` | `/api/workspaces/:id/folders` | `isServerWorkspace` (line 484) or Supabase RPC `workspace_command('create-folder')` (line 1635) | Request JSON | Upserts folder in `.data/workspaces/<id>.json` (`upsertWorkspaceFolder`) or Supabase |
| `PATCH` | `/api/workspaces/:id/folders/:folderId` | `isServerWorkspace` (line 488) | Request JSON | Upserts folder in `.data/workspaces/<id>.json` |
| `DELETE` | `/api/workspaces/:id/folders/:folderId` | `isServerWorkspace` (line 492) | `.data/workspaces/<id>.json` | Deletes folder from `.data/workspaces/<id>.json` (`deleteWorkspaceFolder`) |
| `GET` | `/api/workspaces/:id/favorites` | Fallback `[]` (line 983) or Supabase `chart_favorites` (line 1135) | Supabase `chart_favorites` | None |
| `POST` / `DELETE` | `/api/workspaces/:id/favorites/:chartId` | Fallback `{ success: true }` (line 993) or Supabase `chart_favorites` (line 1139) | `user.id`, `workspace`, `chartId` | Upserts or deletes row in `chart_favorites` |

### 1.5 Lyrics & Lyric Setlists Routes

| Method | Path | Handler / Backend | Data Read | Data Written |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/workspaces/:id/lyrics` | `getWorkspaceLibrary(id, 'lyrics')` (line 393) or Supabase `lyric_folders`/`lyric_sheets` + RPC `lyrics_command('read')` (line 1088) | `.data/workspaces/<id>.json` or Supabase `workspace_members`, `lyric_folders`, `lyric_sheets` | None |
| `GET` | `/api/workspaces/:id/lyrics/trash` | Supabase RPC `lyrics_command('trash-list')` (line 1103) | Supabase `lyric_sheets` | None |
| `GET` | `/api/workspaces/:id/lyrics/:sheetId` | Supabase `lyric_sheets` (line 1106) | Supabase `lyric_sheets` | None |
| `POST` | `/api/workspaces/:id/lyrics` | Supabase RPC `lyrics_command` (line 1110) | Request JSON (`create-folder`, `create-sheet`, `update-sheet`, `delete-sheet`, `trash-sheet`, `restore-sheet`, `purge-sheet`, `delete-folder`), `workspace_members` | Mutates `lyric_folders` / `lyric_sheets` in Supabase |
| `GET` | `/api/workspaces/:id/lyric-favorites` | Supabase `lyric_favorites` (line 1017) | Supabase `lyric_favorites` | None |
| `POST` / `DELETE` | `/api/workspaces/:id/lyric-favorites/:sheetId` | Supabase `lyric_favorites` (line 1021) | `user.id`, `workspace`, `sheetId` | Upserts or deletes row in `lyric_favorites` |
| `GET` | `/api/workspaces/:id/lyric-setlists` | Supabase `lyric_setlists` + `lyric_setlist_items` (line 1056) | Supabase `workspace_members`, `lyric_setlists`, `lyric_setlist_items` | None |
| `POST` / `PATCH` | `/api/workspaces/:id/lyric-setlists(/:id)` | Supabase RPC `save_lyric_setlist` (line 1063) | Request JSON (`name`, `songs`, `revision`), `workspace_members` | Upserts `lyric_setlists` & `lyric_setlist_items` |
| `DELETE` | `/api/workspaces/:id/lyric-setlists/:id` | Supabase RPC `delete_lyric_setlist` (line 1050) | Query `revision`, `workspace_members` | Deletes `lyric_setlists` row |
| `GET` / `POST` | `/api/workspaces/:id/lyric-rehearsal` | Supabase RPC `lyric_rehearsal` (line 1030) | Request JSON (`start`, `move`, `end`) | Updates rehearsal state in Supabase |

### 1.6 Band Members, Invitations & Membership Requests Routes

| Method | Path | Handler / Backend | Data Read | Data Written |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/workspaces/:id/invitations` | `isServerWorkspace` (line 498) or Supabase `band_invitations` (line 1619) | `.data/workspaces/invitations.json` or Supabase `band_invitations` | None |
| `POST` | `/api/workspaces/:id/invitations` | `isServerWorkspace` (line 509) or Supabase RPC `workspace_command('invite')` (line 1634) | Request JSON (`maxUses`, `expiresInDays`, `membershipPolicy`, etc.) | Saves plaintext `code` to `.data/workspaces/invitations.json` (`saveServerInvitation`) or hashed in Supabase |
| `DELETE` | `/api/workspaces/:id/invitations/:invId` | `isServerWorkspace` (line 546) or Supabase RPC `workspace_command('revoke')` (line 1647) | `.data/workspaces/invitations.json` | Sets `revokedAt` in `invitations.json` (`revokeServerInvitation`) or revokes in Supabase |
| `GET` | `/api/workspaces/:id/requests` | `isServerWorkspace` (line 552) or Supabase `membership_requests` (line 1618) | `.data/workspaces/membership_requests.json` or Supabase | None |
| `POST` | `/api/workspaces/:id/requests/:reqId/approve` \| `reject` | `isServerWorkspace` (line 570) or Supabase RPC `workspace_command` (line 1707) | `.data/workspaces/membership_requests.json` | Updates request state in `membership_requests.json` and adds member to `workspace_members.json` (`updateServerMembershipRequestState`), or Supabase RPC |
| `GET` | `/api/workspaces/:id/members` \| `member-directory` | `isServerWorkspace` (line 581) or Supabase `workspace_members` / RPC `band_member_directory` (lines 1074, 1615) | `.data/workspaces/workspace_members.json` & `workspaces.json`, or Supabase | None |
| `PATCH` | `/api/workspaces/:id/members/:userId` | `isServerWorkspace` (line 606) or Supabase RPC `update_member_area_permissions` + `workspace_command('member-role')` (line 1650) | Request JSON (`role`, `musicalRole`, `instrument`, `chords_access`, `lyrics_access`, `chords_admin`, `lyrics_admin`) | Updates `workspace_members.json` (`updateServerWorkspaceMember`) and/or Supabase `workspace_members` |
| `DELETE` | `/api/workspaces/:id/members/:userId` | `isServerWorkspace` (line 629) or Supabase RPC `workspace_command('remove')` (line 1649) | `.data/workspaces/workspace_members.json` | Removes member from `workspace_members.json` (`removeServerWorkspaceMember`) or Supabase |
| `POST` | `/api/workspaces/:id/members/:userId/transfer` | `isServerWorkspace` (line 602) or Supabase RPC `workspace_command('transfer')` (line 1702) | `.data/workspaces/workspaces.json` & `workspace_members.json` | Transfers ownership in `workspaces.json` & `workspace_members.json` (`transferServerWorkspaceOwnership`) and/or Supabase |

### 1.7 Setlists & Live Performance Routes

| Method | Path | Handler / Backend | Data Read | Data Written |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/workspaces/:id/setlists` | Supabase `setlists` + `setlist_items` (line 1436) | Supabase `workspace_members`, `setlists`, `setlist_items` | None |
| `POST` / `PATCH` | `/api/workspaces/:id/setlists(/:id)` | Supabase RPC `save_setlist` (line 1444) | Request JSON (`name`, `songs`, `revision`), `workspace_members` | Upserts `setlists` & `setlist_items` |
| `DELETE` | `/api/workspaces/:id/setlists/:id` | Supabase RPC `delete_library_item` (line 1411) | `workspace`, `target` | Deletes setlist in Supabase |
| `GET` | `/api/workspaces/:id/setlists/:id/lyrics` | Supabase `setlists` + `lyric_sheets` (line 1419) | `setlist_items`, `lyric_sheets` | None |
| `GET` | `/api/workspaces/:id/live` | `isServerWorkspace` (line 823) or Supabase RPC `live_chart_snapshot` / `live_handoff` / `band_live` (line 1304) | `.data/live/live-store.json` + `.data/workspaces/<id>.json`, or Supabase | None |
| `GET` | `/api/workspaces/:id/live/lyrics` | Supabase RPC `band_live('lyrics-read')` + `lyric_sheets` (line 1314) | Supabase live session & `lyric_sheets` | None |
| `POST` | `/api/workspaces/:id/live` | `isServerWorkspace` (line 828) or Supabase RPCs (`band_live`, `live_chart_snapshot`, `live_handoff`, `remove_live_chart`, `reorder_live_queue`, `append_live_chart`, `append_live_setlist`) (line 1330) | Request JSON (`start`, `end`, `heartbeat`, `move`, `section`, `append-chart`, `assign-backup`, `request-handoff`, `approve-handoff`, `decline-handoff`, `take-over`, `publish-chart`, `append`, `reorder`, `remove-chart`) | Updates `.data/live/live-store.json` (`upsertLiveSession`, `updateLiveSessionState`, `archiveLiveSession`, `upsertMemberRecovery`) and/or Supabase |
| `POST` | `/api/workspaces/:id/live/presence` | `isServerWorkspace` (line 773) or Supabase RPC `live_participant_counts` (line 1176) | Request JSON (`session`, `connection`, `leaving`) | Updates `presence` and `memberRecovery` in `.data/live/live-store.json` or Supabase |
| `POST` | `/api/workspaces/:id/live/pause` | `isServerWorkspace` (line 760) or Supabase `band_live` + `live-store` (line 1198) | Request JSON (`sessionId`, `action`) | Updates `paused` in `.data/live/live-store.json` |
| `GET` / `POST` | `/api/workspaces/:id/live/recovery` | `isServerWorkspace` (line 728) or `live-store` + Supabase `band_live` (lines 1224, 1247) | `.data/live/live-store.json`, Request JSON (`sessionId`, `role`, `lastSongId`, etc.) | Upserts member recovery or archives stale session in `.data/live/live-store.json` |
| `POST` | `/api/workspaces/:id/live/register` | `isServerWorkspace` (line 769) or Supabase `band_live` + `live-store` (line 1271) | Request JSON (`sessionId`) | Upserts session & host recovery in `.data/live/live-store.json` |
| `GET` | `/api/workspaces/:id/live/members` | `isServerWorkspace` (line 816) or Supabase RPC `live_backup_candidates` (line 1297) | `.data/workspaces/workspace_members.json` or Supabase | None |

---

## 2. Mock Credentials, Personas & Guest Profiles Inventory

| Location | Mechanism / Symbol | Details |
| :--- | :--- | :--- |
| `src/server/auth.ts` (L7–52, L88–108, L133–136) | `FAKE_ACCOUNTS`, `findFakeAccount()`, `chordly_mock_user` cookie | Hardcoded accounts (`user1@chordly.studio`, `user2@chordly.studio`, `dony@chordly.studio`, all with `Password12345!`) plus dynamic wildcard matching for `@chordly.studio`, `@test.com`, or `user*` with `Password12345!`. Sets an `httpOnly` JSON cookie `chordly_mock_user` on login without calling Supabase Auth. |
| `src/app/auth-screen.tsx` (L465–570) | "🧪 Quick Test Accounts" UI panel | Three one-click login buttons (`User 1`, `User 2`, `Dony Varghese (Demo)`) that autofill and submit `Password12345!` to `api('auth/login', ...)`. |
| `src/app/area-access.ts` (L199–284) | `VERIFICATION_PERSONAS` | Hardcoded persona accounts (`owner`: `usr-dony-worship`, `chords_admin`: `usr-sarah-guitar`, `lyrics_admin`: `usr-anna-vocal`, `dual_member`: `usr-marcus-bass`) for `ws-infant-jesus` and `ws-personal`. |
| `src/app/page.tsx` (L77–94, L544–555) | `DEMO_ACCOUNT`, `?as=` query param | Falls back to `DEMO_ACCOUNT` (`usr-dony-worship` / `dony@chordly.studio`) when `loadAccount()` returns `null` (unauthenticated). Also allows impersonating any `VERIFICATION_PERSONAS` key via `?as=owner\|chords_admin\|lyrics_admin\|dual_member` in the URL. |
| `src/app/api/[...path]/route.ts` (L65–90, L96–102, L157–165, L211–213, L279–297, L307–344, L376–382, L434–440, L460–466, L654–661, L997–1011, L1540) | `chordly_mock_user` cookie, `guest: true`, `'usr-demo'`, `'usr-creator'`, demo invite codes | Reads `chordly_mock_user` cookie as a valid authenticated user across `/me`, `/invitations/redeem`, `/workspaces`, `/charts`, `/live`, etc. Returns `{ profile: null, email: null, guest: true }` on `/api/me` when unauthenticated. Accepts `demo*` or any 32-hex invite code as valid for `ws-infant-jesus`. Falls back to `actorId = 'usr-demo'` in `/live` and `'usr-creator'` / `'usr-joiner-...'` when unauthenticated. Grants `ws-infant-jesus` ownership to `dony@chordly.studio`, `ddosatt1223@gmail.com`, or `usr-dony-worship`. |
| `src/app/manage-band-modal.tsx` (L112, L116, L157, L162, L806) | `usr-dony-worship` / `dony@chordly.studio` fallback | Defaults missing `account?.userId` / `account?.email` to `usr-dony-worship` / `dony@chordly.studio`. |
| `src/app/workspace-storage.ts` (L99, L131, L213, L245, L323, L341, L479, L493) | `usr-dony-worship` fallback & legacy key migration | Uses `chordly_ws_usr_usr-dony-worship_...` in legacy storage keys and defaults `owner_id` to `account?.userId || 'usr-dony-worship'`. |
| `src/server/workspace-store.ts` (L616, L728, L733) | Default `ws-infant-jesus` seed | Seeds `ws-infant-jesus` with `owner_id: 'usr-dony-worship'` and `dony@chordly.studio`. |
| `tests/auth.test.ts` (L3, L63–88) | `findFakeAccount` unit test | Tests `user1@chordly.studio`, `user2@chordly.studio`, `dony@chordly.studio`, and `anybody@test.com` with `Password12345!`. |
| `tests/band-area-isolation.test.ts` | `VERIFICATION_PERSONAS` tests | Imports `VERIFICATION_PERSONAS` from `src/app/area-access.ts` to test role/area isolation. |

---

## 3. Baseline Verification Results

- **`npm run typecheck`** (`next typegen && tsc --noEmit`): **Passed** (0 errors).
- **`npx vitest run --fileParallelism=false`**: **Passed**
  - Test Files: **14 passed | 1 skipped (15)** (`tests/supabase.integration.test.ts` skipped when live Supabase env vars are absent)
  - Tests: **160 passed | 2 skipped (162)**

---

## 4. Key Production Risks Identified

1. **Unprotected Mock Auth in Production**: `FAKE_ACCOUNTS`, `chordly_mock_user` cookie, `DEMO_ACCOUNT`, and `?as=` persona impersonation are not gated behind `ENABLE_MOCK_AUTH` or `NODE_ENV`.
2. **Unauthenticated / Bypassed API Endpoints**: `isServerWorkspace` routes in `route.ts` operate on `.data/*.json` without verifying membership, area grants, or even authentication in many handlers (e.g., `charts`, `folders`, `invitations`, `members`, `requests`).
3. **Plaintext Invitation Codes**: `.data/workspaces/invitations.json` stores plaintext `code` instead of a cryptographic hash, and `route.ts` accepts arbitrary 32-hex or `demo*` codes.
4. **File-Based JSON Store**: `.data/workspaces/*.json` and `.data/live/live-store.json` are not suitable for multi-instance / serverless production deployments and lack row-level security.
5. **Client Storage Isolation**: `workspace-storage.ts` uses shared canonical keys and dynamic key scanning across `localStorage`.
6. **No Git Repository Initialized**: `f:\chordly2.0` is not currently a git repository (`git grep` / `git commit` cannot run until initialized).
