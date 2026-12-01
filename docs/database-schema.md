# Database schema

- `profiles` links application identity to Supabase Auth.
- `workspaces` stores personal and band ownership. A partial unique index caps personal workspaces at one per owner. The Auth insert trigger creates the profile, personal workspace and owner membership in the signup transaction.
- `workspace_members` stores one membership per user and workspace. Administrative role and musical role are independent attributes. Membership removal deletes the membership row and records an audit event.
- `band_invitations` stores only code digests, expiration, revocation and redemption usage.
- `membership_requests` allows one pending request per user and workspace. A rejection is recorded and a valid code can create a new request. Expiring or revoking a code affects future redemption. A previously submitted request can still be reviewed.
- `folders` and `charts` have workspace-scoped composite foreign keys to folders. Chart content uses a versioned JSON envelope and a separate optimistic revision counter.
- `private.invitation_attempts` and `private.workspace_audit` store throttling and administrative event metadata outside the public API schema.

Future versions can add immutable chart snapshots, ordered Setlist items and private bookmarks referencing stable chart, section and bar IDs. Live Sync will store authoritative session state and a monotonic revision with song, section, bar, host and backup host. Authorized Realtime subscriptions should notify clients to fetch the authoritative state after reconnect. Offline storage should be partitioned by user and workspace and reconcile against membership and chart revisions on reconnect.

