# Chordly Studio — Band Workspace Isolation

**Status:** Functional specification with implementation notes  
**Module:** Band Workspaces / Membership / Workspace Switcher  
**Platforms:** Phone, tablet, desktop and laptop  
**Core decision:** **One Chordly account can belong to multiple independent band workspaces, alongside one private Personal Workspace.**

## 1. Purpose and principles

Band Workspace Isolation enables musicians to collaborate inside separate bands without exposing private songs, charts, folders, Setlists, members, or performances belonging to other bands. The same user signs in once and switches among authorized workspaces. Personal data remains personal; band data remains band-owned.

- Every user has one Personal Workspace by default.
- Users can create and join multiple bands without separate logins.
- Each band is an independent workspace with its own members, Library, Charts, folders, Setlists, and Live Sync sessions.
- Switching workspaces changes the *context* of workspace-owned content; it does not transfer or merge content.
- Access control is enforced by backend/database rules, not merely hidden UI elements.
- Band invitations and Live Sync performance codes are **different credentials with different purposes**.
- Existing Chordly chord notation, chart viewing, printing, and responsive UI behavior must not change.

## 2. Navigation and placement

### Home screen / Workspace Switcher

Place the active workspace selector near the top of Home, beneath the greeting, in the existing dark-and-gold Chordly design. Display the workspace name, optional description/avatar, and a dropdown chevron. Tapping it shows:

1. Personal Workspace.
2. Each band the signed-in user belongs to (with active workspace clearly indicated).
3. **Create or Join Band**.
4. **Manage Band** for the selected band, subject to permission.

**Do not show a separate “Band” button beside the switcher.** Band creation, joining, switching, and management live inside the switcher and its dedicated pages. Do not add a permanent Band tab to the mobile bottom navigation.

### Phone

- Compact workspace selector below the Home greeting.
- Tap to open a bottom sheet or full-height selection sheet, depending on available height.
- Create or Join Band opens a separate, isolated page with two clear actions.
- Membership, invite, and settings screens are separate pages; avoid cramped panels.
- Retain the existing bottom navigation and color grading.

### Tablet

- Use a compact selector in the Home header or top content area.
- Hide the permanent global sidebar when the tablet layout calls for sidebar-free navigation, reclaiming the space for content.
- Selector opens a dropdown or adaptive sheet; management uses spacious responsive panels.
- Portrait, landscape, and split-screen layouts must remain usable.

### Desktop / laptop

- Place the selector in the Home header or profile/workspace area, without creating another permanent navigation module.
- Show a dropdown with the current workspace, other bands, Create or Join Band, and Manage Band.
- Use a dedicated management page for members, invitations, permissions, and settings.

## 3. Create or Join Band entry page

Provide two primary choices:

- **Create Band:** Start a new isolated workspace.
- **Join Band:** Enter an invitation code or follow a secure invitation link.

Require authentication before completing either action. If a user is not signed in, authenticate first and return them to the intended flow.

## 4. Create Band — required and optional fields

### Required

- **Band Name:** Human-readable name; validate length and nonempty input. Names do not have to be globally unique.
- **Membership policy:** Private invitations with admin approval by default; owners may explicitly enable auto-join for eligible invites.

### Optional

- Band description (for example, “Church Worship Band”).
- Band avatar/cover image (upload or choose an existing permitted image).
- Organization/church label, if relevant (never mandatory).

Do **not** require a street address, phone number, church details, or member count. After creation, automatically assign the creator as **Owner**, initialize a private band workspace, and open a setup page for inviting members. Band ID must be a stable internal identifier independent of the display name.

## 5. Band invitations

Owners and authorized Admins can open **Manage Band → Members → Invite Members** to create invitations.

### Invite controls

- Generate a cryptographically random 128-bit invitation secret encoded as 32 hexadecimal characters. Offer copy and share controls and support a first-party invite link.
- Generate codes securely on the backend; do not derive them from the band name or predictable counters.
- Default expiry: **7 days**, configurable by authorized administrators.
- Default maximum uses: **10**, configurable; count an accepted redemption that creates a pending request as a use. Approval does not consume another use. Explain this in the admin UI.
- Show remaining validity and usage; allow copying and sharing via device share sheet/WhatsApp.
- Allow admins to revoke, regenerate, or expire codes early.
- Limit code guesses with rate limiting, abuse monitoring, and uniform error messages; short codes are not passwords.
- Allow an invitation to specify whether joining needs approval or is explicitly preapproved.
- A revoked or expired code cannot grant new membership; existing approved memberships remain unless separately revoked.
- Codes are band-scoped and must never be accepted as Live Sync session codes.

