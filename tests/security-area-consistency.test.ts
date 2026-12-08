import fs from 'node:fs';
import path from 'node:path';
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

import { GET } from '../src/app/api/[...path]/route';
import { publishLiveEvent } from '../src/server/live-events';
import { resetLiveStoreForTests, upsertLiveSession } from '../src/server/live-store';
import {
  addServerWorkspaceMember,
  removeServerWorkspaceMember,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
  updateServerWorkspaceMember,
  upsertWorkspaceChart,
} from '../src/server/workspace-store';

function makeRequest(
  method: string,
  pathStr: string
): [Request, { params: Promise<{ path: string[] }> }] {
  const origin = 'http://localhost:3000';
  const req = new Request(`${origin}/api/${pathStr}`, {
    method,
    headers: { origin },
  });
  return [req, { params: Promise.resolve({ path: pathStr.split('/') }) }];
}

describe('Issue 5: Authoritative area permissions across SQL, API, and live streams', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  const wsId = 'ws-area-consistency';
  const owner = { id: 'usr-ac-owner', email: 'owner@ac.test' };
  const chordsOnly = { id: 'usr-ac-chords', email: 'chords@ac.test' };
  const lyricsOnly = { id: 'usr-ac-lyrics', email: 'lyrics@ac.test' };
  const revokedUser = { id: 'usr-ac-revoked', email: 'revoked@ac.test' };

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    resetLiveStoreForTests();

    saveServerWorkspace({
      id: wsId,
      name: 'Area Consistency Band',
      kind: 'band',
      owner_id: owner.id,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: chordsOnly.id,
      role: 'viewer',
      musicalRole: 'instrument',
      instrument: 'Guitar',
      displayName: 'Chords Viewer',
      email: chordsOnly.email,
      chordsAccess: true,
      lyricsAccess: false,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: lyricsOnly.id,
      role: 'viewer',
      musicalRole: 'singer',
      instrument: null,
      displayName: 'Lyrics Viewer',
      email: lyricsOnly.email,
      chordsAccess: false,
      lyricsAccess: true,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: revokedUser.id,
      role: 'editor',
      musicalRole: 'instrument',
      instrument: 'Keys',
      displayName: 'Revoked Member',
      email: revokedUser.email,
      chordsAccess: false,
      lyricsAccess: false,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
  });

  it('aligns SQL helper functions and lyric_rehearsal with explicit area grants', () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, '../supabase/migrations/202612080002_authoritative_area_access.sql'),
      'utf8'
    );
    expect(sql).toMatch(/coalesce\(\s*m\.chords_access\s*,\s*m\.chords_admin\s*,\s*m\.musical_role\s*=\s*'instrument'\s*\)/i);
    expect(sql).toMatch(/coalesce\(\s*m\.lyrics_access\s*,\s*m\.lyrics_admin\s*,\s*m\.musical_role\s*=\s*'singer'\s*\)/i);
    expect(sql).toMatch(/create\s+or\s+replace\s+function\s+public\.lyric_rehearsal/i);
    expect(sql).toMatch(/private\.has_lyrics_access\(workspace\)/i);
    expect(sql).toMatch(/private\.can_manage_lyrics\(workspace\)/i);
  });

  it('filters live snapshots, drafts, overrides, and lyrics endpoints by area and revokes open SSE streams', async () => {
    const chord = upsertWorkspaceChart(wsId, {
      id: 'cht-live-1',
      title: 'Live Song',
      mode: 'chords',
      content: { schemaVersion: 1, key: 'G', sections: [{ id: 's1', name: 'Verse', lines: [] }] },
    });
    upsertWorkspaceChart(wsId, {
      id: 'lyr-live-1',
      title: 'Live Song',
      mode: 'lyrics',
      chart_id: chord.id,
      lyrics: 'Secret Vocal Lyrics',
    });

    const now = new Date().toISOString();
    const session = upsertLiveSession({
      sessionId: 'sess-area-1',
      workspaceId: wsId,
      hostUserId: owner.id,
      paused: false,
      createdAt: now,
      lastActivityAt: now,
      songs: [chord.id],
      songIndex: 1,
      overrides: {
        [chord.id]: {
          chartId: chord.id,
          title: 'Live Song Override',
          content: { schemaVersion: 1, sections: [{ id: 's1', name: 'Chorus', lines: [] }] },
          lyrics: 'Override Lyrics',
          revision: 2,
          publishedBy: owner.id,
          updatedAt: now,
        },
      },
    });

    // 1. Chords-only user gets chords content, NO lyrics, and 403 on /live/lyrics
    currentSupabaseUser = chordsOnly;
    const chordsSnapRes = await GET(...makeRequest('GET', `workspaces/${wsId}/live`));
    expect(chordsSnapRes.status).toBe(200);
    const chordsSnap = (await chordsSnapRes.json()).data.session;
    expect(chordsSnap.chart.content).toBeDefined();
    expect(chordsSnap.chart.lyrics).toBeUndefined();
    expect(chordsSnap.sharedDraft?.lyrics).toBeUndefined();
    expect(chordsSnap.overrides[chord.id]?.lyrics).toBeUndefined();

    const chordsLyricsRoute = await GET(...makeRequest('GET', `workspaces/${wsId}/live/lyrics`));
    expect(chordsLyricsRoute.status).toBe(403);

    // 2. Lyrics-only user gets lyrics, NO chord content, and 200 on /live/lyrics
    currentSupabaseUser = lyricsOnly;
    const lyricsSnapRes = await GET(...makeRequest('GET', `workspaces/${wsId}/live`));
    expect(lyricsSnapRes.status).toBe(200);
    const lyricsSnap = (await lyricsSnapRes.json()).data.session;
    expect(lyricsSnap.chart.lyrics).toBe('Override Lyrics');
    expect(lyricsSnap.chart.content).toBeUndefined();
    expect(lyricsSnap.sharedDraft?.content).toBeUndefined();
    expect(lyricsSnap.overrides[chord.id]?.content).toBeUndefined();

    const lyricsRouteRes = await GET(...makeRequest('GET', `workspaces/${wsId}/live/lyrics`));
    expect(lyricsRouteRes.status).toBe(200);

    // 3. Explicit revocation (even with musicalRole: 'instrument') denies all live endpoints
    currentSupabaseUser = revokedUser;
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/live`))).status).toBe(403);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/live/lyrics`))).status).toBe(403);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/live/recovery`))).status).toBe(403);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/live/stream`))).status).toBe(403);

    // 4. Open SSE stream rechecks authorization on next update and stops on revocation
    currentSupabaseUser = chordsOnly;
    const streamRes = await GET(...makeRequest('GET', `workspaces/${wsId}/live/stream`));
    expect(streamRes.status).toBe(200);
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();

    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain('event: session');

    // Revoke chordsOnly's access while stream is open
    updateServerWorkspaceMember(wsId, chordsOnly.id, { chordsAccess: false, lyricsAccess: false });
    removeServerWorkspaceMember(wsId, chordsOnly.id);

    publishLiveEvent({
      type: 'session',
      workspaceId: wsId,
      sessionId: session.sessionId,
      revision: 2,
      songIndex: 1,
      timestamp: new Date().toISOString(),
    });

    const secondChunk = await reader.read();
    const secondText = decoder.decode(secondChunk.value);
    expect(secondText).toContain('event: ended');
    expect(secondText).toContain('"revoked":true');
    expect(secondText).not.toContain('Live Song Override');
    await reader.cancel();
  });
});
