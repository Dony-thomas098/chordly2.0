# Setlist Present Mode implementation plan

This plan compares the [Present Mode specification](Present.md) with the current Setlists entry point, Present component, chart renderer, navigation persistence, styles, and API. Present is already a read-only overlay for chords and lyrics. It supports previous and next, zoom buttons, keyboard shortcuts, and a control lock. Complete the data and navigation work first so the performance controls operate on the correct songs.

## 1. Preserve saved order and load full song content

**Current code.** The Present button sets a local setlist object in [SetlistView](../src/app/setlist-view.tsx#L1074). It passes shared Library songs to [SetlistPresent](../src/app/setlist-view.tsx#L475). Present filters references by mode and trash status, then drops unresolved IDs and deduplicates by title and ID. Different arrangements with the same title can disappear. An unresolved setlist looks empty. The component does not fetch details, and Library list responses carry summary fields.

**Implement.**

- Build one entry per saved position, keyed by item ID when available or by position and reference ID for legacy lists. Resolve by ID within the selected workspace and mode. Preserve the original position of unavailable entries and avoid title-based deduplication.
- Reuse the existing chart and lyric detail reads for authenticated workspace songs whose full content is missing. Resolve the active item first, then prefetch nearby entries. Cancel or ignore stale requests after a song, setlist, mode, or workspace change. Keep demo and locally created songs usable through their existing data source.
- Distinguish loading, empty list, unavailable item, and retryable failure. Reserve “Empty Setlist” for zero saved entries. Keep the last loaded chart visible during a pending navigation where practical. Resolve the original folder label from Library folder metadata.
- Keep ParchmentSheet in read-only mode and retain the lyric renderer. Reject incomplete chart data before normalization where it would otherwise produce a placeholder chart with default key, tempo, and time signature.

## 2. Make position and entry state consistent

**Current code.** [Navigation state](../src/app/nav-state.ts#L96) can serialize the Present ID, and the page passes it into SetlistView. SetlistView resolves the initial ID only in a state initializer, so it can miss a setlist that arrives after initial render. The ordinary Present button does not persist the ID. SetlistView does not wire Present's optional initial index or change callback. Present falls back to the first chart for an out-of-range index while its controls still use the old index.

**Implement.**

- Use a single enter and exit flow that persists or clears the Present ID, restores the selected setlist on exit, and resolves a restored ID after the relevant workspace and list data have loaded. Clear invalid restored IDs once availability is known.
- Derive the chart, song counter, selected drawer item, and button boundaries from the same validated position. Start at the first saved slot. If position restoration is added, scope it to workspace, mode, setlist, and revision or a stable item ID.
- Route previous, next, and direct selection through the same transition. Mark the active item, keep navigation bounded, and never advance on chart scroll.

## 3. Complete the performance layout and controls

**Current code.** [Present](../src/app/setlist-present.tsx) renders a fixed overlay with one header and a scrolling sheet. It has no rendered setlist drawer, song counter, or bottom toolbar. Night mode has styling and state but no UI that changes the state. Fullscreen can be toggled with a shortcut, while the visible exit button leaves Present. [Present styles](../src/app/setlist.module.css#L1169) already contain drawer and title styles. The [renderer](../src/app/chord-editor/parchment-sheet.tsx#L432) applies zoom, while Present exposes numeric zoom only.

**Implement.**

- Put the setlist name and position in the header. Add a collapsible song panel on wide screens and a dismissible drawer on narrow or portrait screens. Include song title and folder label. Restore focus to the opening control after drawer dismissal.
- Use a bottom toolbar with Previous, Next, Setlist, Exit, and display options. Fit tablet and phone controls within the viewport, apply safe-area insets, and keep chart scrolling independent of toolbars.
- Implement Fit Width as the default and Fit Full Chart as an explicit option. Keep reset and manual zoom. Measure the chart and available viewport, and support pinch zoom and panning within the chart scroll area without mapping touch gestures to song navigation.
- Add accessible Night Mode, in-app brightness, and fullscreen controls. Track fullscreen changes and fall back to the existing overlay on unsupported platforms. Separate leaving browser fullscreen from leaving Present.
- Keep a visible unlock button. Apply the lock to every performance control and direct-selection path, including the empty-state return action. Scope shortcuts to the active Present view and respect focused controls, modifier keys, and editable elements.
- Request a screen wake lock while Present is visible, reacquire after returning to the tab, and release on exit or unmount. Review the existing viewer wake-lock code for reuse and handle denied or unsupported requests without interrupting the view.

## 4. Add setlist-specific settings and offline preparation

- Extend [setlist items](../supabase/migrations/202611150001_setlists.sql) and the save/read API with optional per-item key and BPM. Preserve saved order and support existing chart-ID payloads and legacy rows. Validate item ownership and settings at the database boundary. Transpose the rendered chord symbols when a key override changes the effective key, and keep the source chart intact. Use chart defaults when overrides are absent.
- Add a Prepare Offline action that saves a setlist snapshot, entry order, chart or lyric content, and folder labels in a client-side store keyed by account, workspace, mode, and setlist revision. Show exactly which entries are available. Verify the application shell can reopen offline before advertising cold-start offline support. Existing authenticated reads can supply the snapshot.
- Store viewing preferences locally as appropriate. Keep display adjustments, position changes, and offline preparation free of chart and setlist writes.

## Verification and order of delivery

1. Test ordered entries with distinct same-title arrangements, unresolved references, delayed workspace data, and an out-of-range restored position. Verify both chords and lyrics and a workspace switch during a request.
2. Exercise the actual Present button, reload and exit behavior, drawer selection, keyboard focus, lock and unlock, and first and last position boundaries.
3. Verify notation and long-chart alignment at each fit mode. Test a narrow laptop, phone and tablet in both orientations, browser fullscreen fallback, and unsupported wake lock.
4. Verify override round trips, legacy setlists, unchanged source charts, workspace access restrictions, and offline use with a partially prepared setlist.

The existing [setlist tests](../tests/setlist-module.test.ts) cover navigation state and mode isolation at the logic level. This plan is based on source inspection. Browser interaction, responsive layouts, and database integration were not exercised for this review.
