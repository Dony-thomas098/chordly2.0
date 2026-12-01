'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import styles from '../bookmarks/bookmarks.module.css';
import { Sidebar } from '../shared/sidebar';
import type { Account, LibraryFolder, LibrarySong, SongFavorite, Workspace } from '../shared/types';
import { loadWorkspaceFolders, loadWorkspaceSongs } from '../shared/workspace-storage';
import {
  groupAndFilterFavorites,
  resolveFavoriteDisplay,
  type EnrichedFavorite,
  type FavoritesFilter,
} from './favorites-utils';
import { HeartIcon } from './heart-icon';

export { HeartIcon };

export interface FavoritesViewProps {
  account: Account | null;
  activeWorkspace: Workspace;
  songs: LibrarySong[];
  folders: LibraryFolder[];
  favorites: SongFavorite[];
  onNavigateHome: () => void;
  onNavigateLibrary: () => void;
  onNavigateSetlists: () => void;
  onNavigateBookmarks: () => void;
  onOpenLiveSync?: () => void;
  onSelectWorkspace?: (workspace: Workspace) => void;
  onOpenCreateJoinBand?: (tab?: 'create' | 'join') => void;
  onOpenManageBand?: (workspace: Workspace) => void;
  onDeleteBand?: (workspace: Workspace) => Promise<void> | void;
  onLeaveBand?: (workspace: Workspace) => Promise<void> | void;
  showAreaSwitcher?: boolean;
  currentArea?: 'chords' | 'lyrics';
  onAreaChange?: (area: 'chords' | 'lyrics') => void;
  onOpenVersion: (favorite: SongFavorite, song: LibrarySong) => void;
  onRemoveFavorite: (favoriteId: string) => Promise<SongFavorite | null>;
  onRestoreFavorite: (favorite: SongFavorite) => Promise<SongFavorite>;
}

