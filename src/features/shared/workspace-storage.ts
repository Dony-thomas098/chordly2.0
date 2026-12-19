import type { Account, SongBookmark, SongFavorite, Workspace } from './types';
import { clearAllDraftsForAccount } from '../library/chord-editor/draft-history';
import { loadDeletedFolderIds } from './deleted-folder-tombstones';
import {
  clearMirrorByPrefix,
  getMirrorItem,
  hasIndexedDb,
  idbDeleteByPrefix,
  idbHydrateByPrefix,
  idbSet,
  setMirrorItem,
} from './indexed-db-cache';
import type {
  LibraryFolder,
  LibrarySong,
  LibrarySetlist,
  RecentlyOpenedRecord,
} from '../library/library-view';
import {
  BULK_DEFAULT_FOLDERS as DEFAULT_FOLDERS,
  BULK_DEFAULT_SONGS as DEFAULT_SONGS,
} from '../library/bulk-library-data';
export const DEFAULT_SETLISTS: LibrarySetlist[] = [];

export type {
  LibraryFolder,
  LibrarySong,
  LibrarySetlist,
  RecentlyOpenedRecord,
};

export const BULK_FOLDER_IDS = new Set([
  'f-worship', 'f-malayalam', 'f-practice', 'f-band', 'f-personal',
  'f-ly-entrance', 'f-ly-choir', 'f-ly-leadsheets', 'f-ly-youth',
  'f-p-practice', 'f-p-originals', 'f-p-favorites', 'f-p-ly-devotions',
  'f-ij-practice', 'f-ij-originals', 'f-ij-favorites', 'f-ij-ly-devotions',
]);

export const BULK_CHART_IDS = new Set([
  's-karthave-kaniyaname', 's-ente-jeevane', 's-grace-alone', 's-w-onnu-vilichal',
  's-w-1', 's-w-2', 's-w-3', 's-w-4',
  's-m-1', 's-m-2', 's-m-3',
  's-p-1', 's-p-2', 's-b-1', 's-pr-1',
  's-p-acoustic-jam', 's-p-morning-prayer', 's-p-amazing-grace', 's-p-ly-morning-prayer',
  's-ij-copy-acoustic-jam', 's-ij-copy-morning-prayer', 's-ij-copy-amazing-grace',
  's-1794851376261', 's-1795403791729', 's-1795413374142-omn8j',
]);

// Dedicated isolated default presets for workspaces (start empty so new users create their own folders)
const PERSONAL_DEFAULT_FOLDERS: LibraryFolder[] = [];
const PERSONAL_DEFAULT_SONGS: LibrarySong[] = [];
const PERSONAL_DEFAULT_SETLISTS: LibrarySetlist[] = [];

export function getWorkspaceStorageKey(
  account: Account | null,
  workspaceId: string,
  resource: 'songs' | 'folders' | 'setlists' | 'recents_chords' | 'recents_lyrics' | 'recents',
  area?: 'chords' | 'lyrics'
): string {
  const accountPrefix = account?.userId ? `usr_${account.userId}` : 'anon';
  const areaPart = area ? `${area}_` : '';
  return `chordly_ws_${accountPrefix}_${workspaceId}_${areaPart}${resource}`;
}

export function getLastWorkspaceKey(account: Account | null): string {
  const accountPrefix = account?.userId ? `usr_${account.userId}` : 'anon';
  return `chordly_last_workspace_${accountPrefix}`;
}

export function getLastWorkspaceId(account: Account | null): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(getLastWorkspaceKey(account));
  } catch {
    return null;
  }
}

export function setLastWorkspaceId(account: Account | null, workspaceId: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getLastWorkspaceKey(account), workspaceId);
  } catch {}
}

function resolveWorkspace(account: Account | null, workspaceOrId: Workspace | string): Workspace {
  if (typeof workspaceOrId !== 'string') return workspaceOrId;
  const match = account?.workspaces?.find((w) => w.id === workspaceOrId);
  if (match) return match;
  return {
    id: workspaceOrId,
    name: workspaceOrId,
    kind: workspaceOrId.startsWith('ws-personal') ? 'personal' : 'band',
    owner_id: account?.userId || 'usr-system',
  };
}

