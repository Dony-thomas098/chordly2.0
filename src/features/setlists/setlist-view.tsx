'use client';

import { capitalizeName } from '../shared/display-name';
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import styles from './setlist.module.css';
import { MobileBottomNav } from '../shared/mobile-bottom-nav';
import { Sidebar } from '../shared/sidebar';
import type { Workspace, Account } from '../shared/types';
import type { LibraryFolder, LibrarySong, LibrarySetlist } from '../library/library-view';
import { SetlistPresent } from './setlist-present';
import { SetlistTimer } from './setlist-timer';
import { saveNavState } from '../shared/nav-state';
import { resolveHierarchicalBack } from '../shared/hierarchical-nav';
import { saveOfflineSetlistSnapshot, isSetlistPreparedOffline, type OfflineSetlistSnapshot } from '../library/offline-chart';
import { canPrintArea } from '../print/print-permissions';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

export interface SetlistViewProps {
  account: Account;
  activeWorkspace: Workspace;
  mode: 'chords' | 'lyrics';
  onSelectWorkspace: (workspace: Workspace) => void;
  onModeChange: (mode: 'chords' | 'lyrics') => void;
  onBackHome: () => void;
  onRegisterBackHandler?: (fn: (() => boolean) | null) => void;
  onOpenLibrary: (folderId?: string | null, action?: 'newSong' | 'newFolder' | null) => void;
  onOpenFavorites?: () => void;
  onOpenBookmarks?: () => void;
  onOpenSong?: (
    title: string,
    fromRecent?: boolean,
    targetMode?: 'chords' | 'lyrics',
    fromSetlist?: boolean,
    fromSetlistId?: string | null,
    targetSongId?: string | null
  ) => void;
  onOpenPrint?: (setlist?: LibrarySetlist) => void;
  api: Api;
  songs: LibrarySong[];
  folders: LibraryFolder[];
  setlists: LibrarySetlist[];
  onUpdateSetlists: (updater: LibrarySetlist[] | ((prev: LibrarySetlist[]) => LibrarySetlist[])) => void;
  onDeleteSong?: (songIdOrTitle: string) => void;
  onOpenCreateJoinBand?: (tab?: 'create' | 'join') => void;
  onOpenManageBand?: (workspace: Workspace) => void;
  onDeleteBand?: (workspace: Workspace) => Promise<void> | void;
  onLeaveBand?: (workspace: Workspace) => Promise<void> | void;
  showAreaSwitcher?: boolean;
  canManageArea?: boolean;
  initialSetlistId?: string | null;
  initialPresentId?: string | null;
  onOpenLiveSync?: (setlist?: LibrarySetlist) => void;
  onOpenTools?: () => void;
}

