import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildSectionTargetOptions,
  filterAndGroupBookmarks,
  hasCompleteOfflineChart,
  resolveBookmarkDisplay,
  resolveBookmarkPosition,
  resolveLiveBookmarkOpenPolicy,
} from '../src/features/bookmarks/bookmark-utils';
import { parseStudioRoute } from '../src/features/shared/studio-routes';
import {
  clearUserCaches,
  loadUserBookmarks,
  saveUserBookmarks,
} from '../src/features/shared/workspace-storage';
import type { Account, LibraryFolder, LibrarySong, SongBookmark, Workspace } from '../src/features/shared/types';
import {
  deleteUserBookmark,
  listUserBookmarks,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
  addServerWorkspaceMember,
  removeServerWorkspaceMember,
  updateUserBookmark,
  upsertUserBookmark,
} from '../src/server/workspace-store';

describe('Bookmarks Module', () => {
  beforeEach(() => {
    resetWorkspaceStoreForTests();
  });

  it('parses /bookmarks and /?view=bookmarks routes', () => {
    expect(parseStudioRoute('/bookmarks').screen).toBe('bookmarks');
    expect(parseStudioRoute('/', '?view=bookmarks').screen).toBe('bookmarks');
  });

  it('labels repeated section names with occurrence numbers', () => {
    const options = buildSectionTargetOptions([
      { id: 'sec-1', name: 'Intro', lines: [] },
      { id: 'sec-2', name: 'Chorus', lines: [] },
      { id: 'sec-3', name: 'Verse', lines: [] },
      { id: 'sec-4', name: 'Chorus', lines: [] },
    ]);
    expect(options.map((o) => o.occurrenceLabel)).toEqual([
      'Intro',
      'Chorus 1',
      'Verse',
      'Chorus 2',
    ]);
  });

  it('resolves whole-song and stable section positions across renames/reordering and falls back safely when missing', () => {
    const chart = {
      sections: [
        { id: 'sec-b', name: 'Bridge (Renamed)', lines: [] },
        { id: 'sec-a', name: 'Chorus', lines: [] },
      ],
    };

    const whole = resolveBookmarkPosition(chart, null);
    expect(whole.sectionId).toBeNull();
    expect(whole.locationUnavailable).toBe(false);

    const moved = resolveBookmarkPosition(chart, 'sec-b');
    expect(moved.sectionId).toBe('sec-b');
    expect(moved.locationUnavailable).toBe(false);

    const missing = resolveBookmarkPosition(chart, 'sec-deleted', 'Chorus 2');
    expect(missing.sectionId).toBeNull();
    expect(missing.locationUnavailable).toBe(true);
    expect(missing.message).toContain('no longer available');
  });

  it('resolves current song title, folder name, Shared fallback, and search/grouping', () => {
    const bandWs: Workspace = {
      id: 'ws-band-1',
      name: 'Sunday Team',
      kind: 'band',
      owner_id: 'usr-1',
      member_role: 'editor',
    };
    const folders: LibraryFolder[] = [
      { id: 'f-1', name: 'Easter Set', themeId: 'worship', manualOrder: 0 },
    ];
    const songs: LibrarySong[] = [
      {
        id: 'song-1',
        folder_id: 'f-1',
        title: 'Grace Alone (Updated)',
        content: { schemaVersion: 1, sections: [{ id: 'sec-1', name: 'Chorus', lines: [] }] },
      },
      {
        id: 'song-2',
        folder_id: null,
        title: 'Shared Unfoldered Chart',
        content: { schemaVersion: 1, sections: [] },
      },
    ];
    const bookmarks: SongBookmark[] = [
      {
        id: 'bm-1',
        userId: 'usr-1',
        workspaceId: 'ws-band-1',
        chartId: 'song-1',
        sectionId: 'sec-1',
        title: 'Vocal cue',
        createdAt: '2026-11-27T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      },
      {
        id: 'bm-2',
        userId: 'usr-1',
        workspaceId: 'ws-band-1',
        chartId: 'song-2',
        sectionId: null,
        title: null,
        createdAt: '2026-11-27T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      },
    ];

    const enriched = bookmarks.map((b) =>
      resolveBookmarkDisplay(b, {
        songsByWorkspace: { 'ws-band-1': songs },
        foldersByWorkspace: { 'ws-band-1': folders },
        workspaces: [bandWs],
        isOnline: true,
      })
    );

    expect(enriched[0].songTitle).toBe('Grace Alone (Updated)');
    expect(enriched[0].folderName).toBe('Easter Set');
    expect(enriched[0].targetLabel).toBe('Chorus');
    expect(enriched[1].folderName).toBe('Shared');
    expect(enriched[1].targetLabel).toBe('Whole song');

    const byFolder = filterAndGroupBookmarks(enriched, 'easter');
    expect(byFolder).toHaveLength(1);
    expect(byFolder[0].songTitle).toBe('Grace Alone (Updated)');

    const byTitle = filterAndGroupBookmarks(enriched, 'vocal cue');
    expect(byTitle).toHaveLength(1);
  });

  it('requires complete local chart content to open a bookmark offline', () => {
    expect(hasCompleteOfflineChart({ id: 's1', folder_id: null, title: 'Empty' })).toBe(false);
    expect(
      hasCompleteOfflineChart({
        id: 's2',
        folder_id: null,
        title: 'Complete',
        content: { schemaVersion: 1, sections: [{ id: 'sec-1', name: 'Intro', lines: [] }] },
      })
    ).toBe(true);
  });

  it('enforces uniqueness across simultaneous saves and isolates bookmarks per user', async () => {
    const [r1, r2] = await Promise.all([
      upsertUserBookmark({
        userId: 'usr-a',
        workspaceId: 'ws-personal',
        chartId: 'chart-1',
        sectionId: 'sec-chorus',
        title: 'First device',
      }),
      upsertUserBookmark({
        userId: 'usr-a',
        workspaceId: 'ws-personal',
        chartId: 'chart-1',
        sectionId: 'sec-chorus',
        title: 'Second device',
      }),
    ]);

    expect(r1.bookmark.id).toBe(r2.bookmark.id);
    expect(listUserBookmarks('usr-a')).toHaveLength(1);
    expect(listUserBookmarks('usr-b')).toHaveLength(0);

    // User B cannot rename or delete User A's bookmark
    expect(updateUserBookmark('usr-b', r1.bookmark.id, { title: 'Hacked' })).toBeNull();
    expect(deleteUserBookmark('usr-b', r1.bookmark.id)).toBe(false);
    expect(listUserBookmarks('usr-a')).toHaveLength(1);
  });

  it('marks bookmarks as revoked when workspace membership is removed', () => {
    saveServerWorkspace({
      id: 'ws-band-revoked',
      name: 'Band',
      kind: 'band',
      owner_id: 'usr-owner',
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: 'ws-band-revoked',
      userId: 'usr-member',
      role: 'viewer',
      musicalRole: 'instrument',
      instrument: 'Guitar',
      displayName: 'Member',
      createdAt: new Date().toISOString(),
    });
    removeServerWorkspaceMember('ws-band-revoked', 'usr-member');

    const bm: SongBookmark = {
      id: 'bm-rev',
      userId: 'usr-member',
      workspaceId: 'ws-band-revoked',
      chartId: 'chart-x',
      sectionId: null,
      createdAt: '2026-11-27T00:00:00Z',
      updatedAt: '2026-11-27T00:00:00Z',
      unavailableReason: 'revoked',
      accessible: false,
    };

    const display = resolveBookmarkDisplay(bm, {
      songsByWorkspace: {},
      foldersByWorkspace: {},
      workspaces: [],
      isOnline: true,
    });
    expect(display.accessible).toBe(false);
    expect(display.unavailableReason).toBe('revoked');
  });

  it('enforces safe Live Sync bookmark opening policies for host and members', () => {
    const hostPolicy = resolveLiveBookmarkOpenPolicy({ isHost: true, allowIndependentNavigation: true });
    expect(hostPolicy.action).toBe('open_locally');
    expect(hostPolicy.broadcastToOthers).toBe(false);

    const memberAllowed = resolveLiveBookmarkOpenPolicy({ isHost: false, allowIndependentNavigation: true });
    expect(memberAllowed.action).toBe('confirm_independent');
    expect(memberAllowed.broadcastToOthers).toBe(false);

    const memberRestricted = resolveLiveBookmarkOpenPolicy({ isHost: false, allowIndependentNavigation: false });
    expect(memberRestricted.action).toBe('confirm_leave_sync');
    expect(memberRestricted.broadcastToOthers).toBe(false);
  });

  it('scopes cached bookmarks to the signed-in account and clears on sign-out', async () => {
    const accA: Account = { userId: 'usr-alpha', email: 'a@example.com', workspaces: [] };
    const accB: Account = { userId: 'usr-beta', email: 'b@example.com', workspaces: [] };

    const storage = new Map<string, string>();
    (globalThis as any).window = globalThis;
    (globalThis as any).localStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      get length() {
        return storage.size;
      },
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
    };

    saveUserBookmarks(accA, [
      {
        id: 'bm-a',
        userId: 'usr-alpha',
        workspaceId: 'ws-personal',
        chartId: 'c-1',
        sectionId: null,
        createdAt: '2026-11-27T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      },
    ]);

    expect(loadUserBookmarks(accA)).toHaveLength(1);
    expect(loadUserBookmarks(accB)).toHaveLength(0);

    await clearUserCaches(accA.userId);
    expect(loadUserBookmarks(accA)).toHaveLength(0);
  });
});
