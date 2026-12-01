# Security and RLS

Next.js verifies user identity with Supabase Auth. PostgreSQL uses that same identity for RLS and checks privileged operations inside transaction-bound RPCs. Exposed domain tables grant authenticated read privileges subject to RLS. Only approved RPCs write domain data. RPCs use an empty search path, explicit SQL object qualification, database constraints and workspace membership checks. The private schema is excluded from PostgREST.

Owners and Admins can manage invitations and approve requests. Admins can manage Editors and Viewers. Owners can manage Admins and transfer ownership to another member. Transfers demote the previous owner to Admin. A workspace row lock serializes changes to authority, invitation usage and chart content. Approvals grant Viewer with musical role Singer until a band administrator assigns a role. Musical role is workspace-scoped. Chord mutations require an Instrument member with Owner, Admin or Editor role. Personal memberships start in the Instrument role.

Invitations use random 128-bit secrets encoded as 32 hexadecimal characters, SHA-256 digests, a seven-day expiry and ten uses by default. The per-account limit is ten well-formed redemption attempts per hour. Codes are returned only on creation. Audit records include IDs and operation names. Provision monitoring and retention for audit and throttle records before deployment.

The private asset bucket allows member reads and instrument-editor uploads/deletes under paths beginning with their workspace UUID. Revocation affects subsequent authorized reads. Downloaded copies and previously issued signed links can survive revocation. Prefer authenticated downloads for revocable access.

Authentication cookies and token refresh are handled in API Route Handlers. If authenticated Server Components are added, introduce the Supabase session-refresh proxy at that point.

Account deletion requires an administrative workflow. Transfer any owned bands and remove the personal workspace before deleting the Auth identity, since the ownership foreign key protects workspaces from accidental deletion.

