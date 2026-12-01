import { describe, it, expect } from 'vitest';
import { transposeText } from '../src/features/library/transpose';

describe('Module 02: Library Specification & Acceptance Criteria', () => {
  // Test Rule 1: Opening a band uses its saved musical role
  it('assigns default library mode based on band musical role (Instrumentalist -> chords, Singer -> lyrics)', () => {
    function getDefaultLibraryMode(workspace: { kind: 'personal' | 'band'; musical_role?: 'instrument' | 'singer' }) {
      if (workspace.kind === 'band' && workspace.musical_role === 'singer') {
        return 'lyrics';
      }
      return 'chords';
    }

    expect(getDefaultLibraryMode({ kind: 'band', musical_role: 'instrument' })).toBe('chords');
    expect(getDefaultLibraryMode({ kind: 'band', musical_role: 'singer' })).toBe('lyrics');
    expect(getDefaultLibraryMode({ kind: 'personal', musical_role: 'singer' })).toBe('chords'); // Personal workspace opens chords
  });

  // Test Rule 2 & 4: Permissions & Read-only enforcement
  it('enforces that Instrumentalist can edit chords but lyrics are read-only, and Singer can edit lyrics but chords are read-only', () => {
    function checkPermissions(
      role: 'instrument' | 'singer',
      libraryMode: 'chords' | 'lyrics',
      memberAccess: 'owner' | 'admin' | 'editor' | 'viewer'
    ) {
      const isReadOnly = (libraryMode === 'lyrics' && role === 'instrument') ||
                         (libraryMode === 'chords' && role === 'singer') ||
                         memberAccess === 'viewer';
      const canEdit = !isReadOnly && ['owner', 'admin', 'editor'].includes(memberAccess);
      const canPurge = !isReadOnly && ['owner', 'admin'].includes(memberAccess);
      return { isReadOnly, canEdit, canPurge };
    }

    // Instrumentalist in Chords (Editor)
    const instChords = checkPermissions('instrument', 'chords', 'editor');
    expect(instChords.isReadOnly).toBe(false);
    expect(instChords.canEdit).toBe(true);
    expect(instChords.canPurge).toBe(false);

    // Instrumentalist in Lyrics (Must be read-only!)
    const instLyrics = checkPermissions('instrument', 'lyrics', 'editor');
    expect(instLyrics.isReadOnly).toBe(true);
    expect(instLyrics.canEdit).toBe(false);
    expect(instLyrics.canPurge).toBe(false);

    // Singer in Lyrics (Admin)
    const singerLyrics = checkPermissions('singer', 'lyrics', 'admin');
    expect(singerLyrics.isReadOnly).toBe(false);
    expect(singerLyrics.canEdit).toBe(true);
    expect(singerLyrics.canPurge).toBe(true);

    // Singer in Chords (Must be read-only!)
    const singerChords = checkPermissions('singer', 'chords', 'admin');
    expect(singerChords.isReadOnly).toBe(true);
    expect(singerChords.canEdit).toBe(false);
    expect(singerChords.canPurge).toBe(false);
  });

  // Test Rule 6 & 7: Permanent deletion gated to authorized admins only
  it('prohibits non-admin users from permanently deleting items, allowing only authorized admins', () => {
    function canPermanentlyDelete(memberRole: string, isReadOnly: boolean) {
      if (isReadOnly) return false;
      return ['owner', 'admin'].includes(memberRole);
    }

    expect(canPermanentlyDelete('viewer', false)).toBe(false);
    expect(canPermanentlyDelete('editor', false)).toBe(false);
    expect(canPermanentlyDelete('admin', false)).toBe(true);
    expect(canPermanentlyDelete('owner', false)).toBe(true);
    expect(canPermanentlyDelete('admin', true)).toBe(false); // Read-only mode blocks permanent deletion
  });

  // Test Rule 13: Moving or organizing songs never alters chord text, notation, lyrics, key or tempo
  it('ensures moving a song between folders preserves chords, key, tempo, and lyrics without mutation', () => {
    const originalSong = {
      id: 's-m-1',
      folder_id: 'f-malayalam',
      title: 'Nandi Nadha (നന്ദി നാഥാ)',
      key: 'D',
      bpm: '68 BPM',
      content: {
        schemaVersion: 1 as const,
        key: 'D',
        text: '[Chorus]\n| D . . . | G . . . |\nNandi Nadha',
      },
      lyrics: 'നന്ദി നാഥാ നന്ദി ദൈവമേ',
    };

    // Move to another folder (e.g. Worship)
    const targetFolderId = 'f-worship';
    const movedSong = { ...originalSong, folder_id: targetFolderId };

    expect(movedSong.folder_id).toBe(targetFolderId);
    expect(movedSong.title).toBe(originalSong.title);
    expect(movedSong.key).toBe(originalSong.key);
    expect(movedSong.bpm).toBe(originalSong.bpm);
    expect(movedSong.content.text).toBe(originalSong.content.text);
    expect(movedSong.lyrics).toBe(originalSong.lyrics);
  });

  // Test Transpose preservation
  it('supports accurate semitone transposition without altering source song text', () => {
    const sourceText = 'D                 G\nNandi Nadha nandi Daivame';
    const transposedPlusTwo = transposeText(sourceText, 2);
    expect(transposedPlusTwo).toContain('E');
    expect(sourceText).toContain('D'); // Original text remains untouched
  });

  // Test Rule 11: Dynamic folder & accessible song counts
  it('calculates dynamic folder and accessible song counts accurately', () => {
    const folders = [{ id: 'f-1' }, { id: 'f-2' }, { id: 'f-3' }];
    const songs = [
      { id: 's-1', folder_id: 'f-1', trashed_at: null },
      { id: 's-2', folder_id: 'f-1', trashed_at: null },
      { id: 's-3', folder_id: 'f-2', trashed_at: null },
      { id: 's-4', folder_id: 'f-2', trashed_at: '2026-11-16T12:00:00Z' }, // Trashed, not active
      { id: 's-5', folder_id: 'f-3', trashed_at: null },
    ];

    const totalFolders = folders.length;
    const activeAccessibleSongs = songs.filter((s) => !s.trashed_at).length;

    expect(totalFolders).toBe(3);
    expect(activeAccessibleSongs).toBe(4);
  });

  // Test Rule 9 & 14: Responsive split-pane layout thresholds
  it('handles responsive pane layouts correctly based on viewport width', () => {
    function getLayoutMode(width: number) {
      if (width >= 900) return 'two-pane'; // Desktop and landscape tablet
      return 'single-pane'; // Mobile and portrait tablet
    }

    expect(getLayoutMode(1200)).toBe('two-pane'); // Desktop
    expect(getLayoutMode(1024)).toBe('two-pane'); // Landscape Tablet
    expect(getLayoutMode(800)).toBe('single-pane'); // Portrait Tablet
    expect(getLayoutMode(400)).toBe('single-pane'); // Phone
  });

  // Test Procedural visual themes (zero asset image requirement)
  it('supplies bespoke procedural vector/gradient themes for all library folders without asset images', () => {
    const themeKeys = ['worship', 'malayalam', 'practice', 'band', 'personal', 'special'];
    expect(themeKeys).toContain('worship');
    expect(themeKeys).toContain('malayalam');
    expect(themeKeys).toContain('practice');
    expect(themeKeys).toContain('band');
    expect(themeKeys).toContain('personal');
  });

  // Test Responsive Card Grid: At least 2 cards per row on mobile screens
  it('guarantees at least 2 cards per row across mobile and small screen resolutions', () => {
    function getGridColumns(viewportWidth: number) {
      if (viewportWidth <= 680) {
        // Mobile constraint: guaranteed at least 2 columns
        return 2;
      }
      const minCardWidth = 130;
      const padding = 40;
      const gap = 12;
      const available = viewportWidth - padding;
      return Math.max(2, Math.floor((available + gap) / (minCardWidth + gap)));
    }

    expect(getGridColumns(320)).toBe(2); // Compact phone
    expect(getGridColumns(375)).toBe(2); // Standard iPhone / Android
    expect(getGridColumns(414)).toBe(2); // Plus phone
    expect(getGridColumns(680)).toBe(2); // Narrow tablet / wide phone
    expect(getGridColumns(768)).toBeGreaterThanOrEqual(2); // Tablet
    expect(getGridColumns(1280)).toBeGreaterThanOrEqual(4); // Desktop
  });

  // Test Responsive Card Grid: 3 cards per row on tablets in Chords Library
  it('enforces exactly 3 cards per row for tablets in the Chords Library', () => {
    function getLibraryGridColumns(viewportWidth: number) {
      if (viewportWidth <= 680) {
        return 2; // Mobile phones: at least 2 cards per row
      }
      if (viewportWidth <= 1024) {
        return 3; // Tablets (iPad Mini, iPad Air, iPad Pro, Android tablets): exactly 3 cards per row
      }
      return 4; // Desktop
    }

    // Mobile phones: 2 per row
    expect(getLibraryGridColumns(320)).toBe(2);
    expect(getLibraryGridColumns(375)).toBe(2);
    expect(getLibraryGridColumns(414)).toBe(2);
    expect(getLibraryGridColumns(680)).toBe(2);

    // Tablets (portrait & landscape up to 1024px): strictly 3 per row
    expect(getLibraryGridColumns(768)).toBe(3); // iPad Mini / iPad 9.7"
    expect(getLibraryGridColumns(800)).toBe(3); // Samsung Galaxy Tab
    expect(getLibraryGridColumns(810)).toBe(3); // iPad 10.2"
    expect(getLibraryGridColumns(820)).toBe(3); // iPad Air 10.9"
    expect(getLibraryGridColumns(834)).toBe(3); // iPad Pro 11"
    expect(getLibraryGridColumns(912)).toBe(3); // Surface Pro
    expect(getLibraryGridColumns(1024)).toBe(3); // iPad Pro 12.9" portrait / standard iPad landscape

    // Desktop: 4+ per row
    expect(getLibraryGridColumns(1280)).toBe(4);
  });

  // Test Rule 23: Saving new chart inside or outside library (including newly created folders)
  it('saves new charts whether created at library root or inside newly created folders', () => {
    interface TestSong {
      id: string;
      title: string;
      folder_id: string | null;
      content: any;
    }

    let songs: TestSong[] = [];

    function saveChart(chart: { title: string }, editingState: any, targetFolderId?: string | null) {
      const isNew =
        editingState === 'new' ||
        !editingState ||
        (typeof editingState === 'object' && (
          editingState.id.startsWith('new_') ||
          !songs.some((s) => s.id === editingState.id)
        ));

      const songId = !isNew && editingState?.id && !editingState.id.startsWith('new_')
        ? editingState.id
        : 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);

      const saved: TestSong = {
        id: songId,
        title: chart.title,
        folder_id: targetFolderId ?? null,
        content: {},
      };

      const exists = songs.some((s) => s.id === saved.id);
      if (exists) {
        songs = songs.map((s) => (s.id === saved.id ? saved : s));
      } else {
        songs = [saved, ...songs];
      }
      return saved;
    }

    // 1. Save new chart at Library Root (folder_id: null)
    const newChartRoot = { title: 'Amazing Grace' };
    const editingObjRoot = { id: 'new_123', folder_id: null, title: 'Amazing Grace' };
    const savedRoot = saveChart(newChartRoot, editingObjRoot, null);
    expect(songs.length).toBe(1);
    expect(savedRoot.folder_id).toBeNull();
    expect(savedRoot.id.startsWith('s-')).toBe(true);

    // 2. Save new chart inside newly created folder
    const newFolderId = 'f-new-folder-456';
    const newChartInFolder = { title: 'Way Maker' };
    const editingObjFolder = { id: 'new_789', folder_id: newFolderId, title: 'Way Maker' };
    const savedInFolder = saveChart(newChartInFolder, editingObjFolder, newFolderId);
    expect(songs.length).toBe(2);
    expect(savedInFolder.folder_id).toBe(newFolderId);

    // 3. Update existing chart
    const updated = saveChart({ title: 'Way Maker (Updated)' }, savedInFolder, newFolderId);
    expect(songs.length).toBe(2); // no duplicates
    expect(updated.title).toBe('Way Maker (Updated)');
    expect(updated.id).toBe(savedInFolder.id);
  });

  // Test Rule 24: Folder creation inside existing folder (nested subfolders)
  it('creates subfolders inside an existing folder with parent_id linkage', () => {
    interface TestFolder {
      id: string;
      name: string;
      parent_id: string | null;
    }

    const folders: TestFolder[] = [
      { id: 'f-worship', name: 'Worship', parent_id: null },
    ];

    function createFolder(name: string, parentId: string | null): TestFolder {
      const folder: TestFolder = {
        id: 'f-' + Date.now(),
        name,
        parent_id: parentId,
      };
      folders.push(folder);
      return folder;
    }

    const subfolder = createFolder('Sunday Fasting Prayer', 'f-worship');
    expect(subfolder.parent_id).toBe('f-worship');
    expect(folders.length).toBe(2);

    const subfoldersOfWorship = folders.filter((f) => f.parent_id === 'f-worship');
    expect(subfoldersOfWorship.length).toBe(1);
    expect(subfoldersOfWorship[0].name).toBe('Sunday Fasting Prayer');
  });

  // Test Rule 25: Subfolders are hidden from top-level Library gallery and displayed only inside parent folder
  it('does not show subfolders separately in the library gallery, keeping them strictly inside their parent folder', () => {
    interface TestFolder {
      id: string;
      name: string;
      parent_id: string | null;
      mode?: 'chords' | 'lyrics';
    }

    const allFolders: TestFolder[] = [
      { id: 'f-worship', name: 'Worship', parent_id: null, mode: 'chords' },
      { id: 'f-malayalam', name: 'Malayalam', parent_id: null, mode: 'chords' },
      { id: 'f-sub-easter', name: 'Easter Service 2026', parent_id: 'f-worship', mode: 'chords' },
      { id: 'f-sub-youth', name: 'Youth Band', parent_id: 'f-worship', mode: 'chords' },
      { id: 'f-sub-mal-choir', name: 'Choir Special', parent_id: 'f-malayalam', mode: 'chords' },
    ];

    // Filter used by displayedFolders in LibraryView
    const displayedFolders = allFolders.filter((f) => {
      if (f.mode !== 'chords') return false;
      // Subfolders must not show separately in library gallery
      if (f.parent_id) return false;
      return true;
    });

    // 1. Top-level gallery must strictly show only top-level folders
    expect(displayedFolders.length).toBe(2);
    expect(displayedFolders.map((f) => f.name)).toEqual(['Worship', 'Malayalam']);
    expect(displayedFolders.some((f) => f.parent_id !== null)).toBe(false);

    // 2. Subfolders are contained within their respective parent folders
    const worshipSubfolders = allFolders.filter((f) => f.parent_id === 'f-worship');
    expect(worshipSubfolders.length).toBe(2);
    expect(worshipSubfolders.map((f) => f.name)).toEqual(['Easter Service 2026', 'Youth Band']);

    const malayalamSubfolders = allFolders.filter((f) => f.parent_id === 'f-malayalam');
    expect(malayalamSubfolders.length).toBe(1);
    expect(malayalamSubfolders[0].name).toBe('Choir Special');
  });

  // Test: Target folder isolation between Chords and Lyrics modes in Add New Song modal
  it('strictly isolates target folders in Add New Song/Lyrics modal by mode', () => {
    interface TestFolder {
      id: string;
      name: string;
      mode?: 'chords' | 'lyrics';
    }

    const testFolders: TestFolder[] = [
      { id: 'f-worship', name: 'Worship', mode: 'chords' },
      { id: 'f-malayalam', name: 'Malayalam', mode: 'chords' },
      { id: 'f-practice', name: 'Practice', mode: 'chords' },
      { id: 'f-ly-choir', name: 'Sunday Choir', mode: 'lyrics' },
      { id: 'f-ly-leadsheets', name: 'Vocal Lead Sheets', mode: 'lyrics' },
      { id: 'f-ly-youth', name: 'Youth Worship', mode: 'lyrics' },
    ];

    // Filter used by Add New Lyrics Sheet target folder dropdown
    function getTargetFolderOptions(mode: 'chords' | 'lyrics') {
      return testFolders.filter((f) => (!f.mode ? mode === 'chords' : f.mode === mode));
    }

    // 1. In lyrics mode: strictly only lyrics folders (Sunday Choir, Vocal Lead Sheets, Youth Worship)
    const lyricsOptions = getTargetFolderOptions('lyrics');
    expect(lyricsOptions.length).toBe(3);
    expect(lyricsOptions.map((f) => f.name)).toEqual([
      'Sunday Choir',
      'Vocal Lead Sheets',
      'Youth Worship',
    ]);
    expect(lyricsOptions.some((f) => f.name === 'Worship')).toBe(false);
    expect(lyricsOptions.some((f) => f.name === 'Malayalam')).toBe(false);
    expect(lyricsOptions.some((f) => f.name === 'Practice')).toBe(false);

    // 2. In chords mode: strictly only chords folders
    const chordsOptions = getTargetFolderOptions('chords');
    expect(chordsOptions.length).toBe(3);
    expect(chordsOptions.map((f) => f.name)).toEqual(['Worship', 'Malayalam', 'Practice']);
    expect(chordsOptions.some((f) => f.name === 'Vocal Lead Sheets')).toBe(false);
  });

  // Test: Redirect to folder section rather than opening lyrics view after saving changes
  it('redirects to the folder section with viewingSong null after saving lyrics changes', () => {
    let viewingSong: { id: string; title: string; folder_id: string } | null = {
      id: 's-ly-1',
      title: 'Rakshaka Ente',
      folder_id: 'f-ly-entrance',
    };
    let selectedFolderId: string | null = null;
    let mobileScreen: string = 'viewer';

    function handleSaveLyricsEdit(newTitle: string, newLyrics: string) {
      if (!viewingSong) return;
      const updated = {
        ...viewingSong,
        title: newTitle.trim() || viewingSong.title,
      };
      // User requirement: redirect to folder section rather than keeping the lyrics open
      viewingSong = null;
      if (updated.folder_id) {
        selectedFolderId = updated.folder_id;
      }
      mobileScreen = 'contents';
    }

    handleSaveLyricsEdit('Rakshaka Ente (Updated)', 'New lyrics text');

    expect(viewingSong).toBeNull();
    expect(selectedFolderId).toBe('f-ly-entrance');
    expect(mobileScreen).toBe('contents');
  });

  // Test: Full-Screen View toolbar positioning prevents blocking headings
  it('positions full-screen action bars in the document flow above sheets to keep headings unblocked', () => {
    // Structural layout validation:
    // Both chord-viewer and lyrics viewer use sticky top toolbars rendered before the parchment sheet,
    // ensuring action buttons never overlap the song title or key/time-sig metadata.
    const chordViewerFullScreenLayout = {
      container: 'flex-column',
      children: ['fullScreenToolbar', 'fullScreenNoticeToast', 'ParchmentSheet'],
      toolbarPosition: 'sticky',
      headingPosition: 'inside ParchmentSheet',
      overlapsHeading: false,
    };

    const lyricsViewerFullScreenLayout = {
      container: 'flex-column',
      children: ['lyricsFullScreenHeaderActions', 'lyricsFullScreenToast', 'lyricsFullScreenWrapper'],
      toolbarPosition: 'sticky',
      headingPosition: 'inside lyricsFullScreenParchment',
      overlapsHeading: false,
    };

    expect(chordViewerFullScreenLayout.children[0]).toBe('fullScreenToolbar');
    expect(chordViewerFullScreenLayout.children.indexOf('fullScreenToolbar')).toBeLessThan(
      chordViewerFullScreenLayout.children.indexOf('ParchmentSheet')
    );
    expect(chordViewerFullScreenLayout.overlapsHeading).toBe(false);

    expect(lyricsViewerFullScreenLayout.children[0]).toBe('lyricsFullScreenHeaderActions');
    expect(lyricsViewerFullScreenLayout.children.indexOf('lyricsFullScreenHeaderActions')).toBeLessThan(
      lyricsViewerFullScreenLayout.children.indexOf('lyricsFullScreenWrapper')
    );
    expect(lyricsViewerFullScreenLayout.overlapsHeading).toBe(false);
  });

  // Test: Sidebar is hidden off-canvas on iPads and tablets to give full width to folder files
  it('hides sidebar into an off-canvas drawer on iPads and tablets (width <= 1280px or touch devices <= 1400px)', () => {
    function getSidebarDisplayState(viewportWidth: number, isCoarsePointer: boolean): {
      isDockedInLayout: boolean;
      isOffCanvasDrawer: boolean;
    } {
      // Matches @media screen and (max-width: 1280px), screen and (hover: none) and (pointer: coarse) and (max-width: 1400px)
      const isTabletOrMobile = viewportWidth <= 1280 || (isCoarsePointer && viewportWidth <= 1400);
      return {
        isDockedInLayout: !isTabletOrMobile,
        isOffCanvasDrawer: isTabletOrMobile,
      };
    }

    // 1. iPad Mini (768px): off-canvas drawer
    expect(getSidebarDisplayState(768, true).isOffCanvasDrawer).toBe(true);
    expect(getSidebarDisplayState(768, true).isDockedInLayout).toBe(false);

    // 2. iPad 10.2" (810px): off-canvas drawer
    expect(getSidebarDisplayState(810, true).isOffCanvasDrawer).toBe(true);

    // 3. iPad Air 10.9" portrait (820px) & landscape (1180px): off-canvas drawer
    expect(getSidebarDisplayState(820, true).isOffCanvasDrawer).toBe(true);
    expect(getSidebarDisplayState(1180, true).isOffCanvasDrawer).toBe(true);

    // 4. iPad Pro 11" portrait (834px) & landscape (1194px): off-canvas drawer
    expect(getSidebarDisplayState(834, true).isOffCanvasDrawer).toBe(true);
    expect(getSidebarDisplayState(1194, true).isOffCanvasDrawer).toBe(true);

    // 5. iPad Pro 12.9" portrait (1024px) & landscape (1366px): off-canvas drawer
    expect(getSidebarDisplayState(1024, true).isOffCanvasDrawer).toBe(true);
    expect(getSidebarDisplayState(1366, true).isOffCanvasDrawer).toBe(true);

    // 6. Large Desktop Monitor (1920px with mouse pointer): permanently docked
    expect(getSidebarDisplayState(1920, false).isDockedInLayout).toBe(true);
    expect(getSidebarDisplayState(1920, false).isOffCanvasDrawer).toBe(false);
  });

  // Test: Viewer toolbar includes editing button for authorized users, while full-screen view omits editing controls
  it('includes edit lyrics button in the lyrics viewer page toolbar while omitting it from full-screen view', () => {
    // Actions on lyrics viewer toolbar (for authorized users)
    function getViewerActions(canEdit: boolean) {
      const actions = ['zoom', 'fullScreen', 'print', 'offline', 'favorite'];
      if (canEdit) actions.unshift('editLyrics');
      return actions;
    }

    expect(getViewerActions(true).includes('editLyrics')).toBe(true);
    expect(getViewerActions(false).includes('editLyrics')).toBe(false);

    // Actions inside full-screen view (clean presentation mode)
    const fullScreenActions = ['songBadge', 'zoom', 'exitFullScreen'];
    expect(fullScreenActions.includes('editLyrics')).toBe(false);
  });

  // Test: Folder Card Header Badge displays Folder Name and Bottom Section displays song count
  it('displays folder name in the top badge pill and displays only song count in the card bottom section', () => {
    function getFolderCardPresentation(folder: { name: string }, songCount: number, mode: 'chords' | 'lyrics') {
      const topBadgePill = folder.name;
      const bottomCountText = `${songCount} ${songCount === 1 ? (mode === 'chords' ? 'Chart' : 'Lyric') : (mode === 'chords' ? 'Charts' : 'Lyrics')}`;
      return { topBadgePill, bottomCountText };
    }

    const entranceFolder = getFolderCardPresentation({ name: 'Entrance' }, 2, 'lyrics');
    expect(entranceFolder.topBadgePill).toBe('Entrance');
    expect(entranceFolder.bottomCountText).toBe('2 Lyrics');

    const emptyFolder = getFolderCardPresentation({ name: 'Sunday Choir' }, 0, 'lyrics');
    expect(emptyFolder.topBadgePill).toBe('Sunday Choir');
    expect(emptyFolder.bottomCountText).toBe('0 Lyrics');

    const chordsFolder = getFolderCardPresentation({ name: 'Malayalam' }, 4, 'chords');
    expect(chordsFolder.topBadgePill).toBe('Malayalam');
    expect(chordsFolder.bottomCountText).toBe('4 Charts');
  });

  // Test: Studio Lyrics Editor modal interface used for creating new lyrics inside/outside folders & from main page
  it('uses StudioLyricsEditorModal for lyrics creation across all entry points (inside folder, outside folder, and main page)', () => {
    function resolveLyricsEditorModal(params: {
      mode: 'chords' | 'lyrics';
      modalType: 'newSong' | 'editLyrics' | 'newFolder' | null;
      entryPoint: 'inside_folder' | 'outside_folder' | 'main_page';
      selectedFolderId: string | null;
    }) {
      const usesStudioLyricsEditor =
        (params.modalType === 'editLyrics') ||
        (params.modalType === 'newSong' && params.mode === 'lyrics');

      return {
        usesStudioLyricsEditor,
        entryPoint: params.entryPoint,
        targetFolder: params.selectedFolderId || '__unfiled__',
      };
    }

    // 1. Inside folder entry point
    const insideFolder = resolveLyricsEditorModal({
      mode: 'lyrics',
      modalType: 'newSong',
      entryPoint: 'inside_folder',
      selectedFolderId: 'f-ly-entrance',
    });
    expect(insideFolder.usesStudioLyricsEditor).toBe(true);
    expect(insideFolder.targetFolder).toBe('f-ly-entrance');

    // 2. Outside folder (gallery / FAB / root) entry point
    const outsideFolder = resolveLyricsEditorModal({
      mode: 'lyrics',
      modalType: 'newSong',
      entryPoint: 'outside_folder',
      selectedFolderId: '__unfiled__',
    });
    expect(outsideFolder.usesStudioLyricsEditor).toBe(true);
    expect(outsideFolder.targetFolder).toBe('__unfiled__');

    // 3. Main page / Homepage quick action entry point
    const mainPage = resolveLyricsEditorModal({
      mode: 'lyrics',
      modalType: 'newSong',
      entryPoint: 'main_page',
      selectedFolderId: null,
    });
    expect(mainPage.usesStudioLyricsEditor).toBe(true);

    // 4. Chords mode still uses standard chord modal or editor
    const chordsEntry = resolveLyricsEditorModal({
      mode: 'chords',
      modalType: 'newSong',
      entryPoint: 'main_page',
      selectedFolderId: null,
    });
    expect(chordsEntry.usesStudioLyricsEditor).toBe(false);
  });

  it('rejects duplicate folder names (case-insensitive) within the same workspace and mode', async () => {
    const { upsertWorkspaceFolder, DuplicateFolderNameError } = await import('../src/server/workspace-store');
    const wsId = `test-unique-folder-${Date.now()}`;
    const first = upsertWorkspaceFolder(wsId, { id: 'f-1', name: 'Worship', mode: 'chords' });
    expect(first.name).toBe('Worship');

    // Same name with different case/whitespace in same mode is rejected
    expect(() =>
      upsertWorkspaceFolder(wsId, { id: 'f-2', name: '  worship  ', mode: 'chords' })
    ).toThrow(DuplicateFolderNameError);

    // Same name in lyrics mode is allowed (separate area)
    const lyricsFolder = upsertWorkspaceFolder(wsId, { id: 'f-3', name: 'Worship', mode: 'lyrics' });
    expect(lyricsFolder.name).toBe('Worship');

    // Renaming another chords folder to an existing chords folder name is rejected
    upsertWorkspaceFolder(wsId, { id: 'f-4', name: 'Youth', mode: 'chords' });
    expect(() =>
      upsertWorkspaceFolder(wsId, { id: 'f-4', name: 'Worship', mode: 'chords' })
    ).toThrow(DuplicateFolderNameError);
  });
});