## 6. Join Band — member journey

1. Member signs in to their existing Chordly account (or creates one).
2. From the Workspace Switcher, choose **Create or Join Band → Join Band**.
3. Paste the 32-character invitation code or open a verified first-party invitation link.
4. Backend validates the invitation, expiry, revocation, usage limits, and any existing membership.
5. Show the band name and permitted preview details so the member can confirm the correct band.
6. Member chooses a **musical role** (Instrument or Singer) and primary instrument/voice where applicable; allow multiple instruments and optional secondary instruments.
7. Member taps **Request to Join** (default) or **Join Band** when auto-join is explicitly allowed.
8. For approval-required bands, show **Pending Approval** until an authorized Owner/Admin approves or rejects.
9. Once approved, the band appears in the user's Workspace Switcher. Membership persists across app restarts and device changes; **do not require reentering the code**.
10. User can enter the band workspace and access only content permitted by their membership and role.

### Join error states

- Invalid, expired, revoked, or exhausted invitation.
- Already a member.
- Already pending approval.
- Request rejected or member blocked (where supported).
- No network / server unavailable; do not claim successful joining until confirmed by backend.

## 7. Member profile and musical roles

Collect the minimum needed for collaboration:

- **Display name:** Required; normally reused from the signed-in account.
- **Musical interface:** Instrument or Singer.
- **Primary instrument:** Keyboard, Guitar, Bass, Drums, Violin, Other Instrument, or Singer/Voice as applicable.
- **Additional instruments:** Optional multi-select.
- **Profile photo:** Optional.
- **Phone number:** Not required.

Musical roles control the relevant viewing experience and are **not administrative roles**. A musician can be an Admin and a keyboard player, or a Viewer and a singer. Singer accounts remain read-only for chord editing under existing Chordly rules. Future Lyrics functionality can extend singer-specific views without changing the membership system.

## 8. Band permissions and roles

### Owner

- Full band configuration, membership and invitation control.
- Assign/remove Admins and other roles.
- Transfer ownership and delete the band after confirmation.
- View and manage authorized band resources.

### Admin

- Manage members, approval requests, invitations, and band settings according to delegated permissions.
- Manage band charts, folders, and Setlists where permitted.
- Cannot transfer ownership or delete the band by default.

### Editor

- View band resources and create/edit permitted charts, folders, and Setlists within musical-role and resource restrictions.
- Cannot manage membership or change security settings by default.

### Viewer

- Read authorized band charts and Setlists.
- Cannot edit charts, invite members, or change band configuration.

**Permission checks are cumulative:** membership + band role + musical-role restrictions + resource-level permissions + current account status. The UI must not imply that every Instrument member can edit, or that every Singer member can edit lyrics before the Lyrics module exists. Define host/co-host rights separately in Live Sync.

## 9. Member management and approval

The **Manage Band → Members** page includes:

- Member list with display name, musical role, instruments, band role, and membership status.
- Pending requests with **Approve** and **Reject** controls for authorized admins.
- Role changes with clear confirmation for privilege increases.
- Remove Member with confirmation and immediate server-side access revocation.
- Leave Band for ordinary members, with confirmation.
- Invite history and active/revoked invitations.
- Optional activity/audit history for sensitive membership and permission changes.

Avoid revealing unnecessary personal account details to other members. A removed member cannot reenter through an old cached session. Rejoining requires a valid new invitation and approval if applicable.

## 10. Multiple independent workspaces

### Personal Workspace

- Exists automatically for each account.
- Holds personal Library, Charts, folders, Setlists, and personal-only content.
- Not automatically shared with any band.

### Band Workspaces

- Each band has independent Libraries, Charts, folders, Setlists, memberships, and performance sessions.
- Members of Band A do not gain access to Band B just because they share an account or belong to the same organization.
- Search, Recent, Favorites, Bookmarks, Print Studio, and other workspace-aware modules must clearly scope workspace-owned results to the active workspace, while respecting explicitly personal data and permitted shared references.
- Do not mix search indexes, caches, offline files, or Live Sync channels across bands.
- The active workspace indicator must remain visible enough to prevent accidental edits in the wrong band.

### Switching behavior

- Switching updates the current workspace and reloads authorized content.
- Preserve each workspace's independent navigation context where practical.
- Warn before switching if there are unsaved edits or an active performance that would be interrupted; do not silently discard work.
- Never silently copy or move charts between workspaces.
- On next sign-in, restore the last authorized workspace when possible; otherwise fall back to Personal Workspace.

## 11. Sharing or copying between workspaces

