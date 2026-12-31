import crypto from 'node:crypto';
import { adminClient } from '../lib/supabase/admin';
import { deleteLiveSessionsForWorkspace } from './live-store';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeLinkedChartIds(
  chartId?: string | null,
  chartIds?: Array<string | null | undefined> | null
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (value?: string | null) => {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  if (Array.isArray(chartIds)) {
    for (const id of chartIds) push(id);
  }
  if (chartIds === undefined || (Array.isArray(chartIds) && chartIds.length === 0)) {
    push(chartId);
  }
  return out;
}

export interface StoredChart {
  id: string;
  folder_id: string | null;
  title: string;
  key?: string;
  bpm?: string;
  timeSignature?: string;
  revision: number;
  mode?: 'chords' | 'lyrics';
  content?: any;
  lyrics?: string;
  chart_id?: string | null;
  chart_ids?: string[];
  updatedAt: string;
  updatedTimestamp: number;
  created_by?: string;
  trashed_at?: string | null;
  trashed_by_name?: string | null;
  deleted_at?: string | null;
}

export interface StoredFolder {
  id: string;
  name: string;
  parent_id?: string | null;
  themeId?: string;
  manualOrder?: number;
  revision?: number;
  updatedAt: string;
  updatedTimestamp: number;
  mode?: 'chords' | 'lyrics';
  created_by?: string;
  deleted_at?: string | null;
}

export class RevisionConflictError extends Error {
  constructor(readonly current: StoredChart | StoredFolder) {
    super('Revision conflict');
  }
}

export class DuplicateFolderNameError extends Error {
  constructor(readonly folderName: string) {
    super(`A folder named "${folderName}" already exists.`);
  }
}

export class ForeignResourceConflictError extends Error {
  constructor(
    readonly resourceType: 'folder' | 'chart',
    readonly resourceId: string
  ) {
    super(`Cross-workspace ${resourceType} ID is not permitted`);
  }
}

export class AreaBoundaryError extends Error {
  constructor(message = 'Cross-area mutation or mode change is not permitted') {
    super(message);
  }
}

export function findForeignResourceWorkspace(
  workspaceId: string,
  resourceType: 'folder' | 'chart',
  resourceId: string
): string | null {
  if (!resourceId) return null;
  for (const [otherWsId, data] of memoryStore.entries()) {
    if (otherWsId === workspaceId) continue;
    const exists =
      resourceType === 'folder'
        ? data.folders.some((f) => f.id === resourceId)
        : data.charts.some((c) => c.id === resourceId);
    if (exists) return otherWsId;
  }
  return null;
}

export async function verifyNoForeignDbResource(
  workspaceId: string,
  resourceType: 'folder' | 'chart',
  resourceId: string
): Promise<void> {
  if (!resourceId) return;
  if (findForeignResourceWorkspace(workspaceId, resourceType, resourceId)) {
    throw new ForeignResourceConflictError(resourceType, resourceId);
  }
  const db = adminClient();
  if (!db || !UUID_REGEX.test(resourceId)) return;
  const tables =
    resourceType === 'folder' ? (['folders', 'lyric_folders'] as const) : (['charts', 'lyric_sheets'] as const);
  for (const table of tables) {
    try {
      const { data } = await db
        .from(table)
        .select('id, workspace_id')
        .eq('id', resourceId)
        .neq('workspace_id', workspaceId)
        .maybeSingle();
      if (data?.id) {
        throw new ForeignResourceConflictError(resourceType, resourceId);
      }
    } catch (err) {
      if (err instanceof ForeignResourceConflictError) throw err;
    }
  }
}

export interface WorkspaceData {
  workspaceId: string;
  revision: number;
  lastModified: number;
  folders: StoredFolder[];
  charts: StoredChart[];
}

export interface UserPreferences {
  displayName?: string;
  musicProfile?: import('../features/shared/types').MusicProfile;
  preferredInstrument: 'piano' | 'guitar';
  capoBySong: Record<string, number>;
  capoDisplayMode?: 'shapes_only' | 'shapes_and_concert';
  defaultChartZoom?: 'compact' | 'standard' | 'large';
  showRecoveryPrompt?: boolean;
  keepScreenAwake?: boolean;
  focusReminder?: boolean;
}

export interface StoredBookmark {
  id: string;
  userId: string;
  workspaceId: string;
  chartId: string;
  sectionId: string | null;
  barId: string | null;
  title: string | null;
  note: string | null;
  targetLabel: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredFavorite {
  id: string;
  userId: string;
  workspaceId: string;
  itemId: string;
  songId: string;
  version: 'chords' | 'lyrics';
  titleSnapshot: string | null;
  createdAt: string;
  updatedAt: string;
}

// In-memory store backed by globalThis so Next.js dev server module reloads/splits share state
const globalStore = globalThis as typeof globalThis & {
  __chordlyWorkspaceStore?: {
    memoryStore: Map<string, WorkspaceData>;
    invitationsCache: StoredInvitation[] | null;
    requestsCache: StoredMembershipRequest[] | null;
    workspacesCache: StoredWorkspace[] | null;
    membersCache: StoredWorkspaceMember[] | null;
    userPreferences?: Map<string, UserPreferences>;
    bookmarks?: Map<string, StoredBookmark[]>;
    favorites?: Map<string, StoredFavorite[]>;
  };
};
if (!globalStore.__chordlyWorkspaceStore) {
  globalStore.__chordlyWorkspaceStore = {
    memoryStore: new Map<string, WorkspaceData>(),
    invitationsCache: null,
    requestsCache: null,
    workspacesCache: null,
    membersCache: null,
    userPreferences: new Map<string, UserPreferences>(),
    bookmarks: new Map<string, StoredBookmark[]>(),
    favorites: new Map<string, StoredFavorite[]>(),
  };
}
if (!globalStore.__chordlyWorkspaceStore.userPreferences) {
  globalStore.__chordlyWorkspaceStore.userPreferences = new Map<string, UserPreferences>();
}
if (!globalStore.__chordlyWorkspaceStore.bookmarks) {
  globalStore.__chordlyWorkspaceStore.bookmarks = new Map<string, StoredBookmark[]>();
}
if (!globalStore.__chordlyWorkspaceStore.favorites) {
  globalStore.__chordlyWorkspaceStore.favorites = new Map<string, StoredFavorite[]>();
}

export function getServerUserPreferences(userId: string): UserPreferences {
  const store = globalStore.__chordlyWorkspaceStore!.userPreferences!;
  return store.get(userId) ?? { preferredInstrument: 'piano', capoBySong: {} };
}

export function updateServerUserPreferences(
  userId: string,
  patch: {
    displayName?: string;
    musicProfile?: UserPreferences['musicProfile'];
    preferredInstrument?: 'piano' | 'guitar';
    capo?: { songId: string; fret: number };
    capoDisplayMode?: 'shapes_only' | 'shapes_and_concert';
    defaultChartZoom?: 'compact' | 'standard' | 'large';
    showRecoveryPrompt?: boolean;
    keepScreenAwake?: boolean;
    focusReminder?: boolean;
  }
): UserPreferences {
  const store = globalStore.__chordlyWorkspaceStore!.userPreferences!;
  const current = getServerUserPreferences(userId);
  const next: UserPreferences = {
    ...current,
    displayName: patch.displayName !== undefined ? patch.displayName : current.displayName,
    musicProfile: patch.musicProfile ?? current.musicProfile,
    preferredInstrument: patch.preferredInstrument ?? current.preferredInstrument,
    capoBySong: patch.capo
      ? { ...current.capoBySong, [patch.capo.songId]: patch.capo.fret }
      : { ...current.capoBySong },
    capoDisplayMode: patch.capoDisplayMode ?? current.capoDisplayMode,
    defaultChartZoom: patch.defaultChartZoom ?? current.defaultChartZoom,
    showRecoveryPrompt: patch.showRecoveryPrompt ?? current.showRecoveryPrompt,
    keepScreenAwake: patch.keepScreenAwake ?? current.keepScreenAwake,
    focusReminder: patch.focusReminder ?? current.focusReminder,
  };
  store.set(userId, next);
  return next;
}
const memoryStore = globalStore.__chordlyWorkspaceStore.memoryStore;
const pendingWrites = new Set<Promise<void>>();

function trackWrite(promise: Promise<void>): void {
  pendingWrites.add(promise);
  void promise.finally(() => {
    pendingWrites.delete(promise);
  });
}

/**
 * Awaits all in-flight Postgres writes triggered by workspace-store mutations.
 */
export async function flushWorkspaceStoreWrites(): Promise<void> {
  if (pendingWrites.size === 0) return;
  await Promise.allSettled([...pendingWrites]);
}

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

function sha256Hex(code: string): string {
  return crypto.createHash('sha256').update(code.trim().toLowerCase()).digest('hex');
}

export function getInitialWorkspaceData(workspaceId: string): WorkspaceData {
  return {
    workspaceId,
    revision: 1,
    lastModified: Date.now(),
    folders: [],
    charts: [],
  };
}

// ─── Postgres Write-Through & Hydration Helpers ──────────────────────────────

function persistFolderToDb(workspaceId: string, folder: StoredFolder): void {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(workspaceId) || !UUID_REGEX.test(folder.id)) return;
  const table = folder.mode === 'lyrics' ? 'lyric_folders' : 'folders';
  const parentId = folder.parent_id && UUID_REGEX.test(folder.parent_id) ? folder.parent_id : null;
  const themeId = folder.themeId || 'worship';
  trackWrite(
    (async () => {
      const updatePayload: Record<string, unknown> = {
        parent_id: parentId,
        name: folder.name,
        deleted_at: null,
        theme_id: themeId,
      };
      let { data: updated, error: updateError } = await db
        .from(table)
        .update(updatePayload)
        .eq('id', folder.id)
        .eq('workspace_id', workspaceId)
        .select('id')
        .maybeSingle();

      if (updateError && updateError.message?.includes('theme_id')) {
        ({ data: updated, error: updateError } = await db
          .from(table)
          .update({
            parent_id: parentId,
            name: folder.name,
            deleted_at: null,
          })
          .eq('id', folder.id)
          .eq('workspace_id', workspaceId)
          .select('id')
          .maybeSingle());
      }

      if (updateError) {
        console.error(`[workspace-store] Failed to update ${table}:`, updateError.message);
        return;
      }
      if (!updated) {
        let { error: insertError } = await db.from(table).insert({
          id: folder.id,
          workspace_id: workspaceId,
          parent_id: parentId,
          name: folder.name,
          deleted_at: null,
          theme_id: themeId,
        });
        if (insertError && insertError.message?.includes('theme_id')) {
          ({ error: insertError } = await db.from(table).insert({
            id: folder.id,
            workspace_id: workspaceId,
            parent_id: parentId,
            name: folder.name,
            deleted_at: null,
          }));
        }
        if (insertError) {
          console.error(`[workspace-store] Failed to insert ${table}:`, insertError.message);
        }
      }
    })()
  );
}

function deleteFolderFromDb(workspaceId: string, folderId: string, area?: 'chords' | 'lyrics'): void {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(workspaceId) || !UUID_REGEX.test(folderId)) return;
  trackWrite(
    (async () => {
      const touchChords = !area || area === 'chords';
      const touchLyrics = !area || area === 'lyrics';
      const unlinkTasks: Promise<unknown>[] = [];
      if (touchChords) {
        unlinkTasks.push(
          Promise.resolve(db.from('folders').update({ parent_id: null }).eq('workspace_id', workspaceId).eq('parent_id', folderId)),
          Promise.resolve(db.from('charts').update({ folder_id: null }).eq('workspace_id', workspaceId).eq('folder_id', folderId))
        );
      }
      if (touchLyrics) {
        unlinkTasks.push(
          Promise.resolve(db.from('lyric_folders').update({ parent_id: null }).eq('workspace_id', workspaceId).eq('parent_id', folderId)),
          Promise.resolve(db.from('lyric_sheets').update({ folder_id: null }).eq('workspace_id', workspaceId).eq('folder_id', folderId))
        );
      }
      await Promise.all(unlinkTasks);

      if (touchChords) {
        const folderRes = await db.from('folders').delete().eq('workspace_id', workspaceId).eq('id', folderId);
        if (folderRes.error) {
          console.error('[workspace-store] Failed to delete folder:', folderRes.error.message);
        }
      }
      if (touchLyrics) {
        const lyricFolderRes = await db.from('lyric_folders').delete().eq('workspace_id', workspaceId).eq('id', folderId);
        if (lyricFolderRes.error) {
          console.error('[workspace-store] Failed to delete lyric_folder:', lyricFolderRes.error.message);
        }
      }
    })()
  );
}

