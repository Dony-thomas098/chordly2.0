# Chordly Studio Settings

## Scope

Create one responsive Settings workspace for personal preferences and account controls. Use Chordly’s charcoal palette, restrained warm-gold accents, and existing typography. Link to it from the current Profile Settings entry point. Keep band-wide membership, permissions, and invitations in Manage Band, and keep song-specific capo, transpose, and chart editing in the chart. Live Sync codes, shared key changes, and host controls belong to the active session.

## Layout

- **Phone:** Show a profile summary and category list. Open each category in its own detail view. Browser Back and the on-screen Back control should return to the list.
- **Tablet:** Use a category list and detail pane when both fit comfortably. Use the phone layout in narrow windows and hide the main sidebar if it crowds the content.
- **Desktop:** Keep the main sidebar and place the category list beside a readable, width-limited detail pane.
- Keep category URLs linkable and refresh-safe. Use labeled controls, visible focus, touch-friendly targets, and status messages for saves and failures.

## First release

| Category | Controls |
| --- | --- |
| My Profile | Show email and display name. Allow editing the display name where supported. Offer Sign Out in one place. Include a **My band profile** shortcut when a band is selected, using existing role and instrument permissions. |
| Chord Charts | Move the existing **Default chord diagram** preference here. Keep it in sync with the personal-workspace popup. Band charts use the member’s band instrument. Add **Shapes only / Shapes + concert chords** when both displays are supported. Add a default chart size or fit mode once the relevant viewers honor it consistently. |
| Live Sync | Offer a **Show recovery prompt** preference and **Keep screen awake** where supported. Keep Home’s **Rejoin Live Sync** available while the server confirms access, even when prompts are disabled. An optional **Remind me to turn on device Focus** prompt can appear once when entering a session. |
| Data & Offline | Show which charts or setlists are stored locally when the app can verify availability. Show sync state when available. Provide **Clear downloaded copies** with confirmation and preserve drafts and unsynced edits. Block clearing when downloaded copies cannot be removed independently. |
| Account & Privacy | Link to existing data export and account deletion flows. Show the consequences of deletion and use the existing confirmation and authentication controls. |
| About | Link to published Privacy and Terms pages. Add app version, Help, or Support when each has a working source or destination. |

## Save and recovery behavior

- Reuse the existing signed-in account preference for the personal diagram. Save new cross-device preferences against the signed-in user when supported. Keep cache and device input options local. Use the existing per-song capo preference in the chart and label it as last used.
- Show **Saving**, **Saved**, or a retryable error according to the actual result. Local changes must remain isolated between accounts on a shared device.
- A recovery prompt should offer one-tap rejoin after an interruption. Dismissing it leaves the Home shortcut available and suppresses repeat prompts for that session. Check expiry and authorization on the server before showing recovered content.
- Request screen wake lock only during active performance and release it when leaving. If requested, reacquire it when the performance comes back into view and the device supports it. The Focus reminder points users to their device settings. Keep connection, reconnecting, and session-ended messages visible.
- If a preference affects a live viewer, apply it without taking the musician out of the song or changing the band’s shared state.

## Add when supported

- **Appearance:** Follow the system’s reduced-motion preference. Add a theme selector once Light and System modes work across the main screens. Keep chart reading size with Chord Charts.
- **Tools:** Add default BPM, meter, click sound and volume when the metronome is available. Add tuner mode and A4 reference (440 Hz by default) when the tuner is available. Keep microphone selection device-local.
- **Performance Focus:** Add an in-app mute control once there are nonessential Chordly alerts to mute.
- **Other settings:** Add chart position recovery, editable avatars, session/device management, and notification preferences when their underlying features are available. Consider auto-opening a Live Sync session only as an explicit opt-in and keep one-tap recovery as the default.

## Manual acceptance checks

1. Open Settings on phone, tablet, and desktop. Open a category, refresh, and use Back. Confirm the intended responsive layout and keyboard focus.
2. Set Guitar in a personal chord popup. Verify that Settings shows Guitar after refresh. Switch to Piano in Settings and verify the popup follows. Open a band chart and verify that its default still follows the band instrument.
3. Dismiss the Live Sync recovery prompt and rejoin from Home. End the session and confirm the shortcut expires. Check wake-lock behavior on a supported device and verify recovery behavior on a second browser session.
4. Confirm a chart is readable offline before it is marked available. Clear downloaded copies, then verify that the library originals, unsynced edits, and live drafts are intact.
5. Interrupt a preference save, retry it, and verify the setting after signing back in. Check that a second account on the same browser sees its own preferences.
