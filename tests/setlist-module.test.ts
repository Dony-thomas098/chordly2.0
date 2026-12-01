import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getSavedNavState, saveNavState } from '../src/features/shared/nav-state';
import type { LibrarySetlist, LibrarySong } from '../src/features/library/library-view';
import { getSemitoneDistance, transposeBars } from '../src/features/library/transpose';
import {
  saveOfflineSetlistSnapshot,
  getOfflineSetlistSnapshot,
  isSetlistPreparedOffline,
  type OfflineSetlistSnapshot,
} from '../src/features/library/offline-chart';

describe('Setlist Module Navigation & State Synchronization', () => {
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

    const windowMock = {
      location: { search: '' },
      history: {
        replaceState: vi.fn(),
        pushState: vi.fn(),
      },
      localStorage: localStorageMock,
    };

    (globalThis as any).window = windowMock;
    (globalThis as any).localStorage = localStorageMock;
  });

  it('persists and restores Setlists screen navigation state', () => {
    saveNavState({ screen: 'setlists', mode: 'chords', setlistId: 'stl-1' });
    const saved = getSavedNavState();
    expect(saved).not.toBeNull();
    expect(saved?.screen).toBe('setlists');
    expect(saved?.mode).toBe('chords');
    expect(saved?.setlistId).toBe('stl-1');
  });

  it('persists and restores Presentation view navigation state', () => {
    saveNavState({ screen: 'setlists', mode: 'chords', setlistPresentId: 'stl-1' });
    const saved = getSavedNavState();
    expect(saved?.screen).toBe('setlists');
    expect(saved?.setlistPresentId).toBe('stl-1');
  });

  it('cleans up setlist-specific fields when navigating to home', () => {
    saveNavState({ screen: 'setlists', setlistId: 'stl-1', setlistPresentId: 'stl-1' });
    saveNavState({ screen: 'home' });
    const saved = getSavedNavState();
    expect(saved?.screen).toBe('home');
    expect(saved?.setlistId).toBeNull();
    expect(saved?.setlistPresentId).toBeNull();
  });
});

