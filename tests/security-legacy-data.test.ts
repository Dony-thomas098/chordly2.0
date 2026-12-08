import { beforeEach, describe, expect, it } from 'vitest';
import type { Account } from '../src/features/shared/types';
import {
  discardLegacyOwnerlessData,
  inspectLegacyOwnerlessData,
  loadWorkspaceFolders,
  loadWorkspaceSongs,
  migrateLegacyStorageIfNeeded,
} from '../src/features/shared/workspace-storage';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('Issue 10: Legacy ownerless browser data isolation', () => {
  const accountA: Account = {
    userId: 'usr-legacy-a',
    email: 'a@legacy.test',
    workspaces: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Personal Workspace',
        kind: 'personal',
        owner_id: 'usr-legacy-a',
        member_role: 'owner',
        chords_access: true,
        lyrics_access: true,
      },
    ],
  };

  const accountB: Account = {
    userId: 'usr-legacy-b',
    email: 'b@legacy.test',
    workspaces: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Personal Workspace',
        kind: 'personal',
        owner_id: 'usr-legacy-b',
        member_role: 'owner',
        chords_access: true,
        lyrics_access: true,
      },
    ],
  };

  beforeEach(() => {
    const storage = createMemoryStorage();
    (globalThis as any).window = { localStorage: storage };
    (globalThis as any).localStorage = storage;
  });

  it('does not auto-import ownerless legacy data when a second account signs in', () => {
    localStorage.setItem(
      'chordly_library_songs',
      JSON.stringify([{ id: 's-old-1', title: 'Previous User Song', mode: 'chords' }])
    );
    localStorage.setItem(
      'chordly_library_folders',
      JSON.stringify([{ id: 'f-old-1', name: 'Previous User Folder', mode: 'chords' }])
    );

    const summary = inspectLegacyOwnerlessData();
    expect(summary).toEqual({
      songsCount: 1,
      foldersCount: 1,
      setlistsCount: 0,
      hasAmbiguousData: true,
    });

    const resB = migrateLegacyStorageIfNeeded(accountB, accountB.workspaces[0].id);
    expect(resB.importedCount).toBe(0);
    expect(resB.skippedAmbiguousCount).toBe(2);
    expect(loadWorkspaceSongs(accountB, accountB.workspaces[0])).toEqual([]);
    expect(loadWorkspaceFolders(accountB, accountB.workspaces[0])).toEqual([]);
  });

  it('imports only records with verifiable ownership and requires explicit decision for ambiguous data', () => {
    localStorage.setItem(
      'chordly_library_songs',
      JSON.stringify([
        { id: 's-owned-a', title: 'Owned By A', mode: 'chords', ownerId: accountA.userId },
        { id: 's-ambig', title: 'Ambiguous Song', mode: 'chords' },
      ])
    );

    // Account B gets neither A's owned song nor the ambiguous song
    const resB = migrateLegacyStorageIfNeeded(accountB, accountB.workspaces[0].id);
    expect(resB.importedCount).toBe(0);
    expect(loadWorkspaceSongs(accountB, accountB.workspaces[0])).toEqual([]);

    // Account A gets ONLY its verified song automatically; ambiguous song waits for explicit decision
    const resA = migrateLegacyStorageIfNeeded(accountA, accountA.workspaces[0].id);
    expect(resA.importedCount).toBe(1);
    expect(resA.skippedAmbiguousCount).toBe(1);
    expect(loadWorkspaceSongs(accountA, accountA.workspaces[0]).map((s) => s.title)).toEqual(['Owned By A']);

    // Discarding ambiguous data removes remaining legacy keys
    discardLegacyOwnerlessData();
    expect(inspectLegacyOwnerlessData().hasAmbiguousData).toBe(false);
  });
});
