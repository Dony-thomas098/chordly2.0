# Chordly Studio — Bookmarks Module

**Status:** Final requirements  
**Scope:** Personal song and section bookmarks  
**Devices:** Phone, tablet, desktop/laptop

## 1. Purpose

Bookmarks help musicians save a particular song or position within a chord chart and return to it quickly. **Favorites** provides quick access to whole chord charts and lyrics sheets. **Bookmarks** saves a chart or a specific musical location. Bookmarks are personal and do not change the original chart or other musicians' views.

## 2. Navigation

Add **Bookmarks** to the existing main navigation **immediately below Favorites and above Shared**, retaining the existing sidebar's icons, spacing, background, and color scheme.

Navigation order:

1. Home
2. Library
3. Charts
4. Setlists
5. Live Sync
6. Tools
7. Divider
8. Favorites
9. **Bookmarks**
10. Shared
11. Trash

Use a bookmark-outline icon for the sidebar entry; use the existing selected-item styling when active. On phones, place Bookmarks in the mobile navigation menu/drawer, **not** as an extra permanent bottom navigation button.

Suggested route: `/bookmarks`.

## 3. Creating Bookmarks

- From the Chart Viewer, provide **Add Bookmark** near the song title or inside the three-dot menu.
- Let users bookmark the entire song or a particular section, such as Intro, Verse, Chorus, Bridge, Link, Piano, or Violin.
- Where supported, allow a precise position within the section (musical bar/row) to be bookmarked.
- Use a small, nonintrusive confirmation after saving.
- Prevent unintended duplicate bookmarks for the same user, song, and exact position; offer to open or update an existing bookmark.
- Allow an optional personal title in Phase 1. Add short personal notes in Phase 2.

- Show the target before saving, for example **Whole song** or **Chorus 2**. Use an occurrence label when section names repeat.
- Enforce one whole-song bookmark per user and chart and one bookmark per user, chart, and stable section ID. Enforce uniqueness on the server so simultaneous saves resolve to a single bookmark. Offer to open or update that bookmark.
- If saving fails, keep the entered title and any note and offer a retry.

## 4. Bookmarks Page

- Display a searchable list of saved bookmarks, grouped by song by default.
- Each item shows song title, source folder, saved section or position, and any personal note (Phase 2).
- Offer **Open**, **Rename**, and **Remove Bookmark** actions. Add **Edit Note** in Phase 2.
- Opening a bookmark loads the chart and jumps directly to the saved musical position.
- Search by song name, section name, folder, or bookmark title.
- Provide a clear empty state with a shortcut to the Library.
- Keep the page simple; do not duplicate full Library folder management or Setlist editing.

- Display and search using the chart’s current title and folder after a rename or move. Use **Shared** as the source label for a shared chart without a folder.
- Preserve the search query and list position when the user returns from the viewer.
- Provide a brief **Undo** action after bookmark removal.

## 5. Musical Position and Navigation

**Never store only pixel scroll coordinates or screen-page numbers.** Store stable musical identifiers, such as:

- User ID (owner)
- Song/chart ID
- Section ID (when applicable)
- Musical bar or structural position (optional)
- Optional bookmark title and optional Phase 2 note
- Created/updated timestamps

Resolve the saved position using the chart's structured content. On phones, tablets, and desktops, jump to the same **musical location** even when responsive layout, zoom, or orientation changes. If a section has been edited or deleted, provide a safe fallback (for example, open the song and explain the bookmark location is unavailable); do not jump to an unrelated section silently.

- Open whole-song bookmarks at the start of the chart.
- Retain stable section IDs across renames and reordering. If a section is removed or replaced during import and its ID is lost, open the chart at the start with a location-unavailable message.

## 6. Live Sync Behavior

- Members can create and open personal bookmarks without changing the host's song, section, or page for other members.
- During an active follow-host session, opening a bookmark must **not silently override synchronization**. Offer a clear choice to navigate independently if permitted, or open the bookmark after leaving the synced view.
- **Follow Host** returns the member to the host's current musical position.
- Hosts' bookmark actions do not broadcast a section/song jump unless they deliberately use Live Sync host navigation controls.
- Bookmarks are not a replacement for Emergency Song Jump or the Live Sync setlist.

- When independent navigation is allowed, confirm the switch before opening the bookmark locally. When independent navigation is disabled, offer to leave the synced view and open the bookmark. Cancel keeps the member at the current synced view.

## 7. Offline and Synchronization

- Allow bookmark metadata to be available offline when cached.
- A bookmarked chart can be opened offline **only if the complete chart is already downloaded and accessible**; a bookmark does not automatically guarantee offline chart availability.
- Sync personal bookmarks across signed-in devices when connected.
- Phase 1 supports offline reads of cached bookmarks. Disable bookmark creation, editing, and removal while offline and explain that a connection is required. Phase 2 may queue offline writes and reconcile conflicts without losing notes.
- Removing a bookmark never deletes its underlying chart.