function persistChartToDb(workspaceId: string, chart: StoredChart): void {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(workspaceId) || !UUID_REGEX.test(chart.id)) return;
  const folderId = chart.folder_id && UUID_REGEX.test(chart.folder_id) ? chart.folder_id : null;

  if (chart.mode === 'lyrics') {
    const linkedChartIds = normalizeLinkedChartIds(chart.chart_id, chart.chart_ids).filter((id) => UUID_REGEX.test(id));
    const linkedChartId = linkedChartIds[0] ?? null;
    const mutableFields = {
      folder_id: folderId,
      title: chart.title,
      lyrics: chart.lyrics ?? chart.content?.text ?? '',
      chart_id: linkedChartId,
      revision: chart.revision || 1,
      trashed_at: chart.trashed_at ?? null,
      deleted_at: null,
    };
    trackWrite(
      (async () => {
        let { data: updated, error: updateError } = await db
          .from('lyric_sheets')
          .update({ ...mutableFields, chart_ids: linkedChartIds })
          .eq('id', chart.id)
          .eq('workspace_id', workspaceId)
          .select('id')
          .maybeSingle();

        if (updateError && updateError.message?.includes('chart_ids')) {
          const retry = await db
            .from('lyric_sheets')
            .update(mutableFields)
            .eq('id', chart.id)
            .eq('workspace_id', workspaceId)
            .select('id')
            .maybeSingle();
          updated = retry.data;
          updateError = retry.error;
        }
        if (updateError) {
          console.error('[workspace-store] Failed to update lyric_sheets:', updateError.message);
          return;
        }
        if (!updated) {
          let { error: insertError } = await db.from('lyric_sheets').insert({
            id: chart.id,
            workspace_id: workspaceId,
            ...mutableFields,
            chart_ids: linkedChartIds,
          });
          if (insertError && insertError.message?.includes('chart_ids')) {
            const retryInsert = await db.from('lyric_sheets').insert({
              id: chart.id,
              workspace_id: workspaceId,
              ...mutableFields,
            });
            insertError = retryInsert.error;
          }
          if (insertError) {
            console.error('[workspace-store] Failed to insert lyric_sheets:', insertError.message);
          }
        }
      })()
    );
    return;
  }

  const content =
    chart.content && typeof chart.content === 'object'
      ? {
          schemaVersion: 1,
          sections: Array.isArray(chart.content.sections) ? chart.content.sections : [],
          ...chart.content,
        }
      : { schemaVersion: 1, sections: [] };

  const mutableChartFields = {
    folder_id: folderId,
    title: chart.title,
    content,
    revision: chart.revision || 1,
    trashed_at: chart.trashed_at ?? null,
    trashed_by_name: chart.trashed_by_name ?? null,
    deleted_at: null,
  };

  trackWrite(
    (async () => {
      const { data: updated, error: updateError } = await db
        .from('charts')
        .update(mutableChartFields)
        .eq('id', chart.id)
        .eq('workspace_id', workspaceId)
        .select('id')
        .maybeSingle();
      if (updateError) {
        console.error('[workspace-store] Failed to update charts:', updateError.message);
        return;
      }
      if (!updated) {
        const { error: insertError } = await db.from('charts').insert({
          id: chart.id,
          workspace_id: workspaceId,
          ...mutableChartFields,
        });
        if (insertError) {
          console.error('[workspace-store] Failed to insert charts:', insertError.message);
        }
      }
    })()
  );
}

function deleteChartFromDb(workspaceId: string, chartId: string, area?: 'chords' | 'lyrics'): void {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(workspaceId) || !UUID_REGEX.test(chartId)) return;
  trackWrite(
    (async () => {
      const touchChords = !area || area === 'chords';
      const touchLyrics = !area || area === 'lyrics';
      if (touchChords) {
        await db
          .from('lyric_sheets')
          .update({ chart_id: null })
          .eq('workspace_id', workspaceId)
          .eq('chart_id', chartId);
        const chartRes = await db.from('charts').delete().eq('workspace_id', workspaceId).eq('id', chartId);
        if (chartRes.error) {
          console.error('[workspace-store] Failed to delete chart:', chartRes.error.message);
        }
      }
      if (touchLyrics) {
        const lyricRes = await db.from('lyric_sheets').delete().eq('workspace_id', workspaceId).eq('id', chartId);
        if (lyricRes.error) {
          console.error('[workspace-store] Failed to delete lyric_sheet:', lyricRes.error.message);
        }
      }
    })()
  );
}

/**
 * Hydrates the in-memory cache for a UUID workspace from Supabase Postgres.
 * Safe no-op in tests or when Postgres is not configured.
 */
export async function hydrateWorkspaceFromDb(workspaceId: string): Promise<WorkspaceData> {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(workspaceId)) {
    return loadWorkspaceData(workspaceId);
  }

  const [foldersRes, chartsRes, lyricFoldersRes, lyricSheetsRes] = await Promise.all([
    db.from('folders').select('*').eq('workspace_id', workspaceId),
    db.from('charts').select('*').eq('workspace_id', workspaceId),
    db.from('lyric_folders').select('*').eq('workspace_id', workspaceId),
    db.from('lyric_sheets').select('*').eq('workspace_id', workspaceId),
  ]);

  const folders: StoredFolder[] = [
    ...((foldersRes.data || []) as any[]).map((f) => ({
      id: f.id,
      name: f.name,
      parent_id: f.parent_id ?? null,
      themeId: f.theme_id || 'worship',
      deleted_at: f.deleted_at ?? null,
      mode: 'chords' as const,
      updatedAt: f.updated_at || 'Recently',
      updatedTimestamp: f.updated_at ? new Date(f.updated_at).getTime() : Date.now(),
    })),
    ...((lyricFoldersRes.data || []) as any[]).map((f) => ({
      id: f.id,
      name: f.name,
      parent_id: f.parent_id ?? null,
      themeId: f.theme_id || 'worship',
      deleted_at: f.deleted_at ?? null,
      mode: 'lyrics' as const,
      updatedAt: f.updated_at || 'Recently',
      updatedTimestamp: f.updated_at ? new Date(f.updated_at).getTime() : Date.now(),
    })),
  ];

  const charts: StoredChart[] = [
    ...((chartsRes.data || []) as any[]).map((c) => ({
      id: c.id,
      folder_id: c.folder_id ?? null,
      title: c.title,
      key: c.content?.key,
      bpm: c.content?.bpm,
      timeSignature: c.content?.timeSignature,
      revision: Number(c.revision || 1),
      mode: 'chords' as const,
      content: c.content,
      updatedAt: c.updated_at || 'Recently',
      updatedTimestamp: c.updated_at ? new Date(c.updated_at).getTime() : Date.now(),
      trashed_at: c.trashed_at ?? null,
      deleted_at: c.deleted_at ?? null,
      trashed_by_name: c.trashed_by_name ?? null,
    })),
    ...((lyricSheetsRes.data || []) as any[]).map((s) => {
      const chartIds = normalizeLinkedChartIds(s.chart_id, s.chart_ids);
      return {
        id: s.id,
        folder_id: s.folder_id ?? null,
        title: s.title,
        revision: Number(s.revision || 1),
        mode: 'lyrics' as const,
        lyrics: s.lyrics ?? '',
        chart_id: chartIds[0] ?? null,
        chart_ids: chartIds,
        updatedAt: s.updated_at || 'Recently',
        updatedTimestamp: s.updated_at ? new Date(s.updated_at).getTime() : Date.now(),
        trashed_at: s.trashed_at ?? null,
        deleted_at: s.deleted_at ?? null,
      };
    }),
  ];

  const data: WorkspaceData = {
    workspaceId,
    revision: 1,
    lastModified: Date.now(),
    folders,
    charts,
  };
  memoryStore.set(workspaceId, data);
  return data;
}

export async function hydrateWorkspaceFromDbIfNeeded(workspaceId: string): Promise<WorkspaceData> {
  if (memoryStore.has(workspaceId)) {
    return memoryStore.get(workspaceId)!;
  }
  return hydrateWorkspaceFromDb(workspaceId);
}

/**
 * Fetches the latest revision of a single chart (or lyric sheet) directly from
 * Supabase Postgres and merges it into this instance's memoryStore so cross-device
 * refreshes and PATCH revision checks never read stale serverless instance caches.
 */
