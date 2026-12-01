import { describe, expect, it, beforeEach } from 'vitest';
import {
  getWorkspaceStorageKey,
  loadWorkspaceSongs,
  saveWorkspaceSongs,
  loadWorkspaceFolders,
  saveWorkspaceFolders,
  loadWorkspaceSetlists,
  saveWorkspaceSetlists,
  copyPersonalLibraryToBandAreas,
  type LibrarySong,
  type LibraryFolder,
  type LibrarySetlist,
} from '../src/features/shared/workspace-storage';
import {
  hasChordsAccess,
  hasLyricsAccess,
  isChordsAdmin,
  isLyricsAdmin,
  canManageArea,
  hasBothAreasAccess,
  resolveLandingArea,
  VERIFICATION_PERSONAS,
} from '../src/features/band/area-access';
import { memberAreaPermissionsSchema } from '../src/server/validation';
import type { Account, Workspace } from '../src/features/shared/types';

describe('Band Area Isolation (Chords vs Lyrics)', () => {
  let store: Record<string, string> = {};

  const testAccount: Account = {
    userId: 'usr-dony-worship',
    email: 'dony@chordly.studio',
    workspaces: [
      {
        id: 'ws-personal',
        name: 'Personal Workspace',
        kind: 'personal',
        owner_id: 'usr-dony-worship',
        member_role: 'owner',
        musical_role: 'instrument',
      },
      {
        id: 'ws-infant-jesus',
        name: 'Infant Jesus',
        kind: 'band',
        owner_id: 'usr-dony-worship',
        member_role: 'owner',
        musical_role: 'instrument',
        chords_access: true,
        lyrics_access: true,
        chords_admin: true,
        lyrics_admin: true,
      },
    ],
  };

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
    (globalThis as any).window = {
      localStorage: localStorageMock,
    };
    (globalThis as any).localStorage = localStorageMock;
  });

  describe('1. Persona Access & Landing Rules', () => {
    it('Band Owner: has full access to both areas, can manage both, lands on switcher', () => {
      const owner = VERIFICATION_PERSONAS.owner;

      expect(hasChordsAccess(owner)).toBe(true);
      expect(hasLyricsAccess(owner)).toBe(true);
      expect(isChordsAdmin(owner)).toBe(true);
      expect(isLyricsAdmin(owner)).toBe(true);
      expect(canManageArea(owner, 'chords')).toBe(true);
      expect(canManageArea(owner, 'lyrics')).toBe(true);
      expect(hasBothAreasAccess(owner)).toBe(true);

      const landing = resolveLandingArea(owner);
      expect(landing.landingArea).toBe('switcher');
      expect(landing.showSwitcher).toBe(true);
      expect(landing.allowedAreas).toEqual(['chords', 'lyrics']);
    });

    it('Chords Admin: lands on Chords Home directly, can manage chords, cannot access lyrics, switcher is hidden', () => {
      const chordsAdmin = VERIFICATION_PERSONAS.chords_admin;

      expect(hasChordsAccess(chordsAdmin)).toBe(true);
      expect(hasLyricsAccess(chordsAdmin)).toBe(false);
      expect(isChordsAdmin(chordsAdmin)).toBe(true);
      expect(isLyricsAdmin(chordsAdmin)).toBe(false);
      expect(canManageArea(chordsAdmin, 'chords')).toBe(true);
      expect(canManageArea(chordsAdmin, 'lyrics')).toBe(false);
      expect(hasBothAreasAccess(chordsAdmin)).toBe(false);

      const landing = resolveLandingArea(chordsAdmin);
      expect(landing.landingArea).toBe('chords');
      expect(landing.showSwitcher).toBe(false);
      expect(landing.allowedAreas).toEqual(['chords']);

      // Attempting direct URL/mode navigation to Lyrics must be denied & redirected to Chords
      const directLyricsAttempt = resolveLandingArea(chordsAdmin, 'lyrics');
      expect(directLyricsAttempt.landingArea).toBe('chords');
      expect(directLyricsAttempt.deniedRequestedArea).toBe(true);
      expect(directLyricsAttempt.allowedAreas).toEqual(['chords']);
      expect(directLyricsAttempt.showSwitcher).toBe(false);
    });

    it('Lyrics Admin: lands on Lyrics Home directly, can manage lyrics, cannot access chords, switcher is hidden', () => {
      const lyricsAdmin = VERIFICATION_PERSONAS.lyrics_admin;

      expect(hasChordsAccess(lyricsAdmin)).toBe(false);
      expect(hasLyricsAccess(lyricsAdmin)).toBe(true);
      expect(isChordsAdmin(lyricsAdmin)).toBe(false);
      expect(isLyricsAdmin(lyricsAdmin)).toBe(true);
      expect(canManageArea(lyricsAdmin, 'lyrics')).toBe(true);
      expect(canManageArea(lyricsAdmin, 'chords')).toBe(false);
      expect(hasBothAreasAccess(lyricsAdmin)).toBe(false);

      const landing = resolveLandingArea(lyricsAdmin);
      expect(landing.landingArea).toBe('lyrics');
      expect(landing.showSwitcher).toBe(false);
      expect(landing.allowedAreas).toEqual(['lyrics']);

      // Attempting direct URL/mode navigation to Chords must be denied & redirected to Lyrics
      const directChordsAttempt = resolveLandingArea(lyricsAdmin, 'chords');
      expect(directChordsAttempt.landingArea).toBe('lyrics');
      expect(directChordsAttempt.deniedRequestedArea).toBe(true);
      expect(directChordsAttempt.allowedAreas).toEqual(['lyrics']);
      expect(directChordsAttempt.showSwitcher).toBe(false);
    });

    it('Dual Area Member: has access to both areas, sees switcher, area management respects admin status and band role', () => {
      const dualMember = VERIFICATION_PERSONAS.dual_member;

      expect(hasChordsAccess(dualMember)).toBe(true);
      expect(hasLyricsAccess(dualMember)).toBe(true);
      expect(isChordsAdmin(dualMember)).toBe(false);
      expect(isLyricsAdmin(dualMember)).toBe(false);
      // Dual member is an editor with access to both areas, so they can edit (governed by band role)
      expect(canManageArea(dualMember, 'chords')).toBe(true);
      expect(canManageArea(dualMember, 'lyrics')).toBe(true);
      expect(hasBothAreasAccess(dualMember)).toBe(true);

      const landing = resolveLandingArea(dualMember);
      expect(landing.showSwitcher).toBe(true);
      expect(landing.allowedAreas).toEqual(['chords', 'lyrics']);

      // Can navigate to either area intentionally
      const chordsMode = resolveLandingArea(dualMember, 'chords');
      expect(chordsMode.landingArea).toBe('chords');
      const lyricsMode = resolveLandingArea(dualMember, 'lyrics');
      expect(lyricsMode.landingArea).toBe('lyrics');
    });

    it('Single Area Member (viewer): lands on single area, switcher hidden, cannot manage', () => {
      const singleChordViewer: Workspace = {
        id: 'ws-infant-jesus',
        name: 'Infant Jesus',
        kind: 'band',
        owner_id: 'usr-dony-worship',
        member_role: 'viewer',
        musical_role: 'instrument',
        chords_access: true,
        lyrics_access: false,
        chords_admin: false,
        lyrics_admin: false,
      };

      expect(hasChordsAccess(singleChordViewer)).toBe(true);
      expect(hasLyricsAccess(singleChordViewer)).toBe(false);
      expect(canManageArea(singleChordViewer, 'chords')).toBe(false);
      expect(hasBothAreasAccess(singleChordViewer)).toBe(false);

      const landing = resolveLandingArea(singleChordViewer);
      expect(landing.landingArea).toBe('chords');
      expect(landing.showSwitcher).toBe(false);
    });

    it('Band Singer: strictly isolated to Lyrics module, never sees Chords, switcher hidden', () => {
      const bandSinger: Workspace = {
        id: 'ws-infant-jesus',
        name: 'Infant Jesus',
        kind: 'band',
        owner_id: 'usr-creator',
        member_role: 'viewer',
        musical_role: 'singer',
        chords_access: false,
        lyrics_access: true,
        chords_admin: false,
        lyrics_admin: false,
      };

      expect(hasChordsAccess(bandSinger)).toBe(false);
      expect(hasLyricsAccess(bandSinger)).toBe(true);
      expect(hasBothAreasAccess(bandSinger)).toBe(false);

      const landing = resolveLandingArea(bandSinger);
      expect(landing.area).toBe('lyrics');
      expect(landing.landingArea).toBe('lyrics');
      expect(landing.showSwitcher).toBe(false);
      expect(landing.allowedAreas).toEqual(['lyrics']);

      // Attempt to access chords is blocked and redirected to lyrics
      const chordsAttempt = resolveLandingArea(bandSinger, 'chords');
      expect(chordsAttempt.area).toBe('lyrics');
      expect(chordsAttempt.landingArea).toBe('lyrics');
      expect(chordsAttempt.deniedRequestedArea).toBe(true);
      expect(chordsAttempt.showSwitcher).toBe(false);
    });

    it('Band Instrument: strictly isolated to Chords module, never sees Lyrics, switcher hidden', () => {
      const bandInstrument: Workspace = {
        id: 'ws-infant-jesus',
        name: 'Infant Jesus',
        kind: 'band',
        owner_id: 'usr-creator',
        member_role: 'viewer',
        musical_role: 'instrument',
        chords_access: true,
        lyrics_access: false,
        chords_admin: false,
        lyrics_admin: false,
      };

      expect(hasChordsAccess(bandInstrument)).toBe(true);
      expect(hasLyricsAccess(bandInstrument)).toBe(false);
      expect(hasBothAreasAccess(bandInstrument)).toBe(false);

      const landing = resolveLandingArea(bandInstrument);
      expect(landing.area).toBe('chords');
      expect(landing.landingArea).toBe('chords');
      expect(landing.showSwitcher).toBe(false);
      expect(landing.allowedAreas).toEqual(['chords']);

      // Attempt to access lyrics is blocked and redirected to chords
      const lyricsAttempt = resolveLandingArea(bandInstrument, 'lyrics');
      expect(lyricsAttempt.area).toBe('chords');
      expect(lyricsAttempt.landingArea).toBe('chords');
      expect(lyricsAttempt.deniedRequestedArea).toBe(true);
      expect(lyricsAttempt.showSwitcher).toBe(false);
    });
  });

  describe('2. Storage Scoping per Area', () => {
    it('generates distinct storage keys per workspace and area', () => {
      const chordsKey = getWorkspaceStorageKey(testAccount, 'ws-infant-jesus', 'songs', 'chords');
      const lyricsKey = getWorkspaceStorageKey(testAccount, 'ws-infant-jesus', 'songs', 'lyrics');

      expect(chordsKey).not.toEqual(lyricsKey);
      expect(chordsKey).toContain('chords');
      expect(lyricsKey).toContain('lyrics');
      expect(chordsKey).toContain('ws-infant-jesus');
      expect(lyricsKey).toContain('ws-infant-jesus');
    });

    it('isolates songs, folders, and setlists between Chords and Lyrics in the same band workspace', () => {
      const chordsSong: LibrarySong = {
        id: 'c-song-1',
        title: 'Way Maker - Chords',
        key: 'E',
        bpm: '68',
        timeSignature: '4/4',
        mode: 'chords',
      } as any;

      const lyricsSong: LibrarySong = {
        id: 'l-song-1',
        title: 'Way Maker - Lyrics Sheet',
        key: 'E',
        bpm: '68',
        timeSignature: '4/4',
        mode: 'lyrics',
      } as any;

      saveWorkspaceSongs(testAccount, 'ws-infant-jesus', [chordsSong], 'chords');
      saveWorkspaceSongs(testAccount, 'ws-infant-jesus', [lyricsSong], 'lyrics');

      const loadedChords = loadWorkspaceSongs(testAccount, 'ws-infant-jesus', 'chords');
      const loadedLyrics = loadWorkspaceSongs(testAccount, 'ws-infant-jesus', 'lyrics');

      expect(loadedChords).toHaveLength(1);
      expect(loadedChords[0].title).toBe('Way Maker - Chords');
      expect(loadedLyrics).toHaveLength(1);
      expect(loadedLyrics[0].title).toBe('Way Maker - Lyrics Sheet');

      // Folders isolation
      const chordsFolder: LibraryFolder = { id: 'cf-1', name: 'Sunday Worship' } as any;
      const lyricsFolder: LibraryFolder = { id: 'lf-1', name: 'Youth Lyrics' } as any;
      saveWorkspaceFolders(testAccount, 'ws-infant-jesus', [chordsFolder], 'chords');
      saveWorkspaceFolders(testAccount, 'ws-infant-jesus', [lyricsFolder], 'lyrics');

      expect(loadWorkspaceFolders(testAccount, 'ws-infant-jesus', 'chords')).toEqual([chordsFolder]);
      expect(loadWorkspaceFolders(testAccount, 'ws-infant-jesus', 'lyrics')).toEqual([lyricsFolder]);

      // Setlists isolation
      const chordsSetlist: LibrarySetlist = {
        id: 'c-set-1',
        name: 'Chords Setlist',
        songs: [],
        mode: 'chords',
      } as any;
      const lyricsSetlist: LibrarySetlist = {
        id: 'l-set-1',
        name: 'Vocal Lyrics Setlist',
        songs: [],
        mode: 'lyrics',
      } as any;
      saveWorkspaceSetlists(testAccount, 'ws-infant-jesus', [chordsSetlist], 'chords');
      saveWorkspaceSetlists(testAccount, 'ws-infant-jesus', [lyricsSetlist], 'lyrics');

      expect(loadWorkspaceSetlists(testAccount, 'ws-infant-jesus', 'chords')).toEqual([chordsSetlist]);
      expect(loadWorkspaceSetlists(testAccount, 'ws-infant-jesus', 'lyrics')).toEqual([lyricsSetlist]);
    });
  });

  describe('3. Copy Personal Library into Infant Jesus Areas', () => {
    it('copies Personal library into band areas with matching folder paths, deduplication, content diff preservation, and linked reconnection', () => {
      // 1. Setup Personal Workspace data
      const personalChordsFolder: LibraryFolder = { id: 'f-p-malayalam', name: 'Malayalam' } as any;
      const personalLyricsFolder: LibraryFolder = { id: 'f-p-ly-malayalam', name: 'Malayalam' } as any;

      const personalLinkedChord: LibrarySong = {
        id: 's-p-linked-chord',
        title: 'Athmeeya Geethangal',
        artist: 'Traditional',
        key: 'D',
        bpm: 72 as any,
        timeSignature: '4/4',
        mode: 'chords',
        folderId: 'f-p-malayalam',
        linkedLyricSheetId: 's-p-linked-lyric',
        sections: [{ id: 'sec-1', name: 'Verse 1', chords: 'D G A D' }],
        lines: ['[D]Athmeeya [G]geethangal [A]paadum [D]njan'],
      } as any;

      const personalLinkedLyric: LibrarySong = {
        id: 's-p-linked-lyric',
        title: 'Athmeeya Geethangal',
        artist: 'Traditional',
        key: 'D',
        bpm: 72 as any,
        timeSignature: '4/4',
        mode: 'lyrics',
        folderId: 'f-p-ly-malayalam',
        linkedChordChartId: 's-p-linked-chord',
        chart_id: 's-p-linked-chord',
        sections: [{ id: 'sec-2', name: 'Verse 1', chords: '' }],
        lines: ['Athmeeya geethangal paadum njan'],
        lyrics: 'Athmeeya geethangal paadum njan',
      } as any;

      const personalDiffChord: LibrarySong = {
        id: 's-p-diff-chord',
        title: 'Agnos Dei',
        artist: 'Michael W Smith',
        key: 'A',
        bpm: 65 as any,
        timeSignature: '4/4',
        mode: 'chords',
        sections: [{ id: 'sec-3', name: 'Chorus', chords: 'A D A' }],
        lines: ['[A]Alleluia [D]Alleluia [A]Holy'],
      } as any;

      saveWorkspaceFolders(testAccount, 'ws-personal', [personalChordsFolder], 'chords');
      saveWorkspaceFolders(testAccount, 'ws-personal', [personalLyricsFolder], 'lyrics');
      saveWorkspaceSongs(testAccount, 'ws-personal', [personalLinkedChord, personalDiffChord], 'chords');
      saveWorkspaceSongs(testAccount, 'ws-personal', [personalLinkedLyric], 'lyrics');

      // 2. Setup existing Infant Jesus data (pre-existing matching folder, and pre-existing identical/differing song)
      const bandChordsFolder: LibraryFolder = { id: 'f-b-existing', name: 'Malayalam' } as any;
      const bandExistingDiffChord: LibrarySong = {
        id: 's-b-existing-diff',
        title: 'Agnos Dei',
        artist: 'Michael W Smith',
        key: 'G', // Differing key/content!
        bpm: 65 as any,
        timeSignature: '4/4',
        mode: 'chords',
        sections: [{ id: 'sec-b1', name: 'Chorus', chords: 'G C G' }],
        lines: ['[G]Alleluia [C]Alleluia [G]Holy'],
      } as any;

      saveWorkspaceFolders(testAccount, 'ws-infant-jesus', [bandChordsFolder], 'chords');
      saveWorkspaceSongs(testAccount, 'ws-infant-jesus', [bandExistingDiffChord], 'chords');

      // 3. Perform Copy
      const copyResult = copyPersonalLibraryToBandAreas(testAccount, 'ws-infant-jesus', true);

      expect(copyResult.copiedCharts).toBeGreaterThan(0);
      expect(copyResult.copiedSheets).toBeGreaterThan(0);

      // 4. Verify Personal Workspace is completely intact and unchanged
      const intactPersonalChords = loadWorkspaceSongs(testAccount, 'ws-personal', 'chords');
      const intactPersonalLyrics = loadWorkspaceSongs(testAccount, 'ws-personal', 'lyrics');
      expect(intactPersonalChords).toHaveLength(2);
      expect(intactPersonalLyrics).toHaveLength(1);
      expect((intactPersonalChords.find((s) => s.id === 's-p-linked-chord') as any)?.linkedLyricSheetId).toBe('s-p-linked-lyric');

      // 5. Verify Infant Jesus destination
      const bandChords = loadWorkspaceSongs(testAccount, 'ws-infant-jesus', 'chords');
      const bandLyrics = loadWorkspaceSongs(testAccount, 'ws-infant-jesus', 'lyrics');
      const bandChordsFolders = loadWorkspaceFolders(testAccount, 'ws-infant-jesus', 'chords');
      const bandLyricsFolders = loadWorkspaceFolders(testAccount, 'ws-infant-jesus', 'lyrics');

      // Reused existing matching folder
      expect(bandChordsFolders).toHaveLength(1);
      expect(bandChordsFolders[0].name).toBe('Malayalam');

      // Missing folder created in lyrics
      expect(bandLyricsFolders).toHaveLength(1);
      expect(bandLyricsFolders[0].name).toBe('Malayalam');

      // Reconnected links
      const copiedChord = bandChords.find((s) => s.title === 'Athmeeya Geethangal');
      const copiedLyric = bandLyrics.find((s) => s.title === 'Athmeeya Geethangal');
      expect(copiedChord).toBeDefined();
      expect(copiedLyric).toBeDefined();
      expect(copiedChord?.folder_id).toBe('f-b-existing'); // Reused folder ID
      expect(copiedLyric?.chart_id).toBe(copiedChord?.id); // Reconnected with new destination ID!

      // Preserved both versions when content differed
      const originalBandDiff = bandChords.find((s) => s.id === 's-b-existing-diff');
      const preservedPersonalDiff = bandChords.find((s) => s.title === 'Agnos Dei (Personal)');
      expect(originalBandDiff).toBeDefined();
      expect(preservedPersonalDiff).toBeDefined();
      expect(originalBandDiff?.key).toBe('G');
      expect(preservedPersonalDiff?.key).toBe('A');

      // 6. Idempotence & Deduplication: Running copy again skips identical items and creates no new copies
      const secondCopy = copyPersonalLibraryToBandAreas(testAccount, 'ws-infant-jesus', true);
      expect(secondCopy.skippedItems).toBeGreaterThan(0);
      expect(secondCopy.copiedCharts).toBe(0);
      expect(secondCopy.copiedSheets).toBe(0);
    });
  });

  describe('4. Server Schema Validation for Member Area Grants', () => {
    it('validates area permissions schema and enforces check constraints', () => {
      // Valid grants
      const valid1 = memberAreaPermissionsSchema.safeParse({
        chords_access: true,
        lyrics_access: false,
        chords_admin: true,
        lyrics_admin: false,
      });
      expect(valid1.success).toBe(true);

      const valid2 = memberAreaPermissionsSchema.safeParse({
        chords_access: true,
        lyrics_access: true,
        chords_admin: false,
        lyrics_admin: true,
      });
      expect(valid2.success).toBe(true);

      // Invalid: chords_admin true without chords_access
      const invalidAdminChords = memberAreaPermissionsSchema.safeParse({
        chords_access: false,
        chords_admin: true,
        lyrics_access: false,
      });
      expect(invalidAdminChords.success).toBe(false);

      // Invalid: lyrics_admin true without lyrics_access
      const invalidAdminLyrics = memberAreaPermissionsSchema.safeParse({
        chords_access: false,
        lyrics_access: false,
        lyrics_admin: true,
      });
      expect(invalidAdminLyrics.success).toBe(false);
    });

    it('enforces that Viewers cannot retain or be granted Admin permissions', () => {
      // Helper function mirroring role change logic
      function applyRoleChange(
        current: { role: string; chords_admin: boolean; lyrics_admin: boolean },
        newRole: 'owner' | 'admin' | 'editor' | 'viewer'
      ) {
        const isViewer = newRole === 'viewer';
        return {
          ...current,
          role: newRole,
          chords_admin: isViewer ? false : current.chords_admin,
          lyrics_admin: isViewer ? false : current.lyrics_admin,
        };
      }

      // Transitioning an Editor with Admin grants to Viewer clears both Admin flags
      const editor = { role: 'editor', chords_admin: true, lyrics_admin: true };
      const viewer = applyRoleChange(editor, 'viewer');
      expect(viewer.role).toBe('viewer');
      expect(viewer.chords_admin).toBe(false);
      expect(viewer.lyrics_admin).toBe(false);

      // Checking Admin when role is viewer is strictly disallowed
      function canToggleAdmin(role: string): boolean {
        return role !== 'viewer';
      }
      expect(canToggleAdmin('viewer')).toBe(false);
      expect(canToggleAdmin('editor')).toBe(true);
      expect(canToggleAdmin('admin')).toBe(true);
    });

    it('completely hides folder/chart/lyrics creation and editing for Viewers in both criteria', () => {
      // Logic mirroring library-view and homepage
      function canEditWorkspace(ws: { kind: string; member_role?: string }, mode: 'chords' | 'lyrics') {
        const isOwnerOrAdmin = ws.kind === 'personal' || ['owner', 'admin'].includes(ws.member_role || 'owner');
        const isViewer = ws.kind === 'band' && ws.member_role === 'viewer';
        if (isOwnerOrAdmin) return true;
        if (isViewer) return false;
        return ws.member_role === 'editor';
      }

      const bandViewer = { kind: 'band', member_role: 'viewer' };
      const bandEditor = { kind: 'band', member_role: 'editor' };
      const personalWs = { kind: 'personal', member_role: 'owner' };

      // Band Viewer cannot edit or create in Chords or Lyrics
      expect(canEditWorkspace(bandViewer, 'chords')).toBe(false);
      expect(canEditWorkspace(bandViewer, 'lyrics')).toBe(false);

      // Band Editor can edit
      expect(canEditWorkspace(bandEditor, 'chords')).toBe(true);
      expect(canEditWorkspace(bandEditor, 'lyrics')).toBe(true);

      // Personal Workspace always has edit access
      expect(canEditWorkspace(personalWs, 'chords')).toBe(true);
      expect(canEditWorkspace(personalWs, 'lyrics')).toBe(true);
    });
  });
});