- Phase 1: no automatic cross-workspace access or sharing.
- Later: provide an explicit **Copy to Workspace** or controlled share action, with source and destination permissions checked.
- Make it clear whether an operation creates an independent copy or a permission-controlled shared reference.
- Never expose a private chart in another band through guessed URLs or identifiers.
- Removing membership must also revoke access to any protected shared references.

## 12. Band-specific Live Sync

- A Live Sync performance belongs to a specific band workspace or explicitly personal context.
- Only authorized members/participants can access its private resources and session state.
- A Live Sync **session code** is separate from a **band invitation code**; joining a performance must not automatically create band membership.
- Preserve existing host-follow behavior, automatic song/section/page-position sync, personal transposition, offline chart protection, emergency song jump, and backup-host design.
- Synchronize **musical positions** (song/section/bar/page semantic references), not device-specific pixel coordinates.
- Define session-specific host, backup host, and member permissions independent of band membership roles.
- Workspace switching or membership revocation must not leave unauthorized session subscriptions active.

## 13. Security and data architecture

### Suggested entities

- `users`: one identity/account per person.
- `workspaces`: stable ID, type (`personal` or `band`), name, owner, settings.
- `workspace_memberships`: workspace ID, user ID, band role, status, joined timestamp.
- `member_musical_roles`: member's instrument/singer preferences, potentially multiple instruments.
- `workspace_invitations`: securely generated code/token reference, expiry, usage limits, approval policy, revocation.
- `join_requests`: applicant, workspace, request status, reviewer, timestamps.
- `folders`, `charts`, `setlists`, `live_sessions`: workspace ID and existing resource permissions.
- `audit_events`: security-sensitive changes where implemented.

### Required protections

- Every read, search, write, export, file download, and realtime subscription must verify workspace access on the server/database.
- For Supabase/PostgreSQL, use properly tested Row Level Security policies and server-side validation. Do not rely only on frontend workspace filters.
- Storage paths and signed URLs must not permit cross-band access.
- Revoke access after removal/role changes; invalidate or expire relevant session permissions and protected caches.
- Offline data isolation: separate encrypted/protected caches by account/workspace where feasible, and remove/restrict access to revoked workspaces on reconnection; acknowledge that already exported files cannot be remotely recalled.
- Secure invitation codes, rate-limit attempts, and prevent enumeration.
- Maintain least-privilege defaults, audit privileged operations, and prevent a band from being left without an Owner.
- Prevent duplicate active memberships and race conditions during approval or invitation redemption.

## 14. Band ownership transfer and leaving

- Owner can select an eligible existing member as the new Owner.
- Require explicit confirmation and reauthentication for sensitive transfers where appropriate.
- Transfer must be atomic: assign the new Owner and demote the old Owner consistently.
- Original Owner may leave only after a valid replacement Owner exists.
- Ordinary members can leave at any time unless a documented organization policy restricts it; access is revoked immediately.
- Deleting a band requires explicit confirmation and a defined retention/recovery policy; never delete personal-workspace data.

## 15. Error handling and edge cases

- Band name changed: existing membership and content links continue using stable workspace IDs.
- Invitation expired while joining: show a retry/request-new-code state.
- Member removed while app is open: immediately stop privileged actions and refresh access.
- Offline during switching: allow only previously authorized, complete cached content; do not invent membership state.
- Admin and member attempt conflicting actions: enforce transaction-safe server decisions.
- Multiple bands have the same name: distinguish with avatar/description or an internal identifier in management flows.
- Band owner account disabled: define a secure administrative recovery process; never auto-promote arbitrary members.
- Member with unsaved chart changes switches bands: prompt to save, discard, or cancel.
- An active Live Sync performance is running: warn before leaving or switching; maintain existing session-recovery rules.

## 16. Implementation phases

### Phase 1 — Essential isolation and joining

- One account, Personal Workspace, multiple Band Workspaces.
- Create Band, Join Band, secure code/link invitations, expiry/revocation, and approval requests.
- Owner/Admin/Editor/Viewer band roles; Instrument/Singer musical roles.
- Workspace Switcher integrated into Home, without separate Band shortcut.
- Isolated band Libraries, Charts, folders, and Setlists.
- Backend authorization/RLS, scoped storage/search, and removal access revocation.
- Responsive phone, tablet, desktop pages and essential join/error states.

### Phase 2 — Collaboration and management

- Band-specific Live Sync session management and scoped realtime channels.
- Ownership transfer, member administration improvements, audit history.
- Explicit cross-workspace copying/sharing with permission checks.
- Enhanced offline isolation, invitation controls, and member activity management.