export async function refreshChartFromDb(
  workspaceId: string,
  chartId: string
): Promise<StoredChart | null> {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(workspaceId) || !UUID_REGEX.test(chartId)) {
    const data = loadWorkspaceData(workspaceId);
    return data.charts.find((c) => c.id === chartId && !c.deleted_at) ?? null;
  }

  await flushWorkspaceStoreWrites();

  const [chartRes, lyricRes] = await Promise.all([
    db.from('charts').select('*').eq('workspace_id', workspaceId).eq('id', chartId).maybeSingle(),
    db.from('lyric_sheets').select('*').eq('workspace_id', workspaceId).eq('id', chartId).maybeSingle(),
  ]);

  if (chartRes.error && lyricRes.error) {
    const data = loadWorkspaceData(workspaceId);
    return data.charts.find((c) => c.id === chartId && !c.deleted_at) ?? null;
  }

  let mapped: StoredChart | null = null;
  if (chartRes.data) {
    const c = chartRes.data as any;
    if (!c.deleted_at) {
      mapped = {
        id: c.id,
        folder_id: c.folder_id ?? null,
        title: c.title,
        key: c.content?.key,
        bpm: c.content?.bpm,
        timeSignature: c.content?.timeSignature,
        revision: Number(c.revision || 1),
        mode: 'chords' as const,
        content: c.content,
        updatedAt: c.updated_at || 'Recently',
        updatedTimestamp: c.updated_at ? new Date(c.updated_at).getTime() : Date.now(),
        trashed_at: c.trashed_at ?? null,
        deleted_at: c.deleted_at ?? null,
        trashed_by_name: c.trashed_by_name ?? null,
      };
    }
  } else if (lyricRes.data) {
    const s = lyricRes.data as any;
    if (!s.deleted_at) {
      const chartIds = normalizeLinkedChartIds(s.chart_id, s.chart_ids);
      mapped = {
        id: s.id,
        folder_id: s.folder_id ?? null,
        title: s.title,
        revision: Number(s.revision || 1),
        mode: 'lyrics' as const,
        lyrics: s.lyrics ?? '',
        chart_id: chartIds[0] ?? null,
        chart_ids: chartIds,
        updatedAt: s.updated_at || 'Recently',
        updatedTimestamp: s.updated_at ? new Date(s.updated_at).getTime() : Date.now(),
        trashed_at: s.trashed_at ?? null,
        deleted_at: s.deleted_at ?? null,
      };
    }
  }

  const wsData = loadWorkspaceData(workspaceId);
  const idx = wsData.charts.findIndex((c) => c.id === chartId);
  if (mapped) {
    if (idx >= 0) {
      wsData.charts[idx] = mapped;
    } else {
      wsData.charts.push(mapped);
    }
    wsData.lastModified = Date.now();
  } else if (!chartRes.error && !lyricRes.error && idx >= 0) {
    // Only remove from cache when Postgres definitively has no non-deleted row
    wsData.charts.splice(idx, 1);
    wsData.lastModified = Date.now();
  }

  return mapped;
}

// ─── Workspace Data Operations ───────────────────────────────────────────────

export function loadWorkspaceData(workspaceId: string): WorkspaceData {
  if (memoryStore.has(workspaceId)) {
    return memoryStore.get(workspaceId)!;
  }

  const initial = getInitialWorkspaceData(workspaceId);
  memoryStore.set(workspaceId, initial);
  return initial;
}

export function saveWorkspaceData(data: WorkspaceData): void {
  data.lastModified = Date.now();
  memoryStore.set(data.workspaceId, data);
  for (const folder of data.folders) {
    persistFolderToDb(data.workspaceId, folder);
  }
  for (const chart of data.charts) {
    persistChartToDb(data.workspaceId, chart);
  }
}

/**
 * Returns library response matching the client endpoint expectation:
 * { folders: [...], charts: [...], sheets: [...] }
 */
export function getWorkspaceLibrary(workspaceId: string, mode: 'chords' | 'lyrics' = 'chords') {
  const data = loadWorkspaceData(workspaceId);

  const isModeMatch = (itemMode?: 'chords' | 'lyrics') => (itemMode === 'lyrics') === (mode === 'lyrics');
  const folders = data.folders.filter((f) => !f.deleted_at && isModeMatch(f.mode));
  const deletedFolders = data.folders
    .filter((f) => Boolean(f.deleted_at) && isModeMatch(f.mode))
    .map((f) => ({ id: f.id, deleted_at: f.deleted_at!, revision: f.revision ?? 1 }));
  const activeCharts = data.charts.filter((c) => !c.trashed_at && !c.deleted_at);
  const deletedCharts = data.charts
    .filter((c) => Boolean(c.deleted_at) && isModeMatch(c.mode))
    .map((c) => ({ id: c.id, deleted_at: c.deleted_at!, revision: c.revision ?? 1 }));

  if (mode === 'chords') {
    const charts = activeCharts.filter((c) => c.mode !== 'lyrics');
    return {
      folders: folders.map((f) => ({
        id: f.id,
        name: f.name,
        parent_id: f.parent_id || null,
        themeId: f.themeId || 'worship',
        mode: f.mode || 'chords',
        manualOrder: f.manualOrder || 1,
        revision: f.revision ?? 1,
        updatedAt: f.updatedAt || 'Recently',
      })),
      charts: charts.map((c) => ({
        id: c.id,
        folder_id: c.folder_id,
        title: c.title,
        revision: c.revision,
        key: c.key || c.content?.key || 'G',
        musical_key: c.key || c.content?.key || 'G',
        content: c.content,
        bpm: c.bpm || c.content?.bpm || '120',
        updatedAt: c.updatedAt,
      })),
      deletedFolders,
      deletedCharts,
      revision: data.revision,
      lastModified: data.lastModified,
      editable: true,
      singer: false,
      canPurge: true,
    };
  } else {
    const sheets = activeCharts.filter((c) => c.mode === 'lyrics');
    const chordTitleMap = new Map(
      activeCharts
        .filter((c) => c.mode !== 'lyrics')
        .map((c) => [c.id, c.title])
    );
    const resolveLinkedCharts = (chartIds: string[]) =>
      chartIds
        .map((cid) => {
          const t = chordTitleMap.get(cid);
          return t ? { id: cid, title: t } : null;
        })
        .filter((item): item is { id: string; title: string } => item !== null);
    return {
      folders: folders.map((f) => ({
        id: f.id,
        name: f.name,
        parent_id: f.parent_id || null,
        themeId: f.themeId || 'worship',
        mode: f.mode || 'chords',
        manualOrder: f.manualOrder || 1,
        revision: f.revision ?? 1,
        updatedAt: f.updatedAt || 'Recently',
      })),
      sheets: sheets.map((s) => {
        const chartIds = normalizeLinkedChartIds(s.chart_id, s.chart_ids);
        return {
          id: s.id,
          folder_id: s.folder_id,
          title: s.title,
          mode: 'lyrics' as const,
          revision: s.revision,
          lyrics: s.lyrics || s.content?.text || '',
          chart_id: chartIds[0] ?? null,
          chart_ids: chartIds,
          linked_charts: resolveLinkedCharts(chartIds),
        };
      }),
      charts: sheets.map((s) => {
        const chartIds = normalizeLinkedChartIds(s.chart_id, s.chart_ids);
        return {
          id: s.id,
          folder_id: s.folder_id,
          title: s.title,
          mode: 'lyrics' as const,
          revision: s.revision,
          musical_key: (s as any).key || (s as any).content?.key || 'G',
          bpm: (s as any).bpm || (s as any).content?.bpm || '120',
          lyrics: s.lyrics || s.content?.text || '',
          chart_id: chartIds[0] ?? null,
          chart_ids: chartIds,
          linked_charts: resolveLinkedCharts(chartIds),
          content: s.content || { schemaVersion: 1, text: s.lyrics || '' },
          updatedAt: s.updatedAt || 'Recently',
        };
      }),
      deletedFolders,
      deletedCharts,
      revision: data.revision,
      lastModified: data.lastModified,
      editable: true,
      singer: false,
      canPurge: true,
    };
  }
}

/**
 * Create or update a chart
 */
export function upsertWorkspaceChart(
  workspaceId: string,
  input: {
    id?: string;
    createNew?: boolean;
    title: string;
    folderId?: string | null;
    folder_id?: string | null;
    content?: any;
    key?: string | null;
    bpm?: string | null;
    revision?: number;
    expectedRevision?: number;
    mode?: 'chords' | 'lyrics';
    lyrics?: string | null;
    chart_id?: string | null;
    chart_ids?: string[] | null;
    trashed_at?: string | null;
    trashed_by_name?: string | null;
    created_by?: string | null;
  }
): StoredChart {
  if (input.id && findForeignResourceWorkspace(workspaceId, 'chart', input.id)) {
    throw new ForeignResourceConflictError('chart', input.id);
  }
  const data = loadWorkspaceData(workspaceId);
  const isUuidWorkspace = UUID_REGEX.test(workspaceId);
  const hasUsableId = Boolean(input.id && (!isUuidWorkspace || UUID_REGEX.test(input.id)));
  const idAlreadyExists = hasUsableId && data.charts.some((c) => c.id === input.id);
  const targetId = input.createNew
    ? (hasUsableId && !idAlreadyExists
        ? input.id!
        : (isUuidWorkspace ? crypto.randomUUID() : 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7)))
    : isUuidWorkspace
      ? (input.id && UUID_REGEX.test(input.id) ? input.id : crypto.randomUUID())
      : (input.id || 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));

  const hasExplicitLinks = input.chart_ids !== undefined || input.chart_id !== undefined;
  const resolvedInputChartIds = hasExplicitLinks
    ? normalizeLinkedChartIds(input.chart_id, input.chart_ids)
    : undefined;

  if (resolvedInputChartIds && resolvedInputChartIds.length > 0) {
    const claimed = new Set(resolvedInputChartIds);
    for (const c of data.charts) {
      if (c.id === targetId) continue;
      const existingIds = normalizeLinkedChartIds(c.chart_id, c.chart_ids);
      if (existingIds.some((id) => claimed.has(id))) {
        const remaining = existingIds.filter((id) => !claimed.has(id));
        c.chart_ids = remaining;
        c.chart_id = remaining[0] ?? null;
      }
    }
  }

  const existingIdx = data.charts.findIndex((c) => c.id === targetId || (input.id && c.id === input.id));
  const now = Date.now();
  const nowStr = new Date(now).toISOString();

  let savedChart: StoredChart;

  if (existingIdx >= 0) {
    const existing = data.charts[existingIdx];
    const existingMode = existing.mode === 'lyrics' ? 'lyrics' : 'chords';
    if (input.mode && input.mode !== existingMode) {
      throw new AreaBoundaryError('Cannot change chart area/mode');
    }
    if (
      input.expectedRevision !== undefined &&
      existing.revision !== input.expectedRevision &&
      (existing.revision || 1) + 1 !== input.expectedRevision
    ) {
      throw new RevisionConflictError(existing);
    }
    savedChart = {
      ...existing,
      title: input.title || existing.title,
      folder_id: input.folderId !== undefined ? input.folderId : (input.folder_id !== undefined ? input.folder_id : existing.folder_id),
      key: input.key || input.content?.key || existing.key || 'G',
      bpm: input.bpm || input.content?.bpm || existing.bpm || '120',
      timeSignature: input.content?.timeSignature || existing.timeSignature || '4/4',
      revision: (existing.revision || 1) + 1,
      mode: existingMode,
      content: input.content !== undefined ? input.content : existing.content,
      lyrics: input.lyrics !== undefined ? (input.lyrics ?? undefined) : existing.lyrics,
      chart_id: resolvedInputChartIds !== undefined ? (resolvedInputChartIds[0] ?? null) : existing.chart_id,
      chart_ids:
        resolvedInputChartIds !== undefined
          ? resolvedInputChartIds
          : normalizeLinkedChartIds(existing.chart_id, existing.chart_ids),
      updatedAt: nowStr,
      updatedTimestamp: now,
      trashed_at: input.trashed_at !== undefined ? input.trashed_at : (existing.trashed_at ?? null),
      trashed_by_name: input.trashed_by_name !== undefined ? input.trashed_by_name : (existing.trashed_by_name ?? null),
    };
    data.charts[existingIdx] = savedChart;
  } else {
    savedChart = {
      id: targetId,
      folder_id: input.folderId !== undefined ? input.folderId : (input.folder_id !== undefined ? input.folder_id : null),
      title: input.title || 'Untitled Song',
      key: input.key || input.content?.key || 'G',
      bpm: input.bpm || input.content?.bpm || '120',
      timeSignature: input.content?.timeSignature || '4/4',
      revision: input.revision || 1,
      mode: input.mode || 'chords',
      content: input.content || { schemaVersion: 1, key: 'G', text: '' },
      lyrics: input.lyrics ?? undefined,
      chart_id: resolvedInputChartIds !== undefined ? (resolvedInputChartIds[0] ?? null) : null,
      chart_ids: resolvedInputChartIds ?? [],
      updatedAt: nowStr,
      updatedTimestamp: now,
      created_by: input.created_by ?? undefined,
      trashed_at: input.trashed_at ?? null,
      trashed_by_name: input.trashed_by_name ?? null,
    };
    data.charts.unshift(savedChart);
  }

  data.revision += 1;
  data.lastModified = now;
  memoryStore.set(workspaceId, data);
  persistChartToDb(workspaceId, savedChart);
  return savedChart;
}