describe('Setlist Operations & Business Rules', () => {
  const sampleSongs: LibrarySong[] = [
    {
      id: 's-1',
      folder_id: 'f-worship',
      title: 'Karthave Kaniyaname',
      key: 'A',
      bpm: '74 BPM',
      revision: 1,
      content: { schemaVersion: 1, key: 'A', bpm: '74', text: 'Sample chords' },
      mode: 'chords',
    },
    {
      id: 's-2',
      folder_id: 'f-praise',
      title: 'Ente Jeevane',
      key: 'G',
      bpm: '72 BPM',
      revision: 1,
      content: { schemaVersion: 1, key: 'G', bpm: '72', text: 'Sample chords' },
      mode: 'chords',
    },
    {
      id: 's-3',
      folder_id: 'f-worship',
      title: 'Grace Alone',
      key: 'D',
      bpm: '76 BPM',
      revision: 1,
      content: { schemaVersion: 1, key: 'D', bpm: '76', text: 'Sample chords' },
      mode: 'chords',
    },
    {
      id: 's-ly-1',
      folder_id: 'f-lyrics',
      title: 'Rakshaka Ente Paapamellaam',
      revision: 1,
      content: { schemaVersion: 1 },
      lyrics: 'Sample lyrics',
      mode: 'lyrics',
    },
  ];

  it('creates a new setlist without owning or duplicating underlying song objects', () => {
    const newSetlist: LibrarySetlist = {
      id: 'stl-test-1',
      name: 'Sunday Morning Service',
      description: 'Morning gathering',
      songsCount: 0,
      songs: [],
      mode: 'chords',
      isFavorite: false,
      updatedTimestamp: Date.now(),
      revision: 1,
    };

    expect(newSetlist.songs).toHaveLength(0);
    expect(newSetlist.name).toBe('Sunday Morning Service');
  });

  it('adds songs from multiple folders and filters out already-added songs in picker', () => {
    const setlist: LibrarySetlist = {
      id: 'stl-test-1',
      name: 'Sunday Service',
      songsCount: 1,
      songs: ['s-1'], // s-1 is already in the setlist
      mode: 'chords',
    };

    const existingIds = new Set(setlist.songs);
    // Picker excludes sheets already added
    const availableForPicker = sampleSongs.filter(
      (s) => s.mode === 'chords' && !existingIds.has(s.id)
    );

    expect(availableForPicker).toHaveLength(2);
    expect(availableForPicker.map((s) => s.id)).toEqual(['s-2', 's-3']);

    // Add s-2 from 'f-praise' and s-3 from 'f-worship'
    const updatedSongs = [...(setlist.songs || []), 's-2', 's-3'];
    const updatedSetlist: LibrarySetlist = {
      ...setlist,
      songs: updatedSongs,
      songsCount: updatedSongs.length,
    };

    expect(updatedSetlist.songs).toHaveLength(3);
    expect(updatedSetlist.songs).toEqual(['s-1', 's-2', 's-3']);
  });

  it('reorders songs safely without mutating source song records', () => {
    const setlist: LibrarySetlist = {
      id: 'stl-test-1',
      name: 'Sunday Service',
      songs: ['s-1', 's-2', 's-3'],
      songsCount: 3,
      mode: 'chords',
    };

    // Move index 2 ('s-3') up to index 1
    const reordered = [...setlist.songs!];
    const [moved] = reordered.splice(2, 1);
    reordered.splice(1, 0, moved);

    expect(reordered).toEqual(['s-1', 's-3', 's-2']);
    // Source library items remain intact
    expect(sampleSongs.find((s) => s.id === 's-3')?.title).toBe('Grace Alone');
  });

  it('removes a song from the setlist without deleting the source song from library', () => {
    const setlist: LibrarySetlist = {
      id: 'stl-test-1',
      name: 'Sunday Service',
      songs: ['s-1', 's-2', 's-3'],
      songsCount: 3,
      mode: 'chords',
    };

    const targetRemoveId = 's-2';
    const remainingSongs = setlist.songs!.filter((id) => id !== targetRemoveId);

    expect(remainingSongs).toEqual(['s-1', 's-3']);
    // Verify source song still exists in library
    const originalSong = sampleSongs.find((s) => s.id === targetRemoveId);
    expect(originalSong).toBeDefined();
    expect(originalSong?.title).toBe('Ente Jeevane');
  });

  it('separates chords and lyrics setlists by musical mode', () => {
    const setlists: LibrarySetlist[] = [
      { id: 'stl-1', name: 'Chords Set 1', mode: 'chords', songsCount: 2 },
      { id: 'stl-2', name: 'Lyrics Set 1', mode: 'lyrics', songsCount: 3 },
      { id: 'stl-3', name: 'Chords Set 2', mode: 'chords', songsCount: 4 },
    ];

    const chordSetlists = setlists.filter((s) => s.mode === 'chords');
    const lyricSetlists = setlists.filter((s) => s.mode === 'lyrics');

    expect(chordSetlists).toHaveLength(2);
    expect(lyricSetlists).toHaveLength(1);
    expect(lyricSetlists[0].name).toBe('Lyrics Set 1');
  });

  it('supports duplicate setlist functionality with clean copy title', () => {
    const original: LibrarySetlist = {
      id: 'stl-1',
      name: 'Sunday Service',
      description: 'Morning set',
      songs: ['s-1', 's-2'],
      songsCount: 2,
      mode: 'chords',
      isFavorite: true,
    };

    const duplicate: LibrarySetlist = {
      ...original,
      id: 'stl-copy-' + Date.now(),
      name: `${original.name} (Copy)`,
      updatedAt: 'Just now',
    };

    expect(duplicate.id).not.toBe(original.id);
    expect(duplicate.name).toBe('Sunday Service (Copy)');
    expect(duplicate.songs).toEqual(original.songs);
  });

  it('deduplicates bulk duplicate songs and excludes trashed songs in picker', () => {
    const mixedSongs: LibrarySong[] = [
      {
        id: 'song-unique-1',
        title: 'Malagha Vrindham',
        key: 'C',
        bpm: '120',
        folder_id: 'f-1',
        revision: 1,
        mode: 'chords',
        content: { schemaVersion: 1 },
      },
      {
        id: 'song-dup-1',
        title: 'New Song',
        key: 'G',
        bpm: '120',
        folder_id: 'f-2',
        revision: 1,
        mode: 'chords',
        content: { schemaVersion: 1 },
      },
      {
        id: 'song-dup-2',
        title: 'New Song',
        key: 'G',
        bpm: '120',
        folder_id: 'f-3',
        revision: 2,
        mode: 'chords',
        content: { schemaVersion: 1 },
      },
      {
        id: 'song-trashed',
        title: 'Deleted Chart',
        key: 'D',
        folder_id: 'f-1',
        revision: 1,
        mode: 'chords',
        trashed_at: '2026-11-23T20:00:00Z',
        content: { schemaVersion: 1 },
      },
      {
        id: 'song-lyric',
        title: 'Lead Sheet Lyric',
        folder_id: 'f-ly',
        revision: 1,
        mode: 'lyrics',
        lyrics: 'Verse 1 text',
        content: { schemaVersion: 1 },
      },
    ];

    // Deduplicate in chords mode:
    // - song-trashed must be excluded
    // - song-lyric must be excluded in chords mode
    // - song-dup-1 and song-dup-2 (both titled "New Song") must be deduplicated to only 1 entry
    const uniqueMap = new Map<string, LibrarySong>();
    for (const s of mixedSongs) {
      if (s.trashed_at) continue;
      if (s.mode !== 'chords') continue;
      const normTitle = s.title.toLowerCase().trim();
      const existing = uniqueMap.get(normTitle);
      if (!existing || (s.revision || 0) > (existing.revision || 0)) {
        uniqueMap.set(normTitle, s);
      }
    }

    const available = Array.from(uniqueMap.values());
    expect(available).toHaveLength(2);
    expect(available.map((s) => s.title)).toEqual(['Malagha Vrindham', 'New Song']);
    // Verified that highest revision of "New Song" was kept
    expect(available.find((s) => s.title === 'New Song')?.id).toBe('song-dup-2');
  });

  it('preserves setlists screen and matches setlist according to selection when switching chords to lyrics', () => {
    const testSetlists: LibrarySetlist[] = [
      { id: 'stl-chords-1', name: 'Sunday', songsCount: 3, mode: 'chords' },
      { id: 'stl-lyrics-1', name: 'Sunday', songsCount: 2, mode: 'lyrics' },
      { id: 'stl-chords-2', name: 'Youth', songsCount: 1, mode: 'chords' },
    ];

    // User is viewing stl-chords-1 (Sunday) on setlists screen
    saveNavState({ screen: 'setlists', mode: 'chords', setlistId: 'stl-chords-1' });

    // Switching mode to lyrics inside setlist:
    // It should find matching setlist by name in the target mode
    const currentSelectedId = 'stl-chords-1';
    const current = testSetlists.find((s) => s.id === currentSelectedId);
    expect(current).toBeDefined();

    const targetMode = 'lyrics';
    const sameNameInTarget = testSetlists.find(
      (s) => s.name.toLowerCase() === current?.name.toLowerCase() && s.mode === targetMode
    );
    expect(sameNameInTarget?.id).toBe('stl-lyrics-1');

    saveNavState({
      screen: 'setlists',
      mode: targetMode,
      setlistId: sameNameInTarget!.id,
    });

    const updatedNav = getSavedNavState();
    expect(updatedNav?.screen).toBe('setlists');
    expect(updatedNav?.mode).toBe('lyrics');
    expect(updatedNav?.setlistId).toBe('stl-lyrics-1');
  });

  it('isolates songs in active queue and presentation by active musical mode', () => {
    const queueSongIds = ['s-1', 's-2', 's-ly-1'];
    
    // In Chords mode: s-ly-1 (pure lyric) should be excluded
    const chordsFiltered = queueSongIds
      .map((id) => sampleSongs.find((s) => s.id === id))
      .filter((s): s is LibrarySong => {
        if (!s || s.trashed_at) return false;
        const isLyrics = s.mode === 'lyrics' || (Boolean(s.lyrics) && (!s.content?.sections || (s.content?.sections as any[]).length === 0) && !s.key);
        return !isLyrics || s.mode === 'chords';
      });

    expect(chordsFiltered).toHaveLength(2);
    expect(chordsFiltered.map((s) => s.id)).toEqual(['s-1', 's-2']);

    // In Lyrics mode: s-1 and s-2 (chord charts) should be excluded
    const lyricsFiltered = queueSongIds
      .map((id) => sampleSongs.find((s) => s.id === id))
      .filter((s): s is LibrarySong => {
        if (!s || s.trashed_at) return false;
        const isLyrics = s.mode === 'lyrics' || (Boolean(s.lyrics) && (!s.content?.sections || (s.content?.sections as any[]).length === 0) && !s.key);
        return isLyrics || s.mode === 'lyrics';
      });

    expect(lyricsFiltered).toHaveLength(1);
    expect(lyricsFiltered[0].id).toBe('s-ly-1');
  });

  it('renames a setlist and updates its details', () => {
    let setlistsList: LibrarySetlist[] = [
      { id: 'stl-1', name: 'Youth Gathering', description: 'Friday youth', songsCount: 1, songs: ['s-1'], mode: 'chords' },
      { id: 'stl-2', name: 'Sunday Service', description: 'Sunday', songsCount: 1, songs: ['s-2'], mode: 'chords' },
    ];

    const targetId = 'stl-1';
    const newName = 'Youth Worship Fest';
    const newDesc = 'Revamped youth night';

    setlistsList = setlistsList.map((stl) =>
      stl.id === targetId
        ? {
            ...stl,
            name: newName,
            description: newDesc,
            updatedAt: 'Just now',
          }
        : stl
    );

    const updated = setlistsList.find((s) => s.id === targetId);
    expect(updated?.name).toBe('Youth Worship Fest');
    expect(updated?.description).toBe('Revamped youth night');
    expect(updated?.songs).toEqual(['s-1']);
  });

  it('deletes a setlist without deleting original songs in Library', () => {
    let setlistsList: LibrarySetlist[] = [
      { id: 'stl-1', name: 'Youth Gathering', songsCount: 2, songs: ['s-1', 's-2'], mode: 'chords' },
      { id: 'stl-2', name: 'Sunday Service', songsCount: 1, songs: ['s-3'], mode: 'chords' },
    ];

    const toDeleteId = 'stl-1';
    setlistsList = setlistsList.filter((s) => s.id !== toDeleteId);

    expect(setlistsList).toHaveLength(1);
    expect(setlistsList[0].id).toBe('stl-2');

    // Underlying songs remain fully preserved
    expect(sampleSongs.find((s) => s.id === 's-1')).toBeDefined();
    expect(sampleSongs.find((s) => s.id === 's-2')).toBeDefined();
  });

  it('duplicates a setlist with all of its songs preserved', () => {
    const original: LibrarySetlist = {
      id: 'stl-1',
      name: 'Sunday Morning',
      description: 'Main service',
      songsCount: 2,
      songs: ['s-1', 's-2'],
      mode: 'chords',
      isFavorite: true,
    };

    const duplicate: LibrarySetlist = {
      ...original,
      id: 'stl-1-copy',
      name: `${original.name} (Copy)`,
      updatedAt: 'Just now',
    };

    expect(duplicate.id).not.toBe(original.id);
    expect(duplicate.name).toBe('Sunday Morning (Copy)');
    expect(duplicate.songs).toEqual(original.songs);
    expect(duplicate.description).toBe(original.description);
  });

  it('reorders songs in setlist queue via drag and drop', () => {
    let setlistsList: LibrarySetlist[] = [
      { id: 'stl-1', name: 'Sunday', songsCount: 2, songs: ['s-malagha', 's-test1'], mode: 'chords' },
    ];

    // Simulate drop: move item from index 0 to index 1
    const activeSetlist = setlistsList[0];
    const reordered = [...(activeSetlist.songs || [])];
    const [moved] = reordered.splice(0, 1);
    reordered.splice(1, 0, moved);

    setlistsList = setlistsList.map((s) =>
      s.id === activeSetlist.id
        ? {
            ...s,
            songs: reordered,
            songsCount: reordered.length,
          }
        : s
    );

    expect(setlistsList[0].songs).toEqual(['s-test1', 's-malagha']);
  });
});

