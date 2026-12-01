# Rehearse backend

Personal setlist playback uses saved library data and keeps the current song in the browser. Band rehearsal has two server-backed flows. Chord Live Sync shares a chord queue and can serve linked lyrics to singers. Lyrics rehearsal shares a lyric setlist and its current sheet among singers. Each flow has its own session record and can run independently in the same band.

## API

All paths below start with `/api/workspaces/{workspaceId}`. Successful responses are wrapped in `{ "data": ... }` and sent with `Cache-Control: private, no-store`. Session reads return `{ "session": null }` inside that envelope when no session is available. Shared database operations use the signed-in account. POST requests require JSON and an Origin matching `APP_ORIGIN`. The route also has an early demo response for unauthenticated workspace writes and demo IDs, so a successful demo POST does not indicate a persisted session. [Route handler](../src/app/api/%5B...path%5D/route.ts) · [HTTP helpers](../src/server/http.ts)

| Method and path | Behavior |
| --- | --- |
| `GET /live` | Reads the chord session, current chart, cursor, count, revision, host and backup flags, and any applicable shared draft. The full queue is returned to the host. |
| `POST /live` | Starts or ends a session, moves the cursor, changes the queue, sets a section cue, manages hosting, or publishes a shared draft. |
| `GET /live/lyrics` | Returns the singer view of the same chord session, including the linked lyric sheet and available section cues. A chart without a visible linked sheet yields `lyrics: null`. |
| `GET /live/members` | Returns backup-host candidates. |
| `POST /live/presence` | Accepts `session`, `connection`, and `leaving`. Counts current band members once per account across tabs. |
| `GET /lyric-rehearsal` | Reads the singer-only rehearsal with the saved setlist, playable sheet IDs, current sheet, revision, and caller's host flag. |
| `POST /lyric-rehearsal` | Starts with `setlistId`, moves with `sessionId`, `revision`, and `sheetId`, or ends with `sessionId` and `revision`. Each body also contains `action`. |

## Chord Live Sync

- `live_sessions` holds one active session per band, including its source setlist, materialized chart queue, **one-based** song cursor, revision, host state, and section cue. A band member can start from a playable chord setlist. The host controls movement, queue edits, and ending. Saving the source setlist reconciles the active queue. A chart removed from the source setlist or sent to Trash can finish playing before the host moves on. [Session table](../supabase/migrations/202611150003_live_sync.sql) · [Source setlist and Trash handling](../supabase/migrations/202611150021_chord_library_trash.sql)
- `move`, `append`, `append-chart`, `reorder`, `remove-chart`, and most other state-changing actions require the current session revision. `end` uses the session ID and host identity. A stale revision produces HTTP 409. The host can assign a backup who can take over after 20 seconds without a host heartbeat or when the host leaves the band. Members can also request a handoff for the host to approve or decline. [Session commands](../supabase/migrations/202611150028_singer_section_cues.sql) · [Handoff](../supabase/migrations/202611150015_live_handoff.sql)
- Section cues use a structured chart section ID or a legacy heading line, checked against the saved chart revision. Singers can cue sections when the current chart has an active linked lyric sheet. The API matches chart cues to lyrics headings. Active lyric links are unique per band and chart. [Section commands](../supabase/migrations/202611150028_singer_section_cues.sql) · [Cue mapping](../src/server/live-lyric-section.ts) · [Chart links](../supabase/migrations/202611150027_lyric_chart_links.sql)
- Authorized chart editors can publish session-scoped drafts for queued charts. A draft is returned alongside the saved chart only while its base chart revision matches. Presence uses separate connection records and a 20-second freshness window. [Shared drafts](../supabase/migrations/202611150017_live_chart_drafts.sql) · [Presence](../supabase/migrations/202611150029_live_presence.sql)

## Lyrics rehearsal

`lyric_rehearsals` stores one session per band with a source lyric setlist, host, current sheet ID, and revision. Band singers can start or follow. Only the host can move or end, and both actions check the session ID and revision. The response uses a **zero-based** index into `playableSongs` and also includes the original saved order in `list.songs`. Reads use the current setlist. They filter out trashed sheets except the current sheet while it remains on the list. Deleting the source setlist cascades to the session. If the host loses their singer membership, another singer can start a replacement session. [Session table](../supabase/migrations/202611150024_shared_lyric_rehearsal.sql) · [Current rehearsal RPC](../supabase/migrations/202611150026_lyric_sheet_trash.sql)

## Review findings

1. **Duplicate migration versions can block clean setup.** Both shared chord rehearsal and the lyrics library use version `202611150018`. Two later membership migrations use `202611150020`. Check the deployed migration history before renumbering and verify the full sequence on a clean Supabase instance. [Migration directory](../supabase/migrations)
2. **A lyrics rehearsal can become invisible while still blocking a new session.** When the host is still a band singer and the edited list has no playable sheets, the read returns `session: null` but leaves the row in place. A later start sees that row and returns HTTP 409. Define how an empty playable list ends or replaces the existing session. [Current rehearsal RPC](../supabase/migrations/202611150026_lyric_sheet_trash.sql) · [Rehearsal client](../src/app/lyrics-library.tsx)
3. **A disconnected lyrics host can leave singers without a way to move or end the rehearsal.** The session accepts changes only from the original host while that host remains a band singer. The chord flow already has heartbeat and backup-host handling. Verify the intended recovery behavior for singer-only sessions. [Current rehearsal RPC](../supabase/migrations/202611150026_lyric_sheet_trash.sql) · [Chord takeover rules](../supabase/migrations/202611150028_singer_section_cues.sql)

## Verification

The local Vitest run passed 92 tests. The Supabase integration test was skipped because the test database configuration was unavailable. That test covers the active chord staying available after it moves to Trash and the queue continuing on advance. The review findings above come from source inspection. Database-backed checks should cover two singers sharing a session, stale revisions, source setlist edits during playback, and host recovery. [Supabase integration test](../tests/supabase.integration.test.ts) · [Live Sync workflow](shared-live-sync.md)
