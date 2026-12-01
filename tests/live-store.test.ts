import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

const hostUser = { id: 'usr-live-host', email: 'host@live.test' };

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
      getUser: async () => ({ data: { user: hostUser }, error: null }),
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

import { GET, POST } from '../src/app/api/[...path]/route';
import {
  upsertLiveSession,
  getLiveSession,
  getLiveSessionForWorkspace,
  pauseLiveSession,
  resumeLiveSession,
  archiveLiveSession,
  upsertMemberRecovery,
  getMemberRecovery,
  getRecoverableSessionForUser,
  upsertLivePresenceRow,
  removeLivePresenceRow,
  getLivePresenceCounts,
  resetLiveStoreForTests,
} from '../src/server/live-store';
import {
  addServerWorkspaceMember,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
  upsertWorkspaceChart,
} from '../src/server/workspace-store';

describe('live-store', () => {
  const wsId = `ws-test-live-${Date.now()}`;

  test('upserts, pauses, resumes, and archives a live session', () => {
    const sessionId = `sess-${Date.now()}-1`;
    const now = new Date().toISOString();

    const created = upsertLiveSession({
      sessionId,
      workspaceId: wsId,
      hostUserId: 'user-host',
      paused: false,
      createdAt: now,
      lastActivityAt: now,
    });

    expect(created.sessionId).toBe(sessionId);
    expect(created.paused).toBe(false);
    expect(created.archived).toBe(false);
    expect(getLiveSession(sessionId)?.sessionId).toBe(sessionId);
    expect(getLiveSessionForWorkspace(wsId)?.sessionId).toBe(sessionId);

    const paused = pauseLiveSession(sessionId);
    expect(paused?.paused).toBe(true);
    expect(paused?.pausedAt).toBeTruthy();

    const resumed = resumeLiveSession(sessionId);
    expect(resumed?.paused).toBe(false);
    expect(resumed?.pausedAt).toBeNull();

    archiveLiveSession(sessionId);
    expect(getLiveSession(sessionId)?.archived).toBe(true);
    expect(getLiveSessionForWorkspace(wsId)).toBeNull();
  });

  test('tracks member recovery and clears it when session is archived or expired', () => {
    const sessionId = `sess-${Date.now()}-2`;
    const now = new Date().toISOString();

    upsertLiveSession({
      sessionId,
      workspaceId: wsId,
      hostUserId: 'user-host',
      paused: false,
      createdAt: now,
      lastActivityAt: now,
    });

    upsertMemberRecovery({
      sessionId,
      workspaceId: wsId,
      userId: 'user-member',
      role: 'member',
      lastSongId: 'song-1',
      lastSectionId: 'sec-2',
      lastBar: 4,
      lastRevision: 3,
      lastSeenAt: now,
    });

    const rec = getMemberRecovery(sessionId, 'user-member');
    expect(rec?.lastSongId).toBe('song-1');
    expect(rec?.lastSectionId).toBe('sec-2');
    expect(rec?.lastBar).toBe(4);

    const recoverable = getRecoverableSessionForUser(wsId, 'user-member');
    expect(recoverable?.session.sessionId).toBe(sessionId);
    expect(recoverable?.recovery?.lastRevision).toBe(3);

    archiveLiveSession(sessionId);
    expect(getMemberRecovery(sessionId, 'user-member')).toBeNull();
    expect(getRecoverableSessionForUser(wsId, 'user-member')).toBeNull();
  });

  test('expires sessions past their expiresAt timestamp', () => {
    const sessionId = `sess-${Date.now()}-3`;
    const now = new Date().toISOString();
    const expiredAt = new Date(Date.now() - 1000).toISOString();

    upsertLiveSession({
      sessionId,
      workspaceId: wsId,
      hostUserId: 'user-host',
      paused: false,
      createdAt: now,
      lastActivityAt: now,
      expiresAt: expiredAt,
    });

    const fetched = getLiveSession(sessionId);
    expect(fetched?.archived).toBe(true);
    expect(getRecoverableSessionForUser(wsId, 'user-host')).toBeNull();
  });

  test('tracks per-session presence rows without mutating the hot session record', () => {
    const sessionId = `sess-presence-${Date.now()}`;
    const now = new Date().toISOString();
    const initial = upsertLiveSession({
      sessionId,
      workspaceId: wsId,
      hostUserId: 'user-host',
      paused: false,
      createdAt: now,
      lastActivityAt: now,
    });

    upsertLivePresenceRow({
      sessionId,
      workspaceId: wsId,
      connectionKey: 'u1:conn1',
      userId: 'u1',
      musicalRole: 'singer',
    });
    upsertLivePresenceRow({
      sessionId,
      workspaceId: wsId,
      connectionKey: 'u2:conn1',
      userId: 'u2',
      musicalRole: 'instrument',
    });

    expect(getLivePresenceCounts(sessionId)).toEqual({ singers: 1, instrumentalists: 1 });
    // Hot session record was not rewritten
    expect(getLiveSession(sessionId)?.lastActivityAt).toBe(initial.lastActivityAt);

    removeLivePresenceRow(sessionId, 'u1:conn1');
    expect(getLivePresenceCounts(sessionId)).toEqual({ singers: 0, instrumentalists: 1 });
  });

  test('two simulated SSE clients receive host song changes within 1 second', async () => {
    const prevOrigin = process.env.APP_ORIGIN;
    process.env.APP_ORIGIN = 'http://localhost:3000';
    try {
      resetWorkspaceStoreForTests();
      resetLiveStoreForTests();

      const liveWsId = 'ws-realtime-sse';
      saveServerWorkspace({
        id: liveWsId,
        name: 'Realtime Band',
        kind: 'band',
        owner_id: hostUser.id,
        createdAt: new Date().toISOString(),
      });
      addServerWorkspaceMember({
        workspaceId: liveWsId,
        userId: hostUser.id,
        role: 'owner',
        musicalRole: 'instrument',
        instrument: 'Piano',
        displayName: 'Host',
        email: hostUser.email,
        chordsAccess: true,
        lyricsAccess: true,
        chordsAdmin: true,
        lyricsAdmin: true,
        createdAt: new Date().toISOString(),
      });

      const song1 = upsertWorkspaceChart(liveWsId, { title: 'Song One' });
      const song2 = upsertWorkspaceChart(liveWsId, { title: 'Song Two' });

      const makeReq = (method: string, path: string, body?: object): [Request, { params: Promise<{ path: string[] }> }] => [
        new Request(`http://localhost:3000/api/${path}`, {
          method,
          headers: {
            origin: 'http://localhost:3000',
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        }),
        { params: Promise.resolve({ path: path.split('/') }) },
      ];

      // Start session
      const startRes = await POST(
        ...makeReq('POST', `workspaces/${liveWsId}/live`, {
          action: 'start',
          setlistName: 'Sunday Live',
          songs: [song1.id, song2.id],
        })
      );
      expect(startRes.status).toBe(200);
      const started = (await startRes.json()).data.session;

      // Connect two simulated SSE clients
      const streamRes1 = await GET(...makeReq('GET', `workspaces/${liveWsId}/live/stream`));
      const streamRes2 = await GET(...makeReq('GET', `workspaces/${liveWsId}/live/stream`));
      expect(streamRes1.status).toBe(200);
      expect(streamRes2.status).toBe(200);

      const reader1 = streamRes1.body!.getReader();
      const reader2 = streamRes2.body!.getReader();
      const decoder = new TextDecoder();

      // Consume initial snapshot on both clients
      const init1 = decoder.decode((await reader1.read()).value);
      const init2 = decoder.decode((await reader2.read()).value);
      expect(init1).toContain('"index":1');
      expect(init2).toContain('"index":1');

      // Host moves to song 2 and measure latency
      const t0 = Date.now();
      const moveRes = await POST(
        ...makeReq('POST', `workspaces/${liveWsId}/live`, {
          action: 'move',
          sessionId: started.id,
          index: 2,
          revision: started.revision,
        })
      );
      expect(moveRes.status).toBe(200);

      const [ev1, ev2] = await Promise.all([reader1.read(), reader2.read()]);
      const elapsedMs = Date.now() - t0;

      const text1 = decoder.decode(ev1.value);
      const text2 = decoder.decode(ev2.value);
      expect(text1).toContain('"index":2');
      expect(text2).toContain('"index":2');
      expect(text1).toContain('Song Two');
      expect(text2).toContain('Song Two');
      expect(elapsedMs).toBeLessThan(1000);

      await reader1.cancel();
      await reader2.cancel();
    } finally {
      if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
      else process.env.APP_ORIGIN = prevOrigin;
    }
  });
});
