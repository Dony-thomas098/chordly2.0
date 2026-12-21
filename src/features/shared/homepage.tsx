'use client';

import { FOLDER_THEMES } from '../library/folder-themes';
import { StudioBrand, ThemeToggle } from './studio-appearance';

import { capitalizeName } from './display-name';
import React, { useState, useEffect, useRef, useMemo, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import styles from './homepage.module.css';
import { MobileBottomNav } from './mobile-bottom-nav';
import { Sidebar } from './sidebar';
import { CapoFinder } from '../library/capo-finder';
import { Metronome } from './metronome';
import { GuitarTuner } from './guitar-tuner';
import { PitchPipe } from './pitch-pipe';
import { ChordFinder } from '../library/chord-editor/chord-finder';
import { ChartImportDialog } from '../library/chord-editor/chart-import-dialog';
import { PhotoJsonPage } from '../library/chord-editor/photo-json-page';
import type { ChordChartData } from '../library/chord-editor/chord-types';
import { useStudioOptional } from './studio-store';
import type { Workspace, Account } from './types';
import {
  DEFAULT_FOLDERS,
  DEFAULT_SONGS,
  type LibraryFolder,
  type LibrarySong,
  type LibrarySetlist,
  type RecentlyOpenedRecord,
} from '../library/library-view';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

export interface HomePageProps {
  account: Account;
  activeWorkspace: Workspace;
  mode: 'chords' | 'lyrics';
  onSelectWorkspace: (workspace: Workspace) => void;
  onModeChange: (mode: 'chords' | 'lyrics') => void;
  onOpenLibrary: (folderId?: string | null, action?: 'newSong' | 'newFolder' | null) => void;
  onImportChart: (chart: ChordChartData) => void;
  onCreateSong?: () => void;
  onCreateFolder?: () => void;
  onOpenSetlists: () => void;
  onOpenFavorites?: () => void;
  onOpenBookmarks?: () => void;
  onOpenSong: (title: string, fromRecent?: boolean, targetMode?: 'chords' | 'lyrics', fromSetlist?: boolean, fromSetlistId?: string | null, targetSongId?: string | null, fromHomeCreate?: 'newSong' | null) => void;
  api: Api;
  onSignOut: () => void;
  onOpenInvitations?: (workspace: Workspace) => void;
  onOpenMembers?: (workspace: Workspace) => void;
  onOpenCreateJoinBand?: (tab?: 'create' | 'join') => void;
  onOpenManageBand?: (workspace: Workspace) => void;
  showAreaSwitcher?: boolean;
  canManageArea?: boolean;
  onDeleteBand?: (workspace: Workspace) => Promise<void> | void;
  onLeaveBand?: (workspace: Workspace) => Promise<void> | void;
  // Dynamic Real-time Data
  songs?: LibrarySong[];
  folders?: LibraryFolder[];
  setlists?: LibrarySetlist[];
  recentlyOpened?: RecentlyOpenedRecord[];
  onTrackSongOpen?: (songOrTitle: LibrarySong | string, mode?: 'chords' | 'lyrics') => void;
  onCreateSetlist?: (name: string) => void;
  onUpdateFolders?: (updater: LibraryFolder[] | ((prev: LibraryFolder[]) => LibraryFolder[])) => void;
  onUpdateSongs?: (updater: LibrarySong[] | ((prev: LibrarySong[]) => LibrarySong[])) => void;
  onDeleteSong?: (songIdOrTitle: string) => void;
  onOpenLiveSync?: () => void;
  onOpenJoinLive?: () => void;
  rejoinLiveSession?: {
    id: string;
    name?: string;
    index?: number;
    count?: number;
    chart?: { title?: string } | null;
  } | null;
  onRejoinLive?: () => void;
  liveNotice?: string;
  onDismissLiveNotice?: () => void;
  onOpenSettings?: () => void;
  onOpenPrint?: () => void;
  onOpenTools?: (toolId?: string | null, opId?: string | null) => void;
}

export function HomePage({
  account,
  activeWorkspace,
  mode,
  onSelectWorkspace,
  onModeChange,
  onOpenLibrary,
  onImportChart,
  onCreateSong,
  onCreateFolder,
  onOpenSetlists,
  onOpenFavorites,
  onOpenBookmarks,
  onOpenSong,
  api,
  onSignOut,
  onOpenInvitations,
  onOpenMembers,
  onOpenCreateJoinBand,
  onOpenManageBand,
  showAreaSwitcher = true,
  canManageArea = true,
  onDeleteBand,
  onLeaveBand,
  songs = [],
  folders = [],
  setlists = [],
  recentlyOpened = [],
  onTrackSongOpen,
  onCreateSetlist,
  onUpdateFolders,
  onUpdateSongs,
  onDeleteSong,
  onOpenLiveSync,
  onOpenJoinLive,
  rejoinLiveSession,
  onRejoinLive,
  liveNotice,
  onDismissLiveNotice,
  onOpenSettings,
  onOpenPrint,
  onOpenTools,
}: HomePageProps) {
  const studio = useStudioOptional();
  // Navigation active tab
  const [activeNav, setActiveNav] = useState<'home' | 'library' | 'setlists' | 'tools' | 'favorites' | 'trash' | 'print'>('home');

  // Search state across entire files, chord charts, lyrics, and folders
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchCategory, setSearchCategory] = useState<'all' | 'charts' | 'lyrics'>('all');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const allSongs = songs || [];
  const allFolders = folders || [];

  const q = searchQuery.toLowerCase().trim();

  const searchResults = useMemo(() => {
    if (!q) {
      return {
        charts: allSongs.filter((s) => s.mode !== 'lyrics').slice(0, 6),
        lyrics: allSongs.filter((s) => s.mode === 'lyrics' || s.lyrics).slice(0, 6),
        folders: allFolders,
      };
    }
    const charts = allSongs.filter((s) => {
      // Never treat a lyrics-only file as a chord chart!
      if (s.mode === 'lyrics') return false;
      const titleMatch = s.title.toLowerCase().includes(q);
      const folder = allFolders.find((f) => f.id === s.folder_id);
      const folderMatch = folder ? folder.name.toLowerCase().includes(q) : false;
      const keyMatch = q.startsWith('key:')
        ? s.key?.toLowerCase() === q.replace('key:', '').trim()
        : s.key?.toLowerCase() === q;
      return titleMatch || folderMatch || keyMatch;
    });
    const lyrics = allSongs.filter((s) => {
      // Must be a lyrics sheet or have lyrics content
      if (s.mode !== 'lyrics' && !s.lyrics) return false;
      const titleMatch = s.title.toLowerCase().includes(q);
      const lyricsMatch = s.lyrics ? s.lyrics.toLowerCase().includes(q) : false;
      return titleMatch || lyricsMatch;
    });
    const matchedFolders = allFolders.filter((f) =>
      f.name.toLowerCase().includes(q)
    );
    return { charts, lyrics, folders: matchedFolders };
  }, [allSongs, allFolders, q]);

  // Mobile sidebar drawer
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Modals
  const [activeModal, setActiveModal] = useState<'newSong' | 'newFolder' | 'newSetlist' | 'import' | 'tools' | 'settings' | null>(null);
  const [showPhotoJson, setShowPhotoJson] = useState(false);

  // Dynamic greeting based on current local hour
  const [greeting, setGreeting] = useState('Good Morning,');
  useEffect(() => {
    const hour = new Date().getHours();
    if (hour < 12) setGreeting('Good Morning,');
    else if (hour < 17) setGreeting('Good Afternoon,');
    else setGreeting('Good Evening,');
  }, []);

  // Keyboard shortcut for search (Ctrl + K / Cmd + K)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 50);
      }
      if (e.key === 'Escape') {
        setIsSearchOpen(false);
        setActiveModal(null);
        setActiveMenuFolderId(null);
        setFolderMenuAnchor(null);
        setActiveMenuSongId(null);
        setSongMenuAnchor(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // User display name
  const userName = 'Dony';
  const fullName = 'Dony Thomas';

  // Folder Context Menu & Action Modals (Rename, Delete, Change Theme)
  const [activeMenuFolderId, setActiveMenuFolderId] = useState<string | null>(null);
  const [folderMenuAnchor, setFolderMenuAnchor] = useState<{
    top: number;
    bottom: number;
    left: number;
    right: number;
  } | null>(null);

  // Recent Song Context Menu
  const [activeMenuSongId, setActiveMenuSongId] = useState<string | null>(null);
  const [songMenuAnchor, setSongMenuAnchor] = useState<{
    top: number;
    bottom: number;
    left: number;
    right: number;
  } | null>(null);

  const [folderModalType, setFolderModalType] = useState<'rename' | 'delete' | 'changeTheme' | null>(null);
  const [selectedFolderForAction, setSelectedFolderForAction] = useState<LibraryFolder | null>(null);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [folderThemeInput, setFolderThemeInput] = useState('worship');
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);

  function showToast(msg: string) {
    setFeedbackToast(msg);
    setTimeout(() => {
      setFeedbackToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }

  useEffect(() => {
    function handleDocClick() {
      setActiveMenuFolderId(null);
      setFolderMenuAnchor(null);
      setActiveMenuSongId(null);
      setSongMenuAnchor(null);
    }
    if (activeMenuFolderId || activeMenuSongId) {
      window.addEventListener('click', handleDocClick);
      window.addEventListener('scroll', handleDocClick, true);
      window.addEventListener('resize', handleDocClick);
      return () => {
        window.removeEventListener('click', handleDocClick);
        window.removeEventListener('scroll', handleDocClick, true);
        window.removeEventListener('resize', handleDocClick);
      };
    }
  }, [activeMenuFolderId, activeMenuSongId]);

  function handleRenameFolderSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFolderForAction || !folderNameInput.trim()) return;
    const newName = folderNameInput.trim();
    if (onUpdateFolders) {
      onUpdateFolders((prev) =>
        prev.map((f) => (f.id === selectedFolderForAction.id ? { ...f, name: newName } : f))
      );
    }
    showToast(`Folder renamed to "${newName}"`);
    setFolderModalType(null);
    setSelectedFolderForAction(null);
  }

  function handleChangeFolderTheme(newThemeId: string) {
    if (!selectedFolderForAction) return;
    void api(`workspaces/${activeWorkspace.id}/folders/${selectedFolderForAction.id}`, { themeId: newThemeId }, 'PATCH').catch(() => {});
    if (onUpdateFolders) {
      onUpdateFolders((prev) =>
        prev.map((f) => (f.id === selectedFolderForAction.id ? { ...f, themeId: newThemeId } : f))
      );
    }
    showToast(`Folder style updated`);
    setFolderModalType(null);
    setSelectedFolderForAction(null);
  }

  function handleDeleteFolderConfirm() {
    if (!selectedFolderForAction) return;
    const folderId = selectedFolderForAction.id;
    const folderName = selectedFolderForAction.name;

    // Delete folder
    if (onUpdateFolders) {
      onUpdateFolders((prev) => prev.filter((f) => f.id !== folderId));
    }

    // Move associated songs to unfiled
    if (onUpdateSongs) {
      onUpdateSongs((prev) =>
        prev.map((s) => (s.folder_id === folderId ? { ...s, folder_id: null } : s))
      );
    }

    showToast(`Deleted folder "${folderName}"`);
    setFolderModalType(null);
    setSelectedFolderForAction(null);
  }

  const folderIcons: Record<string, string> = {
    worship: '✝', practice: '🎤', band: '🎸', personal: '📖', malayalam: '🎵', special: '♫',
  };

  const modeFolders = useMemo(() => {
    return folders.filter((f) => f.id !== '__unfiled__' && (mode === 'lyrics' ? f.mode === 'lyrics' : (!f.mode || f.mode === 'chords')));
  }, [folders, mode]);

  const foldersSource = modeFolders.slice(0, 4);

  const dynamicFolders = foldersSource.map((folder) => {
    const folderSongs = songs.filter((s) => s.folder_id === folder.id && !s.trashed_at);
    const theme = FOLDER_THEMES[folder.themeId] ?? FOLDER_THEMES.worship;
    const count = `${folderSongs.length} ${mode === 'chords' ? (folderSongs.length === 1 ? 'Chart' : 'Charts') : (folderSongs.length === 1 ? 'Sheet' : 'Sheets')}`;
    return {
      id: folder.id,
      name: folder.name,
      themeId: folder.themeId,
      count,
      accentColor: theme.accentColor,
      icon: folderIcons[theme.id],
    };
  });

  // Relative timestamp formatter for recently opened songs
  function formatOpenedTime(timestamp: number): string {
    if (!timestamp) return 'Opened recently';
    const now = Date.now();
    const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
    if (diffSec < 60) return 'Opened just now';
    if (diffSec < 3600) {
      const mins = Math.floor(diffSec / 60);
      return `Opened ${mins}m ago`;
    }
    const date = new Date(timestamp);
    const nowDate = new Date(now);
    const isToday =
      date.getDate() === nowDate.getDate() &&
      date.getMonth() === nowDate.getMonth() &&
      date.getFullYear() === nowDate.getFullYear();

    const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (isToday) {
      return `Opened today, ${timeStr}`;
    }
    const yesterday = new Date(now);
    yesterday.setDate(nowDate.getDate() - 1);
    const isYesterday =
      date.getDate() === yesterday.getDate() &&
      date.getMonth() === yesterday.getMonth() &&
      date.getFullYear() === yesterday.getFullYear();
    if (isYesterday) {
      return `Opened yesterday, ${timeStr}`;
    }
    const daysDiff = Math.floor(diffSec / 86400);
    if (daysDiff < 7) {
      return `Opened ${daysDiff} days ago, ${timeStr}`;
    }
    return `Opened ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
  }

  // Derive live recently opened items from recentlyOpened prop
  const recentItems = useMemo<{ id: string; title: string; key: string; bpm: string; time: string; mode: 'chords' | 'lyrics' }[]>(() => {
    const list = recentlyOpened && recentlyOpened.length > 0 ? recentlyOpened : [];
    const activeSongs = songs.filter((s) => !s.trashed_at);

    // Strictly filter by active mode to prevent cross-contamination
    const modeFiltered = list.filter((rec) => {
      if (mode === 'lyrics') {
        return rec.mode === 'lyrics';
      } else {
        return !rec.mode || rec.mode === 'chords';
      }
    });

    const items = modeFiltered
      .map((rec) => {
        const liveSong = activeSongs.find(
          (s) => s.id === rec.songId || s.title.toLowerCase().trim() === rec.title.toLowerCase().trim()
        );
        // Only show real files that exist in the active songs library
        if (!liveSong || liveSong.trashed_at || liveSong.title.toLowerCase().trim() === 'test1') return null;

        const title = liveSong.title;
        const key = mode === 'lyrics' ? '' : (liveSong.key || liveSong.content?.key || rec.key || '');
        const bpm = mode === 'lyrics' ? '' : (liveSong.bpm || liveSong.content?.bpm || rec.bpm || '');
        const time = formatOpenedTime(rec.openedAt);
        const songMode: 'chords' | 'lyrics' = mode === 'lyrics' ? 'lyrics' : 'chords';

        return {
          id: liveSong.id,
          title,
          key,
          bpm,
          time,
          mode: songMode,
        };
      })
      .filter((item): item is { id: string; title: string; key: string; bpm: string; time: string; mode: 'chords' | 'lyrics' } => Boolean(item))
      .slice(0, 6);

    return items;
  }, [recentlyOpened, songs, mode]);

  // Real-time Music Insight metrics computed from workspace state
  const totalSongsCount = useMemo(() => {
    return songs.filter((s) => !s.trashed_at && (mode === 'lyrics' ? (s.mode === 'lyrics' || (!s.mode && s.lyrics && !s.content?.sections)) : (!s.mode || s.mode === 'chords'))).length;
  }, [songs, mode]);

  const totalFoldersCount = useMemo(() => {
    const list = folders.filter((f) => f.id !== '__unfiled__');
    const modeMatches = list.filter((f) => (!f.mode ? mode === 'chords' : f.mode === mode));
    return modeMatches.length;
  }, [folders, mode]);

  const totalSetlistsCount = setlists.length;

  const openedTodayCount = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStart = today.getTime();

    const activeSongs = songs.filter(
      (s) => !s.trashed_at && (mode === 'lyrics' ? (s.mode === 'lyrics' || (!s.mode && s.lyrics && !s.content?.sections)) : (!s.mode || s.mode === 'chords'))
    );
    const activeSongIds = new Set(activeSongs.map((s) => s.id));
    const activeSongTitles = new Set(activeSongs.map((s) => s.title.toLowerCase().trim()));

    const openedTodaySongIds = new Set<string>();
    for (const rec of (recentlyOpened || [])) {
      if (!rec.openedAt || rec.openedAt < todayStart) continue;
      const matchesMode = mode === 'lyrics' ? rec.mode === 'lyrics' : (!rec.mode || rec.mode === 'chords');
      if (!matchesMode) continue;
      if (activeSongIds.has(rec.songId) || activeSongTitles.has(rec.title.toLowerCase().trim())) {
        openedTodaySongIds.add(rec.songId || rec.title);
      }
    }
    return Math.min(openedTodaySongIds.size, totalSongsCount);
  }, [songs, recentlyOpened, mode, totalSongsCount]);

  const setlistsUpdatedTodayCount = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStart = today.getTime();

    return setlists.filter((stl) => {
      if (stl.updatedAt === 'Just now' || stl.updatedAt === 'Today') return true;
      if (stl.updatedTimestamp && stl.updatedTimestamp >= todayStart) return true;
      return false;
    }).length;
  }, [setlists]);

  const activitySubtitle = useMemo(() => {
    const songWord = mode === 'chords'
      ? (openedTodayCount === 1 ? 'song chart' : 'song charts')
      : (openedTodayCount === 1 ? 'lyrics sheet' : 'lyrics sheets');
    const setlistWord = totalSetlistsCount === 1 ? 'setlist' : 'setlists';

    if (openedTodayCount > 0 && setlistsUpdatedTodayCount > 0) {
      return `${openedTodayCount} ${songWord} opened today · ${setlistsUpdatedTodayCount} updated ${setlistWord}`;
    }
    if (openedTodayCount > 0) {
      return `${openedTodayCount} ${songWord} opened today · ${totalSetlistsCount} active ${setlistWord}`;
    }
    if (setlistsUpdatedTodayCount > 0) {
      return `${setlistsUpdatedTodayCount} ${setlistsUpdatedTodayCount === 1 ? 'setlist' : 'setlists'} updated today · ${totalSongsCount} ${mode === 'chords' ? 'charts' : 'sheets'} ready`;
    }
    if (totalSongsCount > 0 || totalSetlistsCount > 0) {
      return `Ready to rehearse · ${totalSongsCount} ${mode === 'chords' ? (totalSongsCount === 1 ? 'chart' : 'charts') : (totalSongsCount === 1 ? 'sheet' : 'sheets')} · ${totalSetlistsCount} ${setlistWord}`;
    }
    return `Your library is ready · Create charts or folders to get started`;
  }, [openedTodayCount, setlistsUpdatedTodayCount, totalSongsCount, totalSetlistsCount, mode]);

  const isBandViewer = activeWorkspace?.kind === 'band' && activeWorkspace?.member_role === 'viewer';
  const canCreateOrEdit = !isBandViewer;
  const openLiveManager = canCreateOrEdit ? onOpenLiveSync : undefined;

  const quickActions = mode === 'chords' ? [
    {
      id: 'new-song',
      title: 'New Song',
      subtitle: 'Create Chart',
      icon: (
        <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <line x1="12" y1="5" x2="12" y2="19"></line>
          <line x1="5" y1="12" x2="19" y2="12"></line>
        </svg>
      ),
      action: () => (onCreateSong ? onCreateSong() : onOpenLibrary(null, 'newSong')),
    },
    {
      id: 'new-folder',
      title: 'New Folder',
      subtitle: 'Chord Folder',
      icon: (
        <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
          <line x1="12" y1="11" x2="12" y2="17"></line>
          <line x1="9" y1="14" x2="15" y2="14"></line>
        </svg>
      ),
      action: () => (onCreateFolder ? onCreateFolder() : onOpenLibrary(null, 'newFolder')),
    },
    showAreaSwitcher
      ? {
          id: 'lyrics-mode',
          title: 'Lyrics',
          subtitle: 'Switch Area',
          icon: (
            <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
              <line x1="16" y1="13" x2="8" y2="13"></line>
              <line x1="16" y1="17" x2="8" y2="17"></line>
            </svg>
          ),
          action: () => onModeChange('lyrics'),
        }
      : {
          id: 'browse-library',
          title: 'Chord Library',
          subtitle: 'Browse Charts',
          icon: (
            <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
            </svg>
          ),
          action: () => onOpenLibrary(),
        },
    {
      id: 'import',
      title: 'Import',
      subtitle: 'Photo or JSON',
      icon: (
        <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
          <polyline points="17 8 12 3 7 8"></polyline>
          <line x1="12" y1="3" x2="12" y2="15"></line>
        </svg>
      ),
      action: () => setActiveModal('import'),
    },
  ] : [
    {
      id: 'new-song',
      title: 'New Song',
      subtitle: 'Create Lyrics',
      icon: (
        <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <line x1="12" y1="5" x2="12" y2="19"></line>
          <line x1="5" y1="12" x2="19" y2="12"></line>
        </svg>
      ),
      action: () => (onCreateSong ? onCreateSong() : onOpenLibrary(null, 'newSong')),
    },
    {
      id: 'new-folder',
      title: 'New Folder',
      subtitle: 'Lyrics Folder',
      icon: (
        <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
          <line x1="12" y1="11" x2="12" y2="17"></line>
          <line x1="9" y1="14" x2="15" y2="14"></line>
        </svg>
      ),
      action: () => (onCreateFolder ? onCreateFolder() : onOpenLibrary(null, 'newFolder')),
    },
    showAreaSwitcher
      ? {
          id: 'chords-mode',
          title: 'Chords',
          subtitle: 'Switch Area',
          icon: (
            <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18V5l12-2v13"></path>
              <circle cx="6" cy="18" r="3"></circle>
              <circle cx="18" cy="16" r="3"></circle>
            </svg>
          ),
          action: () => onModeChange('chords'),
        }
      : {
          id: 'browse-library',
          title: 'Lyrics Library',
          subtitle: 'Browse Sheets',
          icon: (
            <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
            </svg>
          ),
          action: () => onOpenLibrary(),
        },
    {
      id: 'import',
      title: 'Import',
      subtitle: 'Add Lyrics',
      icon: (
        <svg className={styles.tileIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
          <polyline points="17 8 12 3 7 8"></polyline>
          <line x1="12" y1="3" x2="12" y2="15"></line>
        </svg>
      ),
      action: () => setActiveModal('import'),
    },
  ];

  const visibleQuickActions = (canCreateOrEdit
    ? quickActions
    : quickActions.filter((a) => !['new-song', 'new-folder'].includes(a.id)))
    .filter((action) => action.id !== 'import' || (mode === 'chords' && canCreateOrEdit && canManageArea));

  // Pure SVG corner filigree ornament for the golden buttons

  if (showPhotoJson) {
    return (
      <PhotoJsonPage
        workspaceId={activeWorkspace?.id}
        onBack={() => setShowPhotoJson(false)}
        onImportFile={() => {
          setShowPhotoJson(false);
          setActiveModal('import');
        }}
        onOpenChart={onImportChart}
      />
    );
  }

  return (
    <div className={styles.homepageLayout}>
      {/* Ambient bottom golden glow */}
      <div className={styles.bottomCenterGlow} />

      {/* UNIFIED APPLICATION SIDEBAR */}
      <Sidebar
        activeNav="home"
        liveSessionActive={Boolean(rejoinLiveSession)}
        sidebarOpen={sidebarOpen}
        onCloseSidebar={() => setSidebarOpen(false)}
        onNavigateHome={() => {
          setActiveNav('home');
          setSidebarOpen(false);
        }}
        onNavigateLibrary={() => {
          setActiveNav('library');
          setSidebarOpen(false);
          onOpenLibrary();
        }}
        onNavigateSetlists={() => {
          setActiveNav('setlists');
          setSidebarOpen(false);
          onOpenSetlists();
        }}
        onNavigateBookmarks={onOpenBookmarks ? () => {
          setSidebarOpen(false);
          onOpenBookmarks();
        } : undefined}
        onNavigateFavorites={onOpenFavorites ? () => {
          setSidebarOpen(false);
          onOpenFavorites();
        } : undefined}
        onNavigateTools={onOpenTools ? () => {
          setSidebarOpen(false);
          onOpenTools();
        } : undefined}
        onPrint={() => (onOpenPrint ? onOpenPrint() : window.print())}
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

      {/* =========================================================================
          MAIN CONTAINER (HEADER AND STUDIO DASHBOARD)
          ========================================================================= */}
      <main className={styles.mainContainer}>
        {/* TOP HEADER */}
        <header className={styles.topHeader}>
          {/* Mobile hamburger menu button */}
          <button
            type="button"
            className={styles.mobileMenuToggle}
            onClick={() => setSidebarOpen(true)}
            aria-label="Open menu drawer"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <line x1="3" y1="12" x2="21" y2="12"></line>
              <line x1="3" y1="6" x2="21" y2="6"></line>
              <line x1="3" y1="18" x2="21" y2="18"></line>
            </svg>
          </button>

          {/* Mobile Brand Title */}
          <div className={styles.mobileHeaderBrand}>
            <StudioBrand />
          </div>

          {/* Global Search */}
          <div className={styles.searchBarWrapper}>
            <svg className={styles.searchIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <input
              ref={searchInputRef}
              type="text"
              className={styles.searchBar}
              placeholder="Search songs, chord charts, lyrics, folders..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => setIsSearchOpen(true)}
            />
          </div>

          {/* Header Action Controls */}
          <div className={styles.headerActions}>
            <ThemeToggle />
            <button
              type="button"
              className={styles.desktopToolsButton}
              onClick={() => {
                if (onOpenTools) {
                  onOpenTools();
                } else {
                  setActiveModal('tools');
                }
              }}
            >
              Tools
            </button>
            {/* Small search icon button (for mobile screens) */}
            <button
              type="button"
              className={styles.mobileSearchIconButton}
              onClick={() => {
                setIsSearchOpen(true);
                setTimeout(() => searchInputRef.current?.focus(), 60);
              }}
              aria-label="Search"
              title="Search chord charts, lyrics, folders"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
            </button>

            {/* Profile Avatar Thumbnail */}
            <button
              type="button"
              className={styles.userAvatarWrapper}
              onClick={() => (onOpenSettings ? onOpenSettings() : setActiveModal('settings'))}
              style={{ cursor: 'pointer', background: 'transparent', border: 'none', padding: 0 }}
              title="Profile Settings"
              aria-label="Profile Settings"
            >
              <div className={styles.avatarCircle} style={{ width: '32px', height: '32px' }}>
                <span>{userName.trim().split(/\s+/).slice(0, 2).map((name) => name[0]).join('').toUpperCase()}</span>
              </div>
            </button>
          </div>
        </header>

        <div className={styles.studioBento}>
          <section className={styles.heroBanner} aria-labelledby="studio-heading">
            <div className={styles.heroContent}>
              <p className={styles.greetingSmall}>{greeting} {userName}</p>
              <h1 id="studio-heading" className={styles.greetingNameText}>Studio</h1>
              <p className={styles.heroSubtitle}>Your charts, sets and band in one place.</p>
              <div className={styles.heroActions}>
                <button type="button" className={styles.joinLiveButton} onClick={() => onOpenLibrary(null)}>Open library</button>
                <button type="button" className={styles.secondaryHeroButton} onClick={() => onOpenSetlists()}>Open setlists</button>
              </div>
            </div>
            <div className={styles.scoreMotif} aria-hidden="true"><span>G</span><span>D</span><span>Em7</span><span>C</span></div>
          </section>
          {(openLiveManager || onOpenJoinLive || rejoinLiveSession) && (
            <section className={styles.liveBento} aria-labelledby="live-heading">
              <span className={styles.liveBentoIcon} aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M2 12h4l3-7 4 14 3-7h6" /></svg>
              </span>
              <h2 id="live-heading" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span>Live Sync</span>
                {rejoinLiveSession && (
                  <span
                    aria-label="Live session active"
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: '#22c55e',
                      boxShadow: '0 0 0 3px rgba(34,197,94,0.28), 0 0 10px #22c55e',
                      flexShrink: 0,
                    }}
                  />
                )}
              </h2>
              <p>Share song changes and section cues with your band.</p>
              <div className={styles.heroActions}>
                {openLiveManager && (
                  <button type="button" className={styles.joinLiveButton} onClick={openLiveManager}>Open Live Sync</button>
                )}
                {rejoinLiveSession && onRejoinLive && (
                  <button
                    type="button"
                    onClick={onRejoinLive}
                    className={styles.secondaryHeroButton}
                  >
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: '50%',
                        background: '#22c55e',
                        boxShadow: '0 0 0 3px rgba(34,197,94,0.25), 0 0 8px #22c55e',
                        flexShrink: 0,
                      }}
                      aria-hidden="true"
                    />
                    <span>
                      Rejoin Live Sync
                      {rejoinLiveSession.name ? ` · ${rejoinLiveSession.name}` : ''}
                    </span>
                  </button>
                )}
                {onOpenJoinLive && (
                  <button
                    type="button"
                    onClick={onOpenJoinLive}
                    className={styles.secondaryHeroButton}
                  >
                    <span>Join Live Sync</span>
                  </button>
                )}
              </div>
            </section>
          )}

          {liveNotice && (
            <div className={styles.bentoNotice} role="status">
              <span>{liveNotice}</span>
              {onDismissLiveNotice && (
                <button
                  type="button"
                  onClick={onDismissLiveNotice}
                  aria-label="Dismiss notice"
                  style={{ background: 'none', border: 'none', color: 'var(--nb-muted)', cursor: 'pointer', fontSize: '0.9rem' }}
                >
                  ✕
                </button>
              )}
            </div>
          )}

          <section className={styles.shortcutsSection} aria-labelledby="studio-shortcuts">
            <h2 id="studio-shortcuts" className={styles.sectionTitle}>Quick actions</h2>
            <div className={styles.quickActionsGrid}>
              {visibleQuickActions.map((tile) => (
                <button
                  type="button"
                  key={tile.id}
                  className={styles.quickActionTile}
                  data-action={tile.id}
                  onClick={tile.action}
                >
                  {tile.icon}
                  <span className={styles.tileTitle}>{tile.title}</span>
                  <span className={styles.tileSubtitle}>{tile.subtitle}</span>
                </button>
              ))}
            </div>
          </section>

          {/* MY LIBRARY FOLDERS PREVIEW */}
          <section className={styles.librarySection}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitleGroup}>
                <svg className={styles.sectionIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                </svg>
                <h2 className={styles.sectionTitle} style={{ margin: 0 }}>
                  {mode === 'lyrics' ? 'My Lyrics Library' : 'My Library'}
                </h2>
              </div>
              <button type="button" className={styles.viewAllLink} onClick={() => onOpenLibrary(null)}>
                <span>View All</span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="9 18 15 12 9 6"></polyline>
                </svg>
              </button>
            </div>

            <div className={styles.foldersGrid}>
              {dynamicFolders.length === 0 ? (
                <div
                  style={{
                    gridColumn: '1 / -1',
                    padding: '2rem 1.5rem',
                    textAlign: 'center',
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px dashed rgba(255, 255, 255, 0.1)',
                    borderRadius: '12px',
                    color: '#8c8896',
                  }}
                >
                  <div style={{ fontWeight: 600, color: '#e5e2ee', marginBottom: '0.25rem' }}>No folders created yet</div>
                  <div style={{ fontSize: '0.85rem', marginBottom: '0.75rem' }}>
                    {canCreateOrEdit
                      ? `Create a folder to organize your ${mode === 'chords' ? 'charts' : 'lyrics'}.`
                      : `No ${mode === 'chords' ? 'chord' : 'lyrics'} folders available in this band yet.`}
                  </div>
                  {canCreateOrEdit && (
                    <button
                      type="button"
                      onClick={() => (onCreateFolder ? onCreateFolder() : onOpenLibrary(null, 'newFolder'))}
                      style={{
                        background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                        color: '#000000',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '0.45rem 1rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                      }}
                    >
                      + New Folder
                    </button>
                  )}
                </div>
              ) : (
                dynamicFolders.map((folder) => (
                <div
                  key={folder.id}
                  className={`${styles.folderCard} studio-folder-cover`}
                  style={{ background: 'var(--folder-cover)', '--folder-accent': folder.accentColor } as React.CSSProperties}
                  onClick={() => onOpenLibrary(folder.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') onOpenLibrary(folder.id); }}
                >
                  <div className={styles.folderCardTop}>
                    {canCreateOrEdit && (
                      <button
                        type="button"
                        className={styles.cardMenuButton}
                        title="Folder options"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (activeMenuFolderId === folder.id) {
                            setActiveMenuFolderId(null);
                            setFolderMenuAnchor(null);
                          } else {
                            const r = e.currentTarget.getBoundingClientRect();
                            setFolderMenuAnchor({
                              top: r.top,
                              bottom: r.bottom,
                              left: r.left,
                              right: r.right,
                            });
                            setActiveMenuFolderId(folder.id);
                          }
                        }}
                        aria-expanded={activeMenuFolderId === folder.id}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                          <circle cx="12" cy="5" r="1.5"></circle>
                          <circle cx="12" cy="12" r="1.5"></circle>
                          <circle cx="12" cy="19" r="1.5"></circle>
                        </svg>
                      </button>
                    )}
                  </div>
                  <div className={styles.folderCardBottom}>
                    <span className={styles.folderCardIcon}>{folder.icon}</span>
                    <div className={styles.folderInfo}>
                      <h3 className={styles.folderName}>{capitalizeName(folder.name)}</h3>
                      <p className={styles.folderItemCount}>{folder.count}</p>
                    </div>
                  </div>
                </div>
                ))
              )}
            </div>
          </section>

          {/* RECENTLY OPENED */}
          <section className={styles.recentSection}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitleGroup}>
                <svg className={styles.sectionIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10"></circle>
                  <polyline points="12 6 12 12 16 14"></polyline>
                </svg>
                <h2 className={styles.sectionTitle} style={{ margin: 0 }}>Recently Opened</h2>
              </div>
              <button type="button" className={styles.viewAllLink} onClick={() => onOpenLibrary(null)}>
                <span>View All</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="9 18 15 12 9 6"></polyline>
                </svg>
              </button>
            </div>

            {recentItems.length === 0 ? (
              <div className={styles.recentEmptyState}>
                <div className={styles.recentEmptyIconWrap}>
                  {mode === 'chords' ? (
                    <svg className={styles.recentEmptyIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M9 18V5l12-2v13"></path>
                      <circle cx="6" cy="18" r="3"></circle>
                      <circle cx="18" cy="16" r="3"></circle>
                    </svg>
                  ) : (
                    <svg className={styles.recentEmptyIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                      <polyline points="14 2 14 8 20 8"></polyline>
                      <line x1="16" y1="13" x2="8" y2="13"></line>
                      <line x1="16" y1="17" x2="8" y2="17"></line>
                    </svg>
                  )}
                </div>
                <div className={styles.recentEmptyContent}>
                  <p className={styles.recentEmptyTitle}>
                    {mode === 'chords' ? 'No recently opened chord charts' : 'No recently opened lyrics'}
                  </p>
                  <p className={styles.recentEmptySubtitle}>
                    {mode === 'chords'
                      ? 'Charts you open will appear here for quick access'
                      : 'Lyrics you view will appear here for quick access'}
                  </p>
                </div>
              </div>
            ) : (
              <ul className={styles.recentList}>
                {recentItems.map((item) => (
                  <li
                    key={item.id}
                    className={styles.recentItem}
                    onClick={() => {
                      if (onTrackSongOpen) onTrackSongOpen(item.title, mode);
                      onOpenSong(item.title, true, mode);
                    }}
                  >
                    <div className={styles.recentItemLeft}>
                      {mode === 'chords' ? (
                        <svg className={styles.songIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M9 18V5l12-2v13"></path>
                          <circle cx="6" cy="18" r="3"></circle>
                          <circle cx="18" cy="16" r="3"></circle>
                        </svg>
                      ) : (
                        <svg className={styles.songIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                          <polyline points="14 2 14 8 20 8"></polyline>
                          <line x1="16" y1="13" x2="8" y2="13"></line>
                          <line x1="16" y1="17" x2="8" y2="17"></line>
                        </svg>
                      )}
                      <span className={styles.songTitle}>{capitalizeName(item.title)}</span>
                    </div>

                    <div className={styles.recentItemRight}>
                      {mode === 'chords' ? (
                        <>
                          {item.key && <span className={styles.keyBadge}>{item.key}</span>}
                          {item.bpm && (
                            <span className={styles.bpmText}>
                              {String(item.bpm).toLowerCase().includes('bpm')
                                ? item.bpm
                                : `${String(item.bpm).trim()} BPM`}
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          <span className={styles.lyricsTagBadge}>LYRICS</span>
                          {item.time && <span className={styles.timeText}>{item.time}</span>}
                        </>
                      )}
                      <button
                        type="button"
                        className={styles.itemMenuButton}
                        title="Song options"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (activeMenuSongId === item.id) {
                            setActiveMenuSongId(null);
                            setSongMenuAnchor(null);
                          } else {
                            const r = e.currentTarget.getBoundingClientRect();
                            setSongMenuAnchor({
                              top: r.top,
                              bottom: r.bottom,
                              left: r.left,
                              right: r.right,
                            });
                            setActiveMenuSongId(item.id);
                          }
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                          <circle cx="12" cy="5" r="1.5"></circle>
                          <circle cx="12" cy="12" r="1.5"></circle>
                          <circle cx="12" cy="19" r="1.5"></circle>
                        </svg>
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* MUSIC INSIGHT */}
          <section className={styles.insightSection}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitleGroup}>
                <svg className={styles.sectionIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="20" x2="18" y2="10"></line>
                  <line x1="12" y1="20" x2="12" y2="4"></line>
                  <line x1="6" y1="20" x2="6" y2="14"></line>
                </svg>
                <h2 className={styles.sectionTitle} style={{ margin: 0 }}>Music Insight</h2>
              </div>
            </div>

            {/* 3 Metric Stat Boxes */}
            <div className={styles.insightCardsRow}>
              <div
                className={styles.insightCard}
                data-metric="files"
                onClick={() => onOpenLibrary()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onOpenLibrary(); }}
                title={`Open ${mode === 'chords' ? 'Song Charts' : 'Lyrics Sheets'} in Library`}
              >
                <div className={styles.insightValueRow}>
                  {mode === 'chords' ? (
                    <svg className={styles.insightIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M9 18V5l12-2v13"></path>
                      <circle cx="6" cy="18" r="3"></circle>
                      <circle cx="18" cy="16" r="3"></circle>
                    </svg>
                  ) : (
                    <svg className={styles.insightIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                      <polyline points="14 2 14 8 20 8"></polyline>
                    </svg>
                  )}
                  <span className={styles.insightNumber}>{totalSongsCount}</span>
                </div>
                <span className={styles.insightLabel}>
                  {mode === 'chords' ? 'Files' : 'Lyrics Files'}
                </span>
              </div>

              <div
                className={styles.insightCard}
                data-metric="folders"
                onClick={() => onOpenLibrary()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onOpenLibrary(); }}
                title="Open Folders in Library"
              >
                <div className={styles.insightValueRow}>
                  <svg className={styles.insightIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                  </svg>
                  <span className={styles.insightNumber}>{totalFoldersCount}</span>
                </div>
                <span className={styles.insightLabel}>
                  {mode === 'chords' ? 'Folders' : 'Lyrics Folders'}
                </span>
              </div>

              <div
                className={styles.insightCard}
                data-metric="setlists"
                onClick={() => onOpenSetlists()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onOpenSetlists(); }}
                title="Open Setlists"
              >
                <div className={styles.insightValueRow}>
                  <svg className={styles.insightIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="8" y1="6" x2="21" y2="6"></line>
                    <line x1="8" y1="12" x2="21" y2="12"></line>
                    <line x1="8" y1="18" x2="21" y2="18"></line>
                    <path d="M3 6h.01"></path>
                    <path d="M3 12h.01"></path>
                    <path d="M3 18h.01"></path>
                  </svg>
                  <span className={styles.insightNumber}>{totalSetlistsCount}</span>
                </div>
                <span className={styles.insightLabel}>Setlists</span>
              </div>
            </div>

            {/* "You're Active!" Activity Banner */}
            <div
              className={styles.activeActivityBanner}
              onClick={() => onOpenLibrary()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onOpenLibrary(); }}
              title="View Library Activity"
            >
              <div className={styles.waveVisualizer} aria-hidden="true">
                <span className={styles.waveBar}></span>
                <span className={styles.waveBar}></span>
                <span className={styles.waveBar}></span>
                <span className={styles.waveBar}></span>
                <span className={styles.waveBar}></span>
                <span className={styles.waveBar}></span>
                <span className={styles.waveBar}></span>
                <span className={styles.waveBar}></span>
              </div>
              <div className={styles.activityTextGroup}>
                <span className={styles.activityTitle}>
                  {openedTodayCount > 0 || setlistsUpdatedTodayCount > 0 ? "You're Active!" : "Library Ready"}
                </span>
                <span className={styles.activitySubtitle}>{activitySubtitle}</span>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* =========================================================================
          MOBILE 4-TAB BOTTOM NAVIGATION (01-HOMEPAGE.MD SPEC)
          ========================================================================= */}
      {/* Mobile Fixed Bottom Navigation Bar */}
      <MobileBottomNav
        fixed
        activeTab={activeNav === 'library' ? 'library' : activeNav === 'setlists' ? 'setlists' : activeNav === 'tools' ? 'tools' : 'home'}
        onHome={() => setActiveNav('home')}
        onLibrary={() => {
          setActiveNav('library');
          onOpenLibrary();
        }}
        onSetlists={() => {
          setActiveNav('setlists');
          onOpenSetlists();
        }}
        onTools={() => {
          setActiveNav('tools');
          if (onOpenTools) {
            onOpenTools();
          } else {
            setActiveModal('tools');
          }
        }}
      />

      {/* =========================================================================
          INTERACTIVE MODALS
          ========================================================================= */}
      {isSearchOpen && (
        <div className={styles.searchBackdrop} onClick={() => setIsSearchOpen(false)}>
          <div
            className={styles.searchPanel}
            role="dialog"
            aria-modal="true"
            aria-label="Search library"
            onClick={(event) => event.stopPropagation()}
          >
            <div className={styles.searchFieldRow}>
              <input
                ref={searchInputRef}
                autoFocus
                type="search"
                aria-label="Search charts, lyrics and folders"
                placeholder="Search library…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              <button type="button" aria-label="Close search" onClick={() => setIsSearchOpen(false)}>×</button>
            </div>
            <div className={styles.searchFilters} role="group" aria-label="Result type">
              {([
                ['all', 'All', searchResults.charts.length + searchResults.lyrics.length + searchResults.folders.length],
                ['charts', 'Chords', searchResults.charts.length + searchResults.folders.filter((f) => f.mode !== 'lyrics').length],
                ['lyrics', 'Lyrics', searchResults.lyrics.length + searchResults.folders.filter((f) => f.mode === 'lyrics').length],
              ] as const).map(([id, label, count]) => (
                <button key={id} type="button" aria-pressed={searchCategory === id} onClick={() => setSearchCategory(id)}>
                  {label} <span>{count}</span>
                </button>
              ))}
            </div>
            <div className={styles.searchResultArea}>
              {(() => {
                const visibleFolders = searchCategory === 'all'
                  ? searchResults.folders
                  : searchResults.folders.filter((folder) =>
                      searchCategory === 'lyrics' ? folder.mode === 'lyrics' : folder.mode !== 'lyrics'
                    );
                const hasSongs = searchCategory === 'all'
                  ? searchResults.charts.length > 0 || searchResults.lyrics.length > 0
                  : searchResults[searchCategory].length > 0;
                const folderHeading = searchCategory === 'charts'
                  ? 'Chords Folders'
                  : searchCategory === 'lyrics'
                    ? 'Lyrics Folders'
                    : 'Folders';

                return (
                  <>
                    {!visibleFolders.length && !hasSongs && (
                      <p className={styles.searchEmpty}>No matching results.</p>
                    )}

                    {visibleFolders.length > 0 && (
                      <section className={styles.searchGroup}>
                        <h2>{folderHeading}</h2>
                        {visibleFolders.map((folder) => {
                          const count = allSongs.filter((song) => song.folder_id === folder.id).length;
                          return (
                            <button key={folder.id} type="button" className={styles.searchHit} onClick={() => {
                              setIsSearchOpen(false);
                              if (folder.mode === 'lyrics' || folder.mode === 'chords') {
                                onModeChange(folder.mode);
                              }
                              onOpenLibrary(folder.id);
                            }}>
                              <span aria-hidden="true">📁</span>
                              <span className={styles.searchHitContent}>
                                <strong>{capitalizeName(folder.name)}</strong>
                                <span className={styles.searchHitMeta}>
                                  {folder.mode && <span>{folder.mode === 'lyrics' ? 'Lyrics' : 'Chords'}</span>}
                                  <span>{count} {count === 1 ? 'song' : 'songs'}</span>
                                </span>
                              </span>
                              <span aria-hidden="true">→</span>
                            </button>
                          );
                        })}
                      </section>
                    )}
                  </>
                );
              })()}

              {(['charts', 'lyrics'] as const).map((category) => {
                if ((searchCategory !== 'all' && searchCategory !== category) || !searchResults[category].length) return null;
                const resultMode = category === 'charts' ? 'chords' : 'lyrics';
                return (
                  <section className={styles.searchGroup} key={category}>
                    <h2>{category === 'charts' ? 'Chord charts' : 'Lyrics sheets'}</h2>
                    {searchResults[category].map((song) => {
                      const folder = allFolders.find((item) => item.id === song.folder_id);
                      const lyricPreview = resultMode === 'lyrics'
                        ? song.lyrics?.split('\n').filter((line) => line.trim() && !line.trim().startsWith('[')).slice(0, 2).join(' / ')
                        : '';
                      return (
                        <button key={song.id} type="button" className={styles.searchHit} onClick={() => {
                          setIsSearchOpen(false);
                          onModeChange(resultMode);
                          onOpenSong(song.title, false, resultMode);
                        }}>
                          <span aria-hidden="true">{resultMode === 'chords' ? '♫' : '≡'}</span>
                          <span className={styles.searchHitContent}>
                            <strong>{capitalizeName(song.title)}</strong>
                            <span className={styles.searchHitMeta}>
                              {resultMode === 'chords' && song.key && <span>Key {song.key}</span>}
                              {resultMode === 'chords' && song.bpm && <span>{String(song.bpm).toLowerCase().endsWith('bpm') ? song.bpm : String(song.bpm) + ' BPM'}</span>}
                              {folder && <span>{capitalizeName(folder.name)}</span>}
                            </span>
                            {lyricPreview && <span className={styles.searchLyricPreview}>{lyricPreview}</span>}
                          </span>
                          <span aria-hidden="true">→</span>
                        </button>
                      );
                    })}
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* New Song Modal */}
      {activeModal === 'newSong' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            backdropFilter: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 200,
            padding: '1rem',
          }}
          onClick={() => setActiveModal(null)}
        >
          <div
            style={{
              background: '#161722',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: '1.25rem',
              maxWidth: '480px',
              width: '100%',
              padding: '1.85rem',
              color: '#f5f3ef',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#ffffff' }}>
                {mode === 'chords' ? 'Create New Chord Chart' : 'Create New Lyrics Sheet'}
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                style={{ background: 'transparent', border: 'none', color: '#8c8896', fontSize: '1.6rem', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const title = String(new FormData(form).get('title') || 'New Song');
                setActiveModal(null);
                onOpenSong(title, false, mode, false, null, null, 'newSong');
              }}
            >
              <label style={{ display: 'block', marginBottom: '1rem', fontSize: '0.9rem', color: '#c4c1ce' }}>
                Song Title
                <input
                  name="title"
                  required
                  placeholder="e.g. Way Maker"
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    background: '#0e0f16',
                    border: '1px solid #3d3c47',
                    borderRadius: '0.65rem',
                    padding: '0.8rem',
                    color: '#ffffff',
                    marginTop: '0.45rem',
                    fontSize: '0.95rem',
                  }}
                />
              </label>

              {mode === 'chords' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '1.25rem' }}>
                  <label style={{ fontSize: '0.88rem', color: '#c4c1ce' }}>
                    Key
                    <select
                      name="key"
                      defaultValue="G"
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        background: '#0e0f16',
                        border: '1px solid #3d3c47',
                        borderRadius: '0.65rem',
                        padding: '0.7rem',
                        color: '#ffffff',
                        marginTop: '0.4rem',
                      }}
                    >
                      {['C', 'D', 'E', 'F', 'G', 'A', 'B', 'Em', 'Am', 'Dm', 'Bm'].map((k) => (
                        <option key={k} value={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                  <label style={{ fontSize: '0.88rem', color: '#c4c1ce' }}>
                    Tempo (BPM)
                    <input
                      name="bpm"
                      type="number"
                      defaultValue={74}
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        background: '#0e0f16',
                        border: '1px solid #3d3c47',
                        borderRadius: '0.65rem',
                        padding: '0.7rem',
                        color: '#ffffff',
                        marginTop: '0.4rem',
                      }}
                    />
                  </label>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  style={{
                    background: 'transparent',
                    border: '1px solid #484754',
                    color: '#d1cdd9',
                    padding: '0.65rem 1.25rem',
                    borderRadius: '0.55rem',
                    cursor: 'pointer',
                    fontWeight: 600,
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    background: 'linear-gradient(135deg, #f59e0b, #b45309)',
                    border: 'none',
                    color: '#ffffff',
                    padding: '0.65rem 1.45rem',
                    borderRadius: '0.55rem',
                    fontWeight: 750,
                    cursor: 'pointer',
                  }}
                >
                  Open Editor →
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Folder Modal */}
      {activeModal === 'newFolder' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            backdropFilter: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 200,
            padding: '1rem',
          }}
          onClick={() => setActiveModal(null)}
        >
          <div
            style={{
              background: '#161722',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: '1.25rem',
              maxWidth: '440px',
              width: '100%',
              padding: '1.85rem',
              color: '#f5f3ef',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#ffffff' }}>
                {mode === 'chords' ? 'Create Chord Folder' : 'Create Lyrics Folder'}
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                style={{ background: 'transparent', border: 'none', color: '#8c8896', fontSize: '1.6rem', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const folderName = String(new FormData(form).get('folderName') || '').trim();
                if (!folderName) return;
                const newFolder: LibraryFolder = {
                  id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'f-' + Date.now(),
                  name: folderName,
                  parent_id: null,
                  themeId: 'worship',
                  manualOrder: (folders?.length || 0) + 1,
                  updatedAt: 'Just now',
                  mode: mode,
                  created_by: account?.email,
                };
                if (activeWorkspace?.id) {
                  void api<{ id?: string; revision?: number }>(`workspaces/${activeWorkspace.id}/folders`, {
                    id: newFolder.id,
                    name: newFolder.name,
                    parentId: newFolder.parent_id,
                    themeId: newFolder.themeId,
                    mode: newFolder.mode,
                    created_by: account?.email,
                  }, 'POST')
                    .then((saved) => {
                      if (saved?.id && saved.id !== newFolder.id && onUpdateFolders) {
                        onUpdateFolders((prev) =>
                          prev.map((f) =>
                            f.id === newFolder.id
                              ? { ...f, id: saved.id!, revision: saved.revision ?? f.revision }
                              : f
                          )
                        );
                      }
                    })
                    .catch(() => {});
                }
                if (onUpdateFolders) {
                  onUpdateFolders((prev) => [...prev, newFolder]);
                }
                setActiveModal(null);
                onOpenLibrary(newFolder.id, null);
              }}
            >
              <label style={{ display: 'block', marginBottom: '1.25rem', fontSize: '0.9rem', color: '#c4c1ce' }}>
                Folder Name
                <input
                  name="folderName"
                  required
                  placeholder="e.g. Sunday Setlists"
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    background: '#0e0f16',
                    border: '1px solid #3d3c47',
                    borderRadius: '0.65rem',
                    padding: '0.8rem',
                    color: '#ffffff',
                    marginTop: '0.45rem',
                  }}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  style={{
                    background: 'transparent',
                    border: '1px solid #484754',
                    color: '#d1cdd9',
                    padding: '0.65rem 1.25rem',
                    borderRadius: '0.55rem',
                    cursor: 'pointer',
                    fontWeight: 600,
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    background: 'linear-gradient(135deg, #f59e0b, #b45309)',
                    border: 'none',
                    color: '#ffffff',
                    padding: '0.65rem 1.45rem',
                    borderRadius: '0.55rem',
                    fontWeight: 750,
                    cursor: 'pointer',
                  }}
                >
                  Create Folder
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Setlist Modal */}
      {activeModal === 'newSetlist' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            backdropFilter: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 200,
            padding: '1rem',
          }}
          onClick={() => setActiveModal(null)}
        >
          <div
            style={{
              background: '#161722',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: '1.25rem',
              maxWidth: '440px',
              width: '100%',
              padding: '1.85rem',
              color: '#f5f3ef',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#ffffff' }}>Create New Setlist</h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                style={{ background: 'transparent', border: 'none', color: '#8c8896', fontSize: '1.6rem', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const input = form.elements.namedItem('setlistTitle') as HTMLInputElement | null;
                const title = input?.value?.trim();
                if (title && onCreateSetlist) {
                  onCreateSetlist(title);
                }
                setActiveModal(null);
                onOpenSetlists();
              }}
            >
              <label style={{ display: 'block', marginBottom: '1.25rem', fontSize: '0.9rem', color: '#c4c1ce' }}>
                Setlist Title
                <input
                  name="setlistTitle"
                  required
                  placeholder="e.g. Sunday Morning Worship"
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    background: '#0e0f16',
                    border: '1px solid #3d3c47',
                    borderRadius: '0.65rem',
                    padding: '0.8rem',
                    color: '#ffffff',
                    marginTop: '0.45rem',
                  }}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  style={{
                    background: 'transparent',
                    border: '1px solid #484754',
                    color: '#d1cdd9',
                    padding: '0.65rem 1.25rem',
                    borderRadius: '0.55rem',
                    cursor: 'pointer',
                    fontWeight: 600,
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    background: 'linear-gradient(135deg, #f59e0b, #b45309)',
                    border: 'none',
                    color: '#ffffff',
                    padding: '0.65rem 1.45rem',
                    borderRadius: '0.55rem',
                    fontWeight: 750,
                    cursor: 'pointer',
                  }}
                >
                  Create Setlist
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Modal */}
      {activeModal === 'import' && mode === 'chords' && activeWorkspace && (
        <ChartImportDialog
          key={activeWorkspace.id}
          workspaceId={activeWorkspace.id}
          onClose={() => setActiveModal(null)}
          onOpenChart={onImportChart}
          onCreateJson={() => {
            setActiveModal(null);
            setShowPhotoJson(true);
          }}
        />
      )}

      {/* Studio Tools Modal */}
      {activeModal === 'tools' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            backdropFilter: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 200,
            padding: '1rem',
          }}
          onClick={() => setActiveModal(null)}
        >
          <div
            style={{
              background: '#161722',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: '1.25rem',
              maxWidth: '460px',
              width: '100%',
              maxHeight: 'calc(100dvh - 2rem)',
              overflowY: 'auto',
              padding: '1.85rem',
              color: '#f5f3ef',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#ffffff' }}>Studio Music Tools</h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                style={{ background: 'transparent', border: 'none', color: '#8c8896', fontSize: '1.6rem', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>

            <div style={{ marginBottom: '1rem' }}>
              <h4 style={{ color: '#fbbf24', margin: '0 0 0.5rem' }}>Capo Finder</h4>
              <CapoFinder />
            </div>

            <Metronome />

            <GuitarTuner />
            <ChordFinder />
            <PitchPipe />

            <div style={{ textAlign: 'right' }}>
              <button
                type="button"
                style={{
                  background: 'transparent',
                  border: '1px solid #484754',
                  color: '#d1cdd9',
                  padding: '0.55rem 1.2rem',
                  borderRadius: '0.5rem',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
                onClick={() => setActiveModal(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settings / Profile Modal */}
      {activeModal === 'settings' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            backdropFilter: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 200,
            padding: '1rem',
          }}
          onClick={() => setActiveModal(null)}
        >
          <div
            style={{
              background: '#161722',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: '1.25rem',
              maxWidth: '460px',
              width: '100%',
              padding: '1.85rem',
              color: '#f5f3ef',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#ffffff' }}>Account & Workspace</h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                style={{ background: 'transparent', border: 'none', color: '#8c8896', fontSize: '1.6rem', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', marginBottom: '1.25rem', paddingBottom: '1.25rem', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
              <div className={styles.avatarCircle} style={{ width: '42px', height: '42px', fontSize: '1rem' }}>
                <span>DT</span>
              </div>
              <div>
                <div style={{ fontWeight: 750, color: '#ffffff' }}>{fullName}</div>
                <div style={{ fontSize: '0.82rem', color: '#a8a4b2' }}>{account.email}</div>
              </div>
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <div style={{ fontSize: '0.75rem', color: '#a8a4b2', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}>
                Active Workspace
              </div>
              <div style={{ background: '#0e0f16', padding: '0.75rem', borderRadius: '0.65rem', border: '1px solid #3d3c47', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 650 }}>{capitalizeName(activeWorkspace.name)}</span>
                <span style={{ fontSize: '0.75rem', background: 'rgba(245, 158, 11, 0.2)', color: '#fbbf24', padding: '2px 8px', borderRadius: '4px' }}>
                  {activeWorkspace.kind === 'band' ? 'Band' : 'Personal'}
                </span>
              </div>
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <div style={{ fontSize: '0.75rem', color: '#a8a4b2', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}>
                Personal Chord Diagram
              </div>
              <div
                role="group"
                aria-label="Personal chord diagram instrument"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '0.4rem',
                  background: '#0e0f16',
                  padding: '0.3rem',
                  borderRadius: '0.65rem',
                  border: '1px solid #3d3c47',
                }}
              >
                {(['piano', 'guitar'] as const).map((inst) => {
                  const isActive = (studio?.personalInstrument ?? 'piano') === inst;
                  return (
                    <button
                      key={inst}
                      type="button"
                      onClick={() => studio?.setPersonalInstrument(inst)}
                      aria-pressed={isActive}
                      style={{
                        background: isActive ? 'linear-gradient(135deg, #d4af37, #b45309)' : 'transparent',
                        color: isActive ? '#17120e' : '#c8c4d4',
                        border: 'none',
                        borderRadius: '0.45rem',
                        padding: '0.48rem 0.75rem',
                        fontWeight: 700,
                        fontSize: '0.84rem',
                        cursor: 'pointer',
                      }}
                    >
                      {inst === 'guitar' ? 'Guitar' : 'Piano'}
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: '0.74rem', color: '#9c98a8', marginTop: '0.35rem' }}>
                Default diagram in your personal workspace. Band charts use your band instrument.
              </div>
            </div>

            {activeWorkspace.kind === 'band' && onOpenMembers && (
              <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1.5rem' }}>
                <button
                  type="button"
                  style={{ flex: 1, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.12)', color: '#ffffff', padding: '0.6rem', borderRadius: '0.5rem', fontWeight: 600, cursor: 'pointer' }}
                  onClick={() => {
                    setActiveModal(null);
                    onOpenMembers(activeWorkspace);
                  }}
                >
                  Manage Members
                </button>
                {onOpenInvitations && (
                  <button
                    type="button"
                    style={{ flex: 1, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.12)', color: '#ffffff', padding: '0.6rem', borderRadius: '0.5rem', fontWeight: 600, cursor: 'pointer' }}
                    onClick={() => {
                      setActiveModal(null);
                      onOpenInvitations(activeWorkspace);
                    }}
                  >
                    Invitations
                  </button>
                )}
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
              <a
                href="/api/account/export"
                download="chordly-personal-export.json"
                style={{
                  flex: 1,
                  textAlign: 'center',
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.14)',
                  color: '#e5e2ee',
                  padding: '0.55rem 0.9rem',
                  borderRadius: '0.5rem',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                Export Personal Data
              </a>
              <button
                type="button"
                onClick={async () => {
                  if (!window.confirm('Permanently delete your account, personal workspace, and owned bands? This cannot be undone.')) {
                    return;
                  }
                  try {
                    await api('account', undefined, 'DELETE');
                  } catch {
                    window.alert('Account deletion failed. Your account and session remain active — please try again.');
                    return;
                  }
                  setActiveModal(null);
                  void onSignOut();
                }}
                style={{
                  flex: 1,
                  background: 'rgba(220, 38, 38, 0.14)',
                  border: '1px solid rgba(220, 38, 38, 0.45)',
                  color: '#fca5a5',
                  padding: '0.55rem 0.9rem',
                  borderRadius: '0.5rem',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Delete Account
              </button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.9rem', marginTop: '0.85rem', fontSize: '0.78rem' }}>
              <a href="/privacy" style={{ color: '#9d99aa', textDecoration: 'none' }}>Privacy Policy</a>
              <span style={{ color: '#6b6778' }}>·</span>
              <a href="/terms" style={{ color: '#9d99aa', textDecoration: 'none' }}>Terms of Service</a>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1.25rem' }}>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                style={{
                  background: 'transparent',
                  border: '1px solid #484754',
                  color: '#d1cdd9',
                  padding: '0.6rem 1.2rem',
                  borderRadius: '0.55rem',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveModal(null);
                  onSignOut();
                }}
                style={{
                  background: '#dc2626',
                  color: '#ffffff',
                  border: 'none',
                  padding: '0.6rem 1.25rem',
                  borderRadius: '0.55rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {feedbackToast && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            background: '#1c1b26',
            color: '#fef3c7',
            border: '1px solid #f59e0b',
            borderRadius: '10px',
            padding: '0.75rem 1.25rem',
            boxShadow: '0 8px 30px rgba(0,0,0,0.7)',
            zIndex: 999,
            display: 'flex',
            alignItems: 'center',
            gap: '0.65rem',
            fontWeight: 600,
            fontSize: '0.88rem',
          }}
        >
          <span>✨</span>
          <span>{feedbackToast}</span>
        </div>
      )}

      {/* Modal: Rename Folder */}
      {folderModalType === 'rename' && selectedFolderForAction && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            backdropFilter: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 250,
            padding: '1rem',
          }}
          onClick={() => {
            setFolderModalType(null);
            setSelectedFolderForAction(null);
          }}
        >
          <div
            style={{
              background: '#161722',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: '1.25rem',
              maxWidth: '440px',
              width: '100%',
              padding: '1.85rem',
              color: '#f5f3ef',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#ffffff' }}>Rename Folder</h3>
              <button
                type="button"
                onClick={() => {
                  setFolderModalType(null);
                  setSelectedFolderForAction(null);
                }}
                style={{ background: 'transparent', border: 'none', color: '#8c8896', fontSize: '1.6rem', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>
            <form onSubmit={handleRenameFolderSubmit}>
              <label style={{ display: 'block', marginBottom: '1.25rem', fontSize: '0.9rem', color: '#c4c1ce' }}>
                Folder Name
                <input
                  type="text"
                  required
                  autoFocus
                  value={folderNameInput}
                  onChange={(e) => setFolderNameInput(e.target.value)}
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    marginTop: '0.5rem',
                    background: 'rgba(255,255,255,0.06)',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    color: '#ffffff',
                    padding: '0.75rem 1rem',
                    borderRadius: '0.65rem',
                    fontSize: '0.95rem',
                    outline: 'none',
                  }}
                />
              </label>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  onClick={() => {
                    setFolderModalType(null);
                    setSelectedFolderForAction(null);
                  }}
                  style={{
                    background: 'transparent',
                    border: '1px solid #484754',
                    color: '#c4c1ce',
                    padding: '0.65rem 1.25rem',
                    borderRadius: '0.65rem',
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                    border: 'none',
                    color: '#161105',
                    fontWeight: 700,
                    padding: '0.65rem 1.4rem',
                    borderRadius: '0.65rem',
                    cursor: 'pointer',
                  }}
                >
                  Save Name
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Change Folder Style */}
      {folderModalType === 'changeTheme' && selectedFolderForAction && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.82)',
            backdropFilter: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 250,
            padding: '1rem',
          }}
          onClick={() => {
            setFolderModalType(null);
            setSelectedFolderForAction(null);
          }}
        >
          <div
            style={{
              background: '#161722',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: '1.25rem',
              maxWidth: '440px',
              width: '100%',
              padding: '1.85rem',
              color: '#f5f3ef',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#ffffff' }}>Choose Folder Style</h3>
              <button
                type="button"
                onClick={() => {
                  setFolderModalType(null);
                  setSelectedFolderForAction(null);
                }}
                style={{ background: 'transparent', border: 'none', color: '#8c8896', fontSize: '1.6rem', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.75rem', marginBottom: '1.5rem' }}>
              {Object.values(FOLDER_THEMES).map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => handleChangeFolderTheme(theme.id)}
                  aria-pressed={folderThemeInput === theme.id}
                  className="studio-folder-cover"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.65rem',
                    padding: '0.75rem',
                    background: 'var(--folder-cover)',
                    '--folder-accent': theme.accentColor,
                    border: `1px solid ${folderThemeInput === theme.id ? theme.accentColor : 'rgba(255, 255, 255, 0.1)'}`,
                    borderRadius: '10px',
                    color: '#ffffff',
                    cursor: 'pointer',
                    fontSize: '0.85rem',
                    fontWeight: 600,
                  } as React.CSSProperties}
                >
                  <span className="studio-folder-theme-label">{theme.label}</span>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => {
                  setFolderModalType(null);
                  setSelectedFolderForAction(null);
                }}
                style={{
                  background: 'transparent',
                  border: '1px solid #484754',
                  color: '#c4c1ce',
                  padding: '0.65rem 1.25rem',
                  borderRadius: '0.65rem',
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Delete Folder Confirmation */}
      {folderModalType === 'delete' && selectedFolderForAction && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.85)',
            backdropFilter: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 250,
            padding: '1rem',
          }}
          onClick={() => {
            setFolderModalType(null);
            setSelectedFolderForAction(null);
          }}
        >
          <div
            style={{
              background: '#161722',
              border: '1px solid rgba(239, 68, 68, 0.45)',
              borderRadius: '1.25rem',
              maxWidth: '440px',
              width: '100%',
              padding: '1.85rem',
              color: '#f5f3ef',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
              <div
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '50%',
                  background: 'rgba(239, 68, 68, 0.15)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#ef4444',
                  fontSize: '1.2rem',
                }}
              >
                🗑
              </div>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#ffffff' }}>Delete Folder?</h3>
            </div>
            <p style={{ color: '#a7a2b2', fontSize: '0.88rem', lineHeight: '1.5', margin: '0 0 1.5rem' }}>
              Are you sure you want to delete <strong style={{ color: '#ffffff' }}>"{selectedFolderForAction.name}"</strong>? Any chord charts inside will be safely moved to unfiled library so your music is never lost.
            </p>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => {
                  setFolderModalType(null);
                  setSelectedFolderForAction(null);
                }}
                style={{
                  background: 'transparent',
                  border: '1px solid #484754',
                  color: '#c4c1ce',
                  padding: '0.65rem 1.25rem',
                  borderRadius: '0.65rem',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteFolderConfirm}
                style={{
                  background: 'linear-gradient(135deg, #ef4444, #b91c1c)',
                  border: 'none',
                  color: '#ffffff',
                  fontWeight: 700,
                  padding: '0.65rem 1.4rem',
                  borderRadius: '0.65rem',
                  cursor: 'pointer',
                }}
              >
                Delete Folder
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          PORTAL: FOLDER THREE-DOT POPUP MENU (Rendered into document.body)
          ========================================================================= */}
      {activeMenuFolderId && folderMenuAnchor && typeof document !== 'undefined' && (() => {
        const folder = dynamicFolders.find((f) => f.id === activeMenuFolderId) || folders.find((f) => f.id === activeMenuFolderId);
        if (!folder) return null;
        const rect = folderMenuAnchor;
        const menuHeight = 180;
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        const openUpwards = spaceBelow < menuHeight + 15 && spaceAbove > spaceBelow;
        const top = openUpwards
          ? Math.max(10, rect.top - menuHeight - 6)
          : Math.min(window.innerHeight - menuHeight - 10, rect.bottom + 6);
        const right = Math.max(10, window.innerWidth - rect.right);

        return createPortal(
          <div
            className={styles.fixedDropdownMenu}
            style={{
              top: `${Math.round(top)}px`,
              right: `${Math.round(right)}px`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={styles.dropdownItem}
              onClick={() => {
                setActiveMenuFolderId(null);
                setFolderMenuAnchor(null);
                onOpenLibrary(folder.id);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
              <span>Open Folder</span>
            </button>

            <button
              type="button"
              className={styles.dropdownItem}
              onClick={() => {
                const rawFolder = folders.find((f) => f.id === folder.id) || {
                  id: folder.id,
                  name: folder.name,
                  themeId: folder.themeId || 'worship',
                  manualOrder: 1,
                };
                setSelectedFolderForAction(rawFolder);
                setFolderNameInput(folder.name);
                setFolderModalType('rename');
                setActiveMenuFolderId(null);
                setFolderMenuAnchor(null);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
              </svg>
              <span>Edit Name</span>
            </button>

            <button
              type="button"
              className={styles.dropdownItem}
              onClick={() => {
                const rawFolder = folders.find((f) => f.id === folder.id) || {
                  id: folder.id,
                  name: folder.name,
                  themeId: folder.themeId || 'worship',
                  manualOrder: 1,
                };
                setSelectedFolderForAction(rawFolder);
                setFolderThemeInput(rawFolder.themeId || 'worship');
                setFolderModalType('changeTheme');
                setActiveMenuFolderId(null);
                setFolderMenuAnchor(null);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10"></circle>
                <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"></path>
              </svg>
              <span>Change Style</span>
            </button>

            <button
              type="button"
              className={`${styles.dropdownItem} ${styles.destructive}`}
              onClick={() => {
                const rawFolder = folders.find((f) => f.id === folder.id) || {
                  id: folder.id,
                  name: folder.name,
                  themeId: folder.themeId || 'worship',
                  manualOrder: 1,
                };
                setSelectedFolderForAction(rawFolder);
                setFolderModalType('delete');
                setActiveMenuFolderId(null);
                setFolderMenuAnchor(null);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
              <span>Delete Folder</span>
            </button>
          </div>,
          document.body
        );
      })()}

      {/* =========================================================================
          PORTAL: RECENT SONG THREE-DOT POPUP MENU (Rendered into document.body)
          ========================================================================= */}
      {activeMenuSongId && songMenuAnchor && typeof document !== 'undefined' && (() => {
        const item = recentItems.find((r) => r.id === activeMenuSongId);
        if (!item) return null;
        const rect = songMenuAnchor;
        const menuHeight = onDeleteSong ? 135 : 95;
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        const openUpwards = spaceBelow < menuHeight + 15 && spaceAbove > spaceBelow;
        const top = openUpwards
          ? Math.max(10, rect.top - menuHeight - 6)
          : Math.min(window.innerHeight - menuHeight - 10, rect.bottom + 6);
        const right = Math.max(10, window.innerWidth - rect.right);

        return createPortal(
          <div
            className={styles.fixedDropdownMenu}
            style={{
              top: `${Math.round(top)}px`,
              right: `${Math.round(right)}px`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={styles.dropdownItem}
              onClick={() => {
                setActiveMenuSongId(null);
                setSongMenuAnchor(null);
                if (onTrackSongOpen) onTrackSongOpen(item.title, mode);
                onOpenSong(item.title, true, mode);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
              <span>View Song</span>
            </button>
            <button
              type="button"
              className={styles.dropdownItem}
              onClick={() => {
                setActiveMenuSongId(null);
                setSongMenuAnchor(null);
                onOpenLibrary();
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
              <span>Open in Library</span>
            </button>
            {canCreateOrEdit && onDeleteSong && (
              <button
                type="button"
                className={`${styles.dropdownItem} ${styles.destructive}`}
                onClick={() => {
                  setActiveMenuSongId(null);
                  setSongMenuAnchor(null);
                  if (confirm(`Permanently delete "${item.title}"?`)) {
                    onDeleteSong(item.id);
                  }
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                </svg>
                <span>Delete Song</span>
              </button>
            )}
          </div>,
          document.body
        );
      })()}
    </div>
  );
}
