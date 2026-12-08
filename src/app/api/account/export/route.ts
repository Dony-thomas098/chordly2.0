import { cookies } from 'next/headers';
import { adminClient } from '../../../../lib/supabase/admin';
import { serverClient } from '../../../../lib/supabase/server';
import { resolveMockUserFromCookie } from '../../../../server/auth';
import { requireUser } from '../../../../server/authz';
import { corsHeaders, handle } from '../../../../server/http';
import { logInfo } from '../../../../server/logger';
import { loadWorkspaceData, loadWorkspacesFile } from '../../../../server/workspace-store';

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

export async function GET(request: Request) {
  const response = await handle(async () => {
    const jar = await cookies().catch(() => null);
    const mockUser = resolveMockUserFromCookie(jar?.get('chordly_mock_user')?.value);
    const client = await serverClient();
    const authUser = await requireUser(client, mockUser);

    const serverPersonal = loadWorkspacesFile().find(
      (w) =>
        w.kind === 'personal' &&
        w.id !== 'ws-personal' &&
        (w.owner_id === authUser.id ||
          (Boolean(authUser.email) && w.owner_id.toLowerCase() === authUser.email!.toLowerCase()))
    );
    const serverData = serverPersonal ? loadWorkspaceData(serverPersonal.id) : null;

    let dbPersonal: {
      workspace: Record<string, unknown> | null;
      folders: unknown[];
      charts: unknown[];
      setlists: unknown[];
    } | null = null;

    const db = adminClient();
    if (db && UUID_REGEX.test(authUser.id)) {
      const { data: ws } = await db
        .from('workspaces')
        .select('id, name, kind, created_at')
        .eq('owner_id', authUser.id)
        .eq('kind', 'personal')
        .maybeSingle();

      if (ws?.id) {
        const [foldersRes, chartsRes, setlistsRes] = await Promise.all([
          db.from('folders').select('id, name, parent_id, created_at, updated_at, deleted_at').eq('workspace_id', ws.id),
          db.from('charts').select('id, title, folder_id, content, revision, created_at, updated_at, deleted_at').eq('workspace_id', ws.id),
          db.from('setlists').select('id, title, created_at, updated_at, deleted_at').eq('workspace_id', ws.id),
        ]);
        dbPersonal = {
          workspace: ws,
          folders: foldersRes.data ?? [],
          charts: chartsRes.data ?? [],
          setlists: setlistsRes.data ?? [],
        };
      }
    }

    const exportPayload = {
      exportedAt: new Date().toISOString(),
      account: {
        id: authUser.id,
        email: authUser.email,
        name: authUser.name,
      },
      personalWorkspace: dbPersonal?.workspace ?? (serverPersonal
        ? {
            id: serverPersonal.id,
            name: serverPersonal.name ?? 'Personal Workspace',
            kind: 'personal',
          }
        : null),
      folders: dbPersonal ? dbPersonal.folders : (serverData ? serverData.folders.filter((f) => !f.deleted_at) : []),
      charts: dbPersonal ? dbPersonal.charts : (serverData ? serverData.charts.filter((c) => !c.deleted_at) : []),
      setlists: dbPersonal ? dbPersonal.setlists : [],
    };

    logInfo('account.exported', { userId: authUser.id });

    return new Response(JSON.stringify(exportPayload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="chordly-personal-export.json"',
        'Cache-Control': 'private, no-store',
      },
    });
  });

  const headers = corsHeaders(request);
  for (const [k, v] of Object.entries(headers)) {
    response.headers.set(k, v);
  }
  return response;
}
