import { describe, expect, it, beforeEach, vi } from 'vitest';
import { parseStudioRoute } from '../src/features/shared/studio-routes';
import {
  clearDownloadedOfflineCopies,
  inspectLocalOfflineData,
  chartZoomPresetToPercent,
} from '../src/features/settings/user-preferences';
import { resetWorkspaceStoreForTests } from '../src/server/workspace-store';

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: () => undefined,
    delete: () => undefined,
  })),
}));

let currentUser = { id: 'usr-dony-1', email: 'dony@chordly.studio' };

vi.mock('../src/lib/supabase/server', () => ({
  serverClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: currentUser }, error: null }),
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: currentUser.id, display_name: 'Dony' }, error: null }) }) }),
      update: () => ({ eq: async () => ({ data: null, error: null }) }),
    }),
  }),
}));

describe('Settings routes, preferences API, and offline cache cleanup', () => {
  beforeEach(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
    process.env.ALLOW_MOCK_AUTH = 'true';
    resetWorkspaceStoreForTests();
  });

  it('parses /settings and /settings/[category] routes and query fallbacks', () => {
    expect(parseStudioRoute('/settings')).toMatchObject({
      screen: 'settings',
      settingsCategory: null,
    });
    expect(parseStudioRoute('/settings/charts')).toMatchObject({
      screen: 'settings',
      settingsCategory: 'charts',
    });
    expect(parseStudioRoute('/settings/unknown-cat')).toMatchObject({
      screen: 'settings',
      settingsCategory: null,
    });
    expect(parseStudioRoute('/', '?view=settings&category=live-sync')).toMatchObject({
      screen: 'settings',
      settingsCategory: 'live-sync',
    });
  });

  it('maps chart zoom presets to expected percentages', () => {
    expect(chartZoomPresetToPercent('compact')).toBe(85);
    expect(chartZoomPresetToPercent('standard')).toBe(100);
    expect(chartZoomPresetToPercent('large')).toBe(115);
  });

  it('persists settings preferences per signed-in user via PATCH/GET /api/me', async () => {
    const { PATCH, GET } = await import('../src/app/api/[...path]/route');
    const ctx = { params: Promise.resolve({ path: ['me'] }) };

    const patchRes = await PATCH(
      new Request('http://localhost:3000/api/me', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          'x-chordly-mock-user': 'usr-dony-1:dony@chordly.studio:Dony',
        },
        body: JSON.stringify({
          display_name: 'Dony T.',
          preferred_instrument: 'guitar',
          capo_display_mode: 'shapes_only',
          default_chart_zoom: 'large',
          show_recovery_prompt: false,
          keep_screen_awake: false,
          focus_reminder: true,
        }),
      }),
      ctx
    );
    expect(patchRes.status).toBe(200);

    const getRes = await GET(
      new Request('http://localhost:3000/api/me', {
        method: 'GET',
        headers: { 'x-chordly-mock-user': 'usr-dony-1:dony@chordly.studio:Dony' },
      }),
      ctx
    );
    const getBody = await getRes.json();
    expect(getBody.data.profile).toMatchObject({
      display_name: 'Dony T.',
      preferred_instrument: 'guitar',
      capo_display_mode: 'shapes_only',
      default_chart_zoom: 'large',
      show_recovery_prompt: false,
      keep_screen_awake: false,
      focus_reminder: true,
    });

    // Second user sees their own isolated defaults
    currentUser = { id: 'usr-sarah-1', email: 'sarah@worship.org' };
    const getOtherRes = await GET(
      new Request('http://localhost:3000/api/me', {
        method: 'GET',
        headers: { 'x-chordly-mock-user': 'usr-sarah-1:sarah@worship.org:Sarah' },
      }),
      ctx
    );
    const getOtherBody = await getOtherRes.json();
    expect(getOtherBody.data.profile.preferred_instrument).toBe('piano');
    expect(getOtherBody.data.profile.show_recovery_prompt).toBeUndefined();
  });

  it('clears downloaded live chart caches while preserving drafts and library originals', () => {
    const store = new Map<string, string>([
      ['chordly_live_chart_cache_ws-1_song-1', JSON.stringify({ chart: { id: 'song-1', title: 'Way Maker' }, cachedAt: 1000 })],
      ['chordly_active_edit_session', JSON.stringify({ songId: 'song-1', isDirty: true })],
      ['chordly_draft_history_song-1', JSON.stringify([{ id: 'snap_1' }])],
      ['chordly_live_draft_u1_sess1_song-1', JSON.stringify({ title: 'Draft' })],
      ['chordly_draft_new_song_modal', JSON.stringify({ title: 'New' })],
      ['chordly_ws_usr_1_ws-1_chords_songs', JSON.stringify([{ id: 'song-1', title: 'Way Maker' }])],
    ]);

    const mockStorage = {
      get length() { return store.size; },
      key(i: number) { return Array.from(store.keys())[i] ?? null; },
      getItem(k: string) { return store.get(k) ?? null; },
      setItem(k: string, v: string) { store.set(k, v); },
      removeItem(k: string) { store.delete(k); },
    };

    vi.stubGlobal('window', { localStorage: mockStorage });
    vi.stubGlobal('localStorage', mockStorage);
    try {
      const before = inspectLocalOfflineData('ws-1');
      expect(before.cachedLiveCharts).toHaveLength(1);
      expect(before.hasActiveEditDraft).toBe(true);
      expect(before.draftHistoryCount).toBe(1);
      expect(before.hasLiveEditDrafts).toBe(true);
      expect(before.hasNewSongDraft).toBe(true);

      const removed = clearDownloadedOfflineCopies('ws-1');
      expect(removed).toBe(1);

      const after = inspectLocalOfflineData('ws-1');
      expect(after.cachedLiveCharts).toHaveLength(0);
      expect(after.hasActiveEditDraft).toBe(true);
      expect(after.draftHistoryCount).toBe(1);
      expect(after.hasLiveEditDrafts).toBe(true);
      expect(after.hasNewSongDraft).toBe(true);
      expect(store.has('chordly_ws_usr_1_ws-1_chords_songs')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
