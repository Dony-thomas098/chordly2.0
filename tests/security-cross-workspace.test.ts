import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let currentSupabaseUser: { id: string; email: string; user_metadata?: Record<string, unknown> } | null = null;

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  }),
}));

vi.mock('../src/lib/supabase/server', () => ({
  serverClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: currentSupabaseUser }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
    rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
  }),
}));

import { DELETE, PATCH, POST } from '../src/app/api/[...path]/route';
import {
  loadWorkspaceData,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
  upsertWorkspaceChart,
  upsertWorkspaceFolder,
} from '../src/server/workspace-store';

function makeRequest(
  method: string,
  path: string,
  body?: object
): [Request, { params: Promise<{ path: string[] }> }] {
  const origin = 'http://localhost:3000';
  const req = new Request(`${origin}/api/${path}`, {
    method,
    headers: {
      origin,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return [req, { params: Promise.resolve({ path: path.split('/') }) }];
}

describe('Issue 2: Cross-workspace resource modification', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  const wsA = 'ws-cross-a';
  const wsB = 'ws-cross-b';
  const userA = { id: 'usr-cross-a', email: 'a@band.test' };
  const userB = { id: 'usr-cross-b', email: 'b@band.test' };

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    saveServerWorkspace({
      id: wsA,
      name: 'Band A',
      kind: 'band',
      owner_id: userA.id,
      createdAt: new Date().toISOString(),
    });
    saveServerWorkspace({
      id: wsB,
      name: 'Band B',
      kind: 'band',
      owner_id: userB.id,
      createdAt: new Date().toISOString(),
    });
  });

  it('rejects foreign folder/chart/lyric IDs across create, patch, delete, and sync without altering Workspace B', async () => {
    const folderB = upsertWorkspaceFolder(wsB, {
      id: 'fld-b-secret',
      name: 'Band B Folder',
      mode: 'chords',
    });
    const chartB = upsertWorkspaceChart(wsB, {
      id: 'cht-b-secret',
      title: 'Band B Chart',
      folder_id: folderB.id,
      mode: 'chords',
      content: { schemaVersion: 1, key: 'D', sections: [] },
    });
    const lyricB = upsertWorkspaceChart(wsB, {
      id: 'lyr-b-secret',
      title: 'Band B Lyric',
      mode: 'lyrics',
      lyrics: 'Original Band B Lyrics',
    });

    currentSupabaseUser = userA;

    // 1. Create with foreign IDs
    const createChartRes = await POST(
      ...makeRequest('POST', `workspaces/${wsA}/charts`, {
        id: chartB.id,
        title: 'Hijacked Chart',
        mode: 'chords',
      })
    );
    expect(createChartRes.status).toBe(403);

    const createFolderRes = await POST(
      ...makeRequest('POST', `workspaces/${wsA}/folders`, {
        id: folderB.id,
        name: 'Hijacked Folder',
        mode: 'chords',
      })
    );
    expect(createFolderRes.status).toBe(403);

    // 2. Patch with foreign IDs
    const patchChartRes = await PATCH(
      ...makeRequest('PATCH', `workspaces/${wsA}/charts/${chartB.id}`, {
        title: 'Overwritten Title',
        revision: 1,
      })
    );
    expect(patchChartRes.status).toBe(403);

    const patchLyricRes = await PATCH(
      ...makeRequest('PATCH', `workspaces/${wsA}/charts/${lyricB.id}`, {
        title: 'Overwritten Lyric',
        mode: 'lyrics',
        lyrics: 'Hacked',
        revision: 1,
      })
    );
    expect(patchLyricRes.status).toBe(403);

    const patchFolderRes = await PATCH(
      ...makeRequest('PATCH', `workspaces/${wsA}/folders/${folderB.id}`, {
        name: 'Overwritten Folder',
        revision: 1,
      })
    );
    expect(patchFolderRes.status).toBe(403);

    // 3. Delete with foreign IDs
    const delChartRes = await DELETE(
      ...makeRequest('DELETE', `workspaces/${wsA}/charts/${chartB.id}`)
    );
    expect(delChartRes.status).toBe(403);

    const delFolderRes = await DELETE(
      ...makeRequest('DELETE', `workspaces/${wsA}/folders/${folderB.id}`)
    );
    expect(delFolderRes.status).toBe(403);

    // 4. Sync with foreign IDs (update and tombstone)
    const syncFolderRes = await POST(
      ...makeRequest('POST', `workspaces/${wsA}/sync`, {
        folders: [
          {
            id: folderB.id,
            name: 'Synced Hijack',
            mode: 'chords',
            revision: 99,
            deleted_at: new Date().toISOString(),
          },
        ],
      })
    );
    expect(syncFolderRes.status).toBe(403);

    const syncChartRes = await POST(
      ...makeRequest('POST', `workspaces/${wsA}/sync`, {
        charts: [
          {
            id: chartB.id,
            title: 'Synced Hijack',
            mode: 'chords',
            revision: 99,
            deleted_at: new Date().toISOString(),
          },
        ],
      })
    );
    expect(syncChartRes.status).toBe(403);

    // Verify Workspace B state is completely intact and Workspace A did not absorb foreign IDs
    const dataB = loadWorkspaceData(wsB);
    expect(dataB.folders.find((f) => f.id === folderB.id)?.name).toBe('Band B Folder');
    expect(dataB.folders.find((f) => f.id === folderB.id)?.deleted_at).toBeNull();
    expect(dataB.charts.find((c) => c.id === chartB.id)?.title).toBe('Band B Chart');
    expect(dataB.charts.find((c) => c.id === chartB.id)?.deleted_at).toBeUndefined();
    expect(dataB.charts.find((c) => c.id === lyricB.id)?.lyrics).toBe('Original Band B Lyrics');

    const dataA = loadWorkspaceData(wsA);
    expect(dataA.folders.some((f) => f.id === folderB.id)).toBe(false);
    expect(dataA.charts.some((c) => c.id === chartB.id || c.id === lyricB.id)).toBe(false);
  });
});
