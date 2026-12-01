import { describe, it, expect, vi } from 'vitest';
import type { SongTabItem } from '../src/features/library/song-tab-bar';
import type { LibrarySong } from '../src/features/library/library-view';

describe('Google Chrome-style Song Tab Bar logic', () => {
  const mockSongs: LibrarySong[] = [
    {
      id: 'song-1',
      title: 'Amazing Grace',
      key: 'G',
      bpm: '72',
      folder_id: 'folder-1',
      mode: 'chords',
      content: { text: '[Verse 1]\nAmazing grace how sweet the sound' },
    },
    {
      id: 'song-2',
      title: 'Way Maker',
      key: 'E',
      bpm: '68',
      folder_id: 'folder-1',
      mode: 'chords',
      content: { text: '[Verse 1]\nYou are here, moving in our midst' },
    },
    {
      id: 'song-3',
      title: 'Rakshaka Ente',
      lyrics: 'രക്ഷകാ എന്റെ പാപഭാരമെല്ലാം നീക്കണേ',
      folder_id: 'folder-2',
      mode: 'lyrics',
    },
    {
      id: 'song-4-trashed',
      title: 'Old Deleted Song',
      folder_id: 'folder-1',
      mode: 'chords',
      trashed_at: new Date().toISOString(),
    },
  ];

  it('correctly maps songs to SongTabItem with mode-appropriate properties', () => {
    const chordTab: SongTabItem = {
      id: mockSongs[0].id,
      title: mockSongs[0].title,
      mode: 'chords',
      key: mockSongs[0].key,
      bpm: mockSongs[0].bpm,
      folderName: 'Worship',
      song: mockSongs[0],
    };

    expect(chordTab.title).toBe('Amazing Grace');
    expect(chordTab.mode).toBe('chords');
    expect(chordTab.key).toBe('G');

    const lyricsTab: SongTabItem = {
      id: mockSongs[2].id,
      title: mockSongs[2].title,
      mode: 'lyrics',
      folderName: 'Malayalam Lyrics',
      song: mockSongs[2],
    };

    expect(lyricsTab.title).toBe('Rakshaka Ente');
    expect(lyricsTab.mode).toBe('lyrics');
    expect(lyricsTab.key).toBeUndefined();
  });

  it('selects adjacent tab when closing the active tab', () => {
    const tabs: SongTabItem[] = [
      { id: 'song-1', title: 'Amazing Grace', mode: 'chords', song: mockSongs[0] },
      { id: 'song-2', title: 'Way Maker', mode: 'chords', song: mockSongs[1] },
      { id: 'song-3', title: 'Rakshaka Ente', mode: 'lyrics', song: mockSongs[2] },
    ];

    let activeTabId = 'song-2'; // Middle tab active

    // Simulate handleCloseSongTab logic
    const closeTabId = 'song-2';
    const targetIndex = tabs.findIndex((t) => t.id === closeTabId);
    const remaining = tabs.filter((t) => t.id !== closeTabId);

    expect(remaining).toHaveLength(2);
    const nextIndex = Math.min(targetIndex, remaining.length - 1);
    const nextTab = remaining[nextIndex];

    expect(nextTab.id).toBe('song-3');
  });

  it('closes viewer when the last remaining tab is closed', () => {
    const tabs: SongTabItem[] = [
      { id: 'song-1', title: 'Amazing Grace', mode: 'chords', song: mockSongs[0] },
    ];

    const closeTabId = 'song-1';
    const remaining = tabs.filter((t) => t.id !== closeTabId);

    expect(remaining).toHaveLength(0);
  });

  it('filters search results excluding trashed songs and matching title or key', () => {
    const query = 'way';
    const results = mockSongs
      .filter((s) => !s.trashed_at)
      .filter((s) => {
        const q = query.toLowerCase();
        return (
          s.title.toLowerCase().includes(q) ||
          (s.key || '').toLowerCase().includes(q) ||
          (s.lyrics || s.content?.text || '').toLowerCase().includes(q)
        );
      });

    expect(results).toHaveLength(1);
    expect(results[0].title).toBe('Way Maker');
  });

  it('filters search results by mode (chords vs lyrics)', () => {
    // Mode filter: lyrics only
    const lyricsResults = mockSongs
      .filter((s) => !s.trashed_at)
      .filter((s) => {
        const isLyrics =
          s.mode === 'lyrics' ||
          (Boolean(s.lyrics) && (!s.content?.sections || (s.content?.sections as any[]).length === 0) && !s.key);
        return isLyrics;
      });

    expect(lyricsResults).toHaveLength(1);
    expect(lyricsResults[0].title).toBe('Rakshaka Ente');

    // Mode filter: chords only
    const chordsResults = mockSongs
      .filter((s) => !s.trashed_at)
      .filter((s) => {
        const isLyrics =
          s.mode === 'lyrics' ||
          (Boolean(s.lyrics) && (!s.content?.sections || (s.content?.sections as any[]).length === 0) && !s.key);
        return !isLyrics;
      });

    expect(chordsResults).toHaveLength(2);
    expect(chordsResults.map((s) => s.title)).toEqual(['Amazing Grace', 'Way Maker']);
  });

  it('prevents duplicate tabs when adding a song that is already open', () => {
    const openTabs: SongTabItem[] = [
      { id: 'song-1', title: 'Amazing Grace', mode: 'chords', song: mockSongs[0] },
    ];

    const songToAdd = mockSongs[0]; // Already open
    const exists = openTabs.some((t) => t.id === songToAdd.id);
    const updatedTabs = exists
      ? openTabs
      : [
          ...openTabs,
          { id: songToAdd.id, title: songToAdd.title, mode: 'chords' as const, song: songToAdd },
        ];

    expect(updatedTabs).toHaveLength(1);
    expect(updatedTabs[0].id).toBe('song-1');
  });
});
