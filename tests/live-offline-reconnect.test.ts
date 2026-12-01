import { describe, expect, it, vi } from 'vitest';

const hostUser = { id: 'usr-offline-host', email: 'host@offline.test' };
const guestUser = { id: 'usr-offline-guest', email: 'guest@offline.test' };
let currentUser = hostUser;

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
      getUser: async () => ({ data: { user: currentUser }, error: null }),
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
  acceptHostResync,
  applyHostUpdate,
  createInitialLiveOfflineState,
  dismissHostResyncPrompt,
  markConnectionLost,
  navigateLocally,
  toggleScreenLock,
} from '../src/features/live/live-offline-sync';
import { resetLiveStoreForTests } from '../src/server/live-store';
import {
  addServerWorkspaceMember,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
  upsertWorkspaceChart,
} from '../src/server/workspace-store';

describe('Offline & reconnect behavior (Step 13)', () => {
  it('keeps current song on disconnect, allows local navigation, and prompts instead of forced jump on reconnect', () => {
    let state = createInitialLiveOfflineState(1, 'Amazing Grace');
    expect(state.connStatus).toBe('connected');
    expect(state.localIndex).toBe(1);

    // 1. Connection drops mid-set -> Reconnecting…, current song kept
    state = markConnectionLost(state);
    expect(state.connStatus).toBe('reconnecting');
    expect(state.localIndex).toBe(1);

    // 2. Member navigates locally offline (pedal / arrow)
    state = navigateLocally(state, 1, 5);
    expect(state.localIndex).toBe(2);
    expect(state.navigatedAway).toBe(true);

    // 3. Reconnects while host moved to Song 4 -> prompts, does NOT force-jump
    state = applyHostUpdate(state, 4, 'Way Maker');
    expect(state.connStatus).toBe('connected');
    expect(state.localIndex).toBe(2);
    expect(state.pendingHostPrompt).toEqual({ index: 4, title: 'Way Maker' });

    // 4. Member can dismiss prompt to stay on Song 2, or accept to sync to Song 4
    const dismissed = dismissHostResyncPrompt(state);
    expect(dismissed.localIndex).toBe(2);
    expect(dismissed.pendingHostPrompt).toBeNull();

    const synced = acceptHostResync(state);
    expect(synced.localIndex).toBe(4);
    expect(synced.navigatedAway).toBe(false);
    expect(synced.pendingHostPrompt).toBeNull();
  });

  it('keeps screen lock working offline and blocks pedal navigation while locked', () => {
    let state = createInitialLiveOfflineState(2, 'Song 2');
    state = markConnectionLost(state, true);
    expect(state.connStatus).toBe('offline');

    // Lock screen
    state = toggleScreenLock(state, true);
    expect(state.screenLocked).toBe(true);

    // Pedal / local navigation is ignored while locked
    state = navigateLocally(state, 1, 5);
    expect(state.localIndex).toBe(2);

    // Unlock screen -> navigation works offline again
    state = toggleScreenLock(state, false);
    state = navigateLocally(state, 1, 5);
    expect(state.localIndex).toBe(3);
  });

  it('auto-follows host updates when member has not navigated away', () => {
    let state = createInitialLiveOfflineState(1, 'Song 1');
    state = markConnectionLost(state);
    state = applyHostUpdate(state, 3, 'Song 3');
    expect(state.connStatus).toBe('connected');
    expect(state.localIndex).toBe(3);
    expect(state.pendingHostPrompt).toBeNull();
  });

  it('streams live host song changes to guest SSE clients', async () => {
    const prevOrigin = process.env.APP_ORIGIN;
    process.env.APP_ORIGIN = 'http://localhost:3000';
    try {
      resetWorkspaceStoreForTests();
      resetLiveStoreForTests();
      currentUser = hostUser;

      const wsId = 'ws-guest-sse';
      saveServerWorkspace({
        id: wsId,
        name: 'Guest SSE Band',
        kind: 'band',
        owner_id: hostUser.id,
        createdAt: new Date().toISOString(),
      });
      addServerWorkspaceMember({
        workspaceId: wsId,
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

      const s1 = upsertWorkspaceChart(wsId, { title: 'Guest Song 1' });
      const s2 = upsertWorkspaceChart(wsId, { title: 'Guest Song 2' });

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

      const startRes = await POST(
        ...makeReq('POST', `workspaces/${wsId}/live`, {
          action: 'start',
          setlistName: 'Guest Live',
          songs: [s1.id, s2.id],
        })
      );
      const started = (await startRes.json()).data.session;

      // Guest joins with joinCode
      currentUser = guestUser;
      const joinRes = await POST(...makeReq('POST', 'live/join', { code: started.joinCode }));
      expect(joinRes.status).toBe(200);

      // Guest opens SSE stream
      const streamRes = await GET(...makeReq('GET', `live/guest/${started.id}/stream`));
      expect(streamRes.status).toBe(200);
      const reader = streamRes.body!.getReader();
      const decoder = new TextDecoder();

      const initChunk = decoder.decode((await reader.read()).value);
      expect(initChunk).toContain('"index":1');

      // Host advances to song 2
      currentUser = hostUser;
      const moveRes = await POST(
        ...makeReq('POST', `workspaces/${wsId}/live`, {
          action: 'move',
          sessionId: started.id,
          index: 2,
          revision: started.revision,
        })
      );
      expect(moveRes.status).toBe(200);

      const updateChunk = decoder.decode((await reader.read()).value);
      expect(updateChunk).toContain('"index":2');
      expect(updateChunk).toContain('Guest Song 2');

      await reader.cancel();
    } finally {
      if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
      else process.env.APP_ORIGIN = prevOrigin;
    }
  });
});
