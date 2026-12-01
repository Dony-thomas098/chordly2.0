'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import styles from './bookmarks.module.css';
import { Sidebar } from '../shared/sidebar';
import type { Account, LibraryFolder, LibrarySong, SongBookmark, Workspace } from '../shared/types';
import { loadWorkspaceFolders, loadWorkspaceSongs } from '../shared/workspace-storage';
import {
  filterAndGroupBookmarks,
  resolveBookmarkDisplay,
  type EnrichedBookmark,
} from './bookmark-utils';

export interface BookmarksViewProps {
  account: Account | null;
  activeWorkspace: Workspace;
  songs: LibrarySong[];
  folders: LibraryFolder[];
  bookmarks: SongBookmark[];
  isOnline: boolean;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  scrollTop: number;
  onScrollTopChange: (top: number) => void;
  onNavigateHome: () => void;
  onNavigateLibrary: () => void;
  onNavigateSetlists: () => void;
  onNavigateFavorites?: () => void;
  onOpenLiveSync?: () => void;
  onSelectWorkspace?: (workspace: Workspace) => void;
  onOpenCreateJoinBand?: (tab?: 'create' | 'join') => void;
  onOpenManageBand?: (workspace: Workspace) => void;
  onDeleteBand?: (workspace: Workspace) => Promise<void> | void;
  onLeaveBand?: (workspace: Workspace) => Promise<void> | void;
  showAreaSwitcher?: boolean;
  currentArea?: 'chords' | 'lyrics';
  onAreaChange?: (area: 'chords' | 'lyrics') => void;
  onOpenBookmark: (bookmark: SongBookmark, song: LibrarySong) => void;
  onRenameBookmark: (bookmarkId: string, title: string | null) => Promise<SongBookmark>;
  onDeleteBookmark: (bookmarkId: string) => Promise<SongBookmark | null>;
  onRestoreBookmark: (bookmark: SongBookmark) => Promise<SongBookmark>;
}