/**
 * Soft-delete a chart as a tombstone so stale caches cannot resurrect it.
 */
export function deleteWorkspaceChart(
  workspaceId: string,
  chartId: string,
  expectedArea?: 'chords' | 'lyrics'
): boolean {
  if (findForeignResourceWorkspace(workspaceId, 'chart', chartId)) {
    throw new ForeignResourceConflictError('chart', chartId);
  }
  const data = loadWorkspaceData(workspaceId);
  const existingAny = data.charts.find((c) => c.id === chartId);
  const storedArea: 'chords' | 'lyrics' | undefined = existingAny
    ? (existingAny.mode === 'lyrics' ? 'lyrics' : 'chords')
    : expectedArea;
  if (expectedArea && existingAny && storedArea !== expectedArea) {
    throw new AreaBoundaryError('Cannot delete chart from another area');
  }
  const existing = data.charts.find((c) => c.id === chartId && !c.deleted_at);
  deleteChartFromDb(workspaceId, chartId, storedArea);
  if (existing) {
    const now = Date.now();
    existing.deleted_at = new Date(now).toISOString();
    existing.revision = (existing.revision || 1) + 1;
    existing.updatedAt = existing.deleted_at;
    existing.updatedTimestamp = now;
    data.revision += 1;
    data.lastModified = now;
    memoryStore.set(workspaceId, data);
    return true;
  }
  return false;
}

/**
 * Create or update a folder
 */
