import { describe, expect, test, beforeEach, afterEach, vi } from 'vitest';
import { loadWorkspaceSetlists, saveWorkspaceSetlists } from '../src/features/shared/workspace-storage';
import type { LibrarySetlist, LibrarySong } from '../src/features/library/library-view';
import { serverLiveAction } from '../src/server/validation';

describe('Quick Set (Outside Setlist) and Live Sync Batch Operations', () => {
  let store: Record<string, string> = {};

  beforeEach(() => {
    store = {};
    const localStorageMock = {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, value: string) => {
        store[key] = value.toString();
      },
      removeItem: (key: string) => {
        delete store[key];
      },
      clear: () => {
        store = {};
      },
    };
    vi.stubGlobal('localStorage', localStorageMock);
    vi.stubGlobal('window', { localStorage: localStorageMock });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const account = {
    id: 'user-quick-set-test',
    email: 'test@chordly.studio',
    name: 'Test Singer',
    workspaces: ['ws-quick-test'],
  };
  const wsId = 'ws-quick-test';

  const mockSongs: LibrarySong[] = [
    { id: 'song-1', folder_id: null, title: 'Malagha Vrindham', key: 'C', bpm: '120', mode: 'lyrics', lyrics: 'Verse 1...' },
    { id: 'song-2', folder_id: null, title: 'Malaga Vrin Chords', key: 'C', bpm: '120', mode: 'chords' },
    { id: 'song-3', title: 'Onnu Vilichal', key: 'D', bpm: '112', mode: 'chords', folder_id: 'folder-worship' },
    { id: 'song-4', folder_id: null, title: 'Karthave Kaniyename', key: 'G', bpm: '84', mode: 'lyrics', lyrics: 'Lord have mercy...' },
  ];

  test('saves a Quick Set ad-hoc queue as a named setlist in workspace storage', () => {
    const queueSongIds = ['song-1', 'song-3', 'song-4'];
    const customName = 'Sunday Worship Quick Set';

    const newSetlist: LibrarySetlist = {
      id: 'stl-' + Date.now(),
      name: customName,
      songsCount: queueSongIds.length,
      songs: [...queueSongIds],
      updatedAt: 'Just now',
      updatedTimestamp: Date.now(),
      mode: 'lyrics',
    };

    const initial = loadWorkspaceSetlists(account as any, wsId);
    const updated = [newSetlist, ...initial];
    saveWorkspaceSetlists(account as any, wsId, updated);

    const reloaded = loadWorkspaceSetlists(account as any, wsId);
    const saved = reloaded.find((s) => s.name === customName);
    expect(saved).toBeDefined();
    expect(saved?.songs).toEqual(queueSongIds);
    expect(saved?.songsCount).toBe(3);
  });

  test('batch filters songs by mode and folder for quick adding', () => {
    // Mode filter: lyrics only
    const lyricsOnly = mockSongs.filter((s) => s.mode === 'lyrics' || Boolean(s.lyrics));
    expect(lyricsOnly.map((s) => s.id)).toEqual(['song-1', 'song-4']);

    // Mode filter: chords only
    const chordsOnly = mockSongs.filter((s) => s.mode !== 'lyrics');
    expect(chordsOnly.map((s) => s.id)).toEqual(['song-2', 'song-3']);

    // Folder filter: folder-worship
    const worshipFolderOnly = mockSongs.filter((s) => s.folder_id === 'folder-worship');
    expect(worshipFolderOnly.map((s) => s.id)).toEqual(['song-3']);
  });

  test('select all and add all filtered produces complete queue without duplicates', () => {
    let queuedSongIds: string[] = ['song-1'];

    // Filtered list of available songs
    const available = mockSongs.filter((s) => !s.trashed_at);
    const missing = available.filter((s) => !queuedSongIds.includes(s.id)).map((s) => s.id);

    queuedSongIds = [...queuedSongIds, ...missing];
    expect(queuedSongIds).toHaveLength(4);
    expect(new Set(queuedSongIds).size).toBe(4);
  });

  test('direct launch uses full batch of selected songs immediately', () => {
    const allFilteredIds = mockSongs.map((s) => s.id);
    const startPayload = {
      action: 'start',
      setlistId: 'ad-hoc-' + Date.now(),
      setlistName: `Live Set (${allFilteredIds.length} Songs)`,
      songs: allFilteredIds,
    };

    expect(startPayload.songs).toHaveLength(4);
    expect(startPayload.setlistName).toBe('Live Set (4 Songs)');
  });

  test('validates serverLiveAction start with setlistId and songs with titles like 10,000 Reasons', () => {
    const payload = {
      action: 'start',
      setlistId: 'ad-hoc-' + Date.now(),
      setlistName: 'Live Set (18 Songs)',
      songs: [
        'song-1',
        'song-goodness-of-god',
        'song-way-maker',
        'song-10,000-reasons-(bless-the-lord)',
        'song-here-i-am-to-worship',
      ],
    };

    const parsed = serverLiveAction.parse(payload);
    expect(parsed.action).toBe('start');
    if (parsed.action === 'start') {
      expect(parsed.setlistId).toBeTruthy();
      expect(parsed.songs).toHaveLength(5);
      expect(parsed.songs?.[3]).toBe('song-10,000-reasons-(bless-the-lord)');
    }
  });
});
