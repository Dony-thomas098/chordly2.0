import { beforeEach, describe, expect, it } from 'vitest';
import {
  groupAndFilterFavorites,
  resolveFavoriteDisplay,
} from '../src/features/favorites/favorites-utils';
import { parseStudioRoute } from '../src/features/shared/studio-routes';
import {
  clearUserCaches,
  loadUserFavorites,
  saveUserFavorites,
} from '../src/features/shared/workspace-storage';
import type { Account, LibraryFolder, LibrarySong, SongFavorite, Workspace } from '../src/features/shared/types';
import {
  deleteUserFavorite,
  listUserFavorites,
  resetWorkspaceStoreForTests,
  upsertUserFavorite,
} from '../src/server/workspace-store';

describe('Favorites Module (Section 12)', () => {
  beforeEach(() => {
    resetWorkspaceStoreForTests();
  });

  it('parses /favorites and /?view=favorites routes', () => {
    expect(parseStudioRoute('/favorites').screen).toBe('favorites');
    expect(parseStudioRoute('/', '?view=favorites').screen).toBe('favorites');
  });

  it('groups Chords and Lyrics into one song row by stable songId while keeping same-title songs separate', () => {
    const ws: Workspace = {
      id: 'ws-personal',
      name: 'Personal',
      kind: 'personal',
      owner_id: 'usr-1',
    };
    const folders: LibraryFolder[] = [
      { id: 'f-1', name: 'Sunday Worship', themeId: 'worship', manualOrder: 0 },
    ];
    const songs: LibrarySong[] = [
      { id: 'song-a', folder_id: 'f-1', title: 'Amazing Grace', mode: 'chords' },
      { id: 'lyric-a', chart_id: 'song-a', folder_id: 'f-1', title: 'Amazing Grace', mode: 'lyrics' },
      { id: 'song-b', folder_id: 'f-1', title: 'Amazing Grace', mode: 'chords' },
    ];

    const favs: SongFavorite[] = [
      {
        id: 'fav-1',
        userId: 'usr-1',
        workspaceId: 'ws-personal',
        itemId: 'song-a',
        songId: 'song-a',
        version: 'chords',
        createdAt: '2026-11-27T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      },
      {
        id: 'fav-2',
        userId: 'usr-1',
        workspaceId: 'ws-personal',
        itemId: 'lyric-a',
        songId: 'song-a',
        version: 'lyrics',
        createdAt: '2026-11-27T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      },
      {
        id: 'fav-3',
        userId: 'usr-1',
        workspaceId: 'ws-personal',
        itemId: 'song-b',
        songId: 'song-b',
        version: 'chords',
        createdAt: '2026-11-27T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      },
    ];

    const enriched = favs.map((f) =>
      resolveFavoriteDisplay(f, {
        songsByWorkspace: { 'ws-personal': songs },
        foldersByWorkspace: { 'ws-personal': folders },
        workspaces: [ws],
      })
    );

    const allRows = groupAndFilterFavorites(enriched, 'all', '');
    expect(allRows).toHaveLength(2);
    expect(allRows[0].chords?.favorite.id).toBe('fav-1');
    expect(allRows[0].lyrics?.favorite.id).toBe('fav-2');
    expect(allRows[1].chords?.favorite.id).toBe('fav-3');
    expect(allRows[1].lyrics).toBeNull();
  });

  it('filters by All, Chords, and Lyrics and searches by current song title after rename/move', () => {
    const ws: Workspace = {
      id: 'ws-personal',
      name: 'Personal',
      kind: 'personal',
      owner_id: 'usr-1',
    };
    const songs: LibrarySong[] = [
      { id: 'song-1', folder_id: null, title: 'Renamed Anthem', mode: 'chords' },
      { id: 'lyric-1', chart_id: 'song-1', folder_id: null, title: 'Renamed Anthem', mode: 'lyrics' },
    ];
    const favs: SongFavorite[] = [
      {
        id: 'f-c',
        userId: 'usr-1',
        workspaceId: 'ws-personal',
        itemId: 'song-1',
        songId: 'song-1',
        version: 'chords',
        titleSnapshot: 'Old Title',
        createdAt: '2026-11-27T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      },
      {
        id: 'f-l',
        userId: 'usr-1',
        workspaceId: 'ws-personal',
        itemId: 'lyric-1',
        songId: 'song-1',
        version: 'lyrics',
        titleSnapshot: 'Old Title',
        createdAt: '2026-11-27T00:00:00Z',
        updatedAt: '2026-11-27T00:00:00Z',
      },
    ];

    const enriched = favs.map((f) =>
      resolveFavoriteDisplay(f, {
        songsByWorkspace: { 'ws-personal': songs },
        foldersByWorkspace: { 'ws-personal': [] },
        workspaces: [ws],
      })
    );

    expect(groupAndFilterFavorites(enriched, 'all', 'renamed')).toHaveLength(1);
    expect(groupAndFilterFavorites(enriched, 'all', 'old title')).toHaveLength(0);

    const chordsOnly = groupAndFilterFavorites(enriched, 'chords', '');
    expect(chordsOnly).toHaveLength(1);
    expect(chordsOnly[0].chords).not.toBeNull();
    expect(chordsOnly[0].lyrics).toBeNull();

    const lyricsOnly = groupAndFilterFavorites(enriched, 'lyrics', '');
    expect(lyricsOnly).toHaveLength(1);
    expect(lyricsOnly[0].chords).toBeNull();
    expect(lyricsOnly[0].lyrics).not.toBeNull();
  });

  it('removes Chords while keeping Lyrics saved and restores only Chords on Undo', async () => {
    const c = await upsertUserFavorite({
      userId: 'usr-1',
      workspaceId: 'ws-personal',
      itemId: 'song-1',
      songId: 'song-1',
      version: 'chords',
      titleSnapshot: 'Song One',
    });
    const l = await upsertUserFavorite({
      userId: 'usr-1',
      workspaceId: 'ws-personal',
      itemId: 'lyric-1',
      songId: 'song-1',
      version: 'lyrics',
      titleSnapshot: 'Song One',
    });

    expect(listUserFavorites('usr-1')).toHaveLength(2);

    // Remove Chords only
    expect(deleteUserFavorite('usr-1', c.favorite.id)).toBe(true);
    const remaining = listUserFavorites('usr-1');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(l.favorite.id);
    expect(remaining[0].version).toBe('lyrics');

    // Undo restores Chords
    await upsertUserFavorite({
      userId: 'usr-1',
      workspaceId: 'ws-personal',
      itemId: c.favorite.itemId,
      songId: c.favorite.songId,
      version: c.favorite.version,
      titleSnapshot: c.favorite.titleSnapshot,
    });
    expect(listUserFavorites('usr-1')).toHaveLength(2);
  });

  it('keeps favorites private per account, marks revoked/deleted items unavailable, and clears cache on sign-out', async () => {
    const created = await upsertUserFavorite({
      userId: 'usr-owner',
      workspaceId: 'ws-band-1',
      itemId: 'chart-secret',
      songId: 'chart-secret',
      version: 'chords',
      titleSnapshot: 'Restricted Song',
    });

    // Another user cannot see or delete usr-owner's favorite
    expect(listUserFavorites('usr-other')).toHaveLength(0);
    expect(deleteUserFavorite('usr-other', created.favorite.id)).toBe(false);

    // Unavailable state when access is revoked
    const revokedDisplay = resolveFavoriteDisplay(
      { ...created.favorite, accessible: false, unavailableReason: 'revoked' },
      { songsByWorkspace: {}, foldersByWorkspace: {}, workspaces: [] }
    );
    expect(revokedDisplay.accessible).toBe(false);
    expect(revokedDisplay.unavailableReason).toBe('revoked');

    // Account-scoped local cache isolation
    const accA: Account = { userId: 'usr-owner', email: 'owner@example.com', workspaces: [] };
    const accB: Account = { userId: 'usr-other', email: 'other@example.com', workspaces: [] };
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

    saveUserFavorites(accA, [created.favorite]);
    expect(loadUserFavorites(accA)).toHaveLength(1);
    expect(loadUserFavorites(accB)).toHaveLength(0);

    await clearUserCaches(accA.userId);
    expect(loadUserFavorites(accA)).toHaveLength(0);
  });
});
