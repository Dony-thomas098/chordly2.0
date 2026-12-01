import type { ChartSection, ChordChartData } from '../library/chord-editor/chord-types';
import type { LibraryFolder, LibrarySong, SongBookmark, Workspace } from '../shared/types';

export interface SectionTargetOption {
  sectionId: string;
  name: string;
  occurrenceLabel: string;
  index: number;
}

/**
 * Builds stable section target options for a chart, adding occurrence numbers
 * (e.g. "Chorus 1", "Chorus 2") whenever a section name repeats.
 */
export function buildSectionTargetOptions(sections: ChartSection[] = []): SectionTargetOption[] {
  const counts = new Map<string, number>();
  for (const sec of sections) {
    const norm = (sec.name || 'Section').trim().toLowerCase();
    counts.set(norm, (counts.get(norm) ?? 0) + 1);
  }

  const seen = new Map<string, number>();
  return sections.map((sec, index) => {
    const baseName = (sec.name || `Section ${index + 1}`).trim();
    const norm = baseName.toLowerCase();
    const total = counts.get(norm) ?? 1;
    const occ = (seen.get(norm) ?? 0) + 1;
    seen.set(norm, occ);
    return {
      sectionId: sec.id,
      name: baseName,
      occurrenceLabel: total > 1 ? `${baseName} ${occ}` : baseName,
      index,
    };
  });
}

export function getTargetDisplayLabel(
  sections: ChartSection[] | undefined,
  sectionId: string | null | undefined,
  fallbackLabel?: string | null
): string {
  if (!sectionId) return 'Whole song';
  if (sections && sections.length > 0) {
    const options = buildSectionTargetOptions(sections);
    const match = options.find((o) => o.sectionId === sectionId);
    if (match) return match.occurrenceLabel;
  }
  return fallbackLabel || 'Saved section';
}

export interface ResolvedBookmarkPosition {
  sectionId: string | null;
  locationUnavailable: boolean;
  message: string | null;
}

/**
 * Resolves a bookmark's musical position against the loaded chart.
 * - Whole-song bookmarks open at the start (sectionId: null, locationUnavailable: false).
 * - Section bookmarks match by stable section ID (survives renames & reordering).
 * - If a section ID is missing (deleted or replaced on import), falls back safely to start
 *   with a locationUnavailable notice instead of jumping to an unrelated section.
 */
export function resolveBookmarkPosition(
  chart: Pick<ChordChartData, 'sections'> | null | undefined,
  sectionId: string | null | undefined,
  fallbackLabel?: string | null
): ResolvedBookmarkPosition {
  if (!sectionId) {
    return { sectionId: null, locationUnavailable: false, message: null };
  }
  const sections = Array.isArray(chart?.sections) ? chart!.sections : [];
  const matched = sections.find((s) => s.id === sectionId);
  if (matched) {
    return { sectionId: matched.id, locationUnavailable: false, message: null };
  }
  const label = fallbackLabel ? `"${fallbackLabel}"` : 'The bookmarked section';
  return {
    sectionId: null,
    locationUnavailable: true,
    message: `${label} is no longer available in this chart. Opened at the start of the song.`,
  };
}

export function hasCompleteOfflineChart(song: LibrarySong | null | undefined): boolean {
  if (!song || song.trashed_at) return false;
  if (song.mode === 'lyrics') {
    return Boolean(song.lyrics && song.lyrics.trim().length > 0);
  }
  const sections = song.content?.sections;
  const text = song.content?.text || song.content?.rawText || song.lyrics;
  return Boolean((Array.isArray(sections) && sections.length > 0) || (text && text.trim().length > 0));
}

export interface EnrichedBookmark {
  bookmark: SongBookmark;
  song: LibrarySong | null;
  songTitle: string;
  folderName: string;
  workspaceName: string;
  targetLabel: string;
  accessible: boolean;
  unavailableReason: 'deleted' | 'revoked' | null;
  offlineAvailable: boolean;
}