function readScopedLargePayload<T>(key: string): T | null {
  if (hasIndexedDb()) {
    const mirrored = getMirrorItem<T>(key);
    if (mirrored !== null) return mirrored;
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as T;
      setMirrorItem(key, parsed);
      return parsed;
    }
  } catch {}
  return getMirrorItem<T>(key);
}

function writeScopedLargePayload(key: string, data: unknown): void {
  setMirrorItem(key, data);
  if (hasIndexedDb()) {
    void idbSet(key, data);
  }
  try {
    const serialized = JSON.stringify(data);
    if (serialized.length < 1_000_000) {
      localStorage.setItem(key, serialized);
    } else if (hasIndexedDb()) {
      localStorage.removeItem(key);
    }
  } catch {
    // Gracefully ignore QuotaExceededError; IndexedDB + memory mirror retain data
    if (hasIndexedDb()) {
      try { localStorage.removeItem(key); } catch {}
    }
  }
}

export function loadWorkspaceSongs(
  account: Account | null,
  workspaceOrId: Workspace | string,
  area?: 'chords' | 'lyrics'
): LibrarySong[] {
  if (typeof window === 'undefined') return [];
  const workspace = resolveWorkspace(account, workspaceOrId);

  if (area) {
    const areaKey = getWorkspaceStorageKey(account, workspace.id, 'songs', area);
    const parsed = readScopedLargePayload<LibrarySong[]>(areaKey);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  }

  const generalKey = getWorkspaceStorageKey(account, workspace.id, 'songs');
  const parsedGeneral = readScopedLargePayload<LibrarySong[]>(generalKey);
  if (Array.isArray(parsedGeneral) && parsedGeneral.length > 0) {
    if (area === 'lyrics') {
      return parsedGeneral.filter((s) => s.mode === 'lyrics' || Boolean(s.lyrics));
    } else if (area === 'chords') {
      return parsedGeneral.filter((s) => s.mode !== 'lyrics');
    }
    return parsedGeneral;
  }

  if (workspace.id === 'ws-personal' || workspace.kind === 'personal') {
    if (area === 'lyrics') {
      return PERSONAL_DEFAULT_SONGS.filter((s) => s.mode === 'lyrics');
    } else if (area === 'chords') {
      return PERSONAL_DEFAULT_SONGS.filter((s) => s.mode !== 'lyrics');
    }
    return PERSONAL_DEFAULT_SONGS;
  }

  return [];
}

export function saveWorkspaceSongs(
  account: Account | null,
  workspaceId: string,
  songs: LibrarySong[],
  area?: 'chords' | 'lyrics'
): void {
  if (typeof window === 'undefined') return;
  const key = area
    ? getWorkspaceStorageKey(account, workspaceId, 'songs', area)
    : getWorkspaceStorageKey(account, workspaceId, 'songs');
  writeScopedLargePayload(key, songs || []);
}

export function loadWorkspaceFolders(
  account: Account | null,
  workspaceOrId: Workspace | string,
  area?: 'chords' | 'lyrics'
): LibraryFolder[] {
  if (typeof window === 'undefined') return [];
  const workspace = resolveWorkspace(account, workspaceOrId);

  const deletedIds = loadDeletedFolderIds(account, workspace.id, area);

  if (area) {
    const areaKey = getWorkspaceStorageKey(account, workspace.id, 'folders', area);
    try {
      const raw = localStorage.getItem(areaKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((f: LibraryFolder) => !deletedIds.has(f.id));
        }
      }
    } catch {}
  }

  const generalKey = getWorkspaceStorageKey(account, workspace.id, 'folders');
  try {
    const raw = localStorage.getItem(generalKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((f: LibraryFolder) => !deletedIds.has(f.id));
        if (area === 'lyrics') return filtered.filter((f: LibraryFolder) => f.mode === 'lyrics');
        if (area === 'chords') return filtered.filter((f: LibraryFolder) => f.mode !== 'lyrics');
        return filtered;
      }
    }
  } catch {}

  if (workspace.id === 'ws-personal' || workspace.kind === 'personal') {
    const base = PERSONAL_DEFAULT_FOLDERS.filter((f) => !deletedIds.has(f.id));
    if (area === 'lyrics') {
      return base.filter((f) => f.mode === 'lyrics');
    } else if (area === 'chords') {
      return base.filter((f) => f.mode !== 'lyrics');
    }
    return base;
  }

  return [];
}