export function upsertWorkspaceFolder(
  workspaceId: string,
  input: {
    id?: string;
    createNew?: boolean;
    name?: string;
    parentId?: string | null;
    parent_id?: string | null;
    themeId?: string;
    manualOrder?: number;
    revision?: number;
    expectedRevision?: number;
    mode?: 'chords' | 'lyrics';
    created_by?: string;
  }
): StoredFolder {
  if (input.id && findForeignResourceWorkspace(workspaceId, 'folder', input.id)) {
    throw new ForeignResourceConflictError('folder', input.id);
  }
  const data = loadWorkspaceData(workspaceId);
  const isUuidWorkspace = UUID_REGEX.test(workspaceId);
  const hasUsableId = Boolean(input.id && (!isUuidWorkspace || UUID_REGEX.test(input.id)));
  const idAlreadyExists = hasUsableId && data.folders.some((f) => f.id === input.id);
  const targetId = input.createNew
    ? (hasUsableId && !idAlreadyExists
        ? input.id!
        : (isUuidWorkspace ? crypto.randomUUID() : 'f-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7)))
    : isUuidWorkspace
      ? (input.id && UUID_REGEX.test(input.id) ? input.id : crypto.randomUUID())
      : (input.id || 'f-' + Date.now());
  const existingIdx = data.folders.findIndex((f) => f.id === targetId);
  const existing = existingIdx >= 0 ? data.folders[existingIdx] : undefined;
  const targetMode = input.mode || existing?.mode || 'chords';
  const candidateName = input.name !== undefined ? input.name.trim() : undefined;

  if (candidateName) {
    const normalized = candidateName.toLowerCase();
    const duplicate = data.folders.find(
      (f) =>
        !f.deleted_at &&
        f.id !== targetId &&
        (f.mode || 'chords') === targetMode &&
        f.name.trim().toLowerCase() === normalized
    );
    if (duplicate) {
      if (isUuidWorkspace && !UUID_REGEX.test(duplicate.id)) {
        data.folders = data.folders.filter((f) => f.id !== duplicate.id);
        for (const c of data.charts) {
          if (c.folder_id === duplicate.id) c.folder_id = targetId;
        }
      } else {
        throw new DuplicateFolderNameError(candidateName);
      }
    }
  }

  const now = Date.now();
  const nowStr = new Date(now).toISOString();
  let savedFolder: StoredFolder;

  if (existingIdx >= 0) {
    const existing = data.folders[existingIdx];
    const existingMode = existing.mode === 'lyrics' ? 'lyrics' : 'chords';
    if (input.mode && input.mode !== existingMode) {
      throw new AreaBoundaryError('Cannot change folder area/mode');
    }
    const currentRev = existing.revision ?? 1;
    if (
      input.expectedRevision !== undefined &&
      currentRev !== input.expectedRevision &&
      (currentRev + 1) !== input.expectedRevision
    ) {
      throw new RevisionConflictError(existing);
    }
    savedFolder = {
      ...existing,
      name: input.name || existing.name,
      parent_id: input.parentId !== undefined ? input.parentId : (input.parent_id !== undefined ? input.parent_id : existing.parent_id),
      themeId: input.themeId || existing.themeId,
      manualOrder: input.manualOrder !== undefined ? input.manualOrder : existing.manualOrder,
      revision: currentRev + 1,
      mode: existingMode,
      updatedAt: nowStr,
      updatedTimestamp: now,
    };
    data.folders[existingIdx] = savedFolder;
  } else {
    savedFolder = {
      id: targetId,
      name: input.name || 'New Folder',
      parent_id: input.parentId !== undefined ? input.parentId : (input.parent_id !== undefined ? input.parent_id : null),
      themeId: input.themeId || 'worship',
      manualOrder: data.folders.length + 1,
      revision: input.revision || 1,
      updatedAt: nowStr,
      updatedTimestamp: now,
      mode: input.mode || 'chords',
      created_by: input.created_by,
      deleted_at: null,
    };
    data.folders.push(savedFolder);
  }

  data.revision += 1;
  data.lastModified = now;
  memoryStore.set(workspaceId, data);
  persistFolderToDb(workspaceId, savedFolder);
  return savedFolder;
}

/**
 * Soft-delete a folder as a tombstone so stale caches cannot resurrect it.
 */
export function deleteWorkspaceFolder(
  workspaceId: string,
  folderId: string,
  expectedArea?: 'chords' | 'lyrics'
): boolean {
  if (findForeignResourceWorkspace(workspaceId, 'folder', folderId)) {
    throw new ForeignResourceConflictError('folder', folderId);
  }
  const data = loadWorkspaceData(workspaceId);
  const existingAny = data.folders.find((f) => f.id === folderId);
  const storedArea: 'chords' | 'lyrics' | undefined = existingAny
    ? (existingAny.mode === 'lyrics' ? 'lyrics' : 'chords')
    : expectedArea;
  if (expectedArea && existingAny && storedArea !== expectedArea) {
    throw new AreaBoundaryError('Cannot delete folder from another area');
  }
  const existing = data.folders.find((f) => f.id === folderId && !f.deleted_at);
  deleteFolderFromDb(workspaceId, folderId, storedArea);
  if (existing) {
    const now = Date.now();
    existing.deleted_at = new Date(now).toISOString();
    existing.revision = (existing.revision ?? 1) + 1;
    existing.updatedAt = existing.deleted_at;
    existing.updatedTimestamp = now;
    data.revision += 1;
    data.lastModified = now;
    memoryStore.set(workspaceId, data);
    return true;
  }
  return false;
}

/**
 * Bi-directional sync: merges incoming client folders & charts with server state,
 * respecting soft-delete tombstones and higher revisions.
 */
export function syncWorkspace(
  workspaceId: string,
  incoming: {
    folders?: any[];
    charts?: any[];
    clientRevision?: number;
  },
  permissions?: {
    canWriteChords: boolean;
    canWriteLyrics: boolean;
    canReadChords: boolean;
    canReadLyrics: boolean;
  }
): WorkspaceData {
  const canWriteChords = permissions?.canWriteChords ?? true;
  const canWriteLyrics = permissions?.canWriteLyrics ?? true;
  const canReadChords = permissions?.canReadChords ?? true;
  const canReadLyrics = permissions?.canReadLyrics ?? true;

  const server = loadWorkspaceData(workspaceId);

  if (Array.isArray(incoming.folders)) {
    for (const inFolder of incoming.folders) {
      if (!inFolder?.id) continue;
      if (findForeignResourceWorkspace(workspaceId, 'folder', inFolder.id)) {
        throw new ForeignResourceConflictError('folder', inFolder.id);
      }
      const existing = server.folders.find((f) => f.id === inFolder.id);
      const existingMode = existing ? (existing.mode === 'lyrics' ? 'lyrics' : 'chords') : undefined;
      if (existingMode && inFolder.mode && inFolder.mode !== existingMode) {
        throw new AreaBoundaryError('Cannot change folder area/mode during sync');
      }
      const effectiveArea = existingMode ?? (inFolder.mode === 'lyrics' ? 'lyrics' : 'chords');
      if ((effectiveArea === 'chords' && !canWriteChords) || (effectiveArea === 'lyrics' && !canWriteLyrics)) {
        throw new AreaBoundaryError(`Missing write permission for ${effectiveArea} folder`);
      }
    }
  }
  if (Array.isArray(incoming.charts)) {
    for (const inChart of incoming.charts) {
      if (!inChart?.id) continue;
      if (findForeignResourceWorkspace(workspaceId, 'chart', inChart.id)) {
        throw new ForeignResourceConflictError('chart', inChart.id);
      }
      const existing = server.charts.find((c) => c.id === inChart.id);
      const existingMode = existing ? (existing.mode === 'lyrics' ? 'lyrics' : 'chords') : undefined;
      if (existingMode && inChart.mode && inChart.mode !== existingMode) {
        throw new AreaBoundaryError('Cannot change chart area/mode during sync');
      }
      const effectiveArea = existingMode ?? (inChart.mode === 'lyrics' ? 'lyrics' : 'chords');
      if ((effectiveArea === 'chords' && !canWriteChords) || (effectiveArea === 'lyrics' && !canWriteLyrics)) {
        throw new AreaBoundaryError(`Missing write permission for ${effectiveArea} chart`);
      }
    }
  }
  let changed = false;

  if (Array.isArray(incoming.folders)) {
    for (const inFolder of incoming.folders) {
      if (!inFolder || !inFolder.id || !inFolder.name) continue;
      const existingIdx = server.folders.findIndex((f) => f.id === inFolder.id);
      if (existingIdx === -1) {
        const inMode = inFolder.mode === 'lyrics' ? 'lyrics' : 'chords';
        const normalizedName = String(inFolder.name).trim().toLowerCase();
        const duplicateByName = server.folders.find(
          (f) =>
            !f.deleted_at &&
            (f.mode === 'lyrics' ? 'lyrics' : 'chords') === inMode &&
            f.name.trim().toLowerCase() === normalizedName
        );
        if (duplicateByName) continue;
        const addedFolder: StoredFolder = {
          id: inFolder.id,
          name: inFolder.name,
          parent_id: inFolder.parent_id || null,
          themeId: inFolder.themeId || 'worship',
          manualOrder: inFolder.manualOrder || server.folders.length + 1,
          revision: inFolder.revision || 1,
          updatedAt: inFolder.updatedAt || new Date().toISOString(),
          updatedTimestamp: inFolder.updatedTimestamp || Date.now(),
          mode: inFolder.mode || 'chords',
          deleted_at: inFolder.deleted_at || null,
        };
        server.folders.push(addedFolder);
        persistFolderToDb(workspaceId, addedFolder);
        changed = true;
      } else {
        const existing = server.folders[existingIdx];
        if (existing.deleted_at) continue; // Tombstone wins over stale cache
        const inRev = inFolder.revision || 1;
        const exRev = existing.revision || 1;
        if (inFolder.deleted_at && inRev >= exRev) {
          existing.deleted_at = inFolder.deleted_at;
          existing.revision = Math.max(inRev, exRev) + 1;
          existing.updatedTimestamp = Date.now();
          deleteFolderFromDb(workspaceId, existing.id, existing.mode === 'lyrics' ? 'lyrics' : 'chords');
          changed = true;
        } else if (inRev > exRev) {
          server.folders[existingIdx] = {
            ...existing,
            ...inFolder,
            mode: existing.mode === 'lyrics' ? 'lyrics' : 'chords',
            revision: inRev,
            updatedTimestamp: Date.now(),
          };
          persistFolderToDb(workspaceId, server.folders[existingIdx]);
          changed = true;
        }
      }
    }
  }

  if (Array.isArray(incoming.charts)) {
    for (const inChart of incoming.charts) {
      if (!inChart || !inChart.id || !inChart.title) continue;
      const existingIdx = server.charts.findIndex((c) => c.id === inChart.id);
      const hasInLinks =
        inChart.chart_ids !== undefined ||
        inChart.chartIds !== undefined ||
        inChart.chart_id !== undefined ||
        inChart.chartId !== undefined;
      const normalizedInLinks = hasInLinks
        ? normalizeLinkedChartIds(inChart.chart_id ?? inChart.chartId, inChart.chart_ids ?? inChart.chartIds)
        : undefined;
      if (existingIdx === -1) {
        const addedChart: StoredChart = {
          id: inChart.id,
          folder_id: inChart.folder_id || null,
          title: inChart.title,
          key: inChart.key || inChart.content?.key || 'G',
          bpm: inChart.bpm || inChart.content?.bpm || '120',
          timeSignature: inChart.timeSignature || inChart.content?.timeSignature || '4/4',
          revision: inChart.revision || 1,
          mode: inChart.mode || 'chords',
          content: inChart.content || { schemaVersion: 1, text: inChart.title },
          lyrics: inChart.lyrics,
          chart_id: normalizedInLinks ? (normalizedInLinks[0] ?? null) : null,
          chart_ids: normalizedInLinks ?? [],
          updatedAt: inChart.updatedAt || new Date().toISOString(),
          updatedTimestamp: inChart.updatedTimestamp || Date.now(),
          trashed_at: inChart.trashed_at || null,
          deleted_at: inChart.deleted_at || null,
        };
        server.charts.push(addedChart);
        persistChartToDb(workspaceId, addedChart);
        changed = true;
      } else {
        const existing = server.charts[existingIdx];
        if (existing.deleted_at) continue; // Tombstone wins over stale cache
        const inRev = inChart.revision || 1;
        const exRev = existing.revision || 1;
        const existingHasContent = Boolean(
          (Array.isArray(existing.content?.sections) && existing.content.sections.length > 0) ||
          existing.content?.text
        );
        const incomingHasContent = Boolean(
          (Array.isArray(inChart.content?.sections) && inChart.content.sections.length > 0) ||
          inChart.content?.text
        );
        if (inChart.deleted_at && inRev >= exRev) {
          existing.deleted_at = inChart.deleted_at;
          existing.revision = Math.max(inRev, exRev) + 1;
          existing.updatedTimestamp = Date.now();
          deleteChartFromDb(workspaceId, existing.id, existing.mode === 'lyrics' ? 'lyrics' : 'chords');
          changed = true;
        } else if (inRev > exRev || (inRev === exRev && !existingHasContent && incomingHasContent)) {
          const existingLinks = normalizeLinkedChartIds(existing.chart_id, existing.chart_ids);
          const nextLinks = normalizedInLinks !== undefined ? normalizedInLinks : existingLinks;
          const updatedChart: StoredChart = {
            ...existing,
            ...inChart,
            mode: existing.mode === 'lyrics' ? 'lyrics' : 'chords',
            chart_id: nextLinks[0] ?? null,
            chart_ids: nextLinks,
            revision: inRev,
            updatedTimestamp: Date.now(),
            updatedAt: new Date().toISOString(),
          };
          server.charts[existingIdx] = updatedChart;
          persistChartToDb(workspaceId, updatedChart);
          changed = true;
        }
      }
    }
  }

  if (changed) {
    server.revision += 1;
    server.lastModified = Date.now();
    memoryStore.set(workspaceId, server);
  }

  return {
    ...server,
    folders: server.folders.filter((f) => (f.mode === 'lyrics' ? canReadLyrics : canReadChords)),
    charts: server.charts.filter((c) => (c.mode === 'lyrics' ? canReadLyrics : canReadChords)),
  };
}

// --------------------------------------------------------------------------
// INVITATION, WORKSPACE, MEMBER & MEMBERSHIP REQUEST PERSISTENCE
// --------------------------------------------------------------------------

export interface StoredInvitation {
  id: string;
  workspaceId: string;
  code?: string;
  codeHash?: string;
  bandName?: string;
  organization?: string;
  description?: string;
  membershipPolicy?: string;
  maxUses: number;
  uses: number;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface StoredMembershipRequest {
  id: string;
  workspaceId: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  requestedMusicalRole: string;
  state: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface StoredWorkspace {
  id: string;
  name: string;
  kind: 'band' | 'personal';
  owner_id: string;
  member_role?: string;
  musical_role?: string;
  description?: string;
  organization?: string;
  membershipPolicy?: 'approval' | 'auto_join';
  createdAt: string;
}

export interface StoredWorkspaceMember {
  workspaceId: string;
  userId: string;
  role: 'owner' | 'admin' | 'editor' | 'viewer';
  musicalRole: 'instrument' | 'singer';
  instrument: string | null;
  displayName: string;
  email?: string | null;
  chordsAccess?: boolean;
  lyricsAccess?: boolean;
  chordsAdmin?: boolean;
  lyricsAdmin?: boolean;
  createdAt: string;
}

const getStoreState = () => globalStore.__chordlyWorkspaceStore!;

function persistInvitationToDb(inv: StoredInvitation): void {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(inv.workspaceId) || !UUID_REGEX.test(inv.id)) return;
  const codeHashHex = inv.codeHash || (inv.code ? sha256Hex(inv.code) : null);
  if (!codeHashHex) return;
  trackWrite(
    Promise.resolve(
      db
        .from('band_invitations')
        .upsert(
          {
            id: inv.id,
            workspace_id: inv.workspaceId,
            code_hash: `\\x${codeHashHex}`,
            expires_at: inv.expiresAt,
            revoked_at: inv.revokedAt,
            max_uses: inv.maxUses,
            uses: inv.uses,
          },
          { onConflict: 'id' }
        )
    ).then(({ error }) => {
      if (error) console.error('[workspace-store] Failed to upsert band_invitations:', error.message);
    })
  );
}

function persistWorkspaceToDb(ws: StoredWorkspace): void {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(ws.id) || !UUID_REGEX.test(ws.owner_id)) return;
  trackWrite(
    Promise.resolve(
      db
        .from('workspaces')
        .upsert(
          {
            id: ws.id,
            kind: ws.kind,
            name: ws.name,
            owner_id: ws.owner_id,
          },
          { onConflict: 'id' }
        )
    ).then(({ error }) => {
      if (error) console.error('[workspace-store] Failed to upsert workspaces:', error.message);
    })
  );
}

function persistMemberToDb(m: StoredWorkspaceMember): void {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(m.workspaceId) || !UUID_REGEX.test(m.userId)) return;
  trackWrite(
    Promise.resolve(
      db
        .from('workspace_members')
        .upsert(
          {
            workspace_id: m.workspaceId,
            user_id: m.userId,
            role: m.role,
            musical_role: m.musicalRole,
            instrument: m.musicalRole === 'singer' ? null : m.instrument,
            chords_access: Boolean(m.chordsAccess),
            lyrics_access: Boolean(m.lyricsAccess),
            chords_admin: Boolean(m.chordsAdmin),
            lyrics_admin: Boolean(m.lyricsAdmin),
          },
          { onConflict: 'workspace_id,user_id' }
        )
    ).then(({ error }) => {
      if (error) console.error('[workspace-store] Failed to upsert workspace_members:', error.message);
    })
  );
}

function persistRequestToDb(req: StoredMembershipRequest): void {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(req.id) || !UUID_REGEX.test(req.workspaceId) || !UUID_REGEX.test(req.userId)) return;
  trackWrite(
    Promise.resolve(
      db
        .from('membership_requests')
        .upsert(
          {
            id: req.id,
            workspace_id: req.workspaceId,
            user_id: req.userId,
            state: req.state,
            requested_musical_role: req.requestedMusicalRole || 'instrument',
          },
          { onConflict: 'id' }
        )
    ).then(({ error }) => {
      if (error) console.error('[workspace-store] Failed to upsert membership_requests:', error.message);
    })
  );
}

function loadInvitationsFile(): StoredInvitation[] {
  const s = getStoreState();
  if (!s.invitationsCache) {
    s.invitationsCache = [];
  }
  return s.invitationsCache;
}

function saveInvitationsFile(invs: StoredInvitation[]) {
  getStoreState().invitationsCache = invs;
}

