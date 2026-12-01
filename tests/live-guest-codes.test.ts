import { beforeEach, describe, expect, test } from 'vitest';
import {
  archiveLiveSession,
  generateUniqueJoinCode,
  getLiveSessionByJoinCode,
  resetLiveStoreForTests,
  updateLiveSessionState,
  upsertLiveSession,
} from '../src/server/live-store';
import {
  getGuestRejoinSession,
  getGuestSessionState,
  joinLiveSessionByCode,
  leaveGuestSession,
  setGuestPreferredView,
} from '../src/server/live-guest';
import { upsertWorkspaceChart } from '../src/server/workspace-store';

describe('live-guest-codes', () => {
  const wsId = `ws-test-guest-${Date.now()}`;
  const hostId = 'user-host-1';
  const guestId = 'user-outside-guest-1';
  const strangerId = 'user-stranger-2';

  let chart1Id: string;
  let chart2Id: string;

  beforeEach(() => {
    resetLiveStoreForTests();
    const c1 = upsertWorkspaceChart(wsId, {
      id: `chart-1-${Date.now()}`,
      title: 'Amazing Grace',
      key: 'G',
      bpm: '72',
      mode: 'chords',
      content: { schemaVersion: 1, key: 'G', text: '[Verse 1]\n|| G | C | G | D ||', sections: [] },
    });
    const c2 = upsertWorkspaceChart(wsId, {
      id: `chart-2-${Date.now()}`,
      title: 'Way Maker',
      key: 'E',
      bpm: '68',
      mode: 'chords',
      content: { schemaVersion: 1, key: 'E', text: '[Chorus]\n|| A | E | B | C#m ||', sections: [] },
    });
    upsertWorkspaceChart(wsId, {
      id: `lyric-1-${Date.now()}`,
      title: 'Amazing Grace',
      mode: 'lyrics',
      lyrics: '[Verse 1]\nAmazing grace how sweet the sound',
      chart_id: c1.id,
    });
    upsertWorkspaceChart(wsId, {
      id: `lyric-2-${Date.now()}`,
      title: 'Way Maker Lyrics',
      mode: 'lyrics',
      lyrics: '[Chorus]\nWay maker miracle worker',
      chart_id: c2.id,
    });
    chart1Id = c1.id;
    chart2Id = c2.id;
  });

  test('generates unique 8-char codes and allows non-member guest join with read-only current song', async () => {
    const code1 = generateUniqueJoinCode();
    const code2 = generateUniqueJoinCode();
    expect(code1).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(code2).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(code1).not.toBe(code2);

    const sessionId = `sess-guest-${Date.now()}`;
    const now = new Date().toISOString();
    upsertLiveSession({
      sessionId,
      workspaceId: wsId,
      hostUserId: hostId,
      paused: false,
      createdAt: now,
      lastActivityAt: now,
      joinCode: code1,
      name: 'Sunday Service',
      songs: [chart1Id, chart2Id],
      songIndex: 1,
      revision: 1,
    });

    // Normalized lookup (lowercase / with dash)
    const found = getLiveSessionByJoinCode(`${code1.slice(0, 4)}-${code1.slice(4).toLowerCase()}`);
    expect(found?.sessionId).toBe(sessionId);

    // Non-member guest joins via code
    const joined = await joinLiveSessionByCode(guestId, code1.toLowerCase());
    expect(joined.session.id).toBe(sessionId);
    expect(joined.session.isGuest).toBe(true);
    expect(joined.session.host).toBe(false);
    expect(joined.session.queuedChartIds).toEqual([]);
    expect(joined.session.chart?.id).toBe(chart1Id);
    expect(joined.session.chart?.lyrics).toContain('Amazing grace');
    expect((joined.session as any).joinCode).toBeUndefined();
  });

  test('persists rejoin and last selected view across exit/refresh and reflects host song changes', async () => {
    const code = generateUniqueJoinCode();
    const sessionId = `sess-rejoin-${Date.now()}`;
    const now = new Date().toISOString();
    upsertLiveSession({
      sessionId,
      workspaceId: wsId,
      hostUserId: hostId,
      paused: false,
      createdAt: now,
      lastActivityAt: now,
      joinCode: code,
      name: 'Evening Worship',
      songs: [chart1Id, chart2Id],
      songIndex: 1,
      revision: 1,
    });

    await joinLiveSessionByCode(guestId, code);
    await setGuestPreferredView(guestId, sessionId, 'lyrics');

    // Host advances to song 2
    updateLiveSessionState(sessionId, (s) => ({
      ...s,
      songIndex: 2,
      revision: (s.revision || 1) + 1,
    }));

    // Guest refreshes / checks Rejoin on Home
    const rejoin = await getGuestRejoinSession(guestId);
    expect(rejoin.session).not.toBeNull();
    expect(rejoin.session?.preferredView).toBe('lyrics');
    expect(rejoin.session?.index).toBe(2);
    expect(rejoin.session?.chart?.id).toBe(chart2Id);
    expect(rejoin.session?.chart?.lyrics).toContain('Way maker');
  });

  test('rejects strangers who did not join with a code', async () => {
    const code = generateUniqueJoinCode();
    const sessionId = `sess-auth-${Date.now()}`;
    const now = new Date().toISOString();
    upsertLiveSession({
      sessionId,
      workspaceId: wsId,
      hostUserId: hostId,
      paused: false,
      createdAt: now,
      lastActivityAt: now,
      joinCode: code,
      name: 'Auth Test',
      songs: [chart1Id],
      songIndex: 1,
      revision: 1,
    });

    await expect(getGuestSessionState(strangerId, sessionId)).rejects.toMatchObject({
      status: 403,
      code: 'forbidden',
    });
  });

  test('expires code and revokes all guest access when host ends session; new session requires new code', async () => {
    const code = generateUniqueJoinCode();
    const sessionId = `sess-end-${Date.now()}`;
    const now = new Date().toISOString();
    upsertLiveSession({
      sessionId,
      workspaceId: wsId,
      hostUserId: hostId,
      paused: false,
      createdAt: now,
      lastActivityAt: now,
      joinCode: code,
      name: 'Closing Set',
      songs: [chart1Id],
      songIndex: 1,
      revision: 1,
    });

    await joinLiveSessionByCode(guestId, code);
    expect((await getGuestRejoinSession(guestId)).session?.id).toBe(sessionId);

    // Host ends session
    archiveLiveSession(sessionId);

    // Code is expired
    await expect(joinLiveSessionByCode(guestId, code)).rejects.toMatchObject({
      status: 410,
      code: 'live_session_ended',
    });

    // Rejoin is cleared
    expect((await getGuestRejoinSession(guestId)).session).toBeNull();

    // Active viewer poll reports ended
    const state = await getGuestSessionState(guestId, sessionId);
    expect(state.ended).toBe(true);
    expect(state.session).toBeNull();

    // Explicit leave revokes guest access
    const code2 = generateUniqueJoinCode();
    expect(code2).not.toBe(code);
    const sessionId2 = `sess-new-${Date.now()}`;
    upsertLiveSession({
      sessionId: sessionId2,
      workspaceId: wsId,
      hostUserId: hostId,
      paused: false,
      createdAt: now,
      lastActivityAt: now,
      joinCode: code2,
      name: 'New Set',
      songs: [chart2Id],
      songIndex: 1,
      revision: 1,
    });
    await joinLiveSessionByCode(guestId, code2);
    leaveGuestSession(guestId, sessionId2);
    expect((await getGuestRejoinSession(guestId)).session).toBeNull();
  });
});