- Scope cached bookmark metadata and charts to the signed-in account. Hide them when the user signs out or switches accounts. On reconnect, recheck chart access and prevent opening a cached chart once revocation is known.

## 8. Responsive Design

### Phone

- Bookmarks is available through the mobile navigation menu.
- Use a single-column list of bookmarks with touch-friendly actions.
- Opening a bookmark takes the user to the Chart Viewer at the saved position.

### Tablet

- Adapt to the available width; use a spacious list with an optional detail pane.
- Hide the main navigation sidebar when it crowds the workspace, consistent with the app's responsive navigation rules.
- Support portrait and landscape without clipping.

### Desktop/Laptop

- Show Bookmarks in the main sidebar under Favorites.
- Use the normal Chordly desktop navigation with a searchable bookmark list and optional details panel.
- Support mouse and keyboard access.

All layouts preserve the established Chordly Studio theme and adapt responsively rather than maintaining separate device-specific functionality.

## 9. Permissions and Privacy

- Bookmarks and notes are private to the user by default.
- Users can create, edit, and delete only their own bookmarks.
- A bookmark never grants access to a chart the user cannot otherwise open.
- If chart access is revoked or the chart is deleted, show a clear unavailable state and allow bookmark removal.
- No public bookmark sharing is required in Phase 1.

## 10. Implementation Phases

### Phase 1 — Core

- Sidebar/menu navigation entry.
- Bookmark song or section.
- Search, open, rename, and delete personal bookmarks.
- Stable song/section identifiers and one-tap musical-position jump.
- Responsive phone/tablet/desktop layout.
- Safe Live Sync behavior and basic offline handling.

### Phase 2 — Optional Enhancements

- Precise bar-level bookmarks.
- Personal notes and richer organization/filtering.
- Enhanced offline conflict handling and bulk bookmark management.

### Future Lyrics Integration

When the Lyrics module is ready, the same bookmark model may point to lyric sections using shared musical/section identifiers. Do not implement lyrics-only bookmark features before that module exists.

## 11. Acceptance Criteria

1. Bookmarks appears immediately below Favorites and above Shared on desktop.
2. Mobile navigation includes Bookmarks without adding another permanent bottom tab.
3. Users can save and open a song or specific chart section.
4. Bookmarks jump to the correct musical location across screen sizes and orientations.
5. Bookmarks remain private and do not alter saved charts or Favorites.
6. Member bookmarks cannot unexpectedly move the Live Sync host or other members.
7. Missing, deleted, or inaccessible charts show clear error states.
8. Bookmark removal does not delete charts or folders.
9. The UI follows the existing Chordly Studio design and responsive behavior.
10. Whole-song bookmarks open at the start. Two sections named “Chorus” can each be bookmarked and open at their own locations.
11. Renaming or reordering a section preserves the jump. Removing it or replacing it during import without preserving its ID opens the chart at the start and displays a location-unavailable message.
12. Simultaneous saves for the same target on two devices create one bookmark.
13. A host can open a personal bookmark while other members remain at the broadcast position. A member who cancels stays synced. Independent navigation follows the session’s permissions.
14. Offline, a cached bookmark is visible to its owner. Its chart opens only if the complete chart is available locally. Bookmark changes require a connection.
15. After account switching, the prior account’s cached bookmarks are hidden. After reconnecting and learning that chart access was revoked, the app prevents opening that chart through its bookmark.
16. Renamed or moved charts display and match search using their current title and folder. Returning from the viewer restores the bookmark search and list position.
17. A failed save preserves the entered title for retry. Undo restores a removed bookmark.

## 12. Favorites Requirements

- Offer **Add to Favorites** for each chord chart and lyrics sheet in the Library item menu and in its viewer. Show an outline heart for an unfavorited item and a filled heart with **Remove from Favorites** for a favorited item. Give icon-only controls an accessible name that reflects the action.
- Use a heart for Favorites and a bookmark ribbon for Bookmarks. Fill the ribbon when the current bookmark target is already saved.
- Favorite chord charts and lyrics sheets independently. Group saved versions by stable song ID so songs with the same title stay separate. When both versions of a song are saved, show one row with separate **Chords** and **Lyrics** actions. Each action opens its saved version at the beginning.
- Search by current song title and provide **All**, **Chords**, and **Lyrics** filters. Show only saved versions matching the active filter.
- Keep heart state consistent in the Library, viewer, and Favorites. Favorites are private to the signed-in account and sync across its devices.
- Preserve favorites when an item is renamed or moved. If an item is deleted or access is revoked, show it as unavailable and allow removal.
- Removing one version leaves the other saved. Offer a brief **Undo** that restores the removed version.

### Favorites Acceptance Criteria

1. A user can add and remove each version from the Library and viewer, and the heart state updates everywhere.
2. Favoriting both versions creates one song row with two open actions. Different songs with the same title appear separately.
3. Search uses the current title, and each filter shows only the matching saved versions.
4. Removing Chords leaves Lyrics saved, and Undo restores Chords.
5. Favorites sync across the same account’s devices. Unavailable favorites remain removable and cannot open restricted content.
