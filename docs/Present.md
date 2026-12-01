# Chordly Studio — Present Mode

**File:** `docs/Present.md`  
**Module:** Setlists — Present Mode  
**Devices:** Desktop, Laptop, Tablet, Phone  
**Related files:** `setlist.md`, `Rehearse.md`, `Responsive.md`

## 1. Overview

Present Mode is a read-only performance interface for viewing songs and chord charts from a saved setlist. It prioritizes clear charts, fast song navigation, and protection against accidental changes.

## 2. Opening Present Mode

Select **Present** from a setlist. Load its name, saved song order, linked Library charts, and setlist-specific key and tempo settings. Open the first song by default, or restore a valid previous position when supported. Never duplicate or modify the original chart data.

## 3. Desktop Layout

### Top Header

- Chordly logo and Present indicator
- Setlist name
- Current song number and total (for example, 1 of 8)
- Previous and next navigation arrows
- Full Screen, Brightness, Night Mode, and Screen Lock

### Left Setlist Panel

- Numbered songs in saved order
- Song titles and original folder names
- Active song highlighted
- Click a song to open its chart
- Collapse the panel to give the chart more space

### Main Chord Chart

- Song title, time signature, and BPM
- Section labels, chord symbols, bar lines, and repeat symbols
- Continuous sheet with preserved musical alignment
- Readable default Fit Width view; scroll vertically for long charts
- Zoom and pan without changing chart data

### Bottom Toolbar

- Exit and Setlist
- Previous Song and prominent Next Song
- Display Options
- Zoom Out, zoom percentage, Zoom In
- Full Screen

Keep the toolbar accessible without covering chart content.

## 4. Song Navigation

- Open the previous or next song using buttons or header arrows.
- Select any song directly from the setlist panel.
- Show current position and remaining songs.
- Do not change the saved order when navigating.
- Disable Previous on the first song and Next on the last unless looping is explicitly enabled.
- Do not automatically advance when the user scrolls to the end of a chart.

## 5. Chart Display and Zoom

- Use the existing Chordly chart renderer.
- Preserve original chords, section names, bar grouping, repeat marks, and chord-symbol formatting.
- Do not insert unnecessary spaces between sections.
- Provide Zoom In, Zoom Out, Reset Zoom, Fit Width, and Fit Full Chart.
- Support pinch-to-zoom on touchscreens and panning when zoomed.
- Fit Width keeps the entire chart row visible; do not shrink a long chart to one screen by default.
- Allow the chart to grow vertically and scroll at a readable size.

## 6. Display Controls

**Full Screen:** Hide unnecessary application navigation, expand the chart, retain essential performance controls, and provide a clear exit action. If browser full-screen is unsupported, use the available application viewport.

**Brightness:** Adjust in-app display brightness when possible. Do not claim to control device brightness unless the platform supports it.

**Night Mode:** Switch the display theme without changing any music data.

**Display Options:** Offer relevant chart viewing settings without cluttering the performance screen.

## 7. Screen Lock and Keep Awake

**Screen Lock** prevents accidental song switching and unwanted control activation. Provide a visible, reliable unlock action. It is an in-app interaction lock, not a device security lock.

Attempt to keep the screen awake during active Present Mode where supported. Release the wake lock when exiting and handle unsupported platforms gracefully.

## 8. Desktop and Laptop Adaptation

- Use the approved desktop reference: header above, setlist panel left, large chart center, toolbar below.
- Give the chart most of the available width.
- Collapse the setlist panel on narrower laptop windows rather than making the chart unreadable.
- Support keyboard and mouse controls.
- Avoid unintended whole-page horizontal scrolling.

## 9. Tablet Adaptation

**Landscape:** Hide the normal application sidebar. Show a compact setlist panel beside the chart when enough room exists; allow it to collapse. Keep the chart dominant and song navigation accessible.

**Portrait:** Prioritize the chord chart. Open the setlist as a temporary panel instead of a permanent sidebar. Keep compact song navigation and display controls visible.

Changing orientation must preserve the current song, zoom where practical, and display settings.

## 10. Phone Adaptation

- Use a compact top header with Present indicator, song or setlist name, song position, and lock/options access.
- Give the chart the available screen width.
- Hide permanent side panels and normal app navigation where appropriate.
- Open the song list from a Setlist button as a temporary panel; close it after selection.
- Keep Previous Song, Next Song, Setlist, Zoom, Full Screen, and Exit accessible through a compact bottom toolbar and options menu.
- Support portrait and landscape, vertical scrolling, pinch zoom, and chart panning.
- Respect notches, system bars, and safe areas; never let toolbars cover the chart.

## 11. Touch and Keyboard Interaction

Support tapping songs, scrolling, pinch zoom, and accessible touch targets. Do not use song-switching swipes that conflict with chart panning. When focused and unlocked, support configurable keyboard shortcuts for previous/next song, setlist, zoom, and full screen without overriding essential browser/system shortcuts.

## 12. Offline Performance