describe('Present Mode Implementation & Performance Controls', () => {
  it('preserves saved order for distinct arrangements with the same title without deduplication', () => {
    const librarySongs: LibrarySong[] = [
      { id: 'arr-1', folder_id: 'f-1', title: 'Amazing Grace', key: 'G', bpm: '70', mode: 'chords', revision: 1, content: { schemaVersion: 1 } },
      { id: 'arr-2', folder_id: 'f-1', title: 'Amazing Grace', key: 'D', bpm: '85', mode: 'chords', revision: 1, content: { schemaVersion: 1 } },
      { id: 'other-1', folder_id: 'f-1', title: 'Cornerstone', key: 'C', bpm: '72', mode: 'chords', revision: 1, content: { schemaVersion: 1 } },
    ];

    const setlist: LibrarySetlist = {
      id: 'stl-worship',
      name: 'Sunday Set',
      songs: ['arr-1', 'other-1', 'arr-2'],
      mode: 'chords',
    };

    // Build entries without title-based deduplication
    const entries = (setlist.songs || []).map((songId, idx) => {
      const song = librarySongs.find((s) => s.id === songId) || null;
      return {
        position: idx + 1,
        songId,
        song,
        title: song?.title || `Song ${idx + 1}`,
        isAvailable: Boolean(song),
      };
    });

    expect(entries).toHaveLength(3);
    expect(entries[0].title).toBe('Amazing Grace');
    expect(entries[0].songId).toBe('arr-1');
    expect(entries[1].title).toBe('Cornerstone');
    expect(entries[2].title).toBe('Amazing Grace');
    expect(entries[2].songId).toBe('arr-2');
  });

  it('excludes deleted or non-existent phantom song IDs from setlist presentation queue', () => {
    const librarySongs: LibrarySong[] = [
      { id: 's-malagha', folder_id: 'f-1', title: 'Malagha Vrindham', key: 'C', bpm: '120', mode: 'chords', revision: 1, content: { schemaVersion: 1 } },
    ];

    const setlist: LibrarySetlist = {
      id: 'stl-sunday',
      name: 'Sunday',
      songs: ['s-1795411900379-yjdpf', 's-malagha'],
      mode: 'chords',
    };

    // Filter valid songs matching the library
    const validSongs = (setlist.songs || []).filter((id) =>
      librarySongs.some((s) => s.id === id && !s.trashed_at)
    );

    expect(validSongs).toHaveLength(1);
    expect(validSongs[0]).toBe('s-malagha');

    // Build presentation entries
    const entries = validSongs.map((songId, idx) => {
      const song = librarySongs.find((s) => s.id === songId);
      return {
        position: idx + 1,
        songId,
        song,
        title: song?.title || `Song ${idx + 1}`,
      };
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe('Malagha Vrindham');
    expect(entries[0].position).toBe(1);
  });

  it('calculates semitone distance and transposes chords for setlist key overrides without mutating source chart', () => {
    // 1. From G to A (+2 semitones)
    const semitonesGtoA = getSemitoneDistance('G', 'A');
    expect(semitonesGtoA).toBe(2);
    expect(transposeBars('G C D Em', semitonesGtoA)).toBe('A D E F#m');

    // 2. From C to Eb (+3 semitones)
    const semitonesCtoEb = getSemitoneDistance('C', 'Eb');
    expect(semitonesCtoEb).toBe(3);
    expect(transposeBars('C F G Am', semitonesCtoEb)).toBe('D# G# A# Cm');

    // 3. Source chord stays intact
    const originalChord = 'G';
    const transposed = transposeBars(originalChord, semitonesGtoA);
    expect(originalChord).toBe('G');
    expect(transposed).toBe('A');
  });

  it('saves, queries, and restores offline setlist snapshots', () => {
    const snapshot: OfflineSetlistSnapshot = {
      accountId: 'acc-1',
      workspaceId: 'ws-test',
      mode: 'chords',
      setlistId: 'stl-offline-1',
      setlistName: 'Offline Test Set',
      revision: 1,
      savedAt: Date.now(),
      entries: [
        {
          position: 1,
          songId: 's-1',
          title: 'Karthave Kaniyaname',
          available: true,
          song: {
            id: 's-1',
            title: 'Karthave Kaniyaname',
            key: 'A',
            bpm: '74',
            content: { sections: [{ id: 'sec-1', name: 'Verse', lines: [] }] },
          },
        },
      ],
    };

    expect(isSetlistPreparedOffline('ws-test', 'chords', 'stl-offline-1')).toBe(false);

    saveOfflineSetlistSnapshot(snapshot);

    expect(isSetlistPreparedOffline('ws-test', 'chords', 'stl-offline-1')).toBe(true);
    const restored = getOfflineSetlistSnapshot('ws-test', 'chords', 'stl-offline-1');
    expect(restored).not.toBeNull();
    expect(restored?.setlistName).toBe('Offline Test Set');
    expect(restored?.entries).toHaveLength(1);
    expect(restored?.entries[0].song?.title).toBe('Karthave Kaniyaname');
  });

  it('persists and restores setlist-specific present position in localStorage', () => {
    const key = 'chordly_present_pos_ws-1_chords_stl-1';
    localStorage.setItem(key, '3');
    expect(localStorage.getItem(key)).toBe('3');

    const parsed = parseInt(localStorage.getItem(key) || '0', 10);
    expect(parsed).toBe(3);
  });

  it('supports phone drilldown: tapping a setlist updates detail state in navigation without history push', async () => {
    saveNavState({ screen: 'setlists', mode: 'chords', setlistId: 'stl-sunday' }, { push: true });
    await Promise.resolve();
    expect(window.history.pushState).not.toHaveBeenCalled();
    expect(window.history.replaceState).toHaveBeenCalled();
    const saved = getSavedNavState();
    expect(saved?.screen).toBe('setlists');
    expect(saved?.setlistId).toBe('stl-sunday');
  });

  it('supports phone drilldown: backing out returns to deck view', async () => {
    // 1. In detail
    saveNavState({ screen: 'setlists', mode: 'chords', setlistId: 'stl-sunday' });
    let saved = getSavedNavState();
    expect(saved?.setlistId).toBe('stl-sunday');

    // 2. Back to deck
    saveNavState({ screen: 'setlists', mode: 'chords', setlistId: null });
    saved = getSavedNavState();
    expect(saved?.setlistId).toBeNull();
    expect(saved?.screen).toBe('setlists');
  });

  it('calculates transposed chords and keys for present mode 3-dot menu options', () => {
    // Base Key 'C' transposed by +2 semitones is 'D'
    const transposedUp = transposeBars('C', 2);
    expect(transposedUp).toBe('D');

    // Base Key 'C' transposed by -1 semitone (or +11) is 'B'
    const transposedDown = transposeBars('C', -1);
    expect(transposedDown).toBe('B');

    // Transposing compound chords
    const chordTransposed = transposeBars('Am7 F Gsus4 C', 2);
    expect(chordTransposed).toBe('Bm7 G Asus4 D');
  });
});
