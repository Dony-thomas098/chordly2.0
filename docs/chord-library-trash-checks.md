# Verify chord library permissions and Trash

Apply [the chord library Trash migration](../supabase/migrations/202611150021_chord_library_trash.sql) after the existing shared rehearsal and live migrations. Use a test band with an owner or admin and an ordinary member. Use separate browser sessions for the two accounts.

| Check | Steps and expected result |
| --- | --- |
| Member editing | As the ordinary member, open the band library, create a folder, choose **New chart**, select that folder under **Save to folder**, and save a chart. Reopen it, edit the chords, and save. The owner can reopen the same chart and see the shared changes. Repeat with a singer membership if available. |
| Move to Trash | Add the chart to a setlist. Open the chart and click **Move to Trash**. Confirm that the prompt names the setlist. After confirming, the chart disappears from the library and search. **Open Trash** shows its title, folder, who moved it, and when. |
| Restore | As the ordinary member, click **Restore**. The chart returns to its original folder, and opening the setlist shows the chart in its original position. The ordinary member can restore it from either account's Trash action. |
| Rehearsal | Start Live Sync from a two-song setlist with the test chart first. While it is playing, move that chart to Trash from the other account's library. Both viewers can still see the current song. Advance as host and verify the next song plays. Start a fresh session while the first chart is still in Trash and confirm it is skipped. |
| Permanent deletion | Move a disposable chart to Trash. The ordinary member should see **Restore** only. The owner or admin can choose **Delete permanently**. Confirm it disappears from Trash and its setlist entries are removed. While the chart is still the current live song, permanent deletion returns a conflict. |
| Membership boundary | Sign in as a user outside that band. They should have no access to the band's library or its Trash. |

Run the Supabase integration suite with the test environment variables from [backend setup](backend-setup.md) to verify the database permissions and preserved setlist references.
