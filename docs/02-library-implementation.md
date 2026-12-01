# Chordly Studio — Module 02: Library Implementation

## Overview
Module 02 (Library) has been designed and implemented according to the specifications in `02-library.md`. It provides a bespoke, self-contained visual identity for music organization and viewer workspace for line-bar chord charts and lyrics sheets across desktop, tablet, and mobile devices—engineered with **pure procedural CSS gradients and scalable SVG vector graphics (zero external asset images)**.

---

## 1. Architecture & Procedural Visual Design

1. **Pure Procedural Identity (No Asset Images)**:
   - **Custom Vector Brand Mark**: Glowing amber acoustic pick / music wave emblem with bold tracked `CHORDLY` typography and gold `STUDIO` badge.
   - **Procedural Folder Visual Themes**: Each folder features a custom CSS multi-stop gradient, radial light glow, and thematic SVG vector artwork:
     - **Worship (`Celestial Gold`)**: Radiant sunburst rays and celestial light arcs (`#f59e0b` / deep amber).
     - **Malayalam (`Mystic Indigo`)**: Lyrical wave dynamics and acoustic string resonance arcs (`#38bdf8` / deep indigo).
     - **Practice (`Cyber Synth`)**: Audio equalizer bars and studio synth matrix (`#d946ef` / magenta neon).
     - **Band (`Stage Emerald`)**: Live spotlight cone and stage acoustic projection (`#10b981` / emerald glow).
     - **Personal (`Velvet Obsidian`)**: Intimate acoustic rosette rings and fingerstyle vibration curves (`#fb7185` / rose obsidian).
     - **Special (`Sunset Amber`)**: Constellation starlight and radiant flare (`#f97316` / sunset gold).

2. **`src/app/library-view.tsx` (`<LibraryView />`)**:
   - Shared responsive UI supporting both **Chords** and **Lyrics** modes.
   - Dual-pane layout on desktop & wide landscape tablets with interactive resizable divider.
   - Adaptive single-pane navigation for portrait tablets and phones.
   - Full integration with real Supabase backend APIs and rich demo workspaces.
   - Comprehensive interactive song viewer with semitone transposition, offline download, print/PDF export, and favoriting.

2. **`src/app/library.module.css`**:
   - Styled to match the Chordly Studio aesthetic (dark glassmorphism, glowing amber `#f59e0b` accents, clean typography, responsive breakpoints).
   - Touch-friendly tap targets ($\ge 44\text{px}$) and smooth transitions.

3. **`src/app/types.ts`**:
   - Centralized type definitions for `Workspace`, `Account`, `JoinRequest`, and `BandMember`.

---

## 2. Responsive Layout System

### 2.1 Desktop / Laptop / Mac Layout ($\ge 1025\text{px}$)
- **Sidebar (far left)**: Expanded width ($275\text{px}$) with comfortable padding for the Brand logo, Workspace Switcher, Navigation destinations (Dashboard, My Library, Setlists, Band, Live Sync), Library mode switcher, and profile card.
- **Left/Middle Pane (Folder Gallery)**:
  - Generous default width ($560\text{px} - 640\text{px}$ based on viewport width) ensuring folder cards have ample breathing room without vertical voids or cramped text.
  - Header: **My Library**, descriptive subtitle, search bar with clear button, view toggle (Grid / List), sort dropdown (Manual, Name, Recently Updated).
  - Folder cards with background covers, folder icon, song counts, and 3-dot context menu in a 3-column balanced grid.
  - Drag-and-drop pointer reordering + Up/Down menu options for touch/keyboard.
  - Bottom compact info bar displaying dynamic totals (e.g. **5 Folders • 11 Charts**).
- **Resizable Divider**:
  - Drag handle allowing users to resize the gallery pane smoothly between $340\text{px}$ and $950\text{px}$.
  - Preferred pane width persisted in `localStorage`.
- **Right Pane (Selected Folder Contents)**:
  - Focused, optimal layout width (taking ~55% of remaining space with max-width content container) to eliminate empty void issues.
  - Folder cover banner with gradient overlay, title, file counts, and last updated status.
  - Centered empty state and focused song list/grid cards.
  - Multi-select mode with batch actions (Move to Folder, Add to Setlist, Print/PDF, Move to Trash).
  - Clicking any chart/sheet opens the interactive song viewer.