export function saveWorkspaceFolders(
  account: Account | null,
  workspaceId: string,
  folders: LibraryFolder[],
  area?: 'chords' | 'lyrics'
): void {
  if (typeof window === 'undefined') return;
  const key = area
    ? getWorkspaceStorageKey(account, workspaceId, 'folders', area)
    : getWorkspaceStorageKey(account, workspaceId, 'folders');
  try {
    localStorage.setItem(key, JSON.stringify(folders || []));
  } catch {}
}

export function loadWorkspaceSetlists(
  account: Account | null,
  workspaceOrId: Workspace | string,
  area?: 'chords' | 'lyrics'
): LibrarySetlist[] {
  if (typeof window === 'undefined') return [];
  const workspace = resolveWorkspace(account, workspaceOrId);

  if (area) {
    const areaKey = getWorkspaceStorageKey(account, workspace.id, 'setlists', area);
    const parsed = readScopedLargePayload<LibrarySetlist[]>(areaKey);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  }

  const generalKey = getWorkspaceStorageKey(account, workspace.id, 'setlists');
  const parsedGeneral = readScopedLargePayload<LibrarySetlist[]>(generalKey);
  if (Array.isArray(parsedGeneral) && parsedGeneral.length > 0) {
    if (area === 'lyrics') return parsedGeneral.filter((s: LibrarySetlist) => s.mode === 'lyrics');
    if (area === 'chords') return parsedGeneral.filter((s: LibrarySetlist) => s.mode !== 'lyrics');
    return parsedGeneral;
  }

  return [];
}

export function saveWorkspaceSetlists(
  account: Account | null,
  workspaceId: string,
  setlists: LibrarySetlist[],
  area?: 'chords' | 'lyrics'
): void {
  if (typeof window === 'undefined') return;
  const key = area
    ? getWorkspaceStorageKey(account, workspaceId, 'setlists', area)
    : getWorkspaceStorageKey(account, workspaceId, 'setlists');
  writeScopedLargePayload(key, setlists);
}

export function loadWorkspaceRecentlyOpened(
  account: Account | null,
  workspaceOrId: Workspace | string,
  mode: 'chords' | 'lyrics'
): RecentlyOpenedRecord[] {
  if (typeof window === 'undefined') return [];
  const workspace = resolveWorkspace(account, workspaceOrId);
  const resource = mode === 'lyrics' ? 'recents_lyrics' : 'recents_chords';
  const key = getWorkspaceStorageKey(account, workspace.id, resource, mode);
  try {
    const raw = localStorage.getItem(key) || localStorage.getItem(getWorkspaceStorageKey(account, workspace.id, resource));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((r: RecentlyOpenedRecord) => r.title.toLowerCase().trim() !== 'test1');
    }
  } catch {}

  if (workspace.id === 'ws-personal' || workspace.id.startsWith('demo') || workspace.kind === 'personal') {
    return PERSONAL_DEFAULT_SONGS.filter((s) => (mode === 'lyrics' ? s.mode === 'lyrics' : s.mode !== 'lyrics'))
      .slice(0, 5)
      .map((s) => ({
        songId: s.id,
        title: s.title,
        key: s.key || '',
        bpm: s.bpm || '',
        openedAt: Date.now(),
        mode,
      }));
  }

  return [];
}

export function saveWorkspaceRecentlyOpened(
  account: Account | null,
  workspaceId: string,
  mode: 'chords' | 'lyrics',
  recents: RecentlyOpenedRecord[]
): void {
  if (typeof window === 'undefined') return;
  const resource = mode === 'lyrics' ? 'recents_lyrics' : 'recents_chords';
  const areaKey = getWorkspaceStorageKey(account, workspaceId, resource, mode);
  const generalKey = getWorkspaceStorageKey(account, workspaceId, resource);
  try {
    localStorage.setItem(areaKey, JSON.stringify(recents));
    localStorage.setItem(generalKey, JSON.stringify(recents));
  } catch {}
}