export function FavoritesView({
  account,
  activeWorkspace,
  songs,
  folders,
  favorites,
  onNavigateHome,
  onNavigateLibrary,
  onNavigateSetlists,
  onNavigateBookmarks,
  onOpenLiveSync,
  onSelectWorkspace,
  onOpenCreateJoinBand,
  onOpenManageBand,
  onDeleteBand,
  onLeaveBand,
  showAreaSwitcher,
  currentArea,
  onAreaChange,
  onOpenVersion,
  onRemoveFavorite,
  onRestoreFavorite,
}: FavoritesViewProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [filter, setFilter] = useState<FavoritesFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; undoFavorite?: SongFavorite | null } | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const showToastMessage = (message: string, undoFavorite?: SongFavorite | null) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setToast({ message, undoFavorite });
    undoTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 5500);
  };

  const { songsByWorkspace, foldersByWorkspace } = useMemo(() => {
    const sMap: Record<string, LibrarySong[]> = {};
    const fMap: Record<string, LibraryFolder[]> = {};
    const workspaces = account?.workspaces || [activeWorkspace];
    for (const ws of workspaces) {
      if (ws.id === activeWorkspace.id) {
        sMap[ws.id] = songs;
        fMap[ws.id] = folders;
      } else {
        const chordsSongs = loadWorkspaceSongs(account, ws, 'chords');
        const lyricsSongs = loadWorkspaceSongs(account, ws, 'lyrics');
        const merged = [...chordsSongs];
        const seen = new Set(chordsSongs.map((s) => s.id));
        for (const ls of lyricsSongs) {
          if (!seen.has(ls.id)) merged.push(ls);
        }
        sMap[ws.id] = merged;
        fMap[ws.id] = [
          ...loadWorkspaceFolders(account, ws, 'chords'),
          ...loadWorkspaceFolders(account, ws, 'lyrics'),
        ];
      }
    }
    return { songsByWorkspace: sMap, foldersByWorkspace: fMap };
  }, [account, activeWorkspace, songs, folders]);

  const enriched = useMemo<EnrichedFavorite[]>(() => {
    const workspaces = account?.workspaces || [activeWorkspace];
    return favorites.map((fav) =>
      resolveFavoriteDisplay(fav, {
        songsByWorkspace,
        foldersByWorkspace,
        workspaces,
        activeWorkspaceId: activeWorkspace.id,
        activeSongs: songs,
        activeFolders: folders,
      })
    );
  }, [favorites, account?.workspaces, activeWorkspace, songsByWorkspace, foldersByWorkspace, songs, folders]);

  const rows = useMemo(
    () => groupAndFilterFavorites(enriched, filter, searchQuery),
    [enriched, filter, searchQuery]
  );

  const handleOpen = (item: EnrichedFavorite) => {
    if (!item.accessible || !item.song) {
      showToastMessage(
        item.unavailableReason === 'revoked'
          ? 'You no longer have access to this song.'
          : 'This song is no longer available.'
      );
      return;
    }
    onOpenVersion(item.favorite, item.song);
  };

  const handleRemove = async (item: EnrichedFavorite) => {
    setBusyId(item.favorite.id);
    try {
      const removed = await onRemoveFavorite(item.favorite.id);
      const label = item.favorite.version === 'chords' ? 'Chords' : 'Lyrics';
      showToastMessage(`Removed ${label} from Favorites`, removed);
    } catch {
      showToastMessage('Could not remove favorite. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUndo = async () => {
    const target = toast?.undoFavorite;
    if (!target) return;
    setToast(null);
    try {
      await onRestoreFavorite(target);
      showToastMessage('Favorite restored');
    } catch {
      showToastMessage('Could not restore favorite.');
    }
  };

  return (
    <div className={styles.pageShell}>
      <Sidebar
        activeNav="favorites"
        sidebarOpen={sidebarOpen}
        onCloseSidebar={() => setSidebarOpen(false)}
        onNavigateHome={onNavigateHome}
        onNavigateLibrary={onNavigateLibrary}
        onNavigateSetlists={onNavigateSetlists}
        onNavigateFavorites={() => setSidebarOpen(false)}
        onNavigateBookmarks={onNavigateBookmarks}
        onOpenLiveSync={onOpenLiveSync}
        activeWorkspace={activeWorkspace}
        account={account}
        onSelectWorkspace={onSelectWorkspace}
        onOpenCreateJoinBand={onOpenCreateJoinBand}
        onOpenManageBand={onOpenManageBand}
        onDeleteBand={onDeleteBand}
        onLeaveBand={onLeaveBand}
        showAreaSwitcher={showAreaSwitcher}
        currentArea={currentArea}
        onAreaChange={onAreaChange}
      />

      <main className={styles.mainArea}>
        <header className={styles.topHeader}>
          <div className={styles.headerLeft}>
            <button
              type="button"
              className={styles.hamburgerBtn}
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            <div className={styles.titleGroup}>
              <h1 className={styles.pageTitle}>Favorites</h1>
              <p className={styles.pageSubtitle}>
                {favorites.length} {favorites.length === 1 ? 'saved version' : 'saved versions'}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            {(['all', 'chords', 'lyrics'] as FavoritesFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                className={`${styles.actionBtn} ${filter === tab ? styles.openBtn : ''}`}
                onClick={() => setFilter(tab)}
                aria-pressed={filter === tab}
              >
                {tab === 'all' ? 'All' : tab === 'chords' ? 'Chords' : 'Lyrics'}
              </button>
            ))}
          </div>

          <div className={styles.searchWrap}>
            <svg className={styles.searchIcon} width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="search"
              className={styles.searchInput}
              placeholder="Search favorites by song title..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search favorites"
            />
            {searchQuery && (
              <button
                type="button"
                className={styles.clearSearchBtn}
                onClick={() => setSearchQuery('')}
                aria-label="Clear favorites search"
              >
                ✕
              </button>
            )}
          </div>
        </header>

        <div className={styles.workspaceBody}>
          <div className={styles.listPane}>
            {favorites.length === 0 ? (
              <div className={styles.emptyState}>
                <div className={styles.emptyIcon}>
                  <HeartIcon filled={false} size={36} />
                </div>
                <h2 className={styles.emptyTitle}>No favorites yet</h2>
                <p className={styles.emptyText}>
                  Tap the heart on any chord chart or lyrics sheet in your Library or viewer to keep it close at hand.
                </p>
                <button type="button" className={styles.primaryBtn} onClick={onNavigateLibrary}>
                  Browse Library
                </button>
              </div>
            ) : rows.length === 0 ? (
              <div className={styles.emptyState}>
                <h2 className={styles.emptyTitle}>No matching favorites</h2>
                <p className={styles.emptyText}>
                  No saved {filter === 'all' ? '' : `${filter} `}favorites match &ldquo;{searchQuery}&rdquo;.
                </p>
              </div>
            ) : (
              rows.map((row) => {
                const versions = [row.chords, row.lyrics].filter((v): v is EnrichedFavorite => Boolean(v));
                const anyUnavailable = versions.some((v) => !v.accessible);

                return (
                  <section key={row.groupKey} className={styles.songGroupCard} aria-label={row.songTitle}>
                    <div className={styles.bookmarkRow}>
                      <div className={styles.bookmarkMain}>
                        <div className={styles.songGroupTitleRow}>
                          <h2 className={styles.songGroupTitle}>{row.songTitle}</h2>
                          <span className={styles.folderBadge}>{row.folderName}</span>
                          {anyUnavailable && (
                            <span className={styles.unavailableBadge}>Unavailable</span>
                          )}
                        </div>
                        <div className={styles.bookmarkMeta}>
                          <span>{row.workspaceName}</span>
                        </div>
                      </div>

                      <div className={styles.bookmarkActions}>
                        {row.chords && (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <button
                              type="button"
                              className={`${styles.actionBtn} ${styles.openBtn}`}
                              disabled={!row.chords.accessible}
                              onClick={() => handleOpen(row.chords!)}
                            >
                              Chords
                            </button>
                            <button
                              type="button"
                              className={styles.actionBtn}
                              disabled={busyId === row.chords.favorite.id}
                              aria-label="Remove Chords from Favorites"
                              title="Remove from Favorites"
                              onClick={() => void handleRemove(row.chords!)}
                            >
                              <HeartIcon filled={true} size={16} />
                            </button>
                          </div>
                        )}

                        {row.lyrics && (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <button
                              type="button"
                              className={`${styles.actionBtn} ${styles.openBtn}`}
                              disabled={!row.lyrics.accessible}
                              onClick={() => handleOpen(row.lyrics!)}
                            >
                              Lyrics
                            </button>
                            <button
                              type="button"
                              className={styles.actionBtn}
                              disabled={busyId === row.lyrics.favorite.id}
                              aria-label="Remove Lyrics from Favorites"
                              title="Remove from Favorites"
                              onClick={() => void handleRemove(row.lyrics!)}
                            >
                              <HeartIcon filled={true} size={16} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </section>
                );
              })
            )}
          </div>
        </div>

        <nav className={styles.mobileBottomNav} aria-label="Mobile Navigation">
          <button type="button" className={styles.bottomNavItem} onClick={onNavigateHome}>
            <span>Home</span>
          </button>
          <button type="button" className={styles.bottomNavItem} onClick={onNavigateLibrary}>
            <span>Library</span>
          </button>
          <button type="button" className={styles.bottomNavItem} onClick={onNavigateSetlists}>
            <span>Setlists</span>
          </button>
          <button type="button" className={styles.bottomNavItem} onClick={() => setSidebarOpen(true)}>
            <span>Menu</span>
          </button>
        </nav>

        {toast && (
          <div className={styles.toastBar} role="status">
            <span>{toast.message}</span>
            {toast.undoFavorite && (
              <button type="button" className={styles.undoBtn} onClick={() => void handleUndo()}>
                Undo
              </button>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