export function resolveBookmarkDisplay(
  bookmark: SongBookmark,
  ctx: {
    songsByWorkspace: Record<string, LibrarySong[]>;
    foldersByWorkspace: Record<string, LibraryFolder[]>;
    workspaces: Workspace[];
    activeWorkspaceId?: string;
    activeSongs?: LibrarySong[];
    activeFolders?: LibraryFolder[];
    isOnline?: boolean;
  }
): EnrichedBookmark {
  const workspace = ctx.workspaces.find((w) => w.id === bookmark.workspaceId) || null;
  const hasWorkspaceAccess = Boolean(workspace) && bookmark.unavailableReason !== 'revoked';

  const wsSongs =
    ctx.songsByWorkspace[bookmark.workspaceId] ??
    (ctx.activeWorkspaceId === bookmark.workspaceId ? ctx.activeSongs : undefined) ??
    [];
  const wsFolders =
    ctx.foldersByWorkspace[bookmark.workspaceId] ??
    (ctx.activeWorkspaceId === bookmark.workspaceId ? ctx.activeFolders : undefined) ??
    [];

  const song = hasWorkspaceAccess ? wsSongs.find((s) => s.id === bookmark.chartId) ?? null : null;
  const isDeleted =
    bookmark.unavailableReason === 'deleted' ||
    Boolean(song?.trashed_at) ||
    (hasWorkspaceAccess && wsSongs.length > 0 && !song);

  const accessible = hasWorkspaceAccess && !isDeleted && bookmark.accessible !== false;
  const unavailableReason: 'deleted' | 'revoked' | null = !hasWorkspaceAccess
    ? 'revoked'
    : isDeleted
      ? 'deleted'
      : null;

  const songTitle = song?.title || 'Unavailable Chart';
  const folder = song?.folder_id ? wsFolders.find((f) => f.id === song.folder_id) : null;
  const folderName = folder
    ? folder.name
    : workspace?.kind === 'band'
      ? 'Shared'
      : 'Library';

  const sections = (song?.content?.sections as ChartSection[] | undefined) || undefined;
  const targetLabel = getTargetDisplayLabel(sections, bookmark.sectionId, bookmark.targetLabel);
  const offlineAvailable = accessible && hasCompleteOfflineChart(song);

  return {
    bookmark,
    song,
    songTitle,
    folderName,
    workspaceName: workspace?.name || (workspace?.kind === 'band' ? 'Shared Band' : 'Personal'),
    targetLabel,
    accessible,
    unavailableReason,
    offlineAvailable,
  };
}

export interface BookmarkSongGroup {
  chartId: string;
  workspaceId: string;
  songTitle: string;
  folderName: string;
  accessible: boolean;
  unavailableReason: 'deleted' | 'revoked' | null;
  items: EnrichedBookmark[];
}

export function filterAndGroupBookmarks(
  items: EnrichedBookmark[],
  query: string
): BookmarkSongGroup[] {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? items.filter((item) => {
        const haystack = [
          item.songTitle,
          item.folderName,
          item.targetLabel,
          item.bookmark.title || '',
          item.bookmark.note || '',
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      })
    : items;

  const groups = new Map<string, BookmarkSongGroup>();
  for (const item of filtered) {
    const key = `${item.bookmark.workspaceId}:${item.bookmark.chartId}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        chartId: item.bookmark.chartId,
        workspaceId: item.bookmark.workspaceId,
        songTitle: item.songTitle,
        folderName: item.folderName,
        accessible: item.accessible,
        unavailableReason: item.unavailableReason,
        items: [],
      };
      groups.set(key, group);
    }
    group.items.push(item);
  }

  return Array.from(groups.values());
}

export interface LiveBookmarkOpenPolicy {
  action: 'open_locally' | 'confirm_independent' | 'confirm_leave_sync';
  broadcastToOthers: false;
  message: string | null;
}

/**
 * Determines how opening a personal bookmark should behave during a Live Sync session.
 * - Host bookmark actions never broadcast to other members.
 * - Following members are never silently overridden: they confirm independent local
 *   navigation (if permitted) or leaving the synced view (if disabled).
 */
export function resolveLiveBookmarkOpenPolicy(opts: {
  isHost: boolean;
  allowIndependentNavigation: boolean;
}): LiveBookmarkOpenPolicy {
  if (opts.isHost) {
    return {
      action: 'open_locally',
      broadcastToOthers: false,
      message: null,
    };
  }
  if (opts.allowIndependentNavigation) {
    return {
      action: 'confirm_independent',
      broadcastToOthers: false,
      message:
        'Open this bookmark locally? You will view it on your device without moving the host or band, and you can tap Follow Host anytime to return.',
    };
  }
  return {
    action: 'confirm_leave_sync',
    broadcastToOthers: false,
    message:
      'Independent navigation is disabled for this session. Leave the synced view to open this bookmark?',
  };
}

