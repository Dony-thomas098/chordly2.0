# API reference

Responses contain `{ "data": ... }` or `{ "error": { "code": "..." } }` and use private, no-store caching. Auth writes use the SSR session cookie. All writes require an Origin matching `APP_ORIGIN`. Body-bearing requests use JSON, with a 512,000-byte limit.

| Method and path | Input and behavior |
| --- | --- |
| POST /api/auth/register | Email and password. Returns acceptance for confirmation. |
| POST /api/auth/login | Email and password. Establishes a session. |
| POST /api/auth/logout | Ends the current session. |
| POST /api/auth/reset | Email. Requests a recovery email. |
| POST /api/auth/confirm | `type` and `token_hash`. Establishes the confirmed or recovered session. |
| POST /api/auth/password | New `password` for the authenticated account. |
| GET /api/me | Verified profile and email. |
| GET /api/workspaces | Accessible workspaces. Clients switch by selecting the returned workspace ID. |
| POST /api/workspaces | Band `name`, optional `musicalRole` and `instrument`. |
| GET /api/workspaces/:id | Authorized workspace. |
| PATCH /api/workspaces/:id | Band `name`. |
| GET /api/workspaces/:id/members | Workspace membership. |
| PATCH /api/workspaces/:id/members/:userId | `role`, `musicalRole`, optional `instrument`. |
| DELETE /api/workspaces/:id/members/:userId | Removes a member. |
| POST /api/workspaces/:id/members/:userId/transfer | Owner transfers ownership to an existing member. |
| POST /api/workspaces/:id/leave | Removes caller membership. |
| GET /api/workspaces/:id/invitations | Admin-visible invitation metadata. |
| POST /api/workspaces/:id/invitations | Optional `maxUses`. Returns the code once. |
| DELETE /api/workspaces/:id/invitations/:invitationId | Revokes an invitation. |
| POST /api/invitations/redeem | `code`. Returns pending request ID or existing membership. |
| GET /api/workspaces/:id/requests | Admin-visible membership requests. |
| POST /api/workspaces/:id/requests/:requestId/approve | Approves as Viewer. |
| POST /api/workspaces/:id/requests/:requestId/reject | Records rejection. |
| GET /api/workspaces/:id/folders | Workspace folders. |
| POST /api/workspaces/:id/folders | `name`, optional `parentId`. |
| GET /api/workspaces/:id/charts | Chart summaries. |
| GET /api/workspaces/:id/charts/:chartId | Chart and content. |
| POST /api/workspaces/:id/charts | `title`, optional `folderId`, `content` with `schemaVersion: 1` and `sections`. |
| PATCH /api/workspaces/:id/charts/:chartId | Chart fields plus the current `revision`. Returns 409 on stale revision. |

Collection reads use the Supabase project's configured row cap. Pagination and editor-specific chart validation are future work.