export function saveServerInvitation(inv: StoredInvitation): void {
  const all = loadInvitationsFile();
  const computedHash = inv.codeHash || (inv.code ? sha256Hex(inv.code) : undefined);
  const { code: _plaintext, ...rest } = inv;
  const sanitized: StoredInvitation = {
    ...rest,
    codeHash: computedHash,
  };
  const existingIdx = all.findIndex(
    (i) => i.id === sanitized.id || (computedHash && i.codeHash === computedHash)
  );
  if (existingIdx !== -1) {
    all[existingIdx] = sanitized;
  } else {
    all.push(sanitized);
  }
  saveInvitationsFile(all);
  persistInvitationToDb(sanitized);
}

export function loadWorkspacesFile(): StoredWorkspace[] {
  const s = getStoreState();
  if (!s.workspacesCache) {
    s.workspacesCache = [];
  }
  return s.workspacesCache.filter((w) => w.id !== 'ws-infant-jesus');
}

export function saveWorkspacesFile(list: StoredWorkspace[]) {
  getStoreState().workspacesCache = list;
}

export function saveServerWorkspace(ws: StoredWorkspace): void {
  if (ws.id === 'ws-personal') {
    throw new Error('Shared ws-personal alias is not permitted');
  }
  const all = loadWorkspacesFile();
  const idx = all.findIndex((w) => w.id === ws.id);
  if (idx !== -1) {
    all[idx] = { ...all[idx], ...ws };
  } else {
    all.push(ws);
  }
  saveWorkspacesFile(all);
  persistWorkspaceToDb(ws);
}

/**
 * Resolves the authenticated user's unique personal workspace UUID, creating one
 * if needed. Never returns or migrates the legacy shared 'ws-personal' alias.
 */
export async function ensurePersonalWorkspaceForUser(
  user: { id: string; email?: string | null },
  client?: { from: (table: string) => any } | null
): Promise<StoredWorkspace> {
  const db = adminClient();
  if (UUID_REGEX.test(user.id) && (db || client)) {
    const queryClient = db ?? client!;
    try {
      const { data: existing } = await queryClient
        .from('workspaces')
        .select('id, name, kind, owner_id, created_at')
        .eq('owner_id', user.id)
        .eq('kind', 'personal')
        .maybeSingle();
      if (existing?.id) {
        const ws: StoredWorkspace = {
          id: existing.id,
          name: existing.name || 'Personal Workspace',
          kind: 'personal',
          owner_id: existing.owner_id,
          createdAt: existing.created_at || new Date().toISOString(),
        };
        const all = loadWorkspacesFile();
        if (!all.some((w) => w.id === ws.id)) {
          saveWorkspacesFile([...all, ws]);
        }
        return ws;
      }

      if (db) {
        const newId = crypto.randomUUID();
        const createdAt = new Date().toISOString();
        const { data: inserted, error } = await db
          .from('workspaces')
          .insert({
            id: newId,
            kind: 'personal',
            name: 'Personal Workspace',
            owner_id: user.id,
          })
          .select('id, name, kind, owner_id, created_at')
          .maybeSingle();
        if (!error && inserted?.id) {
          const ws: StoredWorkspace = {
            id: inserted.id,
            name: inserted.name || 'Personal Workspace',
            kind: 'personal',
            owner_id: inserted.owner_id,
            createdAt: inserted.created_at || createdAt,
          };
          saveWorkspacesFile([...loadWorkspacesFile().filter((w) => w.id !== ws.id), ws]);
          return ws;
        }
      }
    } catch {
      // Fall through to in-memory personal workspace resolution if DB is unavailable
    }
  }

  const all = loadWorkspacesFile();
  const existingServer = all.find(
    (w) =>
      w.kind === 'personal' &&
      w.id !== 'ws-personal' &&
      (w.owner_id === user.id ||
        (Boolean(user.email) && w.owner_id.toLowerCase() === user.email!.toLowerCase()))
  );
  if (existingServer) {
    return existingServer;
  }

  const created: StoredWorkspace = {
    id: crypto.randomUUID(),
    name: 'Personal Workspace',
    kind: 'personal',
    owner_id: user.id,
    createdAt: new Date().toISOString(),
  };
  saveServerWorkspace(created);
  return created;
}

export function getServerWorkspace(id: string): StoredWorkspace | null {
  const all = loadWorkspacesFile();
  return all.find((w) => w.id === id) || null;
}

export function loadMembersFile(): StoredWorkspaceMember[] {
  const s = getStoreState();
  if (!s.membersCache) {
    s.membersCache = [];
  }
  return s.membersCache;
}

function saveMembersFile(members: StoredWorkspaceMember[]) {
  getStoreState().membersCache = members;
}

export async function hydrateWorkspaceMembersFromDb(
  workspaceId: string,
  options?: { force?: boolean }
): Promise<StoredWorkspaceMember[]> {
  if (!UUID_REGEX.test(workspaceId)) {
    return listServerWorkspaceMembers(workspaceId);
  }
  if (!options?.force) {
    const cached = listServerWorkspaceMembers(workspaceId);
    if (cached.length > 0) {
      return cached;
    }
  }
  const db = adminClient();
  if (!db) {
    return listServerWorkspaceMembers(workspaceId);
  }
  try {
    const [wsRes, membersRes] = await Promise.all([
      db.from('workspaces').select('id, name, kind, owner_id, created_at').eq('id', workspaceId).maybeSingle(),
      db
        .from('workspace_members')
        .select('workspace_id, user_id, role, musical_role, instrument, chords_access, lyrics_access, chords_admin, lyrics_admin')
        .eq('workspace_id', workspaceId),
    ]);

    if (membersRes.error) {
      console.error('[workspace-store] Failed to select workspace_members:', membersRes.error.message);
    }

    if (wsRes.data?.id) {
      const allWs = loadWorkspacesFile();
      const wsIdx = allWs.findIndex((w) => w.id === wsRes.data!.id);
      const hydratedWs: StoredWorkspace = {
        id: wsRes.data.id,
        name: wsRes.data.name || 'Band Workspace',
        kind: (wsRes.data.kind === 'personal' ? 'personal' : 'band'),
        owner_id: wsRes.data.owner_id,
        createdAt: wsRes.data.created_at || new Date().toISOString(),
      };
      if (wsIdx >= 0) {
        allWs[wsIdx] = { ...allWs[wsIdx], ...hydratedWs };
      } else {
        allWs.push(hydratedWs);
      }
      saveWorkspacesFile(allWs);
    }

    const rows = (membersRes.data || []) as Array<{
      workspace_id: string;
      user_id: string;
      role: 'owner' | 'admin' | 'editor' | 'viewer';
      musical_role: 'singer' | 'instrument';
      instrument: string | null;
      chords_access: boolean;
      lyrics_access: boolean;
      chords_admin: boolean;
      lyrics_admin: boolean;
    }>;

    if (rows.length > 0) {
      const userIds = Array.from(new Set(rows.map((r) => r.user_id)));
      const { data: profiles } = await db
        .from('profiles')
        .select('id, display_name')
        .in('id', userIds);
      const profileMap = new Map<string, string | null>(
        ((profiles || []) as Array<{ id: string; display_name?: string | null }>).map((p) => [
          p.id,
          p.display_name ?? null,
        ])
      );

      const allMembers = loadMembersFile();
      const missingIdentityIds = rows
        .filter((row) => {
          const existing = allMembers.find(
            (m) => m.workspaceId === row.workspace_id && m.userId === row.user_id
          );
          const hasName = Boolean(profileMap.get(row.user_id) || existing?.displayName);
          const hasEmail = Boolean(existing?.email);
          return !hasName || !hasEmail;
        })
        .map((r) => r.user_id);

      const authUserMap = new Map<string, { email: string | null; displayName: string | null }>();
      if (missingIdentityIds.length > 0 && db.auth?.admin?.getUserById) {
        await Promise.all(
          missingIdentityIds.map(async (uid) => {
            try {
              const { data } = await db.auth.admin.getUserById(uid);
              const u = data?.user;
              if (u) {
                const metaName =
                  (u.user_metadata?.full_name as string | undefined) ||
                  (u.user_metadata?.name as string | undefined) ||
                  null;
                authUserMap.set(uid, {
                  email: u.email ?? null,
                  displayName: metaName,
                });
              }
            } catch {}
          })
        );
      }

      for (const row of rows) {
        const idx = allMembers.findIndex(
          (m) => m.workspaceId === row.workspace_id && m.userId === row.user_id
        );
        const existing = idx >= 0 ? allMembers[idx] : null;
        const authInfo = authUserMap.get(row.user_id);
        const hydratedMember: StoredWorkspaceMember = {
          workspaceId: row.workspace_id,
          userId: row.user_id,
          role: row.role,
          musicalRole: row.musical_role || 'instrument',
          instrument: row.instrument ?? null,
          displayName:
            profileMap.get(row.user_id) ||
            existing?.displayName ||
            authInfo?.displayName ||
            authInfo?.email?.split('@')[0] ||
            '',
          email: existing?.email || authInfo?.email || null,
          chordsAccess: Boolean(row.chords_access),
          lyricsAccess: Boolean(row.lyrics_access),
          chordsAdmin: Boolean(row.chords_admin),
          lyricsAdmin: Boolean(row.lyrics_admin),
          createdAt: existing?.createdAt || new Date().toISOString(),
        };
        if (idx >= 0) {
          allMembers[idx] = hydratedMember;
        } else {
          allMembers.push(hydratedMember);
        }
      }
      saveMembersFile(allMembers);
    }
  } catch (err) {
    console.error('[workspace-store] Failed to hydrate workspace members from DB:', err);
  }
  return listServerWorkspaceMembers(workspaceId);
}

export function listServerWorkspaceMembers(workspaceId: string): StoredWorkspaceMember[] {
  const all = loadMembersFile();
  const ws = loadWorkspacesFile().find((w) => w.id === workspaceId);
  const found = all.filter((m) => m.workspaceId === workspaceId);
  if (found.length > 0) {
    if (ws?.owner_id) {
      return found.map((m) => {
        if (m.userId === ws.owner_id || (Boolean(m.email) && m.email === ws.owner_id)) {
          return {
            ...m,
            role: 'owner',
            chordsAccess: true,
            lyricsAccess: true,
            chordsAdmin: true,
            lyricsAdmin: true,
          };
        }
        return m;
      });
    }
    return found;
  }

  return [];
}

export function addServerWorkspaceMember(member: StoredWorkspaceMember): void {
  const all = loadMembersFile();
  const existingIdx = all.findIndex((m) => m.workspaceId === member.workspaceId && m.userId === member.userId);
  if (existingIdx !== -1) {
    all[existingIdx] = member;
  } else {
    all.push(member);
  }
  saveMembersFile(all);
  persistMemberToDb(member);
}

