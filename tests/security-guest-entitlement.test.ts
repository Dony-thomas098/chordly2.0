import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getGuestRejoinSession,
  getGuestSessionState,
  joinLiveSessionByCode,
  leaveGuestSession,
  setGuestPreferredView,
} from '../src/server/live-guest';
import {
  getGuestAccess,
  grantGuestAccess,
  resetLiveStoreForTests,
  upsertLiveSession,
} from '../src/server/live-store';
import { resetWorkspaceStoreForTests, saveServerWorkspace, upsertWorkspaceChart } from '../src/server/workspace-store';

describe('Issue 4: Guest entitlement security', () => {
  beforeEach(() => {
    resetLiveStoreForTests();
    resetWorkspaceStoreForTests();
  });

  it('hardens live_session_guests SQL migration against identity/session/workspace tampering', () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, '../supabase/migrations/202612080001_harden_guest_entitlements.sql'),
      'utf8'
    );
    expect(sql).toMatch(/revoke\s+update\s+on\s+public\.live_session_guests\s+from\s+authenticated/i);
    expect(sql).toMatch(/drop\s+policy\s+if\s+exists\s+live_session_guests_update_own/i);
    expect(sql).toMatch(/live_sessions_id_workspace_unique/i);
    expect(sql).toMatch(/live_session_guests_session_workspace_fkey/i);
    expect(sql).toMatch(/foreign\s+key\s*\(\s*session_id\s*,\s*workspace_id\s*\)/i);
    expect(sql).toMatch(/create\s+or\s+replace\s+function\s+public\.set_guest_preferred_view/i);
    expect(sql).toMatch(/set\s+search_path\s*=\s*''/i);
  });

  it('rejects mismatched session/workspace entitlements, blocks access to other sessions, and revokes immediately', async () => {
    const wsA = 'ws-guest-a';
    const wsB = 'ws-guest-b';
    saveServerWorkspace({ id: wsA, name: 'Band A', kind: 'band', owner_id: 'usr-host-a', createdAt: new Date().toISOString() });
    saveServerWorkspace({ id: wsB, name: 'Band B', kind: 'band', owner_id: 'usr-host-b', createdAt: new Date().toISOString() });

    const chartA = upsertWorkspaceChart(wsA, { id: 'cht-a', title: 'Song A', mode: 'chords' });
    const chartB = upsertWorkspaceChart(wsB, { id: 'cht-b', title: 'Song B', mode: 'chords' });

    const now = new Date().toISOString();
    const sessionA = upsertLiveSession({
      sessionId: 'sess-a',
      workspaceId: wsA,
      hostUserId: 'usr-host-a',
      paused: false,
      createdAt: now,
      lastActivityAt: now,
      joinCode: 'AAAA1111',
      songs: [chartA.id],
      songIndex: 1,
    });
    const sessionB = upsertLiveSession({
      sessionId: 'sess-b',
      workspaceId: wsB,
      hostUserId: 'usr-host-b',
      paused: false,
      createdAt: now,
      lastActivityAt: now,
      joinCode: 'BBBB2222',
      songs: [chartB.id],
      songIndex: 1,
    });

    const guestUserId = 'usr-guest-1';
    const joined = await joinLiveSessionByCode(guestUserId, 'AAAA1111');
    expect(joined.session.id).toBe(sessionA.sessionId);
    expect(joined.session.workspaceId).toBe(wsA);

    // Guest cannot access Session B
    await expect(getGuestSessionState(guestUserId, sessionB.sessionId)).rejects.toMatchObject({
      status: 403,
    });

    // Preference update preserves session/workspace/user identity
    const pref = await setGuestPreferredView(guestUserId, sessionA.sessionId, 'lyrics');
    expect(pref.preferredView).toBe('lyrics');
    const storedGuest = getGuestAccess(sessionA.sessionId, guestUserId);
    expect(storedGuest?.sessionId).toBe(sessionA.sessionId);
    expect(storedGuest?.workspaceId).toBe(wsA);
    expect(storedGuest?.userId).toBe(guestUserId);

    // Tampered/mismatched session+workspace entitlement is rejected
    grantGuestAccess({
      sessionId: sessionB.sessionId,
      workspaceId: wsA, // Mismatched workspace!
      userId: guestUserId,
    });
    expect(getGuestAccess(sessionB.sessionId, guestUserId)).toBeNull();
    await expect(getGuestSessionState(guestUserId, sessionB.sessionId)).rejects.toMatchObject({
      status: 403,
    });

    // Revoking guest access immediately blocks session state and rejoin
    leaveGuestSession(guestUserId, sessionA.sessionId);
    await expect(getGuestSessionState(guestUserId, sessionA.sessionId)).rejects.toMatchObject({
      status: 403,
    });
    const rejoinAfterRevoke = await getGuestRejoinSession(guestUserId);
    expect(rejoinAfterRevoke.session).toBeNull();
  });
});
