import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const owner = { id: 'usr-sync-owner', email: 'owner@sync.test' };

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
      getUser: async () => ({ data: { user: owner }, error: null }),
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

import { DELETE, GET, PATCH, POST } from '../src/app/api/[...path]/route';
import {
  mergeSyncedFolders,
  mergeSyncedSongs,
  type LibraryFolder,
  type LibrarySong,
} from '../src/features/shared/workspace-storage';
import {
  addServerWorkspaceMember,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
} from '../src/server/workspace-store';

function makeRequest(
  method: string,
  path: string,
  body?: unknown
): [Request, { params: Promise<{ path: string[] }> }] {
  const origin = 'http://localhost:3000';
  const req = new Request(`${origin}/api/${path}`, {
    method,
    headers: {
      origin,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return [req, { params: Promise.resolve({ path: path.split('/') }) }];
}

describe('Revision-based sync and soft deletes (Step 9)', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  const wsId = 'ws-sync-band';

  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    saveServerWorkspace({
      id: wsId,
      name: 'Sync Band',
      kind: 'band',
      owner_id: owner.id,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: owner.id,
      role: 'owner',
      musicalRole: 'instrument',
      instrument: 'Piano',
      displayName: 'Owner',
      email: owner.email,
      chordsAccess: true,
      lyricsAccess: true,
      chordsAdmin: true,
      lyricsAdmin: true,
      createdAt: new Date().toISOString(),
    });
  });

  it('rejects stale chart and folder writes with 409 and returns current version', async () => {
    const createChartRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Holy Spirit' })
    );
    expect(createChartRes.status).toBe(201);
    const createdChart = (await createChartRes.json()).data;
    expect(createdChart.revision).toBe(1);

    // Valid update at revision 1 -> bumps to revision 2
    const updateOk = await PATCH(
      ...makeRequest('PATCH', `workspaces/${wsId}/charts/${createdChart.id}`, {
        title: 'Holy Spirit (v2)',
        revision: 1,
      })
    );
    expect(updateOk.status).toBe(200);
    expect((await updateOk.json()).data.revision).toBe(2);

    // Stale write based on revision 1 -> 409 conflict with current version
    const staleChartRes = await PATCH(
      ...makeRequest('PATCH', `workspaces/${wsId}/charts/${createdChart.id}`, {
        title: 'Stale Title',
        revision: 1,
      })
    );
    expect(staleChartRes.status).toBe(409);
    const staleChartJson = await staleChartRes.json();
    expect(staleChartJson.error.code).toBe('conflict');
    expect(staleChartJson.current.title).toBe('Holy Spirit (v2)');
    expect(staleChartJson.current.revision).toBe(2);

    // Same for folders
    const createFolderRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/folders`, { name: 'Sunday Set' })
    );
    const createdFolder = (await createFolderRes.json()).data;
    expect(createdFolder.revision).toBe(1);

    const folderOk = await PATCH(
      ...makeRequest('PATCH', `workspaces/${wsId}/folders/${createdFolder.id}`, {
        name: 'Sunday Set v2',
        revision: 1,
      })
    );
    expect(folderOk.status).toBe(200);

    const staleFolderRes = await PATCH(
      ...makeRequest('PATCH', `workspaces/${wsId}/folders/${createdFolder.id}`, {
        name: 'Stale Folder',
        revision: 1,
      })
    );
    expect(staleFolderRes.status).toBe(409);
    const staleFolderJson = await staleFolderRes.json();
    expect(staleFolderJson.current.name).toBe('Sunday Set v2');
    expect(staleFolderJson.current.revision).toBe(2);
  });

  it('propagates soft deletes as tombstones and prevents stale cache resurrection', async () => {
    const createRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'To Be Deleted' })
    );
    const chart = (await createRes.json()).data;

    const delRes = await DELETE(...makeRequest('DELETE', `workspaces/${wsId}/charts/${chart.id}`));
    expect(delRes.status).toBe(200);

    // Library excludes deleted chart and emits tombstone
    const libRes = await GET(...makeRequest('GET', `workspaces/${wsId}/library`));
    const lib = (await libRes.json()).data;
    expect(lib.charts.some((c: any) => c.id === chart.id)).toBe(false);
    expect(lib.deletedCharts.some((t: any) => t.id === chart.id)).toBe(true);

    // Stale client sync containing the deleted chart must not resurrect it
    const syncRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/sync`, {
        charts: [{ id: chart.id, title: 'To Be Deleted', revision: 1 }],
      })
    );
    expect(syncRes.status).toBe(200);

    const libAfterRes = await GET(...makeRequest('GET', `workspaces/${wsId}/library`));
    const libAfter = (await libAfterRes.json()).data;
    expect(libAfter.charts.some((c: any) => c.id === chart.id)).toBe(false);
  });

  it('merges newer revisions, applies tombstones, and preserves offline-created items', () => {
    const localSongs: Array<LibrarySong & { revision?: number; _pendingSync?: boolean }> = [
      { id: 'song-1', folder_id: null, title: 'Local Older', key: 'G', bpm: '100', revision: 1 },
      { id: 'song-2', folder_id: null, title: 'Deleted On Server', key: 'C', bpm: '90', revision: 1 },
      {
        id: 'song-offline-1',
        folder_id: null,
        title: 'Offline Draft',
        key: 'D',
        bpm: '110',
        revision: 1,
        _pendingSync: true,
      },
    ];

    const serverSongs: Array<LibrarySong & { revision?: number }> = [
      { id: 'song-1', folder_id: null, title: 'Server Newer', key: 'A', bpm: '105', revision: 3 },
    ];

    const mergedSongs = mergeSyncedSongs(localSongs, serverSongs, [
      { id: 'song-2', deleted_at: '2026-11-26T00:00:00.000Z', revision: 2 },
    ]);

    expect(mergedSongs.map((s) => s.id)).toEqual(['song-1', 'song-offline-1']);
    expect(mergedSongs.find((s) => s.id === 'song-1')?.title).toBe('Server Newer');
    expect(mergedSongs.find((s) => s.id === 'song-2')).toBeUndefined();
    expect(mergedSongs.find((s) => s.id === 'song-offline-1')?.title).toBe('Offline Draft');

    const localFolders: Array<LibraryFolder & { revision?: number; _pendingSync?: boolean }> = [
      { id: 'f-del', name: 'Old Folder', parent_id: null, themeId: 'worship', manualOrder: 1, updatedAt: '', revision: 1 },
      { id: 'f-offline', name: 'Offline Folder', parent_id: null, themeId: 'worship', manualOrder: 2, updatedAt: '', revision: 1, _pendingSync: true },
    ];
    const mergedFolders = mergeSyncedFolders(localFolders, [], [
      { id: 'f-del', deleted_at: '2026-11-26T00:00:00.000Z', revision: 2 },
    ]);
    expect(mergedFolders.map((f) => f.id)).toEqual(['f-offline']);
  });
});
