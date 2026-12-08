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

import { DELETE, GET, PATCH, POST } from '../src/app/api/[...path]/route';
import {
  addServerWorkspaceMember,
  deleteWorkspaceChart,
  getWorkspaceLibrary,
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

describe('Issue 3: Chords and Lyrics synchronization boundaries', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  const wsId = 'ws-area-sync-band';
  const owner = { id: 'usr-sync-owner', email: 'owner@sync.test' };
  const chordsEditor = { id: 'usr-sync-chords', email: 'chords@sync.test' };
  const lyricsEditor = { id: 'usr-sync-lyrics', email: 'lyrics@sync.test' };

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    saveServerWorkspace({
      id: wsId,
      name: 'Area Sync Band',
      kind: 'band',
      owner_id: owner.id,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: chordsEditor.id,
      role: 'editor',
      musicalRole: 'instrument',
      instrument: 'Piano',
      displayName: 'Chords Only',
      email: chordsEditor.email,
      chordsAccess: true,
      lyricsAccess: false,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: lyricsEditor.id,
      role: 'editor',
      musicalRole: 'singer',
      instrument: null,
      displayName: 'Lyrics Only',
      email: lyricsEditor.email,
      chordsAccess: false,
      lyricsAccess: true,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
  });

  it('filters sync responses and tombstones by area and blocks cross-area mutations or mode flips', async () => {
    const cFolder = upsertWorkspaceFolder(wsId, { id: 'fld-c-1', name: 'Chords Folder', mode: 'chords' });
    const lFolder = upsertWorkspaceFolder(wsId, { id: 'fld-l-1', name: 'Lyrics Folder', mode: 'lyrics' });
    const cChart = upsertWorkspaceChart(wsId, {
      id: 'cht-c-1',
      title: 'Chord Song',
      folder_id: cFolder.id,
      mode: 'chords',
      content: { schemaVersion: 1, key: 'G', sections: [] },
    });
    const lSheet = upsertWorkspaceChart(wsId, {
      id: 'lyr-l-1',
      title: 'Lyric Sheet',
      folder_id: lFolder.id,
      mode: 'lyrics',
      lyrics: 'Holy Spirit',
    });
    const cDeleted = upsertWorkspaceChart(wsId, { id: 'cht-c-del', title: 'Deleted Chord', mode: 'chords' });
    deleteWorkspaceChart(wsId, cDeleted.id, 'chords');
    const lDeleted = upsertWorkspaceChart(wsId, { id: 'lyr-l-del', title: 'Deleted Lyric', mode: 'lyrics' });
    deleteWorkspaceChart(wsId, lDeleted.id, 'lyrics');

    // 1. Chords-only user syncs Chords -> receives ONLY Chords rows & tombstones
    currentSupabaseUser = chordsEditor;
    const chordsSyncRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/sync`, {
        charts: [
          {
            id: cChart.id,
            title: 'Chord Song Updated',
            mode: 'chords',
            revision: 2,
          },
        ],
      })
    );
    expect(chordsSyncRes.status).toBe(200);
    const chordsSyncData = (await chordsSyncRes.json()).data;
    expect(chordsSyncData.folders.map((f: { id: string }) => f.id)).toEqual([cFolder.id]);
    expect(chordsSyncData.charts.every((c: { mode?: string }) => c.mode !== 'lyrics')).toBe(true);
    expect(chordsSyncData.charts.some((c: { id: string }) => c.id === cDeleted.id)).toBe(true);
    expect(chordsSyncData.charts.some((c: { id: string }) => c.id === lSheet.id || c.id === lDeleted.id)).toBe(false);

    // 2. Chords-only user attempts to hijack Lyrics sheet via sync (tagged mode: 'chords') -> 403
    const crossSyncRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/sync`, {
        charts: [
          {
            id: lSheet.id,
            title: 'Hijacked Lyric',
            mode: 'chords',
            revision: 99,
            deleted_at: new Date().toISOString(),
          },
        ],
      })
    );
    expect(crossSyncRes.status).toBe(403);

    // 3. Chords-only user attempts to flip Chords chart mode to 'lyrics' via PATCH -> 403
    const modeFlipRes = await PATCH(
      ...makeRequest('PATCH', `workspaces/${wsId}/charts/${cChart.id}`, {
        mode: 'lyrics',
        revision: 2,
      })
    );
    expect(modeFlipRes.status).toBe(403);

    // 4. Chords-only user attempts to DELETE Lyrics sheet -> 403
    const crossDeleteRes = await DELETE(
      ...makeRequest('DELETE', `workspaces/${wsId}/charts/${lSheet.id}`)
    );
    expect(crossDeleteRes.status).toBe(403);

    // 5. Lyrics-only user syncs Lyrics -> receives ONLY Lyrics rows & tombstones
    currentSupabaseUser = lyricsEditor;
    const lyricsSyncRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/sync`, {
        charts: [
          {
            id: lSheet.id,
            title: 'Lyric Sheet Updated',
            mode: 'lyrics',
            lyrics: 'Updated Lyrics',
            revision: 2,
          },
        ],
      })
    );
    expect(lyricsSyncRes.status).toBe(200);
    const lyricsSyncData = (await lyricsSyncRes.json()).data;
    expect(lyricsSyncData.folders.map((f: { id: string }) => f.id)).toEqual([lFolder.id]);
    expect(lyricsSyncData.charts.every((c: { mode?: string }) => c.mode === 'lyrics')).toBe(true);
    expect(lyricsSyncData.charts.some((c: { id: string }) => c.id === lDeleted.id)).toBe(true);
    expect(lyricsSyncData.charts.some((c: { id: string }) => c.id === cChart.id || c.id === cDeleted.id)).toBe(false);

    // 6. Lyrics-only user attempts to hijack Chords chart via sync (tagged mode: 'lyrics') -> 403
    const lyricsCrossSync = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/sync`, {
        charts: [
          {
            id: cChart.id,
            title: 'Hijacked Chord',
            mode: 'lyrics',
            revision: 99,
          },
        ],
      })
    );
    expect(lyricsCrossSync.status).toBe(403);

    // 7. Verify getWorkspaceLibrary tombstones are area-isolated
    const chordsLib = getWorkspaceLibrary(wsId, 'chords');
    expect(chordsLib.deletedCharts.map((d) => d.id)).toEqual([cDeleted.id]);
    const lyricsLib = getWorkspaceLibrary(wsId, 'lyrics');
    expect(lyricsLib.deletedCharts.map((d) => d.id)).toEqual([lDeleted.id]);

    // 8. Verify GET /folders respects area read permissions
    currentSupabaseUser = chordsEditor;
    const chordsFoldersRes = await GET(...makeRequest('GET', `workspaces/${wsId}/folders`));
    expect(chordsFoldersRes.status).toBe(200);
    expect((await chordsFoldersRes.json()).data.map((f: { id: string }) => f.id)).toEqual([cFolder.id]);

    // Verify DB/store state preserved
    const finalData = loadWorkspaceData(wsId);
    expect(finalData.charts.find((c) => c.id === cChart.id)?.mode).toBe('chords');
    expect(finalData.charts.find((c) => c.id === cChart.id)?.title).toBe('Chord Song Updated');
    expect(finalData.charts.find((c) => c.id === lSheet.id)?.mode).toBe('lyrics');
    expect(finalData.charts.find((c) => c.id === lSheet.id)?.deleted_at).toBeUndefined();
  });
});