export interface CopyLibraryReport {
  copiedCharts: number;
  copiedSheets: number;
  reusedFolders: number;
  createdFolders: number;
  reconnectedLinks: number;
  skippedItems: number;
  preservedVersions: number;
}

/**
 * Copies Personal chord and lyric libraries into corresponding Infant Jesus band areas.
 * - Reuses matching folder paths
 * - Skips identical items
 * - Preserves both versions when content differs
 * - Reconnects linked charts and sheets using destination IDs
 * - Leaves original Personal data completely intact
 */
export function copyPersonalLibraryToBandAreas(
  account: Account | null,
  targetWorkspaceId: string = 'ws-infant-jesus',
  force: boolean = false
): CopyLibraryReport {
  const report: CopyLibraryReport = {
    copiedCharts: 0,
    copiedSheets: 0,
    reusedFolders: 0,
    createdFolders: 0,
    reconnectedLinks: 0,
    skippedItems: 0,
    preservedVersions: 0,
  };
  if (typeof window === 'undefined') return report;

  const flagKey = `chordly_personal_copied_to_${targetWorkspaceId}`;
  if (!force) {
    try {
      const existingReport = localStorage.getItem(flagKey);
      if (existingReport) {
        return JSON.parse(existingReport);
      }
    } catch {}
  }

  const personalWs: Workspace = {
    id: 'ws-personal',
    name: 'Personal Workspace',
    kind: 'personal',
    owner_id: account?.userId || 'usr-dony-worship',
    member_role: 'owner',
    musical_role: 'instrument',
  };

  const personalChordSongs = loadWorkspaceSongs(account, personalWs, 'chords');
  const personalLyricSheets = loadWorkspaceSongs(account, personalWs, 'lyrics');
  const personalChordFolders = loadWorkspaceFolders(account, personalWs, 'chords');
  const personalLyricFolders = loadWorkspaceFolders(account, personalWs, 'lyrics');

  const targetWs: Workspace = {
    id: targetWorkspaceId,
    name: targetWorkspaceId,
    kind: 'band',
    owner_id: account?.userId || 'usr-dony-worship',
    member_role: 'owner',
    musical_role: 'instrument',
  };

  const targetChordFolders = [...loadWorkspaceFolders(account, targetWs, 'chords')];
  const targetChordSongs = [...loadWorkspaceSongs(account, targetWs, 'chords')];
  const targetLyricFolders = [...loadWorkspaceFolders(account, targetWs, 'lyrics')];
  const targetLyricSheets = [...loadWorkspaceSongs(account, targetWs, 'lyrics')];

  const chordFolderIdMap = new Map<string, string>();
  for (const pf of personalChordFolders) {
    if (BULK_FOLDER_IDS.has(pf.id)) continue;
    const existing = targetChordFolders.find(
      (tf) => tf.name.toLowerCase().trim() === pf.name.toLowerCase().trim()
    );
    if (existing) {
      chordFolderIdMap.set(pf.id, existing.id);
      report.reusedFolders++;
    } else {
      const newFolderId = `f-copied-${pf.id.replace(/^f-p-/, '')}`;
      const newFolder: LibraryFolder = {
        ...pf,
        id: newFolderId,
        mode: 'chords',
        updatedAt: 'Copied from Personal',
      };
      targetChordFolders.push(newFolder);
      chordFolderIdMap.set(pf.id, newFolderId);
      report.createdFolders++;
    }
  }

  const lyricFolderIdMap = new Map<string, string>();
  for (const plf of personalLyricFolders) {
    if (BULK_FOLDER_IDS.has(plf.id)) continue;
    const existing = targetLyricFolders.find(
      (tf) => tf.name.toLowerCase().trim() === plf.name.toLowerCase().trim()
    );
    if (existing) {
      lyricFolderIdMap.set(plf.id, existing.id);
      report.reusedFolders++;
    } else {
      const newFolderId = `f-copied-ly-${plf.id.replace(/^f-p-/, '')}`;
      const newFolder: LibraryFolder = {
        ...plf,
        id: newFolderId,
        mode: 'lyrics',
        updatedAt: 'Copied from Personal',
      };
      targetLyricFolders.push(newFolder);
      lyricFolderIdMap.set(plf.id, newFolderId);
      report.createdFolders++;
    }
  }

  const chartIdMap = new Map<string, string>();
  for (const pc of personalChordSongs) {
    if (BULK_CHART_IDS.has(pc.id)) continue;
    const rawFolderId = pc.folder_id || (pc as any).folderId || null;
    const mappedFolderId = rawFolderId ? chordFolderIdMap.get(rawFolderId) || rawFolderId : null;
    const newChartId = `s-copied-${pc.id.replace(/^s-p-/, '')}`;

    const alreadyCopied = targetChordSongs.find(
      (tc) => tc.id === newChartId || tc.title.toLowerCase().trim() === `${pc.title.toLowerCase().trim()} (personal)`
    );
    if (alreadyCopied) {
      report.skippedItems++;
      chartIdMap.set(pc.id, alreadyCopied.id);
      continue;
    }

    const existing = targetChordSongs.find(
      (tc) => tc.title.toLowerCase().trim() === pc.title.toLowerCase().trim()
    );
    if (existing) {
      const pcNormalized = JSON.stringify(pc.content || {}) + (pc.key || '') + (pc.bpm || '');
      const existingNormalized = JSON.stringify(existing.content || {}) + (existing.key || '') + (existing.bpm || '');
      if (pcNormalized === existingNormalized) {
        report.skippedItems++;
        chartIdMap.set(pc.id, existing.id);
      } else {
        const newChart: LibrarySong = {
          ...pc,
          id: newChartId,
          title: `${pc.title} (Personal)`,
          folder_id: mappedFolderId,
          mode: 'chords',
          updatedAt: 'Copied from Personal',
        };
        targetChordSongs.push(newChart);
        chartIdMap.set(pc.id, newChartId);
        report.copiedCharts++;
        report.preservedVersions++;
      }
    } else {
      const newChart: LibrarySong = {
        ...pc,
        id: newChartId,
        folder_id: mappedFolderId,
        mode: 'chords',
        updatedAt: 'Copied from Personal',
      };
      targetChordSongs.push(newChart);
      chartIdMap.set(pc.id, newChartId);
      report.copiedCharts++;
    }
  }

  for (const ps of personalLyricSheets) {
    if (BULK_CHART_IDS.has(ps.id)) continue;
    const rawFolderId = ps.folder_id || (ps as any).folderId || null;
    const mappedFolderId = rawFolderId ? lyricFolderIdMap.get(rawFolderId) || rawFolderId : null;
    const newSheetId = `s-copied-ly-${ps.id.replace(/^s-p-/, '')}`;

    const alreadyCopied = targetLyricSheets.find(
      (ts) => ts.id === newSheetId || ts.title.toLowerCase().trim() === `${ps.title.toLowerCase().trim()} (personal)`
    );
    if (alreadyCopied) {
      report.skippedItems++;
      continue;
    }

    const existing = targetLyricSheets.find(
      (ts) => ts.title.toLowerCase().trim() === ps.title.toLowerCase().trim()
    );
    if (existing) {
      const psLyrics = (ps.lyrics || '').trim();
      const existingLyrics = (existing.lyrics || '').trim();
      if (psLyrics === existingLyrics) {
        report.skippedItems++;
      } else {
        let reconnectedChartId = ps.chart_id || (ps as any).chartId || (ps as any).linkedChordChartId;
        if (reconnectedChartId && chartIdMap.has(reconnectedChartId)) {
          reconnectedChartId = chartIdMap.get(reconnectedChartId);
          report.reconnectedLinks++;
        }
        const newSheet: LibrarySong = {
          ...ps,
          id: newSheetId,
          title: `${ps.title} (Personal)`,
          folder_id: mappedFolderId,
          mode: 'lyrics',
          chart_id: reconnectedChartId,
          updatedAt: 'Copied from Personal',
        };
        targetLyricSheets.push(newSheet);
        report.copiedSheets++;
        report.preservedVersions++;
      }
    } else {
      let reconnectedChartId = ps.chart_id || (ps as any).chartId || (ps as any).linkedChordChartId;
      if (reconnectedChartId && chartIdMap.has(reconnectedChartId)) {
        reconnectedChartId = chartIdMap.get(reconnectedChartId);
        report.reconnectedLinks++;
      }
      const newSheet: LibrarySong = {
        ...ps,
        id: newSheetId,
        folder_id: mappedFolderId,
        mode: 'lyrics',
        chart_id: reconnectedChartId,
        updatedAt: 'Copied from Personal',
      };
      targetLyricSheets.push(newSheet);
      report.copiedSheets++;
    }
  }

  saveWorkspaceFolders(account, targetWorkspaceId, targetChordFolders, 'chords');
  saveWorkspaceSongs(account, targetWorkspaceId, targetChordSongs, 'chords');
  saveWorkspaceFolders(account, targetWorkspaceId, targetLyricFolders, 'lyrics');
  saveWorkspaceSongs(account, targetWorkspaceId, targetLyricSheets, 'lyrics');

  try {
    localStorage.setItem(flagKey, JSON.stringify(report));
  } catch {}

  return report;
}