export function BookmarksView({
  account,
  activeWorkspace,
  songs,
  folders,
  bookmarks,
  isOnline,
  searchQuery,
  onSearchQueryChange,
  scrollTop,
  onScrollTopChange,
  onNavigateHome,
  onNavigateLibrary,
  onNavigateSetlists,
  onNavigateFavorites,
  onOpenLiveSync,
  onSelectWorkspace,
  onOpenCreateJoinBand,
  onOpenManageBand,
  onDeleteBand,
  onLeaveBand,
  showAreaSwitcher,
  currentArea,
  onAreaChange,
  onOpenBookmark,
  onRenameBookmark,
  onDeleteBookmark,
  onRestoreBookmark,
}: BookmarksViewProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; undoBookmark?: SongBookmark | null } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Restore scroll position when returning from viewer
  useEffect(() => {
    if (listRef.current && scrollTop > 0) {
      listRef.current.scrollTop = scrollTop;
    }
    // Only run on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const showToastMessage = (message: string, undoBookmark?: SongBookmark | null) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setToast({ message, undoBookmark });
    undoTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 5500);
  };

  // Load cached songs & folders across all accessible workspaces so renamed/moved charts
  // always display and search using their current title and folder.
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
        const mergedSongs = [...chordsSongs];
        const seenSongIds = new Set(chordsSongs.map((s) => s.id));
        for (const ls of lyricsSongs) {
          if (!seenSongIds.has(ls.id)) mergedSongs.push(ls);
        }
        sMap[ws.id] = mergedSongs;
        fMap[ws.id] = [
          ...loadWorkspaceFolders(account, ws, 'chords'),
          ...loadWorkspaceFolders(account, ws, 'lyrics'),
        ];
      }
    }
    return { songsByWorkspace: sMap, foldersByWorkspace: fMap };
  }, [account, activeWorkspace, songs, folders]);

  const enriched = useMemo<EnrichedBookmark[]>(() => {
    const workspaces = account?.workspaces || [activeWorkspace];
    return bookmarks.map((b) =>
      resolveBookmarkDisplay(b, {
        songsByWorkspace,
        foldersByWorkspace,
        workspaces,
        activeWorkspaceId: activeWorkspace.id,
        activeSongs: songs,
        activeFolders: folders,
        isOnline,
      })
    );
  }, [bookmarks, account?.workspaces, activeWorkspace, songsByWorkspace, foldersByWorkspace, songs, folders, isOnline]);

  const groups = useMemo(
    () => filterAndGroupBookmarks(enriched, searchQuery),
    [enriched, searchQuery]
  );

  const selectedItem = useMemo(
    () => enriched.find((e) => e.bookmark.id === selectedId) ?? enriched[0] ?? null,
    [enriched, selectedId]
  );

  const handleOpen = (item: EnrichedBookmark) => {
    if (!item.accessible || !item.song) {
      showToastMessage(
        item.unavailableReason === 'revoked'
          ? 'You no longer have access to this chart.'
          : 'This chart is no longer available.'
      );
      return;
    }
    if (!isOnline && !item.offlineAvailable) {
      showToastMessage('This chart is not downloaded for offline viewing.');
      return;
    }
    onOpenBookmark(item.bookmark, item.song);
  };

  const handleStartRename = (item: EnrichedBookmark) => {
    if (!isOnline) {
      showToastMessage('A connection is required to rename bookmarks.');
      return;
    }
    setEditingId(item.bookmark.id);
    setEditingTitle(item.bookmark.title || '');
  };

  const handleSaveRename = async (bookmarkId: string) => {
    if (!isOnline) {
      showToastMessage('A connection is required to rename bookmarks.');
      return;
    }
    setBusyId(bookmarkId);
    try {
      await onRenameBookmark(bookmarkId, editingTitle.trim() || null);
      setEditingId(null);
      showToastMessage('Bookmark updated');
    } catch {
      showToastMessage('Could not rename bookmark. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (item: EnrichedBookmark) => {
    if (!isOnline) {
      showToastMessage('A connection is required to remove bookmarks.');
      return;
    }
    setBusyId(item.bookmark.id);
    try {
      const removed = await onDeleteBookmark(item.bookmark.id);
      if (selectedId === item.bookmark.id) setSelectedId(null);
      showToastMessage('Bookmark removed', removed);
    } catch {
      showToastMessage('Could not remove bookmark. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUndo = async () => {
    const target = toast?.undoBookmark;
    if (!target) return;
    setToast(null);
    try {
      await onRestoreBookmark(target);
      showToastMessage('Bookmark restored');
    } catch {
      showToastMessage('Could not restore bookmark.');
    }
  };

  return (
    <div className={styles.pageShell}>
      <Sidebar
        activeNav="bookmarks"
        sidebarOpen={sidebarOpen}
        onCloseSidebar={() => setSidebarOpen(false)}
        onNavigateHome={onNavigateHome}
        onNavigateLibrary={onNavigateLibrary}
        onNavigateSetlists={onNavigateSetlists}
        onNavigateFavorites={onNavigateFavorites}
        onNavigateBookmarks={() => setSidebarOpen(false)}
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
              <h1 className={styles.pageTitle}>Bookmarks</h1>
              <p className={styles.pageSubtitle}>
                {bookmarks.length} {bookmarks.length === 1 ? 'saved position' : 'saved positions'}
              </p>
            </div>
          </div>

          <div className={styles.searchWrap}>
            <svg className={styles.searchIcon} width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="search"
              className={styles.searchInput}
              placeholder="Search song, section, folder, or title..."
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              aria-label="Search bookmarks"
            />
            {searchQuery && (
              <button
                type="button"
                className={styles.clearSearchBtn}
                onClick={() => onSearchQueryChange('')}
                aria-label="Clear bookmark search"
              >
                ✕
              </button>
            )}
          </div>
        </header>

        {!isOnline && (
          <div className={styles.offlineBanner} role="status">
            <span>Offline mode: cached bookmarks can be viewed, and downloaded charts can be opened. A connection is required to add, rename, or remove bookmarks.</span>
          </div>
        )}

        <div className={styles.workspaceBody}>
          <div
            ref={listRef}
            className={styles.listPane}
            onScroll={(e) => onScrollTopChange(e.currentTarget.scrollTop)}
          >
            {bookmarks.length === 0 ? (
              <div className={styles.emptyState}>
                <div className={styles.emptyIcon}>🔖</div>
                <h2 className={styles.emptyTitle}>No bookmarks yet</h2>
                <p className={styles.emptyText}>
                  Save a song or specific section like Chorus or Bridge while viewing any chord chart to jump right back to it later.
                </p>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={onNavigateLibrary}
                >
                  Browse Library
                </button>
              </div>
            ) : groups.length === 0 ? (
              <div className={styles.emptyState}>
                <h2 className={styles.emptyTitle}>No matching bookmarks</h2>
                <p className={styles.emptyText}>
                  No saved bookmarks match &ldquo;{searchQuery}&rdquo;.
                </p>
                <button
                  type="button"
                  className={styles.actionBtn}
                  onClick={() => onSearchQueryChange('')}
                >
                  Clear search
                </button>
              </div>
            ) : (
              groups.map((group) => (
                <section
                  key={`${group.workspaceId}:${group.chartId}`}
                  className={styles.songGroupCard}
                  aria-label={group.songTitle}
                >
                  <div className={styles.songGroupHeader}>
                    <div className={styles.songGroupTitleRow}>
                      <h2 className={styles.songGroupTitle}>{group.songTitle}</h2>
                      <span className={styles.folderBadge}>{group.folderName}</span>
                    </div>
                    {!group.accessible && (
                      <span className={styles.unavailableBadge}>
                        {group.unavailableReason === 'revoked' ? 'Access revoked' : 'Chart deleted'}
                      </span>
                    )}
                  </div>

                  <div className={styles.bookmarkList}>
                    {group.items.map((item) => {
                      const isEditing = editingId === item.bookmark.id;
                      const isSelected = selectedItem?.bookmark.id === item.bookmark.id;
                      const canOpen = item.accessible && (isOnline || item.offlineAvailable);

                      return (
                        <div
                          key={item.bookmark.id}
                          className={`${styles.bookmarkRow} ${isSelected ? styles.bookmarkRowSelected : ''}`}
                          onClick={() => setSelectedId(item.bookmark.id)}
                        >
                          <div className={styles.bookmarkMain}>
                            <div className={styles.bookmarkTopLine}>
                              <span className={styles.targetPill}>{item.targetLabel}</span>
                              {item.bookmark.title && !isEditing && (
                                <span className={styles.bookmarkTitle}>{item.bookmark.title}</span>
                              )}
                            </div>

                            {isEditing ? (
                              <form
                                className={styles.renameInlineForm}
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void handleSaveRename(item.bookmark.id);
                                }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="text"
                                  className={styles.renameInput}
                                  value={editingTitle}
                                  onChange={(e) => setEditingTitle(e.target.value)}
                                  placeholder="Optional bookmark title..."
                                  autoFocus
                                  maxLength={120}
                                />
                                <button
                                  type="submit"
                                  className={`${styles.actionBtn} ${styles.openBtn}`}
                                  disabled={busyId === item.bookmark.id}
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  className={styles.actionBtn}
                                  onClick={() => setEditingId(null)}
                                >
                                  Cancel
                                </button>
                              </form>
                            ) : (
                              <div className={styles.bookmarkMeta}>
                                <span>{item.workspaceName}</span>
                                {!isOnline && item.accessible && !item.offlineAvailable && (
                                  <span>• Not downloaded offline</span>
                                )}
                                {!item.accessible && (
                                  <span>
                                    • {item.unavailableReason === 'revoked' ? 'Chart access revoked' : 'Chart unavailable'}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div
                            className={styles.bookmarkActions}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className={`${styles.actionBtn} ${styles.openBtn}`}
                              disabled={!canOpen}
                              title={
                                !item.accessible
                                  ? 'Chart is unavailable'
                                  : !isOnline && !item.offlineAvailable
                                    ? 'Download chart to open offline'
                                    : `Open ${item.songTitle} (${item.targetLabel})`
                              }
                              onClick={() => handleOpen(item)}
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              className={styles.actionBtn}
                              disabled={!isOnline || busyId === item.bookmark.id}
                              onClick={() => handleStartRename(item)}
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              className={`${styles.actionBtn} ${styles.dangerBtn}`}
                              disabled={!isOnline || busyId === item.bookmark.id}
                              onClick={() => void handleRemove(item)}
                            >
                              Remove Bookmark
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))
            )}
          </div>

          {selectedItem && (
            <aside className={styles.detailPane} aria-label="Bookmark details">
              <div className={styles.titleGroup}>
                <h2 className={styles.songGroupTitle}>{selectedItem.songTitle}</h2>
                <p className={styles.pageSubtitle}>
                  {selectedItem.workspaceName} • {selectedItem.folderName}
                </p>
              </div>
              <div>
                <span className={styles.targetPill}>{selectedItem.targetLabel}</span>
              </div>
              {selectedItem.bookmark.title && (
                <div>
                  <div className={styles.pageSubtitle}>Bookmark Title</div>
                  <div className={styles.bookmarkTitle}>{selectedItem.bookmark.title}</div>
                </div>
              )}
              <div className={styles.bookmarkMeta}>
                Saved {new Date(selectedItem.bookmark.updatedAt).toLocaleDateString()}
              </div>
              <div className={styles.bookmarkActions} style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`${styles.actionBtn} ${styles.openBtn}`}
                  disabled={!selectedItem.accessible || (!isOnline && !selectedItem.offlineAvailable)}
                  onClick={() => handleOpen(selectedItem)}
                >
                  Open Chart
                </button>
                <button
                  type="button"
                  className={styles.actionBtn}
                  disabled={!isOnline}
                  onClick={() => handleStartRename(selectedItem)}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className={`${styles.actionBtn} ${styles.dangerBtn}`}
                  disabled={!isOnline}
                  onClick={() => void handleRemove(selectedItem)}
                >
                  Remove
                </button>
              </div>
            </aside>
          )}
        </div>

        {/* Phone bottom nav: keeps existing 4-tab layout without adding an extra permanent tab */}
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
            {toast.undoBookmark && (
              <button
                type="button"
                className={styles.undoBtn}
                onClick={() => void handleUndo()}
              >
                Undo
              </button>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