export function updateServerWorkspaceMember(
  workspaceId: string,
  userId: string,
  updates: Partial<StoredWorkspaceMember>
): boolean {
  const ws = loadWorkspacesFile().find((w) => w.id === workspaceId);
  const sanitizedUpdates = { ...updates };
  if (ws?.owner_id === userId) {
    delete sanitizedUpdates.role;
    delete sanitizedUpdates.chordsAccess;
    delete sanitizedUpdates.lyricsAccess;
    delete sanitizedUpdates.chordsAdmin;
    delete sanitizedUpdates.lyricsAdmin;
  } else if (sanitizedUpdates.role === 'owner') {
    delete sanitizedUpdates.role;
  }
  const all = loadMembersFile();
  const idx = all.findIndex((m) => m.workspaceId === workspaceId && m.userId === userId);
  if (idx !== -1) {
    if (all[idx].role === 'owner' && sanitizedUpdates.role) {
      delete sanitizedUpdates.role;
    }
    all[idx] = {
      ...all[idx],
      ...sanitizedUpdates,
    };
    saveMembersFile(all);
    persistMemberToDb(all[idx]);
    return true;
  }
  return false;
}

export function transferServerWorkspaceOwnership(
  workspaceId: string,
  newOwnerUserId: string
): boolean {
  const allWs = loadWorkspacesFile();
  const ws = allWs.find((w) => w.id === workspaceId);
  if (ws) {
    ws.owner_id = newOwnerUserId;
    saveWorkspacesFile(allWs);
    persistWorkspaceToDb(ws);
  }

  const allMembers = loadMembersFile();
  let found = false;
  for (const m of allMembers) {
    if (m.workspaceId === workspaceId) {
      if (m.userId === newOwnerUserId || (m.email && m.email === newOwnerUserId)) {
        m.role = 'owner';
        m.chordsAccess = true;
        m.lyricsAccess = true;
        m.chordsAdmin = true;
        m.lyricsAdmin = true;
        found = true;
        persistMemberToDb(m);
      } else if (m.role === 'owner') {
        m.role = 'admin';
        persistMemberToDb(m);
      }
    }
  }

  if (!found) {
    const newOwner: StoredWorkspaceMember = {
      workspaceId,
      userId: newOwnerUserId,
      role: 'owner',
      musicalRole: 'instrument',
      instrument: null,
      displayName: 'New Owner',
      email: null,
      chordsAccess: true,
      lyricsAccess: true,
      chordsAdmin: true,
      lyricsAdmin: true,
      createdAt: new Date().toISOString(),
    };
    allMembers.push(newOwner);
    persistMemberToDb(newOwner);
  }

  saveMembersFile(allMembers);
  return true;
}

export function removeServerWorkspaceMember(workspaceId: string, userId?: string | null, email?: string | null): boolean {
  let changed = false;

  const allMembers = loadMembersFile();
  const filteredMembers = allMembers.filter((m) => {
    if (m.workspaceId !== workspaceId) return true;
    const matchUser = Boolean(userId && m.userId === userId);
    const matchEmail = Boolean(email && m.email?.toLowerCase() === email.toLowerCase());
    if (matchUser || matchEmail) {
      changed = true;
      return false;
    }
    return true;
  });
  if (changed || allMembers.length !== filteredMembers.length) {
    saveMembersFile(filteredMembers);
    const db = adminClient();
    if (db && UUID_REGEX.test(workspaceId) && userId && UUID_REGEX.test(userId)) {
      trackWrite(
        Promise.resolve(
          db.from('workspace_members').delete().eq('workspace_id', workspaceId).eq('user_id', userId)
        ).then(({ error }) => {
          if (error) console.error('[workspace-store] Failed to delete workspace_member:', error.message);
        })
      );
    }
  }

  const allReqs = loadRequestsFile();
  const filteredReqs = allReqs.filter((r) => {
    if (r.workspaceId !== workspaceId) return true;
    const matchUser = Boolean(userId && r.userId === userId);
    const matchEmail = Boolean(email && r.userEmail?.toLowerCase() === email.toLowerCase());
    if (matchUser || matchEmail) {
      changed = true;
      return false;
    }
    return true;
  });
  if (allReqs.length !== filteredReqs.length) {
    saveRequestsFile(filteredReqs);
  }

  return changed;
}

export function deleteServerWorkspace(workspaceId: string): boolean {
  memoryStore.delete(workspaceId);

  const allMembers = loadMembersFile().filter((m) => m.workspaceId !== workspaceId);
  saveMembersFile(allMembers);

  const allReqs = loadRequestsFile().filter((r) => r.workspaceId !== workspaceId);
  saveRequestsFile(allReqs);

  const allInvs = loadInvitationsFile().filter((i) => i.workspaceId !== workspaceId);
  saveInvitationsFile(allInvs);

  const allWs = loadWorkspacesFile().filter((w) => w.id !== workspaceId);
  saveWorkspacesFile(allWs);

  deleteLiveSessionsForWorkspace(workspaceId);

  const db = adminClient();
  if (db && UUID_REGEX.test(workspaceId)) {
    trackWrite(
      Promise.resolve(db.from('workspaces').delete().eq('id', workspaceId)).then(({ error }) => {
        if (error) console.error('[workspace-store] Failed to delete workspace:', error.message);
      })
    );
  }

  return true;
}

export function findServerInvitationByCode(code: string): StoredInvitation | null {
  const all = loadInvitationsFile();
  const targetHash = sha256Hex(code);
  const matches = all.filter((i) => i.codeHash === targetHash && !i.revokedAt);
  if (matches.length > 0) {
    return matches[0];
  }
  return null;
}

export function incrementServerInvitationUses(code: string): StoredInvitation | null {
  const all = loadInvitationsFile();
  const targetHash = sha256Hex(code);
  const inv = all.find((i) => i.codeHash === targetHash);
  if (inv) {
    inv.uses += 1;
    saveInvitationsFile(all);
    persistInvitationToDb(inv);
    return inv;
  }
  return null;
}