### Phase 3 — After Lyrics module is stable

- Singer-specific lyrics views and relevant band-level lyrics permissions.
- Cross-instrument/singer presentation refinements, preserving existing host-follow sync semantics.
- Additional collaboration features only after shared chart/lyrics data contracts are reliable.

## 17. Acceptance criteria

1. One account can switch between Personal Workspace and at least two independent bands without signing out.
2. A band creator becomes Owner; another user can join with a valid code or link.
3. Approval-required invitations do not grant access until an authorized administrator approves.
4. Expired/revoked/exhausted codes cannot be used to create membership.
5. Approved members do not need to enter a join code again on every launch.
6. Each band's charts, folders, Setlists, and Live Sync data remain inaccessible to unrelated bands.
7. Band role and musical role are stored and enforced separately.
8. Unauthorized users cannot bypass permissions via direct URLs, API calls, search, storage, or realtime channels.
9. Removing a member revokes server-side access promptly and prevents further protected operations.
10. Switching workspaces does not overwrite personal data, band content, or unsaved edits.
11. Owner transfer preserves a valid Owner and does not delete the workspace.
12. Phone and tablet UIs use the Workspace Switcher without the separate Band shortcut; tablet layout can hide the main sidebar.
13. Band invite codes and Live Sync session codes cannot be confused or used interchangeably.
14. Existing chord chart editor/viewer/printing behavior remains unchanged.

---

**Final product rule:** Band Isolation is an account-level workspace and permissions system, not a separate login system. **One account → one Personal Workspace + multiple independent Band Workspaces.**

## 18. Implementation changes required

### Scope client data to the signed-in account and workspace

The page stores songs, folders, Setlists, and recents under shared localStorage keys. Separate these stores and their in-memory counterparts by account and workspace, with mode included for mode-specific data. Keep demo data in its own namespace. Treat legacy entries without verifiable ownership as unassigned and require explicit import into an authorized workspace. Clear the outgoing workspace from the rendered UI before loading incoming data. Abort or discard stale reads and mutation responses, and prevent open editors or queued draft writes from being redirected to the incoming workspace. Restore a saved workspace ID only after checking current membership. [Page state and storage](../src/app/page.tsx#L212)

### Distinguish demo actions from authenticated workspace mutations

The catch-all route currently returns simulated success for workspace writes when the Auth lookup yields no user or the workspace ID starts with ws-. Keep simulation confined to the explicit demo flow. Return an authentication or service error when real workspace writes cannot authenticate. Update UI state only after a successful persisted response, or roll back optimistic changes on failure. [Workspace API](../src/app/api/%5B...path%5D/route.ts#L33)

### Complete invitation and profile flows

The current invite payload accepts a configurable use limit, and the backend issues the secret for an approval-based flow. Custom expiry, per-invite auto-join, secure invite links and a pre-redemption preview are additional work. Add them explicitly when building the corresponding UI. Keep approval as the default. Validate eligibility and create an auto-join membership atomically with invitation usage. Keep preview read-only, rate-limited, and limited to necessary band details. Remove invite secrets from browser history once captured and exclude them from logs. Creation currently accepts name and musical-role fields. Description, avatar and organization need their own validated fields and workspace-scoped avatar storage before exposing those controls. [Validation](../src/server/validation.ts) · [Invitation RPC](../supabase/migrations/202611150020_invitation_musical_role.sql)

### Recheck authorization during an active session

On workspace change, sign-out, or membership loss, close scoped Live Sync subscriptions, dismiss protected views and invalidate access to cached data. Revalidate membership on reconnect and before resuming protected work. Authorization for online reads and writes belongs at the database boundary. Offline clients can enforce the last verified authorization until they reconnect, so define a maximum offline authorization lifetime and verify cleanup on reconnect. Previously downloaded or exported copies may survive revocation.

### Verify deployment and isolation end to end

Resolve the duplicate Supabase migration versions 202611150018 and 202611150020 after checking applied history. Run migrations against a fresh disposable database and run the integration suite with Supabase configured. Include these cases:

- Two unrelated band members and a dual-band member, covering direct reads, writes, search, assets, and realtime authorization.
- Two accounts in the same browser, covering sign-out, reload, and previously cached workspace data.
- Rapid workspace switches under delayed responses, including an open chart draft and a Live Sync subscription.
- A revoked member with a stale tab or offline cache, including reconnect and restoration of the workspace selector.
- Concurrent redemptions at the use limit, repeat requests, approval by an authorized admin, and atomic ownership transfer.

Review basis: current source and migrations. These end-to-end cases were not executed as part of the document review.
