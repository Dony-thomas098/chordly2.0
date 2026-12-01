import type { LibraryFolder, LibrarySong, SongFavorite, Workspace } from '../shared/types';

export type FavoritesFilter = 'all' | 'chords' | 'lyrics';

export interface EnrichedFavorite {
  favorite: SongFavorite;
  song: LibrarySong | null;
  songTitle: string;
  folderName: string;
  workspaceName: string;
  accessible: boolean;
  unavailableReason: 'deleted' | 'revoked' | null;
}

export interface FavoriteSongRow {
  groupKey: string;
  workspaceId: string;
  songId: string;
  songTitle: string;
  folderName: string;
  workspaceName: string;
  chords: EnrichedFavorite | null;
  lyrics: EnrichedFavorite | null;
}

export function resolveFavoriteDisplay(
  favorite: SongFavorite,
  ctx: {
    songsByWorkspace: Record<string, LibrarySong[]>;
    foldersByWorkspace: Record<string, LibraryFolder[]>;
    workspaces: Workspace[];
    activeWorkspaceId?: string;
    activeSongs?: LibrarySong[];
    activeFolders?: LibraryFolder[];
  }
): EnrichedFavorite {
  const workspace = ctx.workspaces.find((w) => w.id === favorite.workspaceId) || null;
  const hasWorkspaceAccess = Boolean(workspace) && favorite.unavailableReason !== 'revoked';

  const wsSongs =
    ctx.songsByWorkspace[favorite.workspaceId] ??
    (ctx.activeWorkspaceId === favorite.workspaceId ? ctx.activeSongs : undefined) ??
    [];
  const wsFolders =
    ctx.foldersByWorkspace[favorite.workspaceId] ??
    (ctx.activeWorkspaceId === favorite.workspaceId ? ctx.activeFolders : undefined) ??
    [];

  const song = hasWorkspaceAccess ? wsSongs.find((s) => s.id === favorite.itemId) ?? null : null;
  const isDeleted =
    favorite.unavailableReason === 'deleted' ||
    Boolean(song?.trashed_at) ||
    (hasWorkspaceAccess && wsSongs.length > 0 && !song);

  const accessible = hasWorkspaceAccess && !isDeleted && favorite.accessible !== false;
  const unavailableReason: 'deleted' | 'revoked' | null = !hasWorkspaceAccess
    ? 'revoked'
    : isDeleted
      ? 'deleted'
      : null;

  const songTitle = song?.title || favorite.titleSnapshot || 'Unavailable Song';
  const folder = song?.folder_id ? wsFolders.find((f) => f.id === song.folder_id) : null;
  const folderName = folder
    ? folder.name
    : workspace?.kind === 'band'
      ? 'Shared'
      : 'Library';

  return {
    favorite,
    song,
    songTitle,
    folderName,
    workspaceName: workspace?.name || (workspace?.kind === 'band' ? 'Shared Band' : 'Personal'),
    accessible,
    unavailableReason,
  };
}

/**
 * Filters favorites by version ('all' | 'chords' | 'lyrics') and current song title,
 * then groups saved versions by stable song ID so:
 * - Both Chords & Lyrics of the same song appear in one row with separate open actions.
 * - Different songs with the same title stay separate.
 */
export function groupAndFilterFavorites(
  items: EnrichedFavorite[],
  filter: FavoritesFilter,
  query: string
): FavoriteSongRow[] {
  const q = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (filter !== 'all' && item.favorite.version !== filter) return false;
    if (q && !item.songTitle.toLowerCase().includes(q)) return false;
    return true;
  });

  const rows = new Map<string, FavoriteSongRow>();
  for (const item of filtered) {
    const groupKey = `${item.favorite.workspaceId}:${item.favorite.songId}`;
    let row = rows.get(groupKey);
    if (!row) {
      row = {
        groupKey,
        workspaceId: item.favorite.workspaceId,
        songId: item.favorite.songId,
        songTitle: item.songTitle,
        folderName: item.folderName,
        workspaceName: item.workspaceName,
        chords: null,
        lyrics: null,
      };
      rows.set(groupKey, row);
    }
    if (item.favorite.version === 'chords') {
      row.chords = item;
    } else {
      row.lyrics = item;
    }
  }

  return Array.from(rows.values());
}
