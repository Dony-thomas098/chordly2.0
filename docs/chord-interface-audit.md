# Chord interface audit

Source review of the chart library, chord editor, playback views, and shared rehearsal in this workspace. Runtime behavior that depends on Supabase migrations still needs a database-backed check.

## Module map

| Module | Responsibilities and features |
| --- | --- |
| [Library](../src/app/library.tsx) | Lists saved charts, folders, favorites, and setlists. Owns chart selection, editing, draft review, presentation, rehearsal, Live Sync, transpose controls, and export entry points. |
| [ChartFields](../src/app/chart-fields.tsx) | Supplies the musical-key selector and chord form. Supports plain text and a visual editor with named sections, chord bars, subsection cues, section ordering, and removal. Serializes visual sections along with a generated plain-text equivalent. |
| [VisualSheet](../src/app/visual-sheet.tsx) | Checks the visual section shape, groups bars by cue, renders the chart at the viewer's transpose offset, and highlights the active section. Stable section IDs support section navigation. |
| [Transpose](../src/app/transpose.ts) | Shifts recognized chord roots and slash bass notes by semitones while preserving chord suffixes. Handles structured bars, chord-only text rows, and inline bracketed chords. Standalone bracketed section headings remain unchanged. |
| [Offline chart export](../src/app/offline-chart.ts) | Builds the downloadable offline chart artifact. The library also provides print/PDF preparation with per-song transpose choices. |
| [Route handler](../src/app/api/%5B...path%5D/route.ts) and [validation](../src/server/validation.ts) | Authenticate requests, validate input, and dispatch chart, setlist, and live commands. Chart writes include a schema version, section objects, optional text, and a revision on updates. |
| [Core SQL operations](../supabase/migrations/202611140002_operations.sql) | Enforce workspace edit permission and perform revision-checked chart writes. Setlists refer to chart IDs, so replacing an existing chart updates the chart those setlists read. |
| [Live chart drafts](../supabase/migrations/202611150017_live_chart_drafts.sql) and [shared rehearsal](../supabase/migrations/202611150018_shared_rehearsal.sql) | Scope published drafts to a live session and chart revision. Attach the source setlist to a session and reconcile its queue when the setlist is saved. |

## How the main flows work

### Open, edit, and render a chart

1. **Open.** `openChart` fetches the selected chart. `play` opens a setlist song by chart ID and tracks its position for personal rehearsal.
2. **Edit.** `ChartFields` supplies the form values. Visual sections have stable IDs, and each bar has an ID, chord text, and an optional cue. The visual editor writes both rendered text and structured sections into the form. Existing plain-text charts can be edited as text.
3. **Display.** The library uses `VisualSheet` for recognized structured charts and the text renderer for plain charts. The same rendering and transpose helpers are reused across viewing modes.
4. **Transpose.** `transposeBars` handles bars, `transposeLine` recognizes chord rows and inline chords, and `transposeText` applies it across a text chart. The viewer's offset is React state in the current library instance. It changes the displayed chord symbols while saved chart content and other users' offsets stay independent.

### Review and save edits

- `stash` compares form values with the original chart and keeps changed drafts in a map keyed by chart ID. The draft retains the original revision.
- `exitChart` and `finishLive` collect pending edits and open the review dialog before completing the requested exit. Cancel dismisses the dialog and keeps the draft. Discard removes the pending draft.
- `resolveDraft` handles **Save as a copy** and **Replace existing chords**. A copy creates a separate chart in the same workspace and folder, with a new ID. Setlists continue to reference their original chart IDs. Replace updates the existing chart using the draft's original revision.
- A stale replacement receives a conflict response. The dialog keeps the draft, disables replacement for that conflict, and attempts to load the latest chart for review. Saving a copy remains available.

### Rehearse with a band

- `enterLive` starts a session from the selected band setlist or joins the active session. Other band members discover it through polling and see the **Rehearsing** badge against its source setlist.
- `liveCommand` sends host commands for song navigation, section cues, queue changes, and host handoff. Viewers poll for the current chart and session revision. Host heartbeats support backup takeover.
- `saveLiveChart` publishes a temporary draft for the session. The server checks edit permission and the session and chart revisions. Replacing the original in the review dialog makes a durable chart update.
- `saveSetlist` saves the shared order with a revision check. The migration reconciles the live queue with the saved setlist and keeps the current chart selected. If the chart was removed, it stays in the queue until the host changes songs.

## Audit findings and verification

| Area | Current behavior or verification gap |
| --- | --- |
| Draft recovery | Pending edits are held in memory in the library component. Reloading or closing the browser can lose unpublished drafts. |
| Shared drafts | Draft publication and durable replacement are separate actions. A published preview can remain visible in its session after a user discards their local draft, until the original revision changes or the session ends. |
| Transpose parsing | The text parser is syntax-based. Slashed chords, mixed text and chords, unusual chord spellings, and lyrics made up of chord-like tokens are worth covering with fixtures. |
| Structured input | API validation checks that sections are objects. The renderer checks the more specific shape, including IDs, bar arrays, chord strings, and cues. |
| Live queue | Saving a source setlist rebuilds the live queue from the saved songs. Session-only queue edits can be overwritten by that save. |
| Module size | The library currently coordinates several workflows in one component. Draft review, live polling and commands, and the setlist editor are the main boundaries to inspect when making a change. |
| Automated checks | The [Supabase integration test](../tests/supabase.integration.test.ts) exercises concurrent chart updates and the live queue's reorder/removal behavior. The previous run passed type checking and three unit tests, with Supabase integration skipped. This audit does not establish which migrations are applied to the running database. |

Before rollout, use two band accounts to verify the badge and join flow, live chart publication and replacement, preservation of the current song through reorder/removal, and independence of transpose offsets. Also check that cancel preserves the draft and a stale replacement can be saved as a copy.