export function listServerInvitations(workspaceId: string): StoredInvitation[] {
  const all = loadInvitationsFile();
  const found = all.filter((i) => i.workspaceId === workspaceId && !i.revokedAt);
  if (found.length > 0) return found;
  if (!getServerWorkspace(workspaceId)) {
    return [];
  }

  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const code = Array.from({ length: 10 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');

  const defaultInv: StoredInvitation = {
    id: crypto.randomUUID(),
    workspaceId,
    code,
    bandName: getServerWorkspace(workspaceId)?.name || 'Band Workspace',
    membershipPolicy: 'approval',
    maxUses: 100,
    uses: 0,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date().toISOString(),
  };
  saveServerInvitation(defaultInv);
  return [defaultInv];
}

export function revokeServerInvitation(workspaceId: string, inviteId: string): boolean {
  const all = loadInvitationsFile();
  const inv = all.find((i) => i.workspaceId === workspaceId && i.id === inviteId);
  if (inv) {
    inv.revokedAt = new Date().toISOString();
    saveInvitationsFile(all);
    persistInvitationToDb(inv);
    return true;
  }
  return false;
}

export function getApprovedWorkspacesForUser(userId?: string | null, email?: string | null): StoredWorkspaceMember[] {
  const allReqs = loadRequestsFile();
  const allMembers = loadMembersFile();
  const approvedReqs = allReqs.filter((r) =>
    r.state === 'approved' &&
    ((userId && r.userId === userId) || (email && r.userEmail?.toLowerCase() === email.toLowerCase()))
  );

  const matchedMembers = allMembers.filter((m) =>
    (userId && m.userId === userId) || (email && m.email?.toLowerCase() === email.toLowerCase())
  );

  const result: StoredWorkspaceMember[] = [...matchedMembers];
  for (const req of approvedReqs) {
    if (!result.some((m) => m.workspaceId === req.workspaceId)) {
      const isSinger = req.requestedMusicalRole === 'singer';
      result.push({
        workspaceId: req.workspaceId,
        userId: req.userId,
        role: 'viewer',
        musicalRole: isSinger ? 'singer' : 'instrument',
        instrument: null,
        displayName: req.userName || 'Musician',
        email: req.userEmail || null,
        chordsAccess: !isSinger,
        lyricsAccess: isSinger,
        chordsAdmin: false,
        lyricsAdmin: false,
        createdAt: req.createdAt,
      });
    }
  }
  return result;
}

export function loadRequestsFile(): StoredMembershipRequest[] {
  const s = getStoreState();
  if (!s.requestsCache) {
    s.requestsCache = [];
  }
  return s.requestsCache;
}

function saveRequestsFile(reqs: StoredMembershipRequest[]) {
  getStoreState().requestsCache = reqs;
}

export function saveServerMembershipRequest(req: StoredMembershipRequest): void {
  const all = loadRequestsFile();
  const existingIdx = all.findIndex((r) => r.id === req.id);
  if (existingIdx !== -1) {
    all[existingIdx] = req;
  } else {
    all.push(req);
  }
  saveRequestsFile(all);
  persistRequestToDb(req);
}

export function listServerMembershipRequests(workspaceId: string): StoredMembershipRequest[] {
  const all = loadRequestsFile();
  return all.filter((r) => r.workspaceId === workspaceId && r.state === 'pending');
}

export function updateServerMembershipRequestState(workspaceId: string, requestId: string, state: 'approved' | 'rejected'): boolean {
  const all = loadRequestsFile();
  const req = all.find((r) => r.workspaceId === workspaceId && r.id === requestId);
  if (req) {
    req.state = state;
    saveRequestsFile(all);
    persistRequestToDb(req);

    if (state === 'approved') {
      const isSinger = req.requestedMusicalRole === 'singer';
      addServerWorkspaceMember({
        workspaceId,
        userId: req.userId,
        role: 'viewer',
        musicalRole: isSinger ? 'singer' : 'instrument',
        instrument: null,
        displayName: req.userName || 'Musician',
        email: req.userEmail || null,
        chordsAccess: !isSinger,
        lyricsAccess: isSinger,
        chordsAdmin: false,
        lyricsAdmin: false,
        createdAt: new Date().toISOString(),
      });
    }
    return true;
  }
  return false;
}

// ─── Bookmarks Store ──────────────────────────────────────────────────────────

function getBookmarkStore(): Map<string, StoredBookmark[]> {
  if (!globalStore.__chordlyWorkspaceStore!.bookmarks) {
    globalStore.__chordlyWorkspaceStore!.bookmarks = new Map<string, StoredBookmark[]>();
  }
  return globalStore.__chordlyWorkspaceStore!.bookmarks;
}

function mapDbBookmark(row: Record<string, unknown>): StoredBookmark {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    workspaceId: String(row.workspace_id),
    chartId: String(row.chart_id),
    sectionId: row.section_id ? String(row.section_id) : null,
    barId: row.bar_id ? String(row.bar_id) : null,
    title: row.title !== null && row.title !== undefined ? String(row.title) : null,
    note: row.note !== null && row.note !== undefined ? String(row.note) : null,
    targetLabel: row.target_label !== null && row.target_label !== undefined ? String(row.target_label) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

export async function hydrateUserBookmarksFromDb(userId: string): Promise<StoredBookmark[]> {
  const store = getBookmarkStore();
  const db = adminClient();
  if (!db) {
    return store.get(userId) ?? [];
  }
  try {
    const { data, error } = await db
      .from('bookmarks')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });
    if (!error && Array.isArray(data)) {
      const mapped = data.map((row) => mapDbBookmark(row as Record<string, unknown>));
      store.set(userId, mapped);
      return mapped;
    }
  } catch {}
  return store.get(userId) ?? [];
}

export function listUserBookmarks(userId: string): StoredBookmark[] {
  return [...(getBookmarkStore().get(userId) ?? [])];
}

export async function upsertUserBookmark(input: {
  userId: string;
  workspaceId: string;
  chartId: string;
  sectionId?: string | null;
  barId?: string | null;
  title?: string | null;
  note?: string | null;
  targetLabel?: string | null;
  updateIfExists?: boolean;
}): Promise<{ bookmark: StoredBookmark; created: boolean; updated: boolean }> {
  const store = getBookmarkStore();
  const normSectionId = input.sectionId && input.sectionId.trim() ? input.sectionId.trim() : null;
  const normBarId = input.barId && input.barId.trim() ? input.barId.trim() : null;
  const normTitle = input.title !== undefined && input.title !== null && input.title.trim() ? input.title.trim() : null;
  const normNote = input.note !== undefined && input.note !== null && input.note.trim() ? input.note.trim() : null;
  const normTargetLabel = input.targetLabel !== undefined && input.targetLabel !== null && input.targetLabel.trim() ? input.targetLabel.trim() : null;

  const list = store.get(input.userId) ?? [];
  const existingIdx = list.findIndex(
    (b) => b.chartId === input.chartId && (b.sectionId ?? null) === normSectionId
  );

  const now = new Date().toISOString();

  if (existingIdx >= 0) {
    const existing = list[existingIdx];
    if (input.updateIfExists) {
      const updated: StoredBookmark = {
        ...existing,
        workspaceId: input.workspaceId,
        barId: normBarId !== undefined ? normBarId : existing.barId,
        title: input.title !== undefined ? normTitle : existing.title,
        note: input.note !== undefined ? normNote : existing.note,
        targetLabel: normTargetLabel ?? existing.targetLabel,
        updatedAt: now,
      };
      list[existingIdx] = updated;
      store.set(input.userId, list);
      const db = adminClient();
      if (db) {
        trackWrite(
          Promise.resolve(
            db
              .from('bookmarks')
              .update({
                workspace_id: updated.workspaceId,
                bar_id: updated.barId,
                title: updated.title,
                note: updated.note,
                target_label: updated.targetLabel,
                updated_at: updated.updatedAt,
              })
              .eq('id', updated.id)
              .eq('user_id', input.userId)
          ).then(() => undefined)
        );
      }
      return { bookmark: updated, created: false, updated: true };
    }
    // Simultaneous save or duplicate without update flag: resolve to the single existing bookmark
    return { bookmark: existing, created: false, updated: false };
  }

  const created: StoredBookmark = {
    id: crypto.randomUUID(),
    userId: input.userId,
    workspaceId: input.workspaceId,
    chartId: input.chartId,
    sectionId: normSectionId,
    barId: normBarId,
    title: normTitle,
    note: normNote,
    targetLabel: normTargetLabel,
    createdAt: now,
    updatedAt: now,
  };

  store.set(input.userId, [created, ...list]);

  const db = adminClient();
  if (db) {
    try {
      const { data, error } = await db
        .from('bookmarks')
        .insert({
          id: created.id,
          user_id: created.userId,
          workspace_id: created.workspaceId,
          chart_id: created.chartId,
          section_id: created.sectionId,
          bar_id: created.barId,
          title: created.title,
          note: created.note,
          target_label: created.targetLabel,
          created_at: created.createdAt,
          updated_at: created.updatedAt,
        })
        .select('*')
        .single();

      if (error && (error as { code?: string }).code === '23505') {
        // Unique constraint race: fetch the canonical row and sync memory
        let query = db
          .from('bookmarks')
          .select('*')
          .eq('user_id', input.userId)
          .eq('chart_id', input.chartId);
        query = normSectionId === null ? query.is('section_id', null) : query.eq('section_id', normSectionId);
        const { data: existingRow } = await query.maybeSingle();
        if (existingRow) {
          const canonical = mapDbBookmark(existingRow as Record<string, unknown>);
          const refreshed = (store.get(input.userId) ?? []).filter((b) => b.id !== created.id);
          store.set(input.userId, [canonical, ...refreshed.filter((b) => b.id !== canonical.id)]);
          return { bookmark: canonical, created: false, updated: false };
        }
      } else if (!error && data) {
        const canonical = mapDbBookmark(data as Record<string, unknown>);
        const refreshed = (store.get(input.userId) ?? []).map((b) => (b.id === created.id ? canonical : b));
        store.set(input.userId, refreshed);
        return { bookmark: canonical, created: true, updated: false };
      }
    } catch {}
  }

  return { bookmark: created, created: true, updated: false };
}

export function updateUserBookmark(
  userId: string,
  bookmarkId: string,
  patch: { title?: string | null; note?: string | null }
): StoredBookmark | null {
  const store = getBookmarkStore();
  const list = store.get(userId) ?? [];
  const idx = list.findIndex((b) => b.id === bookmarkId && b.userId === userId);
  if (idx < 0) return null;

  const current = list[idx];
  const nextTitle = patch.title !== undefined ? (patch.title && patch.title.trim() ? patch.title.trim() : null) : current.title;
  const nextNote = patch.note !== undefined ? (patch.note && patch.note.trim() ? patch.note.trim() : null) : current.note;
  const updated: StoredBookmark = {
    ...current,
    title: nextTitle,
    note: nextNote,
    updatedAt: new Date().toISOString(),
  };
  list[idx] = updated;
  store.set(userId, list);

  const db = adminClient();
  if (db) {
    trackWrite(
      Promise.resolve(
        db
          .from('bookmarks')
          .update({
            title: updated.title,
            note: updated.note,
            updated_at: updated.updatedAt,
          })
          .eq('id', bookmarkId)
          .eq('user_id', userId)
      ).then(() => undefined)
    );
  }
  return updated;
}

export function deleteUserBookmark(userId: string, bookmarkId: string): boolean {
  const store = getBookmarkStore();
  const list = store.get(userId) ?? [];
  const next = list.filter((b) => !(b.id === bookmarkId && b.userId === userId));
  if (next.length === list.length) return false;
  store.set(userId, next);

  const db = adminClient();
  if (db) {
    trackWrite(
      Promise.resolve(
        db.from('bookmarks').delete().eq('id', bookmarkId).eq('user_id', userId)
      ).then(() => undefined)
    );
  }
  return true;
}

// ─── Favorites Store ──────────────────────────────────────────────────────────

function getFavoriteStore(): Map<string, StoredFavorite[]> {
  if (!globalStore.__chordlyWorkspaceStore!.favorites) {
    globalStore.__chordlyWorkspaceStore!.favorites = new Map<string, StoredFavorite[]>();
  }
  return globalStore.__chordlyWorkspaceStore!.favorites;
}

function mapDbFavorite(row: Record<string, unknown>): StoredFavorite {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    workspaceId: String(row.workspace_id),
    itemId: String(row.item_id),
    songId: String(row.song_id),
    version: row.version === 'lyrics' ? 'lyrics' : 'chords',
    titleSnapshot: row.title_snapshot !== null && row.title_snapshot !== undefined ? String(row.title_snapshot) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

export async function hydrateUserFavoritesFromDb(userId: string): Promise<StoredFavorite[]> {
  const store = getFavoriteStore();
  const db = adminClient();
  if (!db) {
    return store.get(userId) ?? [];
  }
  try {
    const { data, error } = await db
      .from('user_favorites')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });
    if (!error && Array.isArray(data)) {
      const mapped = data.map((row) => mapDbFavorite(row as Record<string, unknown>));
      store.set(userId, mapped);
      return mapped;
    }
  } catch {}
  return store.get(userId) ?? [];
}

export function listUserFavorites(userId: string): StoredFavorite[] {
  return [...(getFavoriteStore().get(userId) ?? [])];
}

export async function upsertUserFavorite(input: {
  userId: string;
  workspaceId: string;
  itemId: string;
  songId: string;
  version: 'chords' | 'lyrics';
  titleSnapshot?: string | null;
}): Promise<{ favorite: StoredFavorite; created: boolean }> {
  const store = getFavoriteStore();
  const list = store.get(input.userId) ?? [];
  const existing = list.find(
    (f) => f.itemId === input.itemId && f.version === input.version
  );
  if (existing) {
    return { favorite: existing, created: false };
  }

  const now = new Date().toISOString();
  const created: StoredFavorite = {
    id: crypto.randomUUID(),
    userId: input.userId,
    workspaceId: input.workspaceId,
    itemId: input.itemId,
    songId: input.songId,
    version: input.version,
    titleSnapshot: input.titleSnapshot?.trim() || null,
    createdAt: now,
    updatedAt: now,
  };
  store.set(input.userId, [created, ...list]);

  const db = adminClient();
  if (db) {
    try {
      const { data, error } = await db
        .from('user_favorites')
        .insert({
          id: created.id,
          user_id: created.userId,
          workspace_id: created.workspaceId,
          item_id: created.itemId,
          song_id: created.songId,
          version: created.version,
          title_snapshot: created.titleSnapshot,
          created_at: created.createdAt,
          updated_at: created.updatedAt,
        })
        .select('*')
        .single();
      if (error && (error as { code?: string }).code === '23505') {
        const { data: existingRow } = await db
          .from('user_favorites')
          .select('*')
          .eq('user_id', input.userId)
          .eq('item_id', input.itemId)
          .eq('version', input.version)
          .maybeSingle();
        if (existingRow) {
          const canonical = mapDbFavorite(existingRow as Record<string, unknown>);
          const refreshed = (store.get(input.userId) ?? []).filter((f) => f.id !== created.id);
          store.set(input.userId, [canonical, ...refreshed.filter((f) => f.id !== canonical.id)]);
          return { favorite: canonical, created: false };
        }
      } else if (!error && data) {
        const canonical = mapDbFavorite(data as Record<string, unknown>);
        const refreshed = (store.get(input.userId) ?? []).map((f) => (f.id === created.id ? canonical : f));
        store.set(input.userId, refreshed);
        return { favorite: canonical, created: true };
      }
    } catch {}
  }

  return { favorite: created, created: true };
}

export function deleteUserFavorite(userId: string, favoriteId: string): boolean {
  const store = getFavoriteStore();
  const list = store.get(userId) ?? [];
  const next = list.filter((f) => !(f.id === favoriteId && f.userId === userId));
  if (next.length === list.length) return false;
  store.set(userId, next);

  const db = adminClient();
  if (db) {
    trackWrite(
      Promise.resolve(
        db.from('user_favorites').delete().eq('id', favoriteId).eq('user_id', userId)
      ).then(() => undefined)
    );
  }
  return true;
}

export function resetWorkspaceStoreForTests(): void {
  const s = getStoreState();
  memoryStore.clear();
  s.invitationsCache = [];
  s.requestsCache = [];
  s.workspacesCache = null;
  s.membersCache = [];
  s.bookmarks?.clear();
  s.favorites?.clear();
}