const LEGACY_SONGS_KEY = 'chordly_library_songs';
const LEGACY_FOLDERS_KEY = 'chordly_library_folders';
const LEGACY_SETLISTS_KEY = 'chordly_library_setlists';
const LEGACY_OWNER_KEY = 'chordly_legacy_owner_id';

function isRecordOwnedByUser(item: unknown, userId: string): boolean {
  if (!item || typeof item !== 'object') return false;
  const rec = item as Record<string, unknown>;
  return rec.ownerId === userId || rec.owner_id === userId || rec.userId === userId || rec.created_by === userId;
}

export function inspectLegacyOwnerlessData(): {
  songsCount: number;
  foldersCount: number;
  setlistsCount: number;
  hasAmbiguousData: boolean;
} {
  if (typeof window === 'undefined') {
    return { songsCount: 0, foldersCount: 0, setlistsCount: 0, hasAmbiguousData: false };
  }
  const countItems = (key: string) => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return 0;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  };
  const songsCount = countItems(LEGACY_SONGS_KEY);
  const foldersCount = countItems(LEGACY_FOLDERS_KEY);
  const setlistsCount = countItems(LEGACY_SETLISTS_KEY);
  return {
    songsCount,
    foldersCount,
    setlistsCount,
    hasAmbiguousData: songsCount + foldersCount + setlistsCount > 0,
  };
}

