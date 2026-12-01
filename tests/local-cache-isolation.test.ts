import { beforeEach, describe, expect, it } from 'vitest';
import { clearMirrorByPrefix } from '../src/features/shared/indexed-db-cache';
import type { Account } from '../src/features/shared/types';
import {
  clearUserCaches,
  loadWorkspaceFolders,
  loadWorkspaceSetlists,
  loadWorkspaceSongs,
  saveWorkspaceFolders,
  saveWorkspaceSetlists,
  saveWorkspaceSongs,
} from '../src/features/shared/workspace-storage';

describe('Safer local cache isolation (Step 10)', () => {
  let store: Record<string, string> = {};

  const accountA: Account = {
    userId: 'usr-account-a',
    email: 'alice@chordly.app',
    workspaces: [
      { id: 'ws-shared-band', name: 'Shared Band', kind: 'band', owner_id: 'usr-account-a' },
    ],
  };

  const accountB: Account = {
    userId: 'usr-account-b',
    email: 'bob@chordly.app',
    workspaces: [
      { id: 'ws-shared-band', name: 'Shared Band', kind: 'band', owner_id: 'usr-account-a' },
    ],
  };

  beforeEach(() => {
    store = {};
    clearMirrorByPrefix('chordly_ws_');
    const localStorageMock = {
      getItem: (key: string) => (key in store ? store[key] : null),
      setItem: (key: string, value: string) => {
        store[key] = value.toString();
      },
      removeItem: (key: string) => {
        delete store[key];
      },
      clear: () => {
        store = {};
      },
      key: (idx: number) => Object.keys(store)[idx] ?? null,
      get length() {
        return Object.keys(store).length;
      },
    };
    (globalThis as any).window = { localStorage: localStorageMock };
    (globalThis as any).localStorage = localStorageMock;
  });

  it('isolates songs, folders, and setlists between two accounts on the same browser', () => {
    saveWorkspaceSongs(
      accountA,
      'ws-shared-band',
      [{ id: 'song-a1', folder_id: null, title: 'Alice Private Chart', key: 'G', bpm: '100' }],
      'chords'
    );
    saveWorkspaceFolders(
      accountA,
      'ws-shared-band',
      [{ id: 'folder-a1', name: 'Alice Folder', parent_id: null, themeId: 'worship', manualOrder: 1, updatedAt: 'Now' }],
      'chords'
    );
    saveWorkspaceSetlists(
      accountA,
      'ws-shared-band',
      [{ id: 'set-a1', name: 'Alice Sunday Set', songs: ['song-a1'], updatedAt: 'Now' }],
      'chords'
    );

    // No shared canonical key is ever written
    expect(Object.keys(store).some((k) => k.includes('canonical'))).toBe(false);

    // Account B on the same browser & same workspace ID cannot see Account A's cached data
    expect(loadWorkspaceSongs(accountB, 'ws-shared-band', 'chords')).toEqual([]);
    expect(loadWorkspaceFolders(accountB, 'ws-shared-band', 'chords')).toEqual([]);
    expect(loadWorkspaceSetlists(accountB, 'ws-shared-band', 'chords')).toEqual([]);

    // Account A still sees its own cached data
    expect(loadWorkspaceSongs(accountA, 'ws-shared-band', 'chords').map((s) => s.id)).toEqual(['song-a1']);
  });

  it('clears user-scoped caches on logout and handles QuotaExceededError gracefully', async () => {
    saveWorkspaceSongs(
      accountA,
      'ws-shared-band',
      [{ id: 'song-a1', folder_id: null, title: 'Alice Chart', key: 'C', bpm: '120' }],
      'chords'
    );
    expect(loadWorkspaceSongs(accountA, 'ws-shared-band', 'chords')).toHaveLength(1);

    await clearUserCaches(accountA.userId);
    expect(loadWorkspaceSongs(accountA, 'ws-shared-band', 'chords')).toEqual([]);
    expect(Object.keys(store).filter((k) => k.includes(accountA.userId))).toEqual([]);

    // QuotaExceededError on localStorage.setItem must not crash saveWorkspaceSongs
    (globalThis as any).localStorage.setItem = () => {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    };
    expect(() =>
      saveWorkspaceSongs(
        accountB,
        'ws-shared-band',
        [{ id: 'song-b1', folder_id: null, title: 'Bob Chart', key: 'D', bpm: '95' }],
        'chords'
      )
    ).not.toThrow();
  });
});
