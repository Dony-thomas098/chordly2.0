import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllDraftsForWorkspace,
  getActiveSession,
  getDraftSnapshots,
  getLyricsEditSession,
  getNewSongModalDraft,
  purgeUnscopedLegacyDrafts,
  saveActiveSession,
  saveDraftSnapshot,
  saveLyricsEditSession,
  saveNewSongModalDraft,
} from '../src/features/library/chord-editor/draft-history';
import { clearUserCaches } from '../src/features/shared/workspace-storage';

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

describe('Issue 8: Browser draft isolation', () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    (globalThis as any).window = { localStorage: storage };
    (globalThis as any).localStorage = storage;
  });

  it('isolates active sessions, snapshots, modal drafts, and lyrics sessions by account, workspace, and area', () => {
    const scopeA = { accountId: 'usr-draft-a', workspaceId: 'ws-1', area: 'chords' as const };
    const scopeB = { accountId: 'usr-draft-b', workspaceId: 'ws-1', area: 'chords' as const };
    const scopeAWs2 = { accountId: 'usr-draft-a', workspaceId: 'ws-2', area: 'chords' as const };
    const scopeALyrics = { accountId: 'usr-draft-a', workspaceId: 'ws-1', area: 'lyrics' as const };

    saveActiveSession(
      {
        songId: 'song-1',
        chart: { id: 'song-1', title: 'Secret Song', key: 'G', bpm: '120', timeSignature: '4/4', sections: [] },
        lastModified: Date.now(),
        isDirty: true,
      },
      scopeA
    );
    saveDraftSnapshot(
      { id: 'song-1', title: 'Secret Song', key: 'G', bpm: '120', timeSignature: '4/4', sections: [] },
      'song-1',
      scopeA
    );
    saveNewSongModalDraft({ title: 'Modal Secret', content: 'C G Am F' }, scopeA);
    saveLyricsEditSession(
      { workspaceId: 'ws-1', songId: 'lyr-1', title: 'Secret Lyrics', content: 'Verse 1', lastModified: Date.now() },
      scopeALyrics
    );

    // Account A sees its own drafts in ws-1
    expect(getActiveSession(scopeA)?.chart.title).toBe('Secret Song');
    expect(getDraftSnapshots('song-1', scopeA)).toHaveLength(1);
    expect(getNewSongModalDraft(scopeA)?.title).toBe('Modal Secret');
    expect(getLyricsEditSession(scopeALyrics)?.title).toBe('Secret Lyrics');

    // Account B in the same browser sees NONE of Account A's drafts (even for the same workspace/song ID)
    expect(getActiveSession(scopeB)).toBeNull();
    expect(getDraftSnapshots('song-1', scopeB)).toEqual([]);
    expect(getNewSongModalDraft(scopeB)).toBeNull();
    expect(getLyricsEditSession({ accountId: 'usr-draft-b', workspaceId: 'ws-1', area: 'lyrics' })).toBeNull();

    // Account A in workspace 2 or wrong area sees NONE of workspace 1 / other area drafts
    expect(getActiveSession(scopeAWs2)).toBeNull();
    expect(getActiveSession(scopeALyrics)).toBeNull();
    expect(getDraftSnapshots('song-1', scopeAWs2)).toEqual([]);
  });

  it('discards unverifiable legacy drafts and purges account/workspace drafts on sign-out or revocation', async () => {
    localStorage.setItem('chordly_active_edit_session', JSON.stringify({ songId: 'legacy', isDirty: true }));
    localStorage.setItem('chordly_draft_history_song-1', JSON.stringify([{ id: 'snap_1' }]));
    localStorage.setItem('chordly_draft_new_song_modal', JSON.stringify({ title: 'Legacy Modal' }));
    localStorage.setItem('chordly_lyrics_edit_session', JSON.stringify({ workspaceId: 'ws', songId: '1', content: 'x' }));

    purgeUnscopedLegacyDrafts();

    expect(localStorage.getItem('chordly_active_edit_session')).toBeNull();
    expect(localStorage.getItem('chordly_draft_history_song-1')).toBeNull();
    expect(localStorage.getItem('chordly_draft_new_song_modal')).toBeNull();
    expect(localStorage.getItem('chordly_lyrics_edit_session')).toBeNull();

    // Save drafts for A and B, then sign out A
    const scopeA = { accountId: 'usr-draft-a', workspaceId: 'ws-1', area: 'chords' as const };
    const scopeB = { accountId: 'usr-draft-b', workspaceId: 'ws-1', area: 'chords' as const };
    saveNewSongModalDraft({ title: 'A Draft', content: 'C' }, scopeA);
    saveNewSongModalDraft({ title: 'B Draft', content: 'G' }, scopeB);

    await clearUserCaches('usr-draft-a');

    expect(getNewSongModalDraft(scopeA)).toBeNull();
    expect(getNewSongModalDraft(scopeB)?.title).toBe('B Draft');

    // Workspace revocation / deletion cleanup
    clearAllDraftsForWorkspace('usr-draft-b', 'ws-1');
    expect(getNewSongModalDraft(scopeB)).toBeNull();
  });
});