export function discardLegacyOwnerlessData(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LEGACY_SONGS_KEY);
    localStorage.removeItem(LEGACY_FOLDERS_KEY);
    localStorage.removeItem(LEGACY_SETLISTS_KEY);
    localStorage.removeItem(LEGACY_OWNER_KEY);
  } catch {}
}

/**
 * Migration helper: Imports ONLY legacy global storage records with verifiable ownership
 * for `account.userId`. Ownerless/ambiguous records are NEVER imported automatically and
 * require explicit user confirmation (`allowAmbiguousImport: true`).
 */
export function migrateLegacyStorageIfNeeded(
  account: Account | null,
  personalWorkspaceId: string,
  options?: { allowAmbiguousImport?: boolean }
): { importedCount: number; skippedAmbiguousCount: number } {
  if (typeof window === 'undefined' || !account?.userId || !personalWorkspaceId) {
    return { importedCount: 0, skippedAmbiguousCount: 0 };
  }
  const userId = account.userId;
  const allowAmbiguous = Boolean(options?.allowAmbiguousImport);
  let importedCount = 0;
  let skippedAmbiguousCount = 0;

  try {
    const legacyOwner = localStorage.getItem(LEGACY_OWNER_KEY);
    const keyPairs: Array<[string, 'songs' | 'folders' | 'setlists']> = [
      [LEGACY_SONGS_KEY, 'songs'],
      [LEGACY_FOLDERS_KEY, 'folders'],
      [LEGACY_SETLISTS_KEY, 'setlists'],
    ];

    for (const [legacyKey, entity] of keyPairs) {
      const raw = localStorage.getItem(legacyKey);
      if (!raw) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!Array.isArray(parsed)) continue;

      const verified = parsed.filter(
        (item) => legacyOwner === userId || isRecordOwnedByUser(item, userId)
      );
      const ambiguous = parsed.filter(
        (item) => !(legacyOwner === userId || isRecordOwnedByUser(item, userId))
      );

      const toImport = allowAmbiguous ? [...verified, ...ambiguous] : verified;
      skippedAmbiguousCount += allowAmbiguous ? 0 : ambiguous.length;

      if (toImport.length > 0) {
        const scopedKey = getWorkspaceStorageKey(account, personalWorkspaceId, entity);
        if (!localStorage.getItem(scopedKey)) {
          localStorage.setItem(scopedKey, JSON.stringify(toImport));
        }
        importedCount += toImport.length;
      }

      if (allowAmbiguous || ambiguous.length === 0) {
        localStorage.removeItem(legacyKey);
      } else if (verified.length > 0) {
        localStorage.setItem(legacyKey, JSON.stringify(ambiguous));
      }
    }

    if (allowAmbiguous) {
      localStorage.removeItem(LEGACY_OWNER_KEY);
    }
  } catch {}

  return { importedCount, skippedAmbiguousCount };
}