export function SetlistView({
  account,
  activeWorkspace,
  mode,
  onSelectWorkspace,
  onModeChange,
  onBackHome,
  onRegisterBackHandler,
  onOpenLibrary,
  onOpenFavorites,
  onOpenBookmarks,
  onOpenSong,
  onOpenPrint,
  api,
  songs,
  folders,
  setlists,
  onUpdateSetlists,
  onDeleteSong,
  onOpenCreateJoinBand,
  onOpenManageBand,
  onDeleteBand,
  onLeaveBand,
  showAreaSwitcher = true,
  canManageArea = true,
  initialSetlistId,
  initialPresentId,
  onOpenLiveSync,
  onOpenTools,
}: SetlistViewProps) {
  const [filterTab, setFilterTab] = useState<'all' | 'mine' | 'shared' | 'favorites'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'name' | 'count'>('updated');
  const pinStorageKey = `chordly:pinned-setlists:${account.userId}:${activeWorkspace.id}:${mode}`;
  const [pinnedSetlistIds, setPinnedSetlistIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(pinStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(pinStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setPinnedSetlistIds(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
    } catch {
      setPinnedSetlistIds([]);
    }
  }, [pinStorageKey]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Active selected setlist
  const [selectedSetlistId, setSelectedSetlistId] = useState<string | null>(() => {
    return initialSetlistId || null;
  });

  // Keep selected setlist in sync when initialSetlistId prop changes
  useEffect(() => {
    if (initialSetlistId) {
      setSelectedSetlistId(initialSetlistId);
      setMobileScreen('detail');
    } else {
      setSelectedSetlistId(null);
      setMobileScreen('deck');
    }
  }, [initialSetlistId]);

  // Dedicated Presentation Mode State
  const [presentationSetlist, setPresentationSetlist] = useState<LibrarySetlist | null>(() => {
    if (initialPresentId) {
      const match = setlists.find((s) => s.id === initialPresentId);
      if (match) return match;
    }
    return null;
  });

  // Track which initialPresentId we have already auto-opened so exiting never re-opens it
  const appliedInitialPresentRef = useRef<string | null>(null);

  // Keep presentation setlist synced when setlists arrive or initialPresentId changes
  useEffect(() => {
    if (!initialPresentId) {
      appliedInitialPresentRef.current = null;
      return;
    }
    if (appliedInitialPresentRef.current === initialPresentId) return;
    if (setlists.length > 0) {
      const match = setlists.find((s) => s.id === initialPresentId);
      if (match) {
        appliedInitialPresentRef.current = initialPresentId;
        setPresentationSetlist(match);
      }
    }
  }, [initialPresentId, setlists]);

  // Modals
  const [activeModal, setActiveModal] = useState<'create' | 'edit' | 'addSongs' | 'deleteConfirm' | null>(null);
  const [editingSetlist, setEditingSetlist] = useState<LibrarySetlist | null>(null);
  const [deletingSetlist, setDeletingSetlist] = useState<LibrarySetlist | null>(null);
  const [modalTitle, setModalTitle] = useState('');
  const [modalDescription, setModalDescription] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Dropdown action menu state for each setlist card
  const [activeMenuSetlistId, setActiveMenuSetlistId] = useState<string | null>(null);
  const [setlistMenuAnchor, setSetlistMenuAnchor] = useState<{
    top: number;
    bottom: number;
    left: number;
    right: number;
  } | null>(null);

  // Close card action menu on outside click or scroll
  useEffect(() => {
    if (!activeMenuSetlistId) return;
    const handleOutside = () => {
      setActiveMenuSetlistId(null);
      setSetlistMenuAnchor(null);
    };
    window.addEventListener('click', handleOutside);
    window.addEventListener('scroll', handleOutside, true);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('scroll', handleOutside, true);
    };
  }, [activeMenuSetlistId]);

  // Mobile drilldown screen state: 'deck' (all setlist cards) vs 'detail' (selected setlist songs)
  const [mobileScreen, setMobileScreen] = useState<'deck' | 'detail'>(() => {
    return initialSetlistId ? 'detail' : 'deck';
  });

  // Screen size detection for responsive mobile drilldown vs desktop dual-pane
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    return typeof window !== 'undefined' ? window.innerWidth <= 900 : false;
  });

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 900);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Keep mobileScreen in sync when initialSetlistId prop changes
  useEffect(() => {
    if (initialSetlistId) {
      setMobileScreen('detail');
    } else {
      setMobileScreen('deck');
    }
  }, [initialSetlistId]);

  const handleSelectSetlist = useCallback((stlId: string) => {
    setSelectedSetlistId(stlId);
    setMobileScreen('detail');
    saveNavState({ screen: 'setlists', setlistId: stlId, mode });
  }, [mode]);

  const handleBackToDeck = useCallback(() => {
    setMobileScreen('deck');
    saveNavState({ screen: 'setlists', setlistId: null, mode });
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('setlist');
      window.history.replaceState({ screen: 'setlists', mobileScreen: 'deck', chordlyNavGuard: true }, '', url.toString());
    }
  }, [mode]);

  // Register parent-based hierarchical back handler with StudioProvider
  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (activeModal !== null) {
        setActiveModal(null);
        return true;
      }
      if (activeMenuSetlistId !== null) {
        setActiveMenuSetlistId(null);
        return true;
      }
      const action = resolveHierarchicalBack({
        screen: 'setlists',
        setlistLevel: presentationSetlist ? 'present' : mobileScreen,
        selectedSetlistId,
      });
      if (action.type === 'close_setlist_present') {
        setPresentationSetlist(null);
        return true;
      }
      if (action.type === 'go_setlists_main') {
        handleBackToDeck();
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [onRegisterBackHandler, activeModal, activeMenuSetlistId, presentationSetlist, mobileScreen, selectedSetlistId, handleBackToDeck]);

  // Add Songs Picker Modal State
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerFolderId, setPickerFolderId] = useState<string>('all');
  const [selectedPickerSongIds, setSelectedPickerSongIds] = useState<string[]>([]);

  // Drag and drop state
  const [draggedSongIndex, setDraggedSongIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const touchStartYRef = useRef<number>(0);
  const touchActiveIdxRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  const handlePrepareOffline = useCallback(
    async (targetSetlist: LibrarySetlist) => {
      if (!targetSetlist.songs || targetSetlist.songs.length === 0) {
        showToast('Add songs to this setlist before preparing offline');
        return;
      }
      try {
        showToast(`Preparing "${targetSetlist.name}" for offline use...`);
        const folderMap = new Map(folders.map((f) => [f.id, f.name]));
        const entries = [];
        let readyCount = 0;

        for (let i = 0; i < targetSetlist.songs.length; i++) {
          const songId = targetSetlist.songs[i];
          let song = songs.find((s) => s.id === songId && !s.trashed_at);

          // If content missing and API available, fetch detail
          if (song && api && activeWorkspace?.id && !activeWorkspace.id.startsWith('ws-demo')) {
            const isLyrics = mode === 'lyrics' || song.mode === 'lyrics';
            const hasContent = isLyrics
              ? Boolean(song.lyrics || song.content?.rawText || song.content?.text)
              : Boolean((song.content?.sections && (song.content.sections as any[]).length > 0) || song.content?.text || song.content?.rawText);

            if (!hasContent) {
              try {
                const endpoint = isLyrics
                  ? `/workspaces/${activeWorkspace.id}/lyrics/${song.id}`
                  : `/workspaces/${activeWorkspace.id}/charts/${song.id}`;
                const detail = await api<any>(endpoint);
                if (detail) {
                  song = { ...song, ...detail, content: detail.content || song.content, lyrics: detail.lyrics || song.lyrics };
                }
              } catch {}
            }
          }

          const isAvail = Boolean(song);
          if (isAvail) readyCount++;
          entries.push({
            position: i + 1,
            songId,
            title: song?.title || `Song ${i + 1}`,
            folderLabel: song?.folder_id ? folderMap.get(song.folder_id) || 'Folder' : 'Unfiled',
            available: isAvail,
            song: song || undefined,
            keyOverride: targetSetlist.songOverrides?.[songId]?.key,
            bpmOverride: targetSetlist.songOverrides?.[songId]?.bpm,
          });
        }

        const snapshot: OfflineSetlistSnapshot = {
          accountId: account?.userId,
          workspaceId: activeWorkspace.id,
          mode,
          setlistId: targetSetlist.id,
          setlistName: targetSetlist.name,
          revision: targetSetlist.revision || 1,
          savedAt: Date.now(),
          entries,
        };

        saveOfflineSetlistSnapshot(snapshot);
        showToast(`"${targetSetlist.name}" ready for offline use! (${readyCount}/${targetSetlist.songs.length} songs cached)`);
      } catch {
        showToast('Failed to prepare setlist for offline use');
      }
    },
    [songs, folders, api, activeWorkspace, mode, account?.userId, showToast]
  );

  // Filter setlists according to mode (chords vs lyrics)
  const modeFilteredSetlists = useMemo(() => {
    return setlists.filter((s) => {
      if (s.mode) return s.mode === mode;
      // Default setlists without mode assume chords
      return mode === 'chords';
    });
  }, [setlists, mode]);

  // Apply tab filter, search query, and sort
  const displaySetlists = useMemo(() => {
    let result = modeFilteredSetlists.filter((stl) => {
      if (filterTab === 'favorites' && !stl.isFavorite) return false;
      if (filterTab === 'shared' && activeWorkspace.kind !== 'band') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = stl.name.toLowerCase().includes(q);
        const matchesDesc = stl.description?.toLowerCase().includes(q);
        return matchesName || matchesDesc;
      }
      return true;
    });

    if (sortBy === 'updated') {
      result.sort((a, b) => (b.updatedTimestamp || 0) - (a.updatedTimestamp || 0));
    } else if (sortBy === 'name') {
      result.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortBy === 'count') {
      result.sort((a, b) => (b.songs?.length || b.songsCount || 0) - (a.songs?.length || a.songsCount || 0));
    }

    // Keep pinned setlists at the top of the list
    const pinnedSet = new Set(pinnedSetlistIds);
    result.sort((a, b) => {
      const aPinned = Boolean(a.isPinned || pinnedSet.has(a.id)) ? 1 : 0;
      const bPinned = Boolean(b.isPinned || pinnedSet.has(b.id)) ? 1 : 0;
      return bPinned - aPinned;
    });

    return result;
  }, [modeFilteredSetlists, filterTab, searchQuery, sortBy, activeWorkspace.kind, pinnedSetlistIds]);

  // Active Setlist object
  const activeSetlist = useMemo(() => {
    if (!selectedSetlistId) return displaySetlists[0] || null;
    return modeFilteredSetlists.find((s) => s.id === selectedSetlistId) || displaySetlists[0] || null;
  }, [selectedSetlistId, modeFilteredSetlists, displaySetlists]);
  const timerStorageKey = activeSetlist
    ? `chordly:setlist-timer:${account.userId}:${activeWorkspace.id}:${mode}:${activeSetlist.id}`
    : null;

  // Active Setlist song objects (only valid created files, deduplicated, excluding trashed)
  const activeQueueSongs = useMemo(() => {
    if (!activeSetlist || !activeSetlist.songs) return [];
    const seenIds = new Set<string>();
    const seenTitles = new Set<string>();
    const result: LibrarySong[] = [];

    for (const id of activeSetlist.songs) {
      if (!id || seenIds.has(id)) continue;
      const song = songs.find((s) => s.id === id && !s.trashed_at);
      if (!song) continue;

      const normTitle = song.title.toLowerCase().trim();
      if (seenTitles.has(normTitle)) continue;

      // Ensure mode isolation (chords vs lyrics)
      const isLyrics = song.mode === 'lyrics' || (Boolean(song.lyrics) && (!song.content?.sections || (song.content?.sections as any[]).length === 0) && !song.key);
      if (mode === 'lyrics') {
        if (!isLyrics && song.mode !== 'lyrics') continue;
      } else {
        if (isLyrics && song.mode !== 'chords') continue;
      }

      seenIds.add(song.id);
      seenTitles.add(normTitle);
      result.push(song);
    }

    return result;
  }, [activeSetlist, songs, mode]);

  // Only remove song IDs explicitly marked as trashed in memory; never drop IDs simply because
  // `songs` hasn't finished loading yet (which previously caused existing setlist songs to get lost).
  useEffect(() => {
    if (!activeSetlist || !activeSetlist.songs || activeSetlist.songs.length === 0 || songs.length === 0) return;
    const songById = new Map(songs.map((s) => [s.id, s]));
    const cleanIds = activeSetlist.songs.filter((id) => {
      const match = songById.get(id);
      return !match || !match.trashed_at;
    });
    if (cleanIds.length !== activeSetlist.songs.length) {
      onUpdateSetlists((prev) =>
        prev.map((s) =>
          s.id === activeSetlist.id
            ? {
                ...s,
                songs: cleanIds,
                songsCount: cleanIds.length,
                updatedAt: 'Just now',
                updatedTimestamp: Date.now(),
              }
            : s
        )
      );
    }
  }, [activeSetlist, songs, onUpdateSetlists]);

  const pendingCreatesRef = useRef<Map<string, Promise<{ id: string; revision: number } | null>>>(new Map());

  const syncSetlistToBackend = useCallback(
    async (targetSetlist: LibrarySetlist, nextSongs: string[], nextName?: string) => {
      if (!activeWorkspace?.id) return;
      let targetId = targetSetlist.id;
      let targetRev = targetSetlist.revision || 1;
      const pending = pendingCreatesRef.current.get(targetId);
      if (pending) {
        const resolved = await pending;
        if (!resolved?.id) return;
        targetId = resolved.id;
        targetRev = resolved.revision || 1;
      }
      if (targetId.startsWith('stl-')) return;
      const listEndpoint =
        mode === 'lyrics'
          ? `workspaces/${activeWorkspace.id}/lyric-setlists`
          : `workspaces/${activeWorkspace.id}/setlists`;
      const endpoint = `${listEndpoint}/${targetId}`;
      const trimmedName = (nextName ?? targetSetlist.name).trim();
      try {
        const res = await api<{ revision?: number }>(
          endpoint,
          { name: trimmedName, songs: nextSongs, revision: targetRev },
          'PATCH'
        );
        if (res?.revision) {
          onUpdateSetlists((prev) =>
            prev.map((s) => (s.id === targetId ? { ...s, revision: res.revision! } : s))
          );
        }
      } catch (err: unknown) {
        const status = (err as { status?: number } | null)?.status;
        if (status === 409) {
          try {
            const serverRows = await api<Array<{ id: string; revision?: number }>>(listEndpoint);
            const freshRow = Array.isArray(serverRows)
              ? serverRows.find((r) => r.id === targetId)
              : undefined;
            if (freshRow?.revision) {
              const retried = await api<{ revision?: number }>(
                endpoint,
                { name: trimmedName, songs: nextSongs, revision: freshRow.revision },
                'PATCH'
              );
              if (retried?.revision) {
                onUpdateSetlists((prev) =>
                  prev.map((s) => (s.id === targetId ? { ...s, revision: retried.revision! } : s))
                );
              }
              return;
            }
          } catch {}
        }
        showToast('Could not save setlist changes — check connection or press Refresh');
      }
    },
    [activeWorkspace?.id, api, mode, onUpdateSetlists, showToast]
  );

  const handleRefreshSetlists = useCallback(async () => {
    if (!activeWorkspace?.id || isRefreshing) return;
    setIsRefreshing(true);
    const endpoint =
      mode === 'lyrics'
        ? `workspaces/${activeWorkspace.id}/lyric-setlists`
        : `workspaces/${activeWorkspace.id}/setlists`;
    try {
      const serverRows = await api<Array<{ id: string; name: string; revision?: number; songs?: string[] }>>(endpoint);
      if (!Array.isArray(serverRows)) {
        throw new Error('Invalid server response');
      }
      const isUuid = (val: string) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
      const normalized: LibrarySetlist[] = serverRows.map((row) => {
        const songIds = Array.isArray(row.songs) ? row.songs : [];
        return {
          id: row.id,
          name: row.name,
          songs: songIds,
          songsCount: songIds.length,
          mode,
          revision: row.revision ?? 1,
          workspaceId: activeWorkspace.id,
          updatedAt: 'Synced',
          updatedTimestamp: Date.now(),
        };
      });
      onUpdateSetlists((prev) => {
        const serverById = new Map(normalized.map((s) => [s.id, s]));
        const prevById = new Map(prev.map((p) => [p.id, p]));
        const merged: LibrarySetlist[] = normalized.map((srv) => {
          const loc = prevById.get(srv.id);
          return {
            ...srv,
            description: loc?.description,
            isFavorite: loc?.isFavorite,
            songOverrides: loc?.songOverrides,
          };
        });
        for (const loc of prev) {
          if (serverById.has(loc.id)) continue;
          if (loc.mode && loc.mode !== mode) continue;
          if (activeWorkspace.kind !== 'band' || !isUuid(loc.id)) {
            merged.push(loc);
          }
        }
        return merged;
      });
      showToast('Setlists synced');
    } catch {
      showToast('Could not refresh setlists — check connection');
    } finally {
      setIsRefreshing(false);
    }
  }, [activeWorkspace?.id, activeWorkspace?.kind, api, isRefreshing, mode, onUpdateSetlists, showToast]);

  // Create new setlist handler
  const handleCreateSetlist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalTitle.trim()) return;

    const tempId = 'stl-' + Date.now();
    const isBand = activeWorkspace.kind === 'band';
    const newSetlist: LibrarySetlist = {
      id: tempId,
      name: modalTitle.trim(),
      description: modalDescription.trim() || undefined,
      songsCount: 0,
      songs: [],
      mode,
      isFavorite: false,
      updatedAt: 'Just now',
      updatedTimestamp: Date.now(),
      workspaceId: activeWorkspace.id,
      revision: 1,
    };

    onUpdateSetlists((prev) => [newSetlist, ...prev]);
    setSelectedSetlistId(tempId);
    setMobileScreen('detail');
    setActiveModal(null);
    setModalTitle('');
    setModalDescription('');

    // Sync with backend API and adopt the server UUID
    const endpoint =
      mode === 'lyrics'
        ? `workspaces/${activeWorkspace.id}/lyric-setlists`
        : `workspaces/${activeWorkspace.id}/setlists`;
    const createPromise = api<{ id?: string; revision?: number }>(
      endpoint,
      { name: newSetlist.name, songs: [] },
      'POST'
    )
      .then((created) => {
        if (!created?.id) {
          throw new Error('Missing server setlist ID');
        }
        const resolved = { id: created.id, revision: created.revision ?? 1 };
        onUpdateSetlists((prev) =>
          prev.map((stl) =>
            stl.id === tempId
              ? { ...stl, id: resolved.id, revision: resolved.revision }
              : stl
          )
        );
        setSelectedSetlistId((cur) => (cur === tempId ? resolved.id : cur));
        showToast(`Created setlist "${newSetlist.name}"`);
        return resolved;
      })
      .catch((err) => {
        if (isBand) {
          onUpdateSetlists((prev) => prev.filter((stl) => stl.id !== tempId));
          setSelectedSetlistId((cur) => (cur === tempId ? null : cur));
          setMobileScreen('deck');
          const msg =
            err instanceof Error && err.name === 'AbortError'
              ? 'Request timed out — please try again'
              : err instanceof Error && err.message
              ? err.message
              : 'check permissions or connection';
          showToast(`Failed to create band setlist (${msg})`);
        } else {
          showToast(`Created setlist "${newSetlist.name}" (saved locally)`);
        }
        return null;
      })
      .finally(() => {
        pendingCreatesRef.current.delete(tempId);
      });
    pendingCreatesRef.current.set(tempId, createPromise);
  };

  // Edit Setlist details handler
  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSetlist || !modalTitle.trim()) return;

    const updatedName = modalTitle.trim();
    const updatedDesc = modalDescription.trim() || undefined;

    onUpdateSetlists((prev) =>
      prev.map((stl) =>
        stl.id === editingSetlist.id
          ? {
              ...stl,
              name: updatedName,
              description: updatedDesc,
              updatedAt: 'Just now',
              updatedTimestamp: Date.now(),
            }
          : stl
      )
    );

    setActiveModal(null);
    setEditingSetlist(null);
    showToast(`Setlist updated`);

    void syncSetlistToBackend(editingSetlist, editingSetlist.songs || [], updatedName);
  };

  // Duplicate Setlist
  const handleDuplicateSetlist = (stl: LibrarySetlist) => {
    const tempId = 'stl-' + Date.now();
    const isBand = activeWorkspace.kind === 'band';
    const copySongs = [...(stl.songs || [])];
    const copy: LibrarySetlist = {
      ...stl,
      id: tempId,
      name: `${stl.name} (Copy)`,
      songs: copySongs,
      songsCount: copySongs.length,
      revision: 1,
      workspaceId: activeWorkspace.id,
      updatedAt: 'Just now',
      updatedTimestamp: Date.now(),
    };

    onUpdateSetlists((prev) => [copy, ...prev]);
    setSelectedSetlistId(copy.id);
    setMobileScreen('detail');

    const endpoint =
      mode === 'lyrics'
        ? `workspaces/${activeWorkspace.id}/lyric-setlists`
        : `workspaces/${activeWorkspace.id}/setlists`;
    const isUuid = (val: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
    const createPromise = api<{ id?: string; revision?: number }>(
      endpoint,
      { name: copy.name, songs: copySongs.filter(isUuid) },
      'POST'
    )
      .then((created) => {
        if (!created?.id) {
          throw new Error('Missing server setlist ID');
        }
        const resolved = { id: created.id, revision: created.revision ?? 1 };
        onUpdateSetlists((prev) =>
          prev.map((item) =>
            item.id === tempId
              ? { ...item, id: resolved.id, revision: resolved.revision }
              : item
          )
        );
        setSelectedSetlistId((cur) => (cur === tempId ? resolved.id : cur));
        showToast(`Duplicated "${stl.name}"`);
        return resolved;
      })
      .catch((err) => {
        if (isBand) {
          onUpdateSetlists((prev) => prev.filter((item) => item.id !== tempId));
          setSelectedSetlistId((cur) => (cur === tempId ? stl.id : cur));
          const msg = err instanceof Error && err.message ? err.message : 'check permissions or connection';
          showToast(`Failed to duplicate band setlist (${msg})`);
        } else {
          showToast(`Duplicated "${stl.name}" (saved locally)`);
        }
        return null;
      })
      .finally(() => {
        pendingCreatesRef.current.delete(tempId);
      });
    pendingCreatesRef.current.set(tempId, createPromise);
  };

  // Toggle Favorite
  const handleToggleFavorite = (stlId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    onUpdateSetlists((prev) =>
      prev.map((stl) =>
        stl.id === stlId ? { ...stl, isFavorite: !stl.isFavorite } : stl
      )
    );
  };

  // Toggle Pin (keeps setlist at top of list)
  const handleTogglePin = (stlId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const target = setlists.find((s) => s.id === stlId);
    const currentlyPinned = Boolean(target?.isPinned || pinnedSetlistIds.includes(stlId));
    const nextPinned = !currentlyPinned;
    setPinnedSetlistIds((prev) => {
      const next = nextPinned
        ? Array.from(new Set([stlId, ...prev]))
        : prev.filter((id) => id !== stlId);
      try {
        localStorage.setItem(pinStorageKey, JSON.stringify(next));
      } catch {}
      return next;
    });
    onUpdateSetlists((prev) =>
      prev.map((stl) => (stl.id === stlId ? { ...stl, isPinned: nextPinned } : stl))
    );
    if (target) {
      showToast(nextPinned ? `Pinned "${target.name}"` : `Unpinned "${target.name}"`);
    }
  };

  // Delete Setlist
  const handleDeleteSetlist = (stlId: string) => {
    const target = setlists.find((s) => s.id === stlId);
    onUpdateSetlists((prev) => prev.filter((s) => s.id !== stlId));
    setActiveModal(null);
    setDeletingSetlist(null);
    if (selectedSetlistId === stlId) {
      setSelectedSetlistId(null);
      setMobileScreen('deck');
    }
    showToast(`Deleted setlist "${target?.name || ''}"`);

    const endpoint = mode === 'lyrics'
      ? `workspaces/${activeWorkspace.id}/lyric-setlists/${stlId}?revision=${target?.revision || 1}`
      : `workspaces/${activeWorkspace.id}/setlists/${stlId}`;
    api(endpoint, undefined, 'DELETE').catch(() => {});
  };

  // Reorder song in active setlist (move by offset -1 or +1)
  const handleMoveSong = (index: number, offset: number) => {
    if (!activeSetlist || !activeSetlist.songs) return;
    const targetIndex = index + offset;
    if (targetIndex < 0 || targetIndex >= activeSetlist.songs.length) return;

    const reordered = [...activeSetlist.songs];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    onUpdateSetlists((prev) =>
      prev.map((s) =>
        s.id === activeSetlist.id
          ? {
              ...s,
              songs: reordered,
              songsCount: reordered.length,
              updatedAt: 'Just now',
              updatedTimestamp: Date.now(),
            }
          : s
      )
    );
    void syncSetlistToBackend(activeSetlist, reordered);
  };

  // Drag and drop reordering
  const handleDragStart = (e: React.DragEvent, index: number) => {
    const target = e.target as HTMLElement;
    if (target.closest(`.${styles.rowActions}`)) {
      e.preventDefault();
      return;
    }
    setDraggedSongIndex(index);
    setDragOverIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', String(index));
    } catch {}
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (draggedSongIndex === null) return;
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDragEnter = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedSongIndex !== null && dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDrop = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    e.stopPropagation();
    if (draggedSongIndex === null || draggedSongIndex === targetIndex) {
      setDraggedSongIndex(null);
      setDragOverIndex(null);
      return;
    }
    if (!activeSetlist || !activeQueueSongs.length) return;

    const fromSong = activeQueueSongs[draggedSongIndex];
    const toSong = activeQueueSongs[targetIndex];
    if (!fromSong || !toSong) return;

    // Build the reordered queue of song IDs
    const reorderedAll = [...(activeSetlist.songs || [])];
    const fromPos = reorderedAll.indexOf(fromSong.id);
    const toPos = reorderedAll.indexOf(toSong.id);

    if (fromPos !== -1 && toPos !== -1) {
      const [moved] = reorderedAll.splice(fromPos, 1);
      reorderedAll.splice(toPos, 0, moved);
    } else {
      const queueIds = activeQueueSongs.map((s) => s.id);
      const [movedId] = queueIds.splice(draggedSongIndex, 1);
      queueIds.splice(targetIndex, 0, movedId);
      reorderedAll.length = 0;
      reorderedAll.push(...queueIds);
    }

    onUpdateSetlists((prev) =>
      prev.map((s) =>
        s.id === activeSetlist.id
          ? {
              ...s,
              songs: reorderedAll,
              songsCount: reorderedAll.length,
              updatedAt: 'Just now',
              updatedTimestamp: Date.now(),
            }
          : s
      )
    );

    setDraggedSongIndex(null);
    setDragOverIndex(null);
    showToast(`Moved "${fromSong.title}" to position ${targetIndex + 1}`);
    void syncSetlistToBackend(activeSetlist, reorderedAll);
  };

  const handleDragEnd = () => {
    setDraggedSongIndex(null);
    setDragOverIndex(null);
  };

  // Touch drag-and-drop for mobile/tablets
  const handleTouchStart = (e: React.TouchEvent, index: number) => {
    touchStartYRef.current = e.touches[0].clientY;
    touchActiveIdxRef.current = index;
    setDraggedSongIndex(index);
    setDragOverIndex(index);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchActiveIdxRef.current === null) return;
    const touch = e.touches[0];
    const el = document.elementFromPoint(touch.clientX, touch.clientY);
    const rowEl = el?.closest('[data-queue-index]');
    if (rowEl) {
      const targetIdx = parseInt(rowEl.getAttribute('data-queue-index') || '-1', 10);
      if (targetIdx >= 0 && targetIdx !== dragOverIndex) {
        setDragOverIndex(targetIdx);
      }
    }
  };

  const handleTouchEnd = () => {
    if (
      touchActiveIdxRef.current !== null &&
      dragOverIndex !== null &&
      touchActiveIdxRef.current !== dragOverIndex &&
      activeSetlist &&
      activeQueueSongs.length
    ) {
      const fromSong = activeQueueSongs[touchActiveIdxRef.current];
      const toSong = activeQueueSongs[dragOverIndex];
      if (fromSong && toSong) {
        const reorderedAll = [...(activeSetlist.songs || [])];
        const fromPos = reorderedAll.indexOf(fromSong.id);
        const toPos = reorderedAll.indexOf(toSong.id);

        if (fromPos !== -1 && toPos !== -1) {
          const [moved] = reorderedAll.splice(fromPos, 1);
          reorderedAll.splice(toPos, 0, moved);
        } else {
          const queueIds = activeQueueSongs.map((s) => s.id);
          const [movedId] = queueIds.splice(touchActiveIdxRef.current, 1);
          queueIds.splice(dragOverIndex, 0, movedId);
          reorderedAll.length = 0;
          reorderedAll.push(...queueIds);
        }

        onUpdateSetlists((prev) =>
          prev.map((s) =>
            s.id === activeSetlist.id
              ? {
                  ...s,
                  songs: reorderedAll,
                  songsCount: reorderedAll.length,
                  updatedAt: 'Just now',
                  updatedTimestamp: Date.now(),
                }
              : s
          )
        );
        showToast(`Moved "${fromSong.title}" to position ${dragOverIndex + 1}`);
      }
    }
    touchActiveIdxRef.current = null;
    setDraggedSongIndex(null);
    setDragOverIndex(null);
  };

  // Remove song from setlist (does NOT delete original song)
  const handleRemoveSongFromSetlist = (songId: string, songTitle: string) => {
    if (!activeSetlist || !activeSetlist.songs) return;
    const updatedSongs = activeSetlist.songs.filter((id) => id !== songId);

    onUpdateSetlists((prev) =>
      prev.map((s) =>
        s.id === activeSetlist.id
          ? {
              ...s,
              songs: updatedSongs,
              songsCount: updatedSongs.length,
              updatedAt: 'Just now',
              updatedTimestamp: Date.now(),
            }
          : s
      )
    );
    showToast(`Removed "${songTitle}" from setlist`);
    void syncSetlistToBackend(activeSetlist, updatedSongs);
  };

  // Add selected songs from picker modal
  const handleAddPickedSongs = () => {
    if (!activeSetlist || selectedPickerSongIds.length === 0) return;
    const currentSongs = activeSetlist.songs || [];
    const updatedSongs = [...currentSongs, ...selectedPickerSongIds];

    onUpdateSetlists((prev) =>
      prev.map((s) =>
        s.id === activeSetlist.id
          ? {
              ...s,
              songs: updatedSongs,
              songsCount: updatedSongs.length,
              updatedAt: 'Just now',
              updatedTimestamp: Date.now(),
            }
          : s
      )
    );

    showToast(`Added ${selectedPickerSongIds.length} songs to "${activeSetlist.name}"`);
    setActiveModal(null);
    setSelectedPickerSongIds([]);
    setPickerSearch('');
    void syncSetlistToBackend(activeSetlist, updatedSongs);
  };

  // Available songs for the picker (only unique created files, strictly matching active mode, deduplicated, excluding already added songs)
  const availableSongsForPicker = useMemo(() => {
    // Existing IDs and Titles in the current active setlist
    const existingIds = new Set(activeSetlist?.songs || []);
    const existingTitles = new Set(
      activeQueueSongs.map((s) => s.title.toLowerCase().trim())
    );

    // Map to hold unique songs by normalized title, removing bulk duplicate entries
    const uniqueByTitle = new Map<string, LibrarySong>();

    for (const s of songs) {
      // 1. Exclude trashed or purged test songs
      if (s.trashed_at || s.title.toLowerCase().trim() === 'test1') continue;

      // 2. Exclude songs already present in this setlist
      if (existingIds.has(s.id)) continue;
      const normTitle = s.title.toLowerCase().trim();
      if (normTitle === 'test1') continue;
      if (existingTitles.has(normTitle)) continue;

      // 3. Strict mode filtering (both Chords and Lyrics)
      const isLyrics = s.mode === 'lyrics' || (Boolean(s.lyrics) && (!s.content?.sections || (s.content?.sections as any[]).length === 0) && !s.key);
      if (mode === 'lyrics') {
        if (!isLyrics && s.mode !== 'lyrics') continue;
      } else {
        // Chords mode: exclude pure lyrics sheets
        if (isLyrics && s.mode !== 'chords') continue;
      }

      // 4. Folder filter
      if (pickerFolderId !== 'all') {
        if (pickerFolderId === 'root' && s.folder_id !== null) continue;
        if (pickerFolderId !== 'root' && s.folder_id !== pickerFolderId) continue;
      }

      // 5. Search query filter
      if (pickerSearch.trim()) {
        const q = pickerSearch.toLowerCase().trim();
        if (!normTitle.includes(q)) continue;
      }

      // 6. Deduplicate bulk/duplicate data: keep the most complete/recent unique file
      const existing = uniqueByTitle.get(normTitle);
      if (!existing) {
        uniqueByTitle.set(normTitle, s);
      } else {
        const sScore = (s.key ? 2 : 0) + (s.bpm ? 1 : 0) + (s.revision || 0);
        const existingScore = (existing.key ? 2 : 0) + (existing.bpm ? 1 : 0) + (existing.revision || 0);
        if (sScore > existingScore) {
          uniqueByTitle.set(normTitle, s);
        }
      }
    }

    return Array.from(uniqueByTitle.values()).sort((a, b) => a.title.localeCompare(b.title));
  }, [songs, activeSetlist?.songs, activeQueueSongs, mode, pickerFolderId, pickerSearch]);

  // Enter Full-screen Presentation View
  if (presentationSetlist) {
    const validSongs = presentationSetlist.songs?.filter((id) =>
      songs.some((s) => s.id === id && !s.trashed_at)
    ) || [];

    return (
      <SetlistPresent
        setlist={{
          ...presentationSetlist,
          songs: validSongs,
        }}
        songs={songs}
        folders={folders}
        activeWorkspace={activeWorkspace}
        mode={mode}
        api={api}
        onExit={() => {
          const exitId = presentationSetlist.id;
          setPresentationSetlist(null);
          setSelectedSetlistId(exitId);
          saveNavState({ screen: 'setlists', mode, setlistId: exitId, setlistPresentId: null });
        }}
      />
    );
  }

  return (
    <div className={styles.setlistContainer}>
      {/* UNIFIED APPLICATION SIDEBAR */}
      <Sidebar
        activeNav="setlists"
        sidebarOpen={sidebarOpen}
        onCloseSidebar={() => setSidebarOpen(false)}
        onNavigateHome={() => {
          setSidebarOpen(false);
          onBackHome();
        }}
        onNavigateLibrary={() => {
          setSidebarOpen(false);
          onOpenLibrary();
        }}
        onNavigateSetlists={() => {
          setSidebarOpen(false);
        }}
        onNavigateFavorites={onOpenFavorites ? () => {
          setSidebarOpen(false);
          onOpenFavorites();
        } : undefined}
        onNavigateBookmarks={onOpenBookmarks ? () => {
          setSidebarOpen(false);
          onOpenBookmarks();
        } : undefined}
        onOpenLiveSync={onOpenLiveSync}
        activeWorkspace={activeWorkspace}
        account={account}
        onSelectWorkspace={onSelectWorkspace}
        onOpenCreateJoinBand={onOpenCreateJoinBand}
        onOpenManageBand={onOpenManageBand}
        showAreaSwitcher={showAreaSwitcher}
        currentArea={mode}
        onAreaChange={onModeChange}
        onDeleteBand={onDeleteBand}
        onLeaveBand={onLeaveBand}
      />

      {/* Main Content */}
      <main className={styles.mainContent}>
        {/* Top Header Bar */}
        <header className={styles.topBar}>
          <div className={styles.topBarLeft}>
            <button
              type="button"
              className={styles.mobileMenuBtn}
              onClick={() => setSidebarOpen((prev) => !prev)}
              aria-label="Toggle menu"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>

            <div className={styles.headerTitleBlock}>
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <h1 className={styles.headerTitle}>Setlists</h1>
                {showAreaSwitcher && (
                  <div className={styles.modeTogglePill}>
                    <button
                      type="button"
                      className={`${styles.modeToggleBtn} ${mode === 'chords' ? styles.modeToggleBtnActive : ''}`}
                      onClick={() => onModeChange('chords')}
                    >
                      Chords
                    </button>
                    <button
                      type="button"
                      className={`${styles.modeToggleBtn} ${mode === 'lyrics' ? styles.modeToggleBtnActive : ''}`}
                      onClick={() => onModeChange('lyrics')}
                    >
                      Lyrics
                    </button>
                  </div>
                )}
              </div>
              <p className={styles.headerSubtitle}>
                Organize songs from any folder for rehearsal and performance
              </p>
            </div>
          </div>

          <div className={styles.topBarRight}>
            {/* Hierarchical Back Button (Module Sub-page -> Module Root -> Home) */}
            <button
              type="button"
              className={styles.backHomeBtn}
              onClick={() => {
                if (isMobile && mobileScreen === 'detail') {
                  handleBackToDeck();
                } else {
                  onBackHome();
                }
              }}
              title={isMobile && mobileScreen === 'detail' ? 'Back to All Setlists' : 'Back to Home'}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="19" y1="12" x2="5" y2="12"></line>
                <polyline points="12 19 5 12 12 5"></polyline>
              </svg>
              <span className={styles.backHomeText}>
                {isMobile && mobileScreen === 'detail' ? 'All Setlists' : 'Back to Home'}
              </span>
            </button>

            <button
              type="button"
              className={styles.backHomeBtn}
              onClick={() => void handleRefreshSetlists()}
              disabled={isRefreshing}
              title="Refresh setlists from server"
              aria-label="Refresh setlists"
              style={{ gap: '0.35rem', opacity: isRefreshing ? 0.65 : 1 }}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                style={{
                  transform: isRefreshing ? 'rotate(180deg)' : 'none',
                  transition: 'transform 0.35s ease',
                }}
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
              <span className={styles.backHomeText}>
                {isRefreshing ? 'Syncing…' : 'Refresh'}
              </span>
            </button>

            {(!isMobile || mobileScreen === 'deck') && (
              <button
                type="button"
                className={styles.newSetlistBtn}
                onClick={() => {
                  setModalTitle('');
                  setModalDescription('');
                  setActiveModal('create');
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                <span>New Setlist</span>
              </button>
            )}
          </div>
        </header>

        {/* Filter and Search Bar */}
        <div className={`${styles.filterBar} ${mobileScreen === 'detail' ? styles.hiddenOnMobile : ''}`}>
          <div className={styles.filterTabs}>
            <button
              type="button"
              className={`${styles.filterTab} ${filterTab === 'all' ? styles.filterTabActive : ''}`}
              onClick={() => setFilterTab('all')}
            >
              All
            </button>
            <button
              type="button"
              className={`${styles.filterTab} ${filterTab === 'mine' ? styles.filterTabActive : ''}`}
              onClick={() => setFilterTab('mine')}
            >
              My Setlists
            </button>
            <button
              type="button"
              className={`${styles.filterTab} ${filterTab === 'shared' ? styles.filterTabActive : ''}`}
              onClick={() => setFilterTab('shared')}
            >
              Shared with Me
            </button>
            <button
              type="button"
              className={`${styles.filterTab} ${filterTab === 'favorites' ? styles.filterTabActive : ''}`}
              onClick={() => setFilterTab('favorites')}
            >
              ★ Favorites
            </button>
          </div>

          <div className={styles.searchControls}>
            <div className={styles.searchInputWrapper}>
              <svg className={styles.searchIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="search"
                className={styles.searchInput}
                placeholder="Search setlists..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <select
              className={styles.sortSelect}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              aria-label="Sort setlists"
            >
              <option value="updated">Recently Updated</option>
              <option value="name">Name (A-Z)</option>
              <option value="count">Song Count</option>
            </select>
          </div>
        </div>

        {/* Master-Detail Split Workspace */}
        <div className={styles.splitWorkspace}>
          {/* Master Column: Setlist Cards */}
          <aside
            className={`${styles.masterPane} ${mobileScreen === 'detail' ? styles.hiddenOnMobile : ''}`}
            aria-label="Setlist Deck"
          >
            <div className={styles.masterHeader}>
              <span className={styles.masterCountText}>
                {displaySetlists.length} {displaySetlists.length === 1 ? 'Setlist' : 'Setlists'}
              </span>
            </div>

            <div className={styles.setlistListScroll}>
              {displaySetlists.length === 0 ? (
                <div style={{ padding: '2rem 1rem', textAlign: 'center', color: 'var(--nb-muted)', fontSize: '0.85rem' }}>
                  No setlists found. Click &quot;+ New Setlist&quot; to create one.
                </div>
              ) : (
                displaySetlists.map((stl) => {
                  const isSelected = activeSetlist?.id === stl.id;
                  const songCount = (stl.songs || []).filter((id) => songs.some((s) => s.id === id && !s.trashed_at)).length;
                  return (
                    <div
                      key={stl.id}
                      className={`${styles.setlistCard} ${isSelected ? styles.setlistCardActive : ''}`}
                      onClick={() => handleSelectSetlist(stl.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          handleSelectSetlist(stl.id);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                    >
                      <div className={styles.cardTopRow}>
                        <div className={styles.cardIconTitle}>
                          <div className={styles.setlistIconBadge}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M9 18V5l12-2v13" />
                              <circle cx="6" cy="18" r="3" />
                              <circle cx="18" cy="16" r="3" />
                            </svg>
                          </div>
                          <h3 className={styles.setlistCardName}>{capitalizeName(stl.name)}</h3>
                        </div>

                        <div className={styles.cardActionsGroup}>
                          <button
                            type="button"
                            className={`${styles.favoriteStarBtn} ${(stl.isPinned || pinnedSetlistIds.includes(stl.id)) ? styles.favoriteStarBtnActive : ''}`}
                            onClick={(e) => handleTogglePin(stl.id, e)}
                            title={(stl.isPinned || pinnedSetlistIds.includes(stl.id)) ? 'Unpin setlist' : 'Pin setlist to top'}
                            aria-label={(stl.isPinned || pinnedSetlistIds.includes(stl.id)) ? `Unpin ${stl.name}` : `Pin ${stl.name}`}
                            style={(stl.isPinned || pinnedSetlistIds.includes(stl.id)) ? { color: '#171717', background: '#b7ef16', borderRadius: '6px' } : undefined}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill={(stl.isPinned || pinnedSetlistIds.includes(stl.id)) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M12 17v5" />
                              <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
                            </svg>
                          </button>

                          <button
                            type="button"
                            className={`${styles.favoriteStarBtn} ${stl.isFavorite ? styles.favoriteStarBtnActive : ''}`}
                            onClick={(e) => handleToggleFavorite(stl.id, e)}
                            title={stl.isFavorite ? 'Remove Favorite' : 'Mark as Favorite'}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill={stl.isFavorite ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
                              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                            </svg>
                          </button>

                          <button
                            type="button"
                            className={`${styles.cardMoreBtn} ${activeMenuSetlistId === stl.id ? styles.cardMoreBtnActive : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (activeMenuSetlistId === stl.id) {
                                setActiveMenuSetlistId(null);
                                setSetlistMenuAnchor(null);
                              } else {
                                const r = e.currentTarget.getBoundingClientRect();
                                setSetlistMenuAnchor({
                                  top: r.top,
                                  bottom: r.bottom,
                                  left: r.left,
                                  right: r.right,
                                });
                                setActiveMenuSetlistId(stl.id);
                              }
                            }}
                            title="Setlist options (Rename, Duplicate, Print, Delete)"
                            aria-label={`Options for ${stl.name}`}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                              <circle cx="12" cy="5" r="2.2" />
                              <circle cx="12" cy="12" r="2.2" />
                              <circle cx="12" cy="19" r="2.2" />
                            </svg>
                          </button>
                        </div>
                      </div>

                      <div className={styles.cardMetaRow}>
                        <span className={styles.songCountPill}>
                          {songCount} {songCount === 1 ? 'Song' : 'Songs'}
                        </span>
                        <span>{stl.updatedAt || 'Recent'}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* Detail Column: Setlist Song Queue & Actions */}
          <section
            className={`${styles.detailPane} ${mobileScreen === 'detail' ? styles.visibleOnMobile : styles.hiddenOnMobile}`}
            aria-label="Setlist Song Queue"
          >
            {activeSetlist ? (
              <>
                <div className={styles.detailHeader}>
                  <button
                    type="button"
                    className={styles.mobileBackBtn}
                    onClick={handleBackToDeck}
                    title="Back to All Setlists"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <line x1="19" y1="12" x2="5" y2="12"></line>
                      <polyline points="12 19 5 12 12 5"></polyline>
                    </svg>
                    <span>All Setlists</span>
                  </button>

                  <div className={styles.detailHeaderInfo}>
                    <div className={styles.detailTitleRow}>
                      <h2 className={styles.detailTitle}>{capitalizeName(activeSetlist.name)}</h2>
                      <span className={styles.songCountPill}>
                        {activeQueueSongs.length} {activeQueueSongs.length === 1 ? 'Song' : 'Songs'}
                      </span>
                    </div>
                    {activeSetlist.description && (
                      <p className={styles.detailDescription}>{activeSetlist.description}</p>
                    )}
                  </div>

                  <div className={styles.detailToolbar}>
                    <button
                      type="button"
                      className={`${styles.toolBtn} ${styles.toolBtnPrimary}`}
                      onClick={() => {
                        setSelectedPickerSongIds([]);
                        setPickerSearch('');
                        setActiveModal('addSongs');
                      }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <line x1="12" y1="5" x2="12" y2="19" />
                        <line x1="5" y1="12" x2="19" y2="12" />
                      </svg>
                      <span>Add Songs</span>
                    </button>

                    <button
                      type="button"
                      className={styles.toolBtn}
                      onClick={() => {
                        setEditingSetlist(activeSetlist);
                        setModalTitle(activeSetlist.name);
                        setModalDescription(activeSetlist.description || '');
                        setActiveModal('edit');
                      }}
                      title="Edit Setlist details"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                      </svg>
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      className={styles.toolBtn}
                      onClick={() => handleDuplicateSetlist(activeSetlist)}
                      title="Duplicate setlist"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                      <span>Duplicate</span>
                    </button>

                    {canPrintArea(activeWorkspace, mode === 'lyrics' ? 'lyrics' : 'chords') && (
                      <button
                        type="button"
                        className={styles.toolBtn}
                        onClick={() => {
                          if (onOpenPrint) onOpenPrint(activeSetlist);
                          else window.print();
                        }}
                        title="Print or export setlist songs"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polyline points="6 9 6 2 18 2 18 9" />
                          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                          <rect x="6" y="14" width="12" height="8" />
                        </svg>
                        <span>Print</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className={styles.toolBtn}
                      onClick={() => {
                        setDeletingSetlist(activeSetlist);
                        setActiveModal('deleteConfirm');
                      }}
                      title="Delete this setlist"
                      style={{ color: '#f87171' }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                    </button>
                  </div>
                </div>

                {/* Queue Song List */}
                <div className={styles.queueBody}>
                  {timerStorageKey && activeQueueSongs.length > 0 && (
                    <SetlistTimer key={timerStorageKey} storageKey={timerStorageKey} songs={activeQueueSongs} />
                  )}
                  {activeQueueSongs.length === 0 ? (
                    <div className={styles.emptyQueueState}>
                      <div className={styles.emptyQueueIcon}>
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M9 18V5l12-2v13" />
                          <circle cx="6" cy="18" r="3" />
                          <circle cx="18" cy="16" r="3" />
                        </svg>
                      </div>
                      <h3 className={styles.emptyQueueTitle}>No songs added yet</h3>
                      <p className={styles.emptyQueueText}>
                        This setlist is currently empty. Click &quot;Add Songs&quot; above to pick charts or lyrics from any folder in this workspace.
                      </p>
                      <button
                        type="button"
                        className={styles.btnPrimary}
                        onClick={() => {
                          setSelectedPickerSongIds([]);
                          setPickerSearch('');
                          setActiveModal('addSongs');
                        }}
                      >
                        + Add Songs to Setlist
                      </button>
                    </div>
                  ) : (
                    <div className={styles.queueTable} role="list" aria-label="Song queue">
                      {activeQueueSongs.map((song, idx) => {
                        const folder = folders.find((f) => f.id === song.folder_id);
                        return (
                          <div
                            key={song.id}
                            data-queue-index={idx}
                            className={`${styles.queueRow} ${draggedSongIndex === idx ? styles.queueRowDragging : ''} ${dragOverIndex === idx && draggedSongIndex !== idx ? styles.queueRowDropTarget : ''}`}
                            draggable
                            onDragStart={(e) => handleDragStart(e, idx)}
                            onDragOver={(e) => handleDragOver(e, idx)}
                            onDragEnter={(e) => handleDragEnter(e, idx)}
                            onDrop={(e) => handleDrop(e, idx)}
                            onDragEnd={handleDragEnd}
                            role="listitem"
                            onClick={(e) => {
                              const target = e.target as HTMLElement;
                              if (target.closest(`.${styles.dragHandle}`) || target.closest(`.${styles.rowActions}`)) {
                                return;
                              }
                              const targetMode: 'chords' | 'lyrics' = mode === 'lyrics' ? 'lyrics' : 'chords';
                              onOpenSong?.(song.title, false, targetMode, true, activeSetlist?.id, song.id);
                            }}
                            style={{ cursor: 'pointer' }}
                          >
                            <span
                              className={styles.dragHandle}
                              title="Drag to reorder"
                              onTouchStart={(e) => handleTouchStart(e, idx)}
                              onTouchMove={handleTouchMove}
                              onTouchEnd={handleTouchEnd}
                              style={{ touchAction: 'none' }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                <circle cx="8" cy="6" r="2" />
                                <circle cx="16" cy="6" r="2" />
                                <circle cx="8" cy="12" r="2" />
                                <circle cx="16" cy="12" r="2" />
                                <circle cx="8" cy="18" r="2" />
                                <circle cx="16" cy="18" r="2" />
                              </svg>
                            </span>

                            <span className={styles.rowOrderIndex}>{idx + 1}</span>

                            <div className={styles.rowSongDetails}>
                              <span
                                className={styles.rowSongTitle}
                                onClick={() => {
                                  const targetMode: 'chords' | 'lyrics' = mode === 'lyrics' ? 'lyrics' : 'chords';
                                  onOpenSong?.(song.title, false, targetMode, true, activeSetlist?.id, song.id);
                                }}
                                title={`Open ${song.title}`}
                              >
                                {capitalizeName(song.title)}
                              </span>
                              <span className={styles.rowFolderName}>
                                {folder ? folder.name : 'Unfiled'}
                              </span>
                            </div>

                            <div className={styles.rowBadges}>
                              {song.key && (
                                <span className={styles.keyCapsule}>{song.key}</span>
                              )}
                              {song.bpm && (
                                <span className={styles.bpmCapsule}>{song.bpm}</span>
                              )}
                            </div>

                            <div className={styles.rowActions}>
                              <button
                                type="button"
                                className={styles.moveBtn}
                                onClick={() => handleMoveSong(idx, -1)}
                                disabled={idx === 0}
                                title="Move Up"
                              >
                                ▲
                              </button>
                              <button
                                type="button"
                                className={styles.moveBtn}
                                onClick={() => handleMoveSong(idx, 1)}
                                disabled={idx === activeQueueSongs.length - 1}
                                title="Move Down"
                              >
                                ▼
                              </button>
                              <button
                                type="button"
                                className={styles.removeSongBtn}
                                onClick={() => handleRemoveSongFromSetlist(song.id, song.title)}
                                title="Remove from Setlist"
                              >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <line x1="18" y1="6" x2="6" y2="18" />
                                  <line x1="6" y1="6" x2="18" y2="18" />
                                </svg>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Sticky Detail Footer */}
                <footer className={styles.detailFooter}>
                  <div className={styles.footerLeftMeta}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M9 18V5l12-2v13" />
                      <circle cx="6" cy="18" r="3" />
                      <circle cx="18" cy="16" r="3" />
                    </svg>
                    <span>
                      Total: {activeQueueSongs.length} {activeQueueSongs.length === 1 ? 'Song' : 'Songs'}
                    </span>
                  </div>

                  <div className={styles.footerActions}>
                    <button
                      type="button"
                      className={styles.offlineActionBtn}
                      onClick={() => activeSetlist && handlePrepareOffline(activeSetlist)}
                      title="Prepare Setlist for Offline Performance"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                      <span>Offline</span>
                    </button>

                    <button
                      type="button"
                      className={styles.presentActionBtn}
                      onClick={() => {
                        if (!activeSetlist) return;
                        setPresentationSetlist({
                          ...activeSetlist,
                          songs: activeQueueSongs.map((s) => s.id),
                        });
                        saveNavState({
                          screen: 'setlists',
                          mode,
                          setlistId: activeSetlist.id,
                          setlistPresentId: activeSetlist.id,
                        }, { push: true });
                      }}
                      title="Open Dedicated Full-Screen Presentation"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                        <line x1="8" y1="21" x2="16" y2="21" />
                        <line x1="12" y1="17" x2="12" y2="21" />
                      </svg>
                      <span>Present</span>
                    </button>

                    {onOpenLiveSync && (
                      <button
                        type="button"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.4rem',
                          background: 'var(--nb-lime-wash)',
                          border: 'var(--nb-control-border)',
                          color: 'var(--nb-accent-text)',
                          padding: '0.55rem 0.95rem',
                          borderRadius: '8px',
                          cursor: 'pointer',
                          fontWeight: 600,
                          fontSize: '0.86rem',
                          transition: 'all 0.18s ease',
                        }}
                        onClick={() => {
                          if (activeSetlist) onOpenLiveSync(activeSetlist);
                          else onOpenLiveSync();
                        }}
                        title="Broadcast live sync session with this setlist"
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <circle cx="12" cy="12" r="2" />
                          <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
                        </svg>
                        <span>Live Sync</span>
                      </button>
                    )}
                  </div>
                </footer>
              </>
            ) : (
              <div className={styles.emptyQueueState}>
                <button
                  type="button"
                  className={styles.mobileBackBtn}
                  onClick={handleBackToDeck}
                  style={{ alignSelf: 'center', marginBottom: '1rem' }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="19" y1="12" x2="5" y2="12"></line>
                    <polyline points="12 19 5 12 12 5"></polyline>
                  </svg>
                  <span>All Setlists</span>
                </button>
                <div className={styles.emptyQueueIcon}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                </div>
                <h3 className={styles.emptyQueueTitle}>No Setlist Selected</h3>
                <p className={styles.emptyQueueText}>
                  Choose a setlist from the left deck or create a new one to start organizing your songs.
                </p>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => {
                    setModalTitle('');
                    setModalDescription('');
                    setActiveModal('create');
                  }}
                >
                  Create New Setlist
                </button>
              </div>
            )}
          </section>
        </div>

        {/* =========================================================================
            MOBILE 4-TAB BOTTOM NAVIGATION
            ========================================================================= */}
        <MobileBottomNav
          activeTab="setlists"
          onHome={onBackHome}
          onLibrary={() => onOpenLibrary()}
          onSetlists={() => {
            if (mobileScreen === 'detail') {
              handleBackToDeck();
            }
          }}
          onTools={() => {
            if (onOpenTools) onOpenTools();
            else setSidebarOpen(true);
          }}
        />
      </main>

      {/* =========================================================================
          MODALS
         ========================================================================= */}

      {/* 1. Create Setlist Modal */}
      {activeModal === 'create' && (
        <div className={styles.modalBackdrop} role="dialog" aria-modal="true">
          <div className={styles.modalBox}>
            <header className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>Create New Setlist</h3>
              <button
                type="button"
                className={styles.modalCloseBtn}
                onClick={() => setActiveModal(null)}
              >
                ✕
              </button>
            </header>

            <form onSubmit={handleCreateSetlist}>
              <div className={styles.modalBody}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Setlist Name *</label>
                  <input
                    type="text"
                    className={styles.formInput}
                    placeholder="e.g. Sunday Morning Worship"
                    maxLength={120}
                    required
                    value={modalTitle}
                    onChange={(e) => setModalTitle(e.target.value)}
                    autoFocus
                  />
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Description (Optional)</label>
                  <textarea
                    className={styles.formTextarea}
                    placeholder="Brief notes or service theme..."
                    value={modalDescription}
                    onChange={(e) => setModalDescription(e.target.value)}
                  />
                </div>
              </div>

              <footer className={styles.modalFooter}>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => {
                    setActiveModal(null);
                    setEditingSetlist(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className={styles.btnPrimary}>
                  Create Setlist
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* 2. Edit Setlist Modal */}
      {activeModal === 'edit' && editingSetlist && (
        <div className={styles.modalBackdrop} role="dialog" aria-modal="true">
          <div className={styles.modalBox}>
            <header className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>Rename / Edit Setlist</h3>
              <button
                type="button"
                className={styles.modalCloseBtn}
                onClick={() => {
                  setActiveModal(null);
                  setEditingSetlist(null);
                }}
              >
                ✕
              </button>
            </header>

            <form onSubmit={handleSaveEdit}>
              <div className={styles.modalBody}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Setlist Name *</label>
                  <input
                    type="text"
                    className={styles.formInput}
                    maxLength={120}
                    required
                    value={modalTitle}
                    onChange={(e) => setModalTitle(e.target.value)}
                    autoFocus
                  />
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Description (Optional)</label>
                  <textarea
                    className={styles.formTextarea}
                    value={modalDescription}
                    onChange={(e) => setModalDescription(e.target.value)}
                  />
                </div>
              </div>

              <footer className={styles.modalFooter}>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => {
                    setActiveModal(null);
                    setEditingSetlist(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className={styles.btnPrimary}>
                  Save Changes
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* 3. Add Songs Picker Modal */}
      {activeModal === 'addSongs' && activeSetlist && (
        <div className={styles.modalBackdrop} role="dialog" aria-modal="true">
          <div className={styles.modalBox} style={{ maxWidth: '580px' }}>
            <header className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>Add Songs to &quot;{capitalizeName(activeSetlist.name)}&quot;</h3>
              <button
                type="button"
                className={styles.modalCloseBtn}
                onClick={() => setActiveModal(null)}
              >
                ✕
              </button>
            </header>

            <div className={styles.modalBody}>
              <div className={styles.pickerSearchRow}>
                <input
                  type="search"
                  className={styles.formInput}
                  style={{ flex: 1 }}
                  placeholder="Search available songs..."
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  autoFocus
                />

                <select
                  className={styles.sortSelect}
                  value={pickerFolderId}
                  onChange={(e) => setPickerFolderId(e.target.value)}
                  aria-label="Filter by folder"
                >
                  <option value="all">All Folders</option>
                  <option value="root">Unfiled</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.pickerListScroll}>
                {availableSongsForPicker.length === 0 ? (
                  <div style={{ padding: '2rem 1rem', textAlign: 'center', color: 'var(--nb-muted)', fontSize: '0.85rem' }}>
                    No matching unadded songs found in this workspace.
                  </div>
                ) : (
                  availableSongsForPicker.map((song) => {
                    const isChecked = selectedPickerSongIds.includes(song.id);
                    const folder = folders.find((f) => f.id === song.folder_id);
                    return (
                      <div
                        key={song.id}
                        className={`${styles.pickerItem} ${isChecked ? styles.pickerItemSelected : ''}`}
                        onClick={() => {
                          setSelectedPickerSongIds((prev) =>
                            isChecked ? prev.filter((id) => id !== song.id) : [...prev, song.id]
                          );
                        }}
                      >
                        <input
                          type="checkbox"
                          className={styles.pickerCheckbox}
                          checked={isChecked}
                          onChange={() => {}} // Controlled by container click
                        />

                        <div className={styles.pickerSongInfo}>
                          <span className={styles.pickerSongTitle}>{capitalizeName(song.title)}</span>
                          <span className={styles.pickerSongFolder}>
                            {folder ? folder.name : 'Unfiled'}
                          </span>
                        </div>

                        {mode !== 'lyrics' && song.mode !== 'lyrics' && (song.key || song.content?.key || (song as any).musical_key) && (
                          <span className={styles.keyCapsule}>{song.key || song.content?.key || (song as any).musical_key}</span>
                        )}
                        {mode !== 'lyrics' && song.mode !== 'lyrics' && (song.bpm || song.content?.bpm) && (
                          <span className={styles.bpmCapsule}>{song.bpm || song.content?.bpm}</span>
                        )}

                        {onDeleteSong && (
                          <button
                            type="button"
                            className={styles.pickerDeleteBtn}
                            title={`Delete "${song.title}"`}
                            aria-label={`Delete "${song.title}"`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (confirm(`Permanently delete "${song.title}"?`)) {
                                onDeleteSong(song.id);
                                setSelectedPickerSongIds((prev) => prev.filter((id) => id !== song.id));
                              }
                            }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <polyline points="3 6 5 6 21 6"></polyline>
                              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                            </svg>
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <footer className={styles.modalFooter}>
              <span style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', marginRight: 'auto' }}>
                {selectedPickerSongIds.length} {selectedPickerSongIds.length === 1 ? 'song' : 'songs'} selected
              </span>

              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setActiveModal(null)}
              >
                Cancel
              </button>

              <button
                type="button"
                className={styles.btnPrimary}
                onClick={handleAddPickedSongs}
                disabled={selectedPickerSongIds.length === 0}
              >
                Add to Setlist
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* 4. Delete Confirmation Modal */}
      {activeModal === 'deleteConfirm' && (deletingSetlist || activeSetlist) && (() => {
        const targetToDelete = deletingSetlist || activeSetlist;
        if (!targetToDelete) return null;
        return (
          <div className={styles.modalBackdrop} role="dialog" aria-modal="true">
            <div className={styles.modalBox} style={{ maxWidth: '440px' }}>
              <header className={styles.modalHeader}>
                <h3 className={styles.modalTitle}>Delete Setlist</h3>
                <button
                  type="button"
                  className={styles.modalCloseBtn}
                  onClick={() => {
                    setActiveModal(null);
                    setDeletingSetlist(null);
                  }}
                >
                  ✕
                </button>
              </header>

              <div className={styles.modalBody}>
                <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--nb-ink)', lineHeight: 1.5 }}>
                  Are you sure you want to delete <strong>&quot;{targetToDelete.name}&quot;</strong>?
                </p>
                <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--nb-muted)' }}>
                  This only removes the setlist collection. Your original charts and lyrics in the Library will <strong>not</strong> be deleted.
                </p>
              </div>

              <footer className={styles.modalFooter}>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => {
                    setActiveModal(null);
                    setDeletingSetlist(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  style={{
                    background: 'var(--nb-error)',
                    color: 'var(--nb-on-accent)',
                    border: 'none',
                    padding: '0.55rem 1.25rem',
                    borderRadius: '8px',
                    fontWeight: 700,
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                  }}
                  onClick={() => handleDeleteSetlist(targetToDelete.id)}
                >
                  Delete Setlist
                </button>
              </footer>
            </div>
          </div>
        );
      })()}

      {/* Floating Action Menu for Setlist Cards */}
      {activeMenuSetlistId && setlistMenuAnchor && typeof document !== 'undefined' && (() => {
        const targetSetlist = setlists.find((s) => s.id === activeMenuSetlistId);
        if (!targetSetlist) return null;
        const isTargetPinned = Boolean(targetSetlist.isPinned || pinnedSetlistIds.includes(targetSetlist.id));
        const rect = setlistMenuAnchor;
        const menuHeight = 215;
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        const openUpwards = spaceBelow < menuHeight + 15 && spaceAbove > spaceBelow;
        const top = openUpwards
          ? Math.max(10, rect.top - menuHeight - 6)
          : Math.min(window.innerHeight - menuHeight - 10, rect.bottom + 6);
        const right = Math.max(10, window.innerWidth - rect.right);

        return createPortal(
          <div
            className={styles.setlistFloatingMenu}
            style={{
              top: `${Math.round(top)}px`,
              right: `${Math.round(right)}px`,
            }}
            onClick={(e) => e.stopPropagation()}
            role="menu"
          >
            {onOpenLiveSync && (
              <button
                type="button"
                className={styles.setlistDropdownItem}
                style={{ color: 'var(--nb-accent-text)' }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveMenuSetlistId(null);
                  setSetlistMenuAnchor(null);
                  onOpenLiveSync(targetSetlist);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="2" />
                  <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49" />
                </svg>
                <span>Start Live Sync</span>
              </button>
            )}

            <button
              type="button"
              className={styles.setlistDropdownItem}
              onClick={() => {
                setActiveMenuSetlistId(null);
                setSetlistMenuAnchor(null);
                handleTogglePin(targetSetlist.id);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill={isTargetPinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 17v5" />
                <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
              </svg>
              <span>{isTargetPinned ? 'Unpin Setlist' : 'Pin Setlist'}</span>
            </button>

            <button
              type="button"
              className={styles.setlistDropdownItem}
              onClick={() => {
                setActiveMenuSetlistId(null);
                setSetlistMenuAnchor(null);
                setEditingSetlist(targetSetlist);
                setModalTitle(targetSetlist.name);
                setModalDescription(targetSetlist.description || '');
                setActiveModal('edit');
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
              <span>Rename / Edit</span>
            </button>

            <button
              type="button"
              className={styles.setlistDropdownItem}
              onClick={() => {
                setActiveMenuSetlistId(null);
                setSetlistMenuAnchor(null);
                handleDuplicateSetlist(targetSetlist);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              <span>Duplicate</span>
            </button>

            {canPrintArea(activeWorkspace, (targetSetlist.mode || mode) === 'lyrics' ? 'lyrics' : 'chords') && (
              <button
                type="button"
                className={styles.setlistDropdownItem}
                onClick={() => {
                  setActiveMenuSetlistId(null);
                  setSetlistMenuAnchor(null);
                  if (onOpenPrint) onOpenPrint(targetSetlist);
                  else window.print();
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="6 9 6 2 18 2 18 9" />
                  <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                  <rect x="6" y="14" width="12" height="8" />
                </svg>
                <span>Print Setlist</span>
              </button>
            )}

            <button
              type="button"
              className={styles.setlistDropdownItem}
              onClick={() => {
                setActiveMenuSetlistId(null);
                setSetlistMenuAnchor(null);
                handlePrepareOffline(targetSetlist);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Prepare Offline</span>
            </button>

            <div className={styles.setlistDropdownDivider} />

            <button
              type="button"
              className={`${styles.setlistDropdownItem} ${styles.setlistDropdownItemDanger}`}
              onClick={() => {
                setActiveMenuSetlistId(null);
                setSetlistMenuAnchor(null);
                setDeletingSetlist(targetSetlist);
                setActiveModal('deleteConfirm');
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
              <span>Delete Setlist</span>
            </button>
          </div>,
          document.body
        );
      })()}

      {/* Toast Notification */}
      {toastMessage && (
        <div
          style={{
            position: 'fixed',
            bottom: '1.5rem',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(21, 23, 33, 0.95)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: '#ffffff',
            padding: '0.65rem 1.35rem',
            borderRadius: '24px',
            fontSize: '0.86rem',
            fontWeight: 600,
            boxShadow: '0 8px 30px rgba(0, 0, 0, 0.55)',
            zIndex: 999,
          }}
          role="status"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