- Allow charts cached in advance to open without internet access.
- Check whether each required song is available offline before performance.
- Warn about missing offline charts.
- Preserve song order, navigation, and local display settings while offline.
- Do not interrupt the performance because synchronization is unavailable.

## 13. Read-only Data and Permissions

- Never show chord editing controls in Present Mode.
- Use existing Library chart references and setlist-specific performance settings.
- Display changes such as zoom, brightness, and Night Mode must not modify source charts.
- Respect existing access permissions.

## 14. Error Handling

- **Empty setlist:** Explain that no songs are available and offer a return action.
- **Missing chart:** Show a warning and allow navigation to other songs.
- **Offline song unavailable:** Identify the affected song clearly.
- **Full-screen or wake-lock unsupported:** Continue with a usable fallback.
- **Navigation error:** Keep the current chart visible when possible.

## 15. Reference Image and Implementation Rules

- Match approved Present Mode reference images for panel arrangement, header, chord sheet, toolbar, and device-specific layouts.
- Build real responsive components, not a screenshot-based page.
- Reuse the existing chord renderer, navigation, and shared design components.
- Keep Present Mode read-only and performance-focused.
- Preserve original chart content and setlist order.
- Follow `Responsive.md` for shared responsive behavior.

## 16. Completion Checklist

- [ ] Open from Setlist Management and load the correct songs.
- [ ] Display the current song and complete chord chart.
- [ ] Navigate previous, next, and directly from the setlist.
- [ ] Preserve chord alignment, sections, and notation.
- [ ] Support zoom, Fit Width, Fit Full Chart, scrolling, and panning.
- [ ] Support Full Screen, Night Mode, brightness options, and Screen Lock.
- [ ] Keep screen awake when supported.
- [ ] Support offline cached charts.
- [ ] Implement desktop and narrow laptop layouts.
- [ ] Implement tablet portrait and landscape layouts.
- [ ] Implement phone portrait and landscape layouts.
- [ ] Handle missing songs and unsupported platform features.
- [ ] Verify read-only behavior and compare with approved reference images.

**Specification status:** Product requirements retained. Backend gaps and acceptance checks are tracked below.

## 17. Backend Review

### Available today

- `GET /api/workspaces/{workspaceId}/setlists` returns each setlist's ID, name, revision, and chart IDs sorted by saved position.
- `GET /api/workspaces/{workspaceId}/charts/{chartId}` returns the linked chart and its content. The workspace library endpoint supplies folder metadata for displaying original folder names.
- Setlists and their items are protected by workspace membership policies in Supabase. Present Mode can assemble its view using the existing read endpoints. Loading or navigating the view requires no chart or setlist write.

### Missing or incomplete

| Requirement | Current behavior | Implementation needed |
| --- | --- | --- |
| Setlist-specific key and tempo | Setlist items store a chart reference and position. The save payload and list response carry chart IDs only. | Persist optional key and BPM overrides per setlist item. Return them with the ordered items and keep existing entries compatible by falling back to chart defaults. Apply overrides only in the performance view. Preserve the existing chart-ID response for current consumers during migration. |
| Offline preparation | Existing reads require a server connection and responses use `Cache-Control: private, no-store`. The reviewed backend has no Present-specific offline preparation endpoint. | Add an explicit client-side preparation flow that saves the selected setlist revision, ordered entries, required chart content, and folder labels in local storage designed for offline data. Report which entries were successfully saved. Existing authenticated reads can supply this flow. A dedicated backend endpoint is optional. |
| Missing chart handling | The chart detail route returns `404` when the chart is unavailable to the caller. | Keep each saved entry's position visible while loading charts. Show an unavailable state for affected entries and let users navigate to the remaining charts. Apply the same behavior to gaps in the offline copy. |
| Restore position | The backend has no Present position field. The original spec makes restoration optional. | If implemented, store the last valid position locally per setlist and validate it against the current song order before restoring. Open the first song when the saved position is invalid. |

Zoom, display settings, screen lock, keyboard shortcuts, fullscreen, and wake lock are client-side behavior. Keep these settings independent of saved chart data. Offline copies should be prepared under the signed-in account and isolated from other accounts on the same device.

## 18. Backend Acceptance Checks

- [ ] Load a saved setlist in order and resolve chart content and folder labels within the same workspace.
- [ ] Save and reload per-item key and BPM overrides. Verify existing setlists use chart defaults and source charts stay unchanged.
- [ ] Verify Present issues only reads for chart content and setlist data, including during navigation and display changes.
- [ ] Verify workspace membership restrictions apply to setlist and chart reads.
- [ ] Prepare a setlist for offline use, disconnect, and verify cached entries open in order and unavailable entries are identified.
- [ ] Verify an empty setlist offers a return action and an unavailable chart does not block navigation to other entries.

### Implementation references

- [API route](../src/app/api/%5B...path%5D/route.ts)
- [Setlist schema and policies](../supabase/migrations/202611150001_setlists.sql)
- [HTTP cache response headers](../src/server/http.ts)