export interface SyncTombstone {
  id: string;
  deleted_at: string;
  revision?: number;
}

export type SyncableRecord = {
  id: string;
  revision?: number;
  deleted_at?: string | null;
  _pendingSync?: boolean;
};

/**
 * Non-destructive merge for synced entities:
 * 1. Applies server tombstones (`deleted_at` or `tombstones`) so deleted items never reappear from stale cache.
 * 2. Keeps whichever version has the higher `revision` (server wins on equal revision).
 * 3. Preserves offline-created items (`_pendingSync: true`) until the server confirms them.
 */
export function mergeSyncedItems<T extends SyncableRecord>(
  localItems: T[],
  serverItems: T[],
  tombstones: SyncTombstone[] = []
): T[] {
  const tombstoneMap = new Map<string, SyncTombstone>();
  for (const t of tombstones) {
    if (t?.id) tombstoneMap.set(t.id, t);
  }
  for (const s of serverItems) {
    if (s?.id && s.deleted_at) {
      tombstoneMap.set(s.id, { id: s.id, deleted_at: s.deleted_at, revision: s.revision });
    }
  }

  const merged = new Map<string, T>();

  // 1. Seed with active server items
  for (const s of serverItems) {
    if (!s?.id || s.deleted_at || tombstoneMap.has(s.id)) continue;
    merged.set(s.id, { ...s, _pendingSync: false });
  }

  // 2. Merge local items
  for (const l of localItems) {
    if (!l?.id) continue;
    const tomb = tombstoneMap.get(l.id);
    if (tomb) {
      // Tombstone removes deleted items unless local has a strictly newer revision than the tombstone
      const localRev = l.revision ?? 1;
      const tombRev = tomb.revision ?? 1;
      if (!l._pendingSync || localRev <= tombRev) {
        merged.delete(l.id);
        continue;
      }
    }
    if (l.deleted_at) {
      merged.delete(l.id);
      continue;
    }

    const existingServer = merged.get(l.id);
    if (!existingServer) {
      // Offline-created item not yet in server list: keep until server confirms it
      if (l._pendingSync) {
        merged.set(l.id, l);
      }
      continue;
    }

    const localRev = l.revision ?? 1;
    const serverRev = existingServer.revision ?? 1;
    if (localRev > serverRev) {
      merged.set(l.id, l);
    }
  }

  return Array.from(merged.values());
}

