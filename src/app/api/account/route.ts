import { cookies } from 'next/headers';
import { adminClient } from '../../../lib/supabase/admin';
import { serverClient } from '../../../lib/supabase/server';
import { resolveMockUserFromCookie } from '../../../server/auth';
import { requireUser } from '../../../server/authz';
import { corsHeaders, handle, reply, requireOrigin } from '../../../server/http';
import { logInfo } from '../../../server/logger';
import {
  deleteServerWorkspace,
  loadMembersFile,
  loadWorkspacesFile,
  removeServerWorkspaceMember,
} from '../../../server/workspace-store';

export const runtime = 'nodejs';
export const preferredRegion = 'bom1';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function OPTIONS(request: Request) {
  const origin = request.headers.get('origin');
  const headers = corsHeaders(request);
  if (origin && !headers['Access-Control-Allow-Origin']) {
    return new Response(null, { status: 403, headers });
  }
  return new Response(null, { status: 204, headers });
}

export async function DELETE(request: Request) {
  const response = await handle(async () => {
    requireOrigin(request);
    const jar = await cookies().catch(() => null);
    const mockUser = resolveMockUserFromCookie(jar?.get('chordly_mock_user')?.value);
    const client = await serverClient();
    const authUser = await requireUser(client, mockUser);

    // 1. Delete all server-store workspaces owned by this user (cascades charts, folders, members, invites, live sessions)
    const ownedWorkspaces = loadWorkspacesFile().filter(
      (w) =>
        w.owner_id === authUser.id ||
        (Boolean(authUser.email) && w.owner_id.toLowerCase() === authUser.email!.toLowerCase())
    );
    for (const ws of ownedWorkspaces) {
      deleteServerWorkspace(ws.id);
    }

    // 2. Remove remaining memberships in other band workspaces
    const remainingMemberships = loadMembersFile().filter(
      (m) =>
        m.userId === authUser.id ||
        (Boolean(authUser.email) && m.email?.toLowerCase() === authUser.email!.toLowerCase())
    );
    for (const m of remainingMemberships) {
      removeServerWorkspaceMember(m.workspaceId, authUser.id, authUser.email);
    }

    // 3. Cascade delete in Supabase Postgres & Auth when configured for UUID users
    const db = adminClient();
    if (db && UUID_REGEX.test(authUser.id)) {
      await db.from('workspaces').delete().eq('owner_id', authUser.id);
      await db.from('workspace_members').delete().eq('user_id', authUser.id);
      await db.from('profiles').delete().eq('id', authUser.id);
      await db.auth.admin.deleteUser(authUser.id).catch(() => {});
    }

    try {
      await client.auth.signOut();
    } catch {}
    try {
      jar?.delete('chordly_mock_user');
    } catch {}

    logInfo('account.deleted', {
      userId: authUser.id,
      deletedWorkspaces: ownedWorkspaces.length,
    });

    return reply({ deleted: true });
  });

  const headers = corsHeaders(request);
  for (const [k, v] of Object.entries(headers)) {
    response.headers.set(k, v);
  }
  return response;
}