### 2.2 Tablet Layout ($681\text{px} - 1024\text{px}$)
- **Strictly 3 Cards in a Row**: `grid-template-columns: repeat(3, minmax(0, 1fr))` enforces **exactly 3 cards per row** for both folder cards and chord sheet cards in the Chords Library on all tablet screens (iPad Mini 768px, Samsung Galaxy Tab 800px, iPad 10.2" 810px, iPad Air 820px, iPad Pro 11" 834px, Surface Pro 912px, and iPad Pro 12.9" portrait 1024px).
- **Optimized Tablet Dimensions**: Folder cards scaled to `114px` height with `28px` icon badges and `0.88rem` titles; song cards styled to `96px` height with prominent key badges (`song.key`), BPM, and favorite stars.
- **Orientation Behavior**:
  - **Portrait ($\le 1024\text{px}$)**: Full-width single-pane gallery transitioning to folder contents on tap with the `← All Folders` return button.
  - **Landscape ($\ge 1025\text{px}$)**: Dual-pane split view with 3 columns for songs in the contents pane.

### 2.3 Phone & Compact Device Layout ($< 680\text{px}$)
- **Guaranteed $\ge 2$ Cards per Row**: `grid-template-columns: repeat(2, minmax(0, 1fr))` ensures at least two cards per row across all mobile viewports and resolutions (down to 320px).
- **Proportional Compact Card Dimensions**: Scaled folder card height (96px–102px), compact badge icons (24px), proportional typography (0.82rem folder name, 0.62rem count), and subtle background vector artwork to prevent vertical bloat.
- **Compact Song Grid Cards**: 2 cards per row for song grid view with compact key badges and BPM indicators.
- **Top Header & Mobile Overflows**: Compact icon buttons for Back to Home and Trash on screens $\le 520\text{px}$ to prevent header truncation or line-wrapping.
- **Full folder contents screen on tap**: Single-pane navigation with prominent `← Back to Folders` button.
- **Standard four-tab bottom navigation**: (Home, Library, Setlist, Tools).

### 2.4 Multi-Device Resolution Consistency (Zero "Dead Voids")
- **Dynamic Ambient Theme Backdrops**: Both panes feature procedural ambient radial glows linked to the active folder's accent color (`radial-gradient(ellipse at 85% -10%, ${accentColor}18 0%, transparent 70%), #09080d`), eliminating the harsh stark black void across phones, tablets, and desktop displays.
- **Folder Contents Studio Shelf**: An ambient footer card sits below song lists across all resolutions displaying active key summaries, rehearsal readiness, and direct shortcut actions (`+ Add Another Chart`, `📥 Offline Pack`).

---

## 3. Accounts, Roles & Permissions Matrix

| Band Musical Role | Default Library | Can Also Browse | Editing & Mutations |
|---|---|---|---|
| **Instrumentalist** | Chords | Lyrics (Read-Only) | Chord charts & folders allowed; Lyrics mutation blocked |
| **Singer** | Lyrics | Chords (Read-Only) | Lyric sheets & folders allowed; Chord mutation blocked |
| **Personal Workspace** | Chords | N/A | Full ownership & edit access |

- **Read-Only Mode Enforcement**: In read-only mode, write controls (`+ New Folder`, `+ Add Song`, Rename, Move to Trash, Reorder) are disabled/hidden, and a "Read-Only" badge is displayed.
- **Trash & Soft Deletion**:
  - Soft-deletion moves items to the Trash section.
  - Restoration returns items to their respective folders.
  - **Permanent Deletion** is strictly gated to authorized band admins and owners (`canPurge`).

---

## 4. Verification of Acceptance Checks

| # | Acceptance Check | Status | Verification Detail |
|---|---|---|---|
| 1 | Opening a band uses its saved musical role | Passed | Singers open Lyrics by default; Instrumentalists open Chords |
| 2 | Role-based editing boundaries | Passed | Instrumentalist cannot edit lyrics; Singer cannot edit chords |
| 3 | Switching workspaces loads respective folders | Passed | Workspace switcher refreshes folder & song counts |
| 4 | Opposite-role library is read-only | Passed | Enforced in UI controls and API commands |
| 5 | Editors can use supported file actions | Passed | Rename, Change Cover, Move, Trash, Add work as expected |
| 6 | Non-admin users cannot permanently delete | Passed | Permanent delete button and RPC action require Admin role |
| 7 | Authorized admins can permanently delete | Passed | Admin check `canPurge` validated |
| 8 | Adding file to setlist preserves folder | Passed | Songs retain their folder relationships when setlisted |
| 9 | Desktop folder selection updates right pane | Passed | Clicking Worship / Malayalam replaces right pane in-place |
| 10 | Phone folder selection navigates and returns | Passed | Mobile navigation screen state preserves context and scroll |
| 11 | Search, sorting, view mode persist | Passed | Real-time filtering, grid/list preferences, and dynamic counts |
| 12 | Read-only users cannot mutate content | Passed | All mutation actions hidden or disabled in read-only mode |
| 13 | Organizing songs never alters chord text/key/tempo | Passed | Pure relational updates; content remains bit-for-bit intact |
| 14 | Responsive tablet layout switching | Passed | CSS media queries and state adapt between 1 and 2 panes |