export function mergeSyncedSongs(
  localSongs: Array<LibrarySong & { revision?: number; deleted_at?: string | null; _pendingSync?: boolean }>,
  serverSongs: Array<LibrarySong & { revision?: number; deleted_at?: string | null }>,
  tombstones: SyncTombstone[] = []
): LibrarySong[] {
  return mergeSyncedItems(localSongs, serverSongs, tombstones);
}

export function mergeSyncedFolders(
  localFolders: Array<LibraryFolder & { revision?: number; deleted_at?: string | null; _pendingSync?: boolean }>,
  serverFolders: Array<LibraryFolder & { revision?: number; deleted_at?: string | null }>,
  tombstones: SyncTombstone[] = []
): LibraryFolder[] {
  return mergeSyncedItems(localFolders, serverFolders, tombstones);
}

/**
 * Hydrates user-scoped IndexedDB entries into the synchronous memory mirror
 * and performs a one-time migration of any existing user-scoped localStorage
 * songs/setlists keys into IndexedDB.
 */
export async function hydrateAndMigrateUserCache(userId: string): Promise<void> {
  if (typeof window === 'undefined' || !userId) return;
  const userPrefix = `chordly_ws_usr_${userId}_`;
  await idbHydrateByPrefix(userPrefix);

  if (!hasIndexedDb()) return;
  try {
    const keysToMigrate: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(userPrefix) && (k.endsWith('_songs') || k.endsWith('_setlists'))) {
        keysToMigrate.push(k);
      }
    }
    for (const key of keysToMigrate) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        const res = await idbSet(key, parsed);
        if (res.ok) {
          localStorage.removeItem(key);
        }
      } catch {}
    }
  } catch {}
}

export function getUserBookmarksKey(account: Account | null): string {
  const accountPrefix = account?.userId ? `usr_${account.userId}` : 'anon';
  return `chordly_ws_${accountPrefix}_bookmarks`;
}

export function loadUserBookmarks(account: Account | null): SongBookmark[] {
  if (typeof window === 'undefined' || !account?.userId) return [];
  const key = getUserBookmarksKey(account);
  const cached = readScopedLargePayload<SongBookmark[]>(key);
  if (Array.isArray(cached)) {
    return cached.filter((b) => b.userId === account.userId);
  }
  return [];
}

export function saveUserBookmarks(account: Account | null, bookmarks: SongBookmark[]): void {
  if (typeof window === 'undefined' || !account?.userId) return;
  const key = getUserBookmarksKey(account);
  const scoped = bookmarks.filter((b) => b.userId === account.userId);
  writeScopedLargePayload(key, scoped);
}

export function getUserFavoritesKey(account: Account | null): string {
  const accountPrefix = account?.userId ? `usr_${account.userId}` : 'anon';
  return `chordly_ws_${accountPrefix}_favorites`;
}

export function loadUserFavorites(account: Account | null): SongFavorite[] {
  if (typeof window === 'undefined' || !account?.userId) return [];
  const key = getUserFavoritesKey(account);
  const cached = readScopedLargePayload<SongFavorite[]>(key);
  if (Array.isArray(cached)) {
    return cached.filter((f) => f.userId === account.userId);
  }
  return [];
}

export function saveUserFavorites(account: Account | null, favorites: SongFavorite[]): void {
  if (typeof window === 'undefined' || !account?.userId) return;
  const key = getUserFavoritesKey(account);
  const scoped = favorites.filter((f) => f.userId === account.userId);
  writeScopedLargePayload(key, scoped);
}

/**
 * Clears all cached data for a specific user (memory mirror, IndexedDB, and localStorage) on logout.
 */
export async function clearUserCaches(userId?: string | null): Promise<void> {
  if (typeof window === 'undefined') return;
  const prefix = userId ? `chordly_ws_usr_${userId}_` : 'chordly_ws_anon_';
  clearMirrorByPrefix(prefix);
  await idbDeleteByPrefix(prefix);
  clearAllDraftsForAccount(userId);

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith(prefix) ||
        k.startsWith('chordly_live_draft_') ||
        (userId && k === `chordly_last_workspace_usr_${userId}`) ||
        (userId && k === `chordly_user_workspaces_${userId}`)
      ) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {}
}
