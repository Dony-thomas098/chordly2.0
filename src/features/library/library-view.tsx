'use client';

import { capitalizeLyricHeadings, capitalizeName } from '../shared/display-name';
import React, { useState, useEffect, useRef, useMemo, useCallback, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import styles from './library.module.css';
import { MobileBottomNav } from '../shared/mobile-bottom-nav';
import { DraggableZoomPill } from '../shared/draggable-zoom-pill';
import { Sidebar } from '../shared/sidebar';
import type {
  Workspace,
  Account,
  LibraryFolder,
  LibrarySong,
  SetlistSongOverride,
  LibrarySetlist,
  RecentlyOpenedRecord,
  SongBookmark,
  SongFavorite,
} from '../shared/types';
import { HeartIcon } from '../favorites/heart-icon';
export type {
  LibraryFolder,
  LibrarySong,
  SetlistSongOverride,
  LibrarySetlist,
  RecentlyOpenedRecord,
};
import { transposeText } from './transpose';
import { downloadOfflineCharts } from './offline-chart';
import { resolveHierarchicalBack } from '../shared/hierarchical-nav';
import { canPrintArea } from '../print/print-permissions';
import { ChordEditor } from './chord-editor/chord-editor';
import { ChordViewer } from './chord-editor/chord-viewer';
import { SongTabBar, type SongTabItem } from './song-tab-bar';
import chordStyles from './chord-editor/chord-editor.module.css';
import { GoldFiligreeCorner } from './chord-editor/parchment-sheet';
import { normalizeChartData, chartToPlainText, createSection, type ChordChartData } from './chord-editor/chord-types';
import {
  getActiveSession,
  saveActiveSession,
  clearActiveSession,
  getNewSongModalDraft,
  saveNewSongModalDraft,
  clearNewSongModalDraft,
  getLyricsEditSession,
  saveLyricsEditSession,
  clearLyricsEditSession,
  clearDraftHistory,
  type DraftScope,
} from './chord-editor/draft-history';
import { getSavedNavState, saveNavState } from '../shared/nav-state';
import { loadDeletedFolderIds, markFoldersDeleted } from '../shared/deleted-folder-tombstones';
import { VocalLeadSheet, type LyricsContrastMode } from './vocal-lead-sheet';
import { canLinkLyricsToChordChartRule } from '../../lib/area-access-rules';

import { FOLDER_THEMES, type FolderTheme } from './folder-themes';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;
export { FOLDER_THEMES, type FolderTheme } from './folder-themes';

export interface LibraryViewProps {
  account: Account;
  activeWorkspace: Workspace;
  mode: 'chords' | 'lyrics';
  initialFolderId?: string | null;
  initialAction?: 'newSong' | 'newFolder' | 'editSong' | null;
  initialSongTitle?: string | null;
  initialChartDraft?: ChordChartData;
  onSelectWorkspace: (workspace: Workspace) => void;
  onModeChange: (mode: 'chords' | 'lyrics') => void;
  onBackHome: () => void;
  onOpenSetlists?: () => void;
  onOpenFavorites?: () => void;
  onOpenBookmarks?: () => void;
  onOpenCreateJoinBand?: (tab?: 'create' | 'join') => void;
  onOpenManageBand?: (workspace: Workspace) => void;
  onDeleteBand?: (workspace: Workspace) => Promise<void> | void;
  onLeaveBand?: (workspace: Workspace) => Promise<void> | void;
  showAreaSwitcher?: boolean;
  canManageArea?: boolean;
  api: Api;
  songs?: LibrarySong[];
  folders?: LibraryFolder[];
  setlists?: LibrarySetlist[];
  onUpdateSongs?: (updater: LibrarySong[] | ((prev: LibrarySong[]) => LibrarySong[])) => void;
  onUpdateFolders?: (updater: LibraryFolder[] | ((prev: LibraryFolder[]) => LibraryFolder[])) => void;
  onDeleteSong?: (songIdOrTitle: string) => void;
  onTrackRecentlyOpened?: (songOrTitle: LibrarySong | string, mode?: 'chords' | 'lyrics') => void;
  openedFromRecent?: boolean;
  openedFromSetlist?: boolean;
  openedFromHomeCreate?: 'newSong' | 'newFolder' | boolean | null;
  onBackToSetlist?: () => void;
  onClearOpenedFromSetlist?: () => void;
  onClearOpenedFromHomeCreate?: () => void;
  onOpenLiveSync?: (songIdOrSetlist?: any) => void;
  onOpenTools?: () => void;
  onOpenPrintStudio?: (opts?: { studioType?: 'chords' | 'lyrics'; songIds?: string[] }) => void;
  initialSectionId?: string | null;
  openedFromBookmarks?: boolean;
  onBackToBookmarks?: () => void;
  bookmarks?: SongBookmark[];
  onSaveBookmark?: (input: {
    workspaceId: string;
    chartId: string;
    sectionId?: string | null;
    title?: string | null;
    targetLabel?: string | null;
    updateIfExists?: boolean;
  }) => Promise<{ bookmark: SongBookmark; created: boolean; updated: boolean }>;
  onDeleteBookmark?: (id: string) => Promise<unknown>;
  favorites?: SongFavorite[];
  onToggleFavorite?: (
    song: LibrarySong,
    version: 'chords' | 'lyrics',
    workspaceId?: string
  ) => Promise<unknown>;
  onRegisterBackHandler?: (fn: (() => boolean) | null) => void;
}

// ---------------------------------------------------------------------------
// BESPOKE PROCEDURAL THEMES (NO ASSET IMAGES REQUIRED)
// Pure CSS gradients & SVGs engineered for dark luxury audio workstations
// ---------------------------------------------------------------------------


const DEFAULT_THEME_ID = 'worship';

function pickRandomFolderThemeId(existingFolders: LibraryFolder[], mode?: string): string {
  const themeIds = Object.keys(FOLDER_THEMES);
  if (themeIds.length === 0) return DEFAULT_THEME_ID;
  const scoped = existingFolders.filter(
    (f) => f.id !== '__unfiled__' && (!mode || !f.mode || f.mode === mode)
  );
  const counts = new Map<string, number>();
  for (const id of themeIds) counts.set(id, 0);
  for (const f of scoped) {
    const t = f.themeId && counts.has(f.themeId) ? f.themeId : DEFAULT_THEME_ID;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const minCount = Math.min(...counts.values());
  const candidates = themeIds.filter((id) => (counts.get(id) ?? 0) === minCount);
  return candidates[Math.floor(Math.random() * candidates.length)] || DEFAULT_THEME_ID;
}

// Procedural vector background artwork for folder cards & hero banners
function ProceduralArtworkSvg({ type, className }: { type: FolderTheme['iconType']; className?: string }) {
  if (type === 'worship') {
    // Radiant Celestial Sunburst & Cathedral Light
    return (
      <svg className={className} viewBox="0 0 100 100" fill="none" stroke="currentColor">
        <circle cx="50" cy="50" r="38" strokeWidth="1.5" strokeDasharray="3 3" opacity="0.6" />
        <circle cx="50" cy="50" r="24" strokeWidth="2" opacity="0.8" />
        <circle cx="50" cy="50" r="10" fill="currentColor" fillOpacity="0.25" strokeWidth="2.5" />
        <line x1="50" y1="2" x2="50" y2="98" strokeWidth="1.5" opacity="0.7" />
        <line x1="2" y1="50" x2="98" y2="50" strokeWidth="1.5" opacity="0.7" />
        <line x1="16" y1="16" x2="84" y2="84" strokeWidth="1" opacity="0.5" />
        <line x1="16" y1="84" x2="84" y2="16" strokeWidth="1" opacity="0.5" />
      </svg>
    );
  }
  if (type === 'malayalam') {
    // Harmonic Lyric Waveform & Resonant Strings
    return (
      <svg className={className} viewBox="0 0 100 100" fill="none" stroke="currentColor">
        <path d="M5 50 Q 25 15, 50 50 T 95 50" strokeWidth="2.5" opacity="0.85" />
        <path d="M5 40 Q 25 5, 50 40 T 95 40" strokeWidth="1.5" opacity="0.5" />
        <path d="M5 60 Q 25 25, 50 60 T 95 60" strokeWidth="1.5" opacity="0.5" />
        <circle cx="50" cy="50" r="32" strokeWidth="1.5" strokeDasharray="4 2" opacity="0.4" />
        <circle cx="25" cy="32" r="4" fill="currentColor" fillOpacity="0.4" />
        <circle cx="75" cy="68" r="4" fill="currentColor" fillOpacity="0.4" />
      </svg>
    );
  }
  if (type === 'practice') {
    // Studio Audio Equalizer & Synthesizer Matrix
    return (
      <svg className={className} viewBox="0 0 100 100" fill="none" stroke="currentColor">
        <line x1="15" y1="75" x2="15" y2="25" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
        <line x1="32" y1="85" x2="32" y2="15" strokeWidth="4" strokeLinecap="round" opacity="0.9" />
        <line x1="50" y1="92" x2="50" y2="8" strokeWidth="4" strokeLinecap="round" opacity="1" />
        <line x1="68" y1="80" x2="68" y2="20" strokeWidth="4" strokeLinecap="round" opacity="0.8" />
        <line x1="85" y1="70" x2="85" y2="30" strokeWidth="4" strokeLinecap="round" opacity="0.6" />
        <circle cx="50" cy="50" r="42" strokeWidth="1" strokeDasharray="2 3" opacity="0.3" />
      </svg>
    );
  }
  if (type === 'band') {
    // Stage Spotlight Cones & Live Sound Projection
    return (
      <svg className={className} viewBox="0 0 100 100" fill="none" stroke="currentColor">
        <polygon points="50,10 15,90 85,90" strokeWidth="2" opacity="0.75" />
        <polygon points="50,25 25,85 75,85" strokeWidth="1.5" opacity="0.5" strokeDasharray="3 3" />
        <circle cx="50" cy="15" r="8" fill="currentColor" fillOpacity="0.3" strokeWidth="2" />
        <line x1="10" y1="92" x2="90" y2="92" strokeWidth="2.5" opacity="0.9" />
      </svg>
    );
  }
  if (type === 'personal') {
    // Acoustic Rosette Rings & Fingerstyle Intimacy
    return (
      <svg className={className} viewBox="0 0 100 100" fill="none" stroke="currentColor">
        <circle cx="50" cy="50" r="40" strokeWidth="1.5" opacity="0.4" />
        <circle cx="50" cy="50" r="30" strokeWidth="2" strokeDasharray="2 2" opacity="0.7" />
        <circle cx="50" cy="50" r="18" strokeWidth="2.5" opacity="0.9" />
        <circle cx="50" cy="50" r="8" fill="currentColor" fillOpacity="0.35" />
      </svg>
    );
  }
  // Special: Constellation Starlight
  return (
    <svg className={className} viewBox="0 0 100 100" fill="none" stroke="currentColor">
      <polygon points="50,5 63,35 95,38 71,60 78,92 50,75 22,92 29,60 5,38 37,35" strokeWidth="2" opacity="0.7" />
      <circle cx="50" cy="50" r="20" strokeWidth="1.5" opacity="0.5" />
    </svg>
  );
}

// Music symbol icon for folder badges
function FolderBadgeIcon({ type, accent }: { type?: FolderTheme['iconType']; accent: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth="2.5">
      <path d="M9 18V5l12-2v13"></path>
      <circle cx="6" cy="18" r="3"></circle>
      <circle cx="18" cy="16" r="3"></circle>
    </svg>
  );
}

import {
  BULK_DEFAULT_FOLDERS,
  BULK_DEFAULT_SONGS,
  BULK_DEFAULT_RECENTLY_OPENED_CHORDS,
  BULK_DEFAULT_RECENTLY_OPENED_LYRICS,
} from './bulk-library-data';

// Procedural Default Folders for each of the 3 independent libraries
export const DEFAULT_FOLDERS: LibraryFolder[] = BULK_DEFAULT_FOLDERS;

export const DEFAULT_SONGS: LibrarySong[] = BULK_DEFAULT_SONGS;

export const DEFAULT_SETLISTS: LibrarySetlist[] = [];

export const DEFAULT_RECENTLY_OPENED_CHORDS: RecentlyOpenedRecord[] = BULK_DEFAULT_RECENTLY_OPENED_CHORDS;

export const DEFAULT_RECENTLY_OPENED_LYRICS: RecentlyOpenedRecord[] = BULK_DEFAULT_RECENTLY_OPENED_LYRICS;

export const DEFAULT_RECENTLY_OPENED: RecentlyOpenedRecord[] = BULK_DEFAULT_RECENTLY_OPENED_CHORDS;

/* =========================================================================
   STUDIO LYRICS EDITOR MODAL COMPONENT
   Spacious 2-column workspace with live parchment preview, section navigation bar,
   and quick section tag insertion for effortless lyrics composition & editing.
   ========================================================================= */
interface StudioLyricsEditorModalProps {
  isEdit: boolean;
  title: string;
  onTitleChange: (val: string) => void;
  content: string;
  onContentChange: (val: string) => void;
  folders: LibraryFolder[];
  selectedFolderId: string | null;
  onFolderChange?: (id: string) => void;
  onSave: () => void | Promise<void>;
  onClose: () => void;
  canEdit: boolean;
  canLinkChart?: boolean;
  linkedChartId?: string | null;
  linkedChartIds?: string[];
  initialLinkedTitles?: Record<string, string>;
  onLinkedChartChange?: (chartId: string | null) => void;
  onLinkedChartIdsChange?: (chartIds: string[]) => void;
  workspaceId?: string;
  api?: Api;
}

function StudioLyricsEditorModal({
  isEdit,
  title,
  onTitleChange,
  content,
  onContentChange,
  folders,
  selectedFolderId,
  onFolderChange,
  onSave,
  onClose,
  canEdit,
  canLinkChart = false,
  linkedChartId = null,
  linkedChartIds,
  initialLinkedTitles,
  onLinkedChartChange,
  onLinkedChartIdsChange,
  workspaceId,
  api,
}: StudioLyricsEditorModalProps) {
  const [mobileTab, setMobileTab] = useState<'editor' | 'preview'>('editor');
  const [linkQuery, setLinkQuery] = useState('');
  const [linkMatches, setLinkMatches] = useState<{ id: string; title: string; folder_name: string }[]>([]);
  const [linkedTitles, setLinkedTitles] = useState<Record<string, string>>(() => initialLinkedTitles || {});
  useEffect(() => {
    if (!initialLinkedTitles) return;
    setLinkedTitles((prev) => ({ ...initialLinkedTitles, ...prev }));
  }, [initialLinkedTitles]);
  const effectiveLinkedIds = React.useMemo(
    () => (linkedChartIds !== undefined ? linkedChartIds : (linkedChartId ? [linkedChartId] : [])),
    [linkedChartIds, linkedChartId]
  );
  const updateLinkedIds = useCallback(
    (nextIds: string[]) => {
      if (onLinkedChartIdsChange) {
        onLinkedChartIdsChange(nextIds);
      } else if (onLinkedChartChange) {
        onLinkedChartChange(nextIds[0] ?? null);
      }
    },
    [onLinkedChartIdsChange, onLinkedChartChange]
  );
  const [history, setHistory] = useState<string[]>([content]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [dragSectionIdx, setDragSectionIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [editingSectionIdx, setEditingSectionIdx] = useState<number | null>(null);
  const [editingSectionName, setEditingSectionName] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastTextareaStateRef = useRef<{ start: number; end: number; scrollTop: number }>({
    start: 0,
    end: 0,
    scrollTop: 0,
  });

  const updateContentWithHistory = useCallback((nextContent: string) => {
    setHistory((prev) => {
      if (prev[historyIndex] === nextContent) return prev;
      const next = [...prev.slice(0, historyIndex + 1), nextContent].slice(-80);
      setHistoryIndex(next.length - 1);
      return next;
    });
    onContentChange(nextContent);
  }, [historyIndex, onContentChange]);

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;
  const [showTitleReminder, setShowTitleReminder] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const savedBaselineRef = useRef({ title, content });

  const handleRequestClose = useCallback(() => {
    setShowTitleReminder(false);
    const isDirty =
      title !== savedBaselineRef.current.title ||
      content !== savedBaselineRef.current.content;
    if (!isDirty) {
      onClose();
      return;
    }
    setShowCloseConfirm(true);
  }, [title, content, onClose]);

  const handleAttemptSave = useCallback(async () => {
    if (savingRef.current) return;
    if (!title.trim()) {
      setShowTitleReminder(true);
      return;
    }
    setShowTitleReminder(false);
    savingRef.current = true;
    setIsSaving(true);
    try {
      await onSave();
      savedBaselineRef.current = { title, content };
    } catch {
      // Errors are handled and surfaced by onSave
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [title, content, onSave]);

  const handleUndo = useCallback(() => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    onContentChange(history[nextIdx]);
  }, [historyIndex, history, onContentChange]);

  const handleRedo = useCallback(() => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    onContentChange(history[nextIdx]);
  }, [historyIndex, history, onContentChange]);

  useEffect(() => {
    if (!canLinkChart || effectiveLinkedIds.length === 0 || !workspaceId || !api) {
      return;
    }
    const missingIds = effectiveLinkedIds.filter((id) => !linkedTitles[id]);
    if (missingIds.length === 0) return;
    let active = true;
    Promise.all(
      missingIds.map((chartId) =>
        api<{ title?: string }>(`workspaces/${workspaceId}/charts/${chartId}`)
          .then((res) => (res?.title ? ([chartId, res.title] as const) : null))
          .catch(() => null)
      )
    ).then((results) => {
      if (!active) return;
      const updates: Record<string, string> = {};
      for (const item of results) {
        if (item) updates[item[0]] = item[1];
      }
      if (Object.keys(updates).length > 0) {
        setLinkedTitles((prev) => ({ ...prev, ...updates }));
      }
    });
    return () => { active = false; };
  }, [canLinkChart, effectiveLinkedIds, linkedTitles, workspaceId, api]);

  useEffect(() => {
    if (!canLinkChart || !workspaceId || !api) return;
    const q = linkQuery.trim();
    if (!q) { setLinkMatches([]); return; }
    let active = true;
    const norm = (s: string) =>
      s.toLowerCase().replace(/[^a-z0-9\u0D00-\u0D7F\s]/g, ' ').replace(/h/g, '').replace(/(.)\1+/g, '$1').replace(/\s+/g, ' ').trim();
    const getLocalChordMatches = () => {
      try {
        const qLower = q.toLowerCase();
        const qNorm = norm(q);
        const qTokens = qNorm.split(' ').filter(Boolean);
        const found: { id: string; title: string; folder_name: string }[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k || !k.includes(`_${workspaceId}_chords_songs`)) continue;
          const raw = localStorage.getItem(k);
          if (!raw) continue;
          const list = JSON.parse(raw);
          if (!Array.isArray(list)) continue;
          for (const c of list) {
            if (!c?.id || !c?.title || c.trashed_at || c.mode === 'lyrics') continue;
            const tLower = String(c.title).toLowerCase();
            const tNorm = norm(String(c.title));
            if (tLower.includes(qLower) || (qNorm && tNorm.includes(qNorm)) || (qTokens.length > 0 && qTokens.every((t) => tNorm.includes(t)))) {
              found.push({ id: c.id, title: c.title, folder_name: 'Cached Chart' });
            }
          }
        }
        return found;
      } catch {
        return [];
      }
    };
    const timer = setTimeout(() => {
      api<{ id: string; title: string; folder_name: string }[]>(
        `workspaces/${workspaceId}/charts/search?q=${encodeURIComponent(q)}`
      )
        .then((res) => {
          if (!active) return;
          const serverList = Array.isArray(res) ? res : [];
          const localList = getLocalChordMatches();
          const mergedMap = new Map<string, { id: string; title: string; folder_name: string }>();
          for (const item of serverList) mergedMap.set(item.id, item);
          for (const item of localList) {
            if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
          }
          setLinkMatches(Array.from(mergedMap.values()));
        })
        .catch(() => {
          if (active) setLinkMatches(getLocalChordMatches());
        });
    }, 220);
    return () => { active = false; clearTimeout(timer); };
  }, [canLinkChart, linkQuery, workspaceId, api]);

  // Parse section headers like [Chorus], [Verse 1], [Bridge]
  const parsedSections = useMemo(() => {
    const regex = /^\[(.*?)\]/gm;
    const matches: { tag: string; name: string; index: number }[] = [];
    let m;
    while ((m = regex.exec(content)) !== null) {
      matches.push({ tag: m[0], name: m[1].trim(), index: m.index });
    }
    return matches;
  }, [content]);

  const highestApNumber = parsedSections.reduce((highest, { name }) => {
    const number = Number(/^Ap\s*(\d+)$/i.exec(name)?.[1]);
    return Number.isSafeInteger(number) && number < Number.MAX_SAFE_INTEGER ? Math.max(highest, number) : highest;
  }, 4);
  const quickInsertTags = ['Intro', 'Song', 'Chorus', 'Bg1', 'Bg2', 'Ap', 'Ap2', 'Charanam', 'Charanam 2', 'Link', 'Bridge', 'Outro'];

  const lineCount = useMemo(() => {
    if (!content) return 0;
    return content.split('\n').length;
  }, [content]);

  const wordCount = useMemo(() => {
    if (!content.trim()) return 0;
    return content.trim().split(/\s+/).length;
  }, [content]);

  // Jump to section in textarea and select the section label without losing position
  function jumpToSection(index: number, tag: string) {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(index, index + tag.length);

    const textBefore = content.substring(0, index);
    const lineNumber = textBefore.split('\n').length;
    const approximateLineHeight = 32;
    const targetScroll = Math.max(0, (lineNumber - 2) * approximateLineHeight);
    textarea.scrollTop = targetScroll;
    lastTextareaStateRef.current = {
      start: index,
      end: index + tag.length,
      scrollTop: targetScroll,
    };
  }

  // Insert section tag at cursor while preserving scroll and lyrics position
  function insertTag(tagName: string) {
    const textarea = textareaRef.current;
    if (!textarea) {
      const extra = content ? (content.endsWith('\n\n') ? '' : content.endsWith('\n') ? '\n' : '\n\n') : '';
      updateContentWithHistory(content + `${extra}[${tagName}]\n`);
      return;
    }

    // Capture the current scroll position so the view remains in the exact same place
    const currentScrollTop = textarea.scrollTop ?? lastTextareaStateRef.current.scrollTop ?? 0;

    let start = textarea.selectionStart;
    let end = textarea.selectionEnd;

    // If textarea had lost focus or has default 0 start when saved selection was recorded
    if (typeof start !== 'number' || (start === 0 && lastTextareaStateRef.current.start > 0)) {
      start = lastTextareaStateRef.current.start;
      end = lastTextareaStateRef.current.end;
    }
    if (typeof start !== 'number') {
      start = content.length;
      end = content.length;
    }

    // If there are no sections in the lyrics yet and user clicks +Intro or +Song, insert cleanly at top
    if (parsedSections.length === 0 && (tagName === 'Intro' || tagName === 'Song') && start === content.length && content.trim().length > 0) {
      start = 0;
      end = 0;
    }

    const before = content.substring(0, start);
    const selectedText = content.substring(start, end);
    const after = content.substring(end);

    const prefix = before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const tagHeader = `[${tagName}]\n`;
    // If text was selected when pressing the section badge, keep the lyrics inside the new section rather than deleting
    const insertion = `${prefix}${tagHeader}${selectedText ? `${selectedText}\n` : ''}`;
    const newContent = before + insertion + after;

    updateContentWithHistory(newContent);

    const nextCursorPos = start + prefix.length + tagHeader.length;
    lastTextareaStateRef.current = {
      start: nextCursorPos,
      end: nextCursorPos,
      scrollTop: currentScrollTop,
    };

    const restorePosition = () => {
      if (!textareaRef.current) return;
      const el = textareaRef.current;
      el.focus({ preventScroll: true });
      el.setSelectionRange(nextCursorPos, nextCursorPos);
      el.scrollTop = currentScrollTop;
    };

    restorePosition();
    requestAnimationFrame(restorePosition);
    setTimeout(restorePosition, 25);
  }

  // Reorder sections via drag-and-drop
  function handleDropSection(targetIdx: number) {
    if (dragSectionIdx === null || dragSectionIdx === targetIdx || parsedSections.length < 2) {
      setDragSectionIdx(null);
      setDragOverIdx(null);
      return;
    }
    const preamble = content.slice(0, parsedSections[0].index).trimEnd();
    const blocks = parsedSections.map((sec, idx) => {
      const end = idx + 1 < parsedSections.length ? parsedSections[idx + 1].index : content.length;
      return content.slice(sec.index, end).trim();
    });
    const [moved] = blocks.splice(dragSectionIdx, 1);
    blocks.splice(targetIdx, 0, moved);
    const nextContent = (preamble ? preamble + '\n\n' : '') + blocks.join('\n\n');
    updateContentWithHistory(nextContent);
    setDragSectionIdx(null);
    setDragOverIdx(null);
  }

  // Rename a section header inline
  function commitSectionRename(idx: number) {
    const trimmed = editingSectionName.trim();
    const sec = parsedSections[idx];
    setEditingSectionIdx(null);
    if (!sec || !trimmed || trimmed === sec.name) return;
    const nextContent =
      content.slice(0, sec.index) +
      `[${trimmed}]` +
      content.slice(sec.index + sec.tag.length);
    updateContentWithHistory(nextContent);
  }

  // Keyboard shortcut: Ctrl+S / Cmd+S to save, Ctrl+Z / Ctrl+Y for Undo/Redo, Esc to close
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleAttemptSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (document.activeElement !== textareaRef.current) {
          e.preventDefault();
          handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        if (document.activeElement !== textareaRef.current) {
          e.preventDefault();
          handleRedo();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (showCloseConfirm) setShowCloseConfirm(false);
        else if (showTitleReminder) setShowTitleReminder(false);
        else if (editingSectionIdx !== null) setEditingSectionIdx(null);
        else handleRequestClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleAttemptSave, handleRequestClose, handleUndo, handleRedo, editingSectionIdx, showCloseConfirm, showTitleReminder]);

  return (
    <div className={styles.lyricsEditorOverlay} onClick={handleRequestClose}>
      <div
        className={styles.lyricsEditorModal}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? 'Edit Lyrics Sheet' : 'New Lyrics Sheet'}
        style={{ position: 'relative' }}
      >
        {showCloseConfirm && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="lyrics-close-confirm-title"
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 210,
              background: 'rgba(12, 10, 9, 0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem',
            }}
            onClick={() => setShowCloseConfirm(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: '380px',
                background: 'var(--nb-paper, #fffefb)',
                color: 'var(--nb-ink, #17120e)',
                border: '1px solid rgba(212, 175, 55, 0.45)',
                borderRadius: '14px',
                padding: '1.15rem 1.25rem',
                boxShadow: '0 18px 48px rgba(0, 0, 0, 0.35)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
              }}
            >
              <div id="lyrics-close-confirm-title" style={{ fontWeight: 700, fontSize: '1.02rem' }}>
                Close Editor?
              </div>
              <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--nb-muted, #57534e)' }}>
                Are you sure you want to close? Any unsaved changes will be discarded.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className={styles.batchBtn}
                  onClick={() => setShowCloseConfirm(false)}
                >
                  Keep Editing
                </button>
                <button
                  type="button"
                  className={styles.paneActionBtn}
                  onClick={() => {
                    setShowCloseConfirm(false);
                    onClose();
                  }}
                  style={{
                    background: '#dc2626',
                    color: '#ffffff',
                    fontWeight: 700,
                  }}
                >
                  Discard &amp; Close
                </button>
              </div>
            </div>
          </div>
        )}
        {showTitleReminder && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Song title required"
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.55)',
              backdropFilter: 'blur(3px)',
              zIndex: 50,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem',
            }}
            onClick={() => {
              setShowTitleReminder(false);
              titleInputRef.current?.focus();
            }}
          >
            <div
              style={{
                background: 'var(--nb-surface, #ffffff)',
                color: 'var(--nb-ink, #17120e)',
                border: '2px solid #f59e0b',
                borderRadius: '12px',
                padding: '1.25rem',
                maxWidth: '380px',
                width: '100%',
                boxShadow: '0 16px 40px rgba(0,0,0,0.35)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ fontWeight: 750, fontSize: '1.05rem' }}>
                Enter a Song Title
              </div>
              <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--nb-muted, #57534e)' }}>
                Please add a title before saving this lyrics sheet.
              </p>
              <input
                type="text"
                value={title}
                autoFocus
                placeholder="Song title…"
                onChange={(e) => onTitleChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && title.trim()) {
                    e.preventDefault();
                    handleAttemptSave();
                  }
                }}
                style={{
                  minHeight: '42px',
                  padding: '0.5rem 0.75rem',
                  borderRadius: '8px',
                  border: '1px solid var(--nb-rule, #d6d3d1)',
                  background: 'var(--nb-bg, #fafaf9)',
                  color: 'var(--nb-ink, #17120e)',
                  fontSize: '0.95rem',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className={styles.batchBtn}
                  onClick={() => {
                    setShowTitleReminder(false);
                    titleInputRef.current?.focus();
                  }}
                >
                  Back to Editor
                </button>
                <button
                  type="button"
                  className={styles.paneActionBtn}
                  disabled={!title.trim()}
                  onClick={handleAttemptSave}
                  style={{
                    background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                    fontWeight: 700,
                    opacity: title.trim() ? 1 : 0.5,
                  }}
                >
                  {isEdit ? 'Save Changes' : 'Save Song'}
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Top Bar */}
        <div className={styles.lyricsEditorTopBar}>
          <div className={styles.lyricsEditorTitleGroup}>
            <span className={styles.lyricsEditorBadge}>
              {isEdit ? '✏️ EDITING LYRICS' : '🎤 NEW LYRICS'}
            </span>
            <h3 className={styles.lyricsEditorHeading}>
              {isEdit ? `Edit Lyrics: ${title || 'Untitled'}` : (title ? `New Lyrics: ${title}` : 'Add New Lyrics Sheet')}
            </h3>
          </div>
          <div className={styles.lyricsEditorHeaderActions}>
            <button
              type="button"
              className={styles.batchBtn}
              onClick={handleUndo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              style={{ padding: '0.45rem 0.75rem', opacity: canUndo ? 1 : 0.45 }}
            >
              ↶ Undo
            </button>
            <button
              type="button"
              className={styles.batchBtn}
              onClick={handleRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y)"
              style={{ padding: '0.45rem 0.75rem', opacity: canRedo ? 1 : 0.45 }}
            >
              ↷ Redo
            </button>
            <button
              type="button"
              className={styles.batchBtn}
              onClick={handleRequestClose}
              style={{ padding: '0.45rem 0.95rem' }}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.paneActionBtn}
              onClick={handleAttemptSave}
              disabled={!canEdit || isSaving}
              style={{
                padding: '0.48rem 1.25rem',
                fontWeight: 700,
                background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                boxShadow: '0 2px 10px rgba(245, 158, 11, 0.35)',
                opacity: isSaving ? 0.65 : 1,
              }}
            >
              {isSaving ? 'Saving…' : isEdit ? 'Save Changes' : 'Save Song'}
            </button>
            <button
              type="button"
              className={styles.modalCloseBtn}
              onClick={handleRequestClose}
              title="Close editor (Esc)"
              aria-label="Close"
              style={{ marginLeft: '0.4rem' }}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Metadata Inputs Row */}
        <div className={styles.lyricsEditorMetaRow}>
          <div className={styles.lyricsEditorInputWrap}>
            <label className={styles.lyricsEditorInputLabel}>Song Title</label>
            <input
              ref={titleInputRef}
              type="text"
              required
              placeholder="e.g. Rakshaka Ente, Athishayamaya Sneham, How Great Thou Art..."
              value={title}
              onChange={(e) => {
                onTitleChange(e.target.value);
                if (e.target.value.trim()) setShowTitleReminder(false);
              }}
              className={styles.lyricsEditorTitleInput}
              style={showTitleReminder ? { borderColor: '#f59e0b', boxShadow: '0 0 0 2px rgba(245, 158, 11, 0.28)' } : undefined}
              autoFocus
            />
          </div>

          {!isEdit && onFolderChange && (
            <div style={{ minWidth: '220px', flex: '0 1 280px', maxWidth: '100%' }}>
              <label className={styles.lyricsEditorInputLabel}>Target Folder</label>
              <div style={{ position: 'relative', width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box' }}>
                <select
                  value={selectedFolderId || '__unfiled__'}
                  onChange={(e) => onFolderChange(e.target.value)}
                  className={styles.lyricsEditorFolderSelect}
                  style={{
                    width: '100%',
                    maxWidth: '100%',
                    minWidth: 0,
                    boxSizing: 'border-box',
                    paddingRight: '2.2rem',
                    appearance: 'none',
                    WebkitAppearance: 'none',
                    MozAppearance: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <option value="__unfiled__">📁 Library Root (Unfiled)</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      📁 {capitalizeName(f.name)}
                    </option>
                  ))}
                </select>
                <div
                  style={{
                    position: 'absolute',
                    right: '0.85rem',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    pointerEvents: 'none',
                    color: '#f59e0b',
                    fontSize: '0.75rem',
                  }}
                >
                  ▼
                </div>
              </div>
            </div>
          )}

          {canLinkChart && (onLinkedChartIdsChange || onLinkedChartChange) && (
            <div style={{ minWidth: '240px', flex: '0 1 340px', maxWidth: '100%', position: 'relative' }}>
              <label className={styles.lyricsEditorInputLabel}>
                Link Chord Charts (Admin){effectiveLinkedIds.length > 0 ? ` • ${effectiveLinkedIds.length}` : ''}
              </label>
              {effectiveLinkedIds.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.4rem' }}>
                  {effectiveLinkedIds.map((chartId) => (
                    <div
                      key={chartId}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        maxWidth: '100%',
                        background: 'rgba(245, 158, 11, 0.14)',
                        border: '1px solid rgba(245, 158, 11, 0.4)',
                        borderRadius: '999px',
                        padding: '0.2rem 0.55rem',
                      }}
                    >
                      <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#78350f', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '190px' }}>
                        🎸 {linkedTitles[chartId] || 'Linked Chart'}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateLinkedIds(effectiveLinkedIds.filter((id) => id !== chartId))}
                        aria-label={`Unlink ${linkedTitles[chartId] || 'chart'}`}
                        style={{ background: 'none', border: 'none', color: '#f87171', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer', padding: '0 0.15rem', lineHeight: 1 }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <input
                type="search"
                placeholder={effectiveLinkedIds.length > 0 ? 'Add another chord chart…' : 'Search chord chart to link…'}
                value={linkQuery}
                onChange={(e) => setLinkQuery(e.target.value)}
                className={styles.lyricsEditorTitleInput}
                style={{ fontSize: '0.84rem' }}
              />
              {linkQuery.trim().length > 0 && (
                <div style={{
                  position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 120,
                  background: '#1a1727', border: '1px solid rgba(212,175,55,0.35)',
                  borderRadius: '8px', marginTop: '0.25rem', maxHeight: '11rem', overflowY: 'auto',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.65)',
                }}>
                  {linkMatches.filter((m) => !effectiveLinkedIds.includes(m.id)).length === 0 ? (
                    <div style={{ padding: '0.55rem 0.7rem', color: '#b8b2cc', fontSize: '0.8rem' }}>
                      No matching chord charts found in this workspace.
                    </div>
                  ) : (
                    linkMatches
                      .filter((m) => !effectiveLinkedIds.includes(m.id))
                      .map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            updateLinkedIds([...effectiveLinkedIds, m.id]);
                            setLinkedTitles((prev) => ({ ...prev, [m.id]: m.title }));
                            setLinkQuery('');
                            setLinkMatches([]);
                          }}
                          style={{
                            display: 'block', width: '100%', textAlign: 'left', padding: '0.45rem 0.7rem',
                            background: 'none', border: 'none', borderBottom: '1px solid rgba(255,255,255,0.06)',
                            color: '#e8e3f8', fontSize: '0.82rem', cursor: 'pointer',
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>{m.title}</div>
                          <div style={{ fontSize: '0.72rem', color: '#8a85a0' }}>{m.folder_name}</div>
                        </button>
                      ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Section Jump & Quick Insert Toolbar */}
        <div className={styles.lyricsSectionToolbar}>
          {/* Section Navigator / Jump Badges */}
          <div className={styles.lyricsSectionJumpGroup}>
            <span className={styles.lyricsSectionJumpLabel}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>
                <polyline points="2 17 12 22 22 17"></polyline>
                <polyline points="2 12 12 17 22 12"></polyline>
              </svg>
              Sections:
            </span>
            {parsedSections.length > 0 ? (
              parsedSections.map((sec, idx) => (
                editingSectionIdx === idx ? (
                  <input
                    key={`edit-${idx}`}
                    type="text"
                    autoFocus
                    value={editingSectionName}
                    onChange={(e) => setEditingSectionName(e.target.value)}
                    onBlur={() => commitSectionRename(idx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); commitSectionRename(idx); }
                      if (e.key === 'Escape') { e.preventDefault(); setEditingSectionIdx(null); }
                    }}
                    style={{
                      background: '#2a2638',
                      color: '#fde68a',
                      border: '1px solid #f59e0b',
                      borderRadius: '999px',
                      padding: '0.2rem 0.6rem',
                      fontSize: '0.76rem',
                      width: '7rem',
                      outline: 'none',
                    }}
                  />
                ) : (
                  <div
                    key={`${sec.name}-${idx}`}
                    onDragOver={(e) => { e.preventDefault(); setDragOverIdx(idx); }}
                    onDrop={() => handleDropSection(idx)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                      outline: dragOverIdx === idx && dragSectionIdx !== idx ? '1.5px dashed #f59e0b' : undefined,
                      borderRadius: '999px',
                      opacity: dragSectionIdx === idx ? 0.5 : 1,
                    }}
                  >
                    {canEdit && (
                      <span
                        draggable
                        onDragStart={(e) => {
                          e.stopPropagation();
                          setDragSectionIdx(idx);
                        }}
                        onDragEnd={() => {
                          setDragSectionIdx(null);
                          setDragOverIdx(null);
                        }}
                        title={`Drag to reorder [${sec.name}]`}
                        aria-label={`Reorder ${sec.name}`}
                        style={{
                          cursor: 'grab',
                          opacity: 0.6,
                          fontSize: '0.7rem',
                          padding: '0 0.15rem',
                          userSelect: 'none',
                        }}
                      >
                        ⋮⋮
                      </span>
                    )}
                    <button
                      type="button"
                      draggable={false}
                      className={styles.lyricsSectionPill}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => jumpToSection(sec.index, sec.tag)}
                      onDoubleClick={() => {
                        if (!canEdit) return;
                        setEditingSectionIdx(idx);
                        setEditingSectionName(sec.name);
                      }}
                      title={`Click to jump • Double-click to rename [${sec.name}]`}
                      style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                    >
                      <span>{capitalizeName(sec.name || `Section ${idx + 1}`)}</span>
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => { setEditingSectionIdx(idx); setEditingSectionName(sec.name); }}
                        title={`Rename [${sec.name}]`}
                        aria-label={`Rename ${sec.name}`}
                        style={{
                          background: 'none', border: 'none', color: 'var(--nb-muted)', cursor: 'pointer',
                          fontSize: '0.72rem', padding: '0 0.2rem', lineHeight: 1,
                        }}
                      >
                        ✎
                      </button>
                    )}
                  </div>
                )
              ))
            ) : (
              <span style={{ fontSize: '0.74rem', color: 'var(--nb-muted)', fontStyle: 'italic' }}>
                Insert [Song], [Chorus], or [Ap2] to organize and jump between sections.
              </span>
            )}


          </div>

          {/* Quick Insert Tag Buttons */}
          <div className={styles.lyricsQuickInsertGroup}>
            <span className={styles.lyricsQuickInsertLabel}>+ Insert:</span>
            {quickInsertTags.map((tag) => (
              <button
                key={tag}
                type="button"
                className={styles.lyricsQuickInsertBtn}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertTag(tag)}
                title={`Insert [${tag}] tag at cursor`}
              >
                +{tag}
              </button>
            ))}
          </div>
        </div>

        {/* Mobile View Toggle Tabs (Visible on screens < 860px) */}
        <div className={styles.lyricsEditorMobileTabs}>
          <button
            type="button"
            className={`${styles.lyricsEditorMobileTabBtn} ${mobileTab === 'editor' ? styles.lyricsEditorMobileTabBtnActive : ''}`}
            onClick={() => setMobileTab('editor')}
          >
            ✏️ Lyrics Editor
          </button>
          <button
            type="button"
            className={`${styles.lyricsEditorMobileTabBtn} ${mobileTab === 'preview' ? styles.hideOnMobile : ''}`}
            onClick={() => setMobileTab('preview')}
          >
            👁️ Live Parchment Preview
          </button>
        </div>

        {/* 2-Column Split Workspace */}
        <div className={styles.lyricsEditorWorkspace}>
          {/* Left Column: Spacious Editor */}
          <div className={`${styles.lyricsEditorColLeft} ${mobileTab === 'preview' ? styles.hideOnMobile : ''}`}>
            <textarea
              ref={textareaRef}
              className={styles.lyricsEditorTextarea}
              placeholder={`[Chorus]\nEnter lyrics here...\n\n[Ap]\nType or paste lyrics here...\n\n[Ap2]\nType or paste the next section here...`}
              value={content}
              onChange={(e) => updateContentWithHistory(e.target.value)}
              onSelect={(e) => {
                const target = e.currentTarget;
                lastTextareaStateRef.current = {
                  start: target.selectionStart,
                  end: target.selectionEnd,
                  scrollTop: target.scrollTop,
                };
              }}
              onKeyUp={(e) => {
                const target = e.currentTarget;
                lastTextareaStateRef.current = {
                  start: target.selectionStart,
                  end: target.selectionEnd,
                  scrollTop: target.scrollTop,
                };
              }}
              onClick={(e) => {
                const target = e.currentTarget;
                lastTextareaStateRef.current = {
                  start: target.selectionStart,
                  end: target.selectionEnd,
                  scrollTop: target.scrollTop,
                };
              }}
              onScroll={(e) => {
                lastTextareaStateRef.current.scrollTop = e.currentTarget.scrollTop;
              }}
              spellCheck={false}
            />
            <div className={styles.lyricsEditorStatsBar}>
              <span>
                {parsedSections.length} {parsedSections.length === 1 ? 'section' : 'sections'} • {lineCount} lines • {wordCount} words
              </span>
              <span>Malayalam & Unicode UTF-8 Enabled • (Ctrl+S to save)</span>
            </div>
          </div>

          {/* Right Column: Live Parchment Preview */}
          <div className={`${styles.lyricsEditorColRight} ${mobileTab === 'editor' ? styles.hideOnMobile : ''}`}>
            <div className={styles.lyricsEditorPreviewHeader}>
              <span>👁️ LIVE PARCHMENT PREVIEW</span>
              <span style={{ fontSize: '0.72rem', color: 'var(--nb-muted)', textTransform: 'none', fontWeight: 500 }}>
                Exact view & print presentation
              </span>
            </div>

            <div style={{ width: '100%', margin: '0 auto', flex: 1, minHeight: 0 }}>
              <div
                className={`${chordStyles.parchmentContainer} ${styles.lyricsParchmentSheet}`}
                style={{
                  minHeight: '440px',
                  width: '100%',
                  margin: '0 auto 1.5rem auto',
                  boxShadow: '0 8px 30px rgba(0, 0, 0, 0.6)',
                }}
              >
                <GoldFiligreeCorner position="topLeft" />
                <GoldFiligreeCorner position="topRight" />
                <GoldFiligreeCorner position="bottomLeft" />
                <GoldFiligreeCorner position="bottomRight" />
                <div className={chordStyles.decorativeFrame} />

                <h2 className={styles.lyricsParchmentTitle}>{title || 'Untitled Song'}</h2>
                <div className={styles.lyricsParchmentDivider} />
                <div className={styles.lyricsParchmentBody}>
                  {content.trim() ? (
                    <VocalLeadSheet
                      lyrics={capitalizeLyricHeadings(content)}
                      contrast="parchment"
                      className={styles.lyricsParchmentPre}
                    />
                  ) : (
                    <p style={{ fontStyle: 'italic', color: '#8a7d6d', textAlign: 'center', margin: '2rem 0' }}>
                      (Type or paste your lyrics in the editor on the left to see the parchment preview here)
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LibraryView({
  account,
  activeWorkspace,
  mode,
  initialFolderId,
  initialAction,
  initialSongTitle,
  initialChartDraft,
  onSelectWorkspace,
  onModeChange,
  onBackHome,
  onOpenSetlists,
  onOpenFavorites,
  onOpenBookmarks,
  onOpenCreateJoinBand,
  onOpenManageBand,
  onDeleteBand,
  onLeaveBand,
  showAreaSwitcher = true,
  canManageArea = true,
  api,
  songs: propSongs,
  folders: propFolders,
  setlists: propSetlists,
  onUpdateSongs,
  onUpdateFolders,
  onDeleteSong,
  onTrackRecentlyOpened,
  openedFromRecent: propOpenedFromRecent = false,
  openedFromSetlist = false,
  openedFromHomeCreate: propOpenedFromHomeCreate = null,
  onBackToSetlist,
  onClearOpenedFromSetlist,
  onClearOpenedFromHomeCreate,
  onOpenLiveSync,
  onOpenTools,
  onOpenPrintStudio,
  initialSectionId = null,
  openedFromBookmarks = false,
  onBackToBookmarks,
  bookmarks = [],
  onSaveBookmark,
  onDeleteBookmark,
  favorites: favoritesProp,
  onToggleFavorite: onToggleFavoriteProp,
  onRegisterBackHandler,
}: LibraryViewProps) {
  // Roles and Permissions Check (as per 02-library.md specification)
  // Instrumentalist: edits Chords; Singer: edits Lyrics. Owner and Admin always have full editing rights.
  const isOwnerOrAdmin =
    activeWorkspace.kind === 'personal' ||
    ['owner', 'admin'].includes(activeWorkspace.member_role || 'owner');
  const isViewer = activeWorkspace.kind === 'band' && activeWorkspace.member_role === 'viewer';
  const hasAreaEditGrant =
    mode === 'lyrics'
      ? Boolean(activeWorkspace.lyrics_admin || (activeWorkspace.lyrics_access ?? (activeWorkspace.musical_role === 'singer')))
      : Boolean(activeWorkspace.chords_admin || (activeWorkspace.chords_access ?? (activeWorkspace.musical_role !== 'singer')));
  const isReadOnlyMode = !isOwnerOrAdmin && (isViewer || !hasAreaEditGrant);
  const canEdit = isOwnerOrAdmin || (!isViewer && hasAreaEditGrant && ['editor', 'owner', 'admin'].includes(activeWorkspace.member_role || 'editor'));
  const canPurge = isOwnerOrAdmin;
  const draftScope = useMemo<DraftScope>(
    () => ({ accountId: account?.userId, workspaceId: activeWorkspace?.id, area: mode }),
    [account?.userId, activeWorkspace?.id, mode]
  );

  // Mobile drawer open state
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Split-pane desktop resizable divider width (persisted in localStorage)
  // Balanced desktop layout: generous space for folders & dashboard, optimal focused width for files
  const [folderPaneWidth, setFolderPaneWidth] = useState<number>(580);
  const [isResizing, setIsResizing] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem('chordly_folder_pane_width');
    if (saved) {
      const parsed = parseInt(saved, 10);
      if (parsed >= 360 && parsed <= 950) {
        setFolderPaneWidth(parsed);
        return;
      }
    }
    // Compute balanced desktop proportion (~42% - 46% for folder gallery on desktop)
    if (typeof window !== 'undefined') {
      const w = window.innerWidth;
      if (w >= 1600) setFolderPaneWidth(640);
      else if (w >= 1366) setFolderPaneWidth(580);
      else if (w >= 1025) setFolderPaneWidth(500);
      else setFolderPaneWidth(420);
    }
  }, []);

  function handleResizeStart(e: React.MouseEvent) {
    e.preventDefault();
    setIsResizing(true);
    const startX = e.clientX;
    const startWidth = folderPaneWidth;
    let latestWidth = startWidth;

    function onMouseMove(moveEvent: MouseEvent) {
      const delta = moveEvent.clientX - startX;
      latestWidth = Math.min(950, Math.max(340, startWidth + delta));
      setFolderPaneWidth(latestWidth);
    }

    function onMouseUp() {
      setIsResizing(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      localStorage.setItem('chordly_folder_pane_width', String(latestWidth));
    }

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  // Folders & Songs state synchronized with parent and persistent storage
  const [internalFolders, setInternalFolders] = useState<LibraryFolder[]>(propFolders || DEFAULT_FOLDERS);
  const [internalSongs, setInternalSongs] = useState<LibrarySong[]>(propSongs || DEFAULT_SONGS);
  const trashedSongs = useMemo(() => (propSongs || internalSongs).filter((s) => Boolean(s.trashed_at)), [propSongs, internalSongs]);
  const [favorites, setFavorites] = useState<string[]>(['s-w-1', 's-m-1']);

  const folders = propFolders || internalFolders;
  const songs = propSongs || internalSongs;

  const setFolders: React.Dispatch<React.SetStateAction<LibraryFolder[]>> = (action) => {
    if (onUpdateFolders) {
      onUpdateFolders(action);
    } else {
      setInternalFolders(action);
    }
  };

  const setSongs: React.Dispatch<React.SetStateAction<LibrarySong[]>> = (action) => {
    if (onUpdateSongs) {
      onUpdateSongs(action);
    } else {
      setInternalSongs(action);
    }
  };

  // Selected folder (default to initialFolderId, song's folder, saved nav state, or first folder matching current mode)
  const [selectedFolderId, setSelectedFolderId] = useState<string>(() => {
    const list = propFolders || DEFAULT_FOLDERS;
    const modeFiltered = list.filter((f) => (!f.mode ? mode === 'chords' : f.mode === mode) && f.id !== '__unfiled__');
    if (initialFolderId) {
      const exists = modeFiltered.find((f) => f.id === initialFolderId);
      if (exists) return exists.id;
    }
    if (initialSongTitle) {
      const allSongs = propSongs && propSongs.length > 0 ? propSongs : DEFAULT_SONGS;
      const match = allSongs.find(
        (s) => s.title.toLowerCase().trim() === initialSongTitle.toLowerCase().trim()
      );
      if (match?.folder_id) {
        const folderMatch = modeFiltered.find((f) => f.id === match.folder_id);
        if (folderMatch) return folderMatch.id;
      }
    }
    const saved = getSavedNavState();
    if (saved?.folderId) {
      const exists = modeFiltered.find((f) => f.id === saved.folderId);
      if (exists) return exists.id;
    }
    return modeFiltered[0]?.id || list[0]?.id || '__unfiled__';
  });

  // Mobile navigation screen: 'gallery' vs 'contents'
  const [mobileScreen, setMobileScreen] = useState<'gallery' | 'contents'>(() => {
    // If opening with a specific folder or song or action, start in contents
    if (initialFolderId || initialAction === 'newSong' || initialSongTitle) return 'contents';
    // If opening without a specific folder (e.g. initialFolderId === null from "View All"), show all folders!
    if (initialFolderId === null) return 'gallery';
    const saved = getSavedNavState();
    if (saved?.mobileScreen) return saved.mobileScreen;
    return 'gallery';
  });

  // Trash view toggle
  const [showTrash, setShowTrash] = useState(() => {
    const saved = getSavedNavState();
    return !!saved?.showTrash;
  });

  // Search & Filter state
  const [folderSearch, setFolderSearch] = useState('');
  const [folderSearchScope, setFolderSearchScope] = useState<'all' | 'folders' | 'files'>('all');
  const [headerSearchQuery, setHeaderSearchQuery] = useState('');
  const [isHeaderSearchOpen, setIsHeaderSearchOpen] = useState(false);
  const [showMobileHeaderSearch, setShowMobileHeaderSearch] = useState(false);
  const [headerSearchScope, setHeaderSearchScope] = useState<'all' | 'files' | 'folders'>('all');
  const [songSearch, setSongSearch] = useState('');
  const [folderSort, setFolderSort] = useState<'name' | 'updated' | 'created' | 'manual'>('manual');
  const [songSort, setSongSort] = useState<'title' | 'updated' | 'key' | 'bpm'>('title');
  const [folderViewMode, setFolderViewMode] = useState<'grid' | 'list'>('grid');
  const [songViewMode, setSongViewMode] = useState<'list' | 'grid'>('list');

  // Multi-select state
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
  const [selectedSongIds, setSelectedSongIds] = useState<string[]>([]);
  const [isFolderMultiSelectMode, setIsFolderMultiSelectMode] = useState(false);
  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([]);

  // Modals & Popups
  const [activeMenuFolderId, setActiveMenuFolderId] = useState<string | null>(null);
  const [activeMenuSongId, setActiveMenuSongId] = useState<string | null>(null);
  const pendingBookmarkToggles = useRef(new Set<string>());
  const [songMenuAnchor, setSongMenuAnchor] = useState<{
    top: number;
    bottom: number;
    left: number;
    right: number;
  } | null>(null);
  const [folderMenuAnchor, setFolderMenuAnchor] = useState<{
    top: number;
    bottom: number;
    left: number;
    right: number;
  } | null>(null);
  const [modalType, setModalType] = useState<'newFolder' | 'renameFolder' | 'changeCover' | 'newSong' | 'moveToFolder' | 'moveFoldersToFolder' | 'editLyrics' | null>(() => {
    if (initialAction === 'newFolder') return 'newFolder';
    if (initialAction === 'newSong' && mode === 'lyrics') return 'newSong';
    if (initialSongTitle && initialAction !== 'newSong') return null; // Opening a song takes precedence over showing new song modal!
    if (initialAction === 'newSong') {
      const draft = getNewSongModalDraft(draftScope);
      if (draft && (draft.content?.trim() || draft.title?.trim())) {
        return 'newSong';
      }
    }
    return null;
  });
  const [targetFolderForModal, setTargetFolderForModal] = useState<LibraryFolder | null>(null);
  const [newFolderNameInput, setNewFolderNameInput] = useState('');
  const [newFolderParentId, setNewFolderParentId] = useState<string | null>(null);
  const [selectedThemeInput, setSelectedThemeInput] = useState<string>(DEFAULT_THEME_ID);
  const [editLyricsTitle, setEditLyricsTitle] = useState('');
  const [editLyricsChartIds, setEditLyricsChartIds] = useState<string[]>([]);
  const editLyricsChartId = editLyricsChartIds[0] ?? null;
  const setEditLyricsChartId = useCallback((chartId: string | null) => {
    setEditLyricsChartIds(chartId ? [chartId] : []);
  }, []);
  useEffect(() => {
    if (modalType === 'newSong' && mode === 'lyrics') {
      setEditLyricsChartIds([]);
    }
  }, [modalType, mode]);
  const isAdminForLink = canLinkLyricsToChordChartRule(activeWorkspace);
  const [editLyricsContent, setEditLyricsContent] = useState('');

  // Active Song Viewer & Editor
  const [viewingSong, setViewingSong] = useState<LibrarySong | null>(() => {
    if (initialAction === 'editSong' || initialAction === 'newSong') return null; // Editing/creation takes precedence
    if (initialSongTitle) {
      const allSongs = propSongs && propSongs.length > 0 ? propSongs : DEFAULT_SONGS;
      const isSongLyrics = (s: LibrarySong) =>
        s.mode === 'lyrics' ||
        (Boolean(s.lyrics) && (!s.content?.sections || (s.content?.sections as any[]).length === 0) && !s.key);

      const match =
        allSongs.find(
          (s) =>
            (s.title.toLowerCase().trim() === initialSongTitle.toLowerCase().trim() || s.id === initialSongTitle) &&
            (mode === 'lyrics' ? isSongLyrics(s) : !isSongLyrics(s))
        ) ||
        allSongs.find(
          (s) => s.title.toLowerCase().trim() === initialSongTitle.toLowerCase().trim() || s.id === initialSongTitle
        ) ||
        allSongs.find(
          (s) => s.title.toLowerCase().includes(initialSongTitle.toLowerCase())
        );
      if (match) return match;
    }
    return null;
  });

  useEffect(() => {
    if (!viewingSong) return;
    const latest = songs.find((s) => s.id === viewingSong.id);
    if (!latest) return;
    const latestLinks = JSON.stringify(latest.chart_ids ?? (latest.chart_id ? [latest.chart_id] : []));
    const currentLinks = JSON.stringify(viewingSong.chart_ids ?? (viewingSong.chart_id ? [viewingSong.chart_id] : []));
    if (
      (latest.revision || 0) > (viewingSong.revision || 0) ||
      latest.chart_id !== viewingSong.chart_id ||
      latestLinks !== currentLinks ||
      latest.title !== viewingSong.title ||
      latest.lyrics !== viewingSong.lyrics ||
      latest.folder_id !== viewingSong.folder_id
    ) {
      setViewingSong(latest);
    }
  }, [songs, viewingSong]);

  const [editingSong, setEditingSong] = useState<LibrarySong | 'new' | null>(() => {
    if (initialAction === 'newSong' && mode === 'chords') return 'new';
    if (initialSongTitle && initialAction !== 'editSong' && initialAction !== 'newSong') return null; // Opening a song to view takes priority over editing!
    if (initialAction === 'newSong') return 'new';
    if (initialAction === 'editSong' && initialSongTitle) {
      const allSongs = propSongs && propSongs.length > 0 ? propSongs : DEFAULT_SONGS;
      const match = allSongs.find(
        (s) => s.title.toLowerCase().trim() === initialSongTitle.toLowerCase().trim()
      ) || allSongs.find(
        (s) => s.id === initialSongTitle
      ) || allSongs.find(
        (s) => s.title.toLowerCase().includes(initialSongTitle.toLowerCase())
      );
      if (match) return match;
    }
    if (!initialAction && !initialSongTitle) {
      const active = getActiveSession(draftScope);
      if (active && active.isDirty) {
        if (active.songId === 'new') return 'new';
        if (active.songData) return active.songData;
        const allSongs = propSongs && propSongs.length > 0 ? propSongs : DEFAULT_SONGS;
        const match = allSongs.find((s) => s.id === active.songId);
        if (match) return match;
        if (active.chart) {
          return ({
            id: active.songId,
            title: active.chart.title || 'Draft Song',
            content: active.chart,
            folder_id: active.folderId || null,
            key: active.chart.key || 'G',
            bpm: active.chart.bpm || '120',
            mode: active.libraryMode || mode || 'chords',
            revision: 1,
            created_at: new Date(active.lastModified || Date.now()).toISOString(),
            updated_at: new Date(active.lastModified || Date.now()).toISOString(),
          } as unknown) as LibrarySong;
        }
      }
    }
    return null;
  });
  const [transposeSteps, setTransposeSteps] = useState(0);
  const restoredLyricsSession = useRef(false);

  // Google-style open song tabs state
  const [openSongTabs, setOpenSongTabs] = useState<SongTabItem[]>(() => {
    if (viewingSong) {
      const isLyrics =
        viewingSong.mode === 'lyrics' ||
        (Boolean(viewingSong.lyrics) && (!viewingSong.content?.sections || (viewingSong.content?.sections as any[]).length === 0) && !viewingSong.key);
      const folder = (propFolders || DEFAULT_FOLDERS).find((f) => f.id === viewingSong.folder_id);
      return [
        {
          id: viewingSong.id,
          title: viewingSong.title,
          mode: isLyrics ? 'lyrics' : 'chords',
          key: viewingSong.key,
          bpm: viewingSong.bpm,
          folderName: folder?.name,
          song: viewingSong,
        },
      ];
    }
    return [];
  });
  const [isOpenedFromSetlist, setIsOpenedFromSetlist] = useState<boolean>(() => Boolean(openedFromSetlist));

  useEffect(() => {
    setIsOpenedFromSetlist(Boolean(openedFromSetlist));
  }, [openedFromSetlist]);

  const clearOpenedFromSetlist = useCallback(() => {
    setIsOpenedFromSetlist(false);
    if (onClearOpenedFromSetlist) {
      onClearOpenedFromSetlist();
    }
  }, [onClearOpenedFromSetlist]);

  const [lyricsFullScreen, setLyricsFullScreen] = useState(
    Boolean(isOpenedFromSetlist && mode === 'lyrics')
  );
  const [lyricsFullScreenToast, setLyricsFullScreenToast] = useState('');
  const [lyricsZoom, setLyricsZoom] = useState(100);
  const [lyricsContrast, setLyricsContrast] = useState<LyricsContrastMode>('parchment');
  const lyricsBackPressRef = React.useRef<number>(0);
  const lastLoadedInitialSongRef = React.useRef<string | null>(null);
  const lastHandledActionRef = React.useRef<string | null>(null);
  const onModeChangeRef = React.useRef(onModeChange);
  onModeChangeRef.current = onModeChange;
  const onTrackRecentlyOpenedRef = React.useRef(onTrackRecentlyOpened);
  onTrackRecentlyOpenedRef.current = onTrackRecentlyOpened;
  const songsRef = React.useRef(songs);
  songsRef.current = songs;

  useEffect(() => {
    if (isOpenedFromSetlist) {
      if (mode === 'lyrics') {
        setLyricsFullScreen(true);
      } else {
        setLyricsFullScreen(false);
      }
    }
  }, [isOpenedFromSetlist, mode]);

  const handleExitLyricsFullScreen = () => {
    setLyricsFullScreen(false);
    const wasFromSetlist = isOpenedFromSetlist;
    clearOpenedFromSetlist();
    if (wasFromSetlist && onBackToSetlist) {
      onBackToSetlist();
    }
  };

  // Full Screen Keyboard & WakeLock handlers for Lyrics
  useEffect(() => {
    if (!lyricsFullScreen) return;

    let wakeLockObj: any = null;
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        (navigator as any).wakeLock?.request('screen').then((wl: any) => {
          wakeLockObj = wl;
        }).catch(() => {});
      } catch {}
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleExitLyricsFullScreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (wakeLockObj) wakeLockObj.release().catch(() => {});
    };
  }, [lyricsFullScreen]);

  async function handleSaveLyricsEdit(newTitle: string, newLyrics: string) {
    if (!viewingSong) return;
    const trimmedTitle = newTitle.trim() || viewingSong.title;
    const trimmedLyrics = newLyrics;
    const isRenamingTitle = trimmedTitle.toLowerCase() !== viewingSong.title.trim().toLowerCase();
    if (isRenamingTitle && hasDuplicateSongTitle(trimmedTitle, viewingSong.folder_id, 'lyrics', viewingSong.id)) {
      const existingTitles = songs
        .filter((s) => !s.trashed_at && s.id !== viewingSong.id && (s.mode || 'chords') === 'lyrics' && (s.folder_id || null) === (viewingSong.folder_id || null))
        .map((s) => s.title);
      const copyName = getUniqueCopyName(trimmedTitle, existingTitles);
      setDuplicateNamePrompt({
        kind: 'file',
        originalName: trimmedTitle,
        copyName,
        onConfirmCopy: (resolved) => saveLyricsEditWithTitle(resolved, trimmedLyrics),
      });
      return;
    }
    await saveLyricsEditWithTitle(trimmedTitle, trimmedLyrics);
  }

  async function saveLyricsEditWithTitle(trimmedTitle: string, trimmedLyrics: string) {
    if (!viewingSong) return;
    const updated: LibrarySong = {
      ...viewingSong,
      title: trimmedTitle,
      lyrics: trimmedLyrics,
      chart_id: isAdminForLink ? (editLyricsChartIds[0] ?? null) : (viewingSong.chart_id ?? null),
      chart_ids: isAdminForLink ? editLyricsChartIds : (viewingSong.chart_ids ?? (viewingSong.chart_id ? [viewingSong.chart_id] : [])),
      content: {
        ...viewingSong.content,
        text: trimmedLyrics,
      },
      updatedAt: 'Just now',
      revision: (viewingSong.revision || 1) + 1,
    };

    let savedLocallyOnly = false;
    if (activeWorkspace?.id) {
      const payload: Record<string, any> = {
        title: updated.title,
        folderId: updated.folder_id,
        mode: 'lyrics',
        lyrics: updated.lyrics,
        content: updated.content,
        created_by: account.email,
        revision: viewingSong.revision || 1,
      };
      if (isAdminForLink) {
        payload.chart_id = editLyricsChartIds[0] ?? null;
        payload.chart_ids = editLyricsChartIds;
      }
      try {
        const saved = await api<{ revision?: number; chart_id?: string | null; chart_ids?: string[] } | null>(`workspaces/${activeWorkspace.id}/charts/${updated.id}`, payload, 'PATCH');
        updated.revision = saved?.revision ?? updated.revision;
        updated.chart_id = saved?.chart_id ?? updated.chart_id ?? null;
        updated.chart_ids = saved?.chart_ids ?? (saved?.chart_id ? [saved.chart_id] : updated.chart_ids ?? []);
      } catch (err: any) {
        const currentRev = err?.details?.current?.revision ?? err?.current?.revision;
        if (typeof currentRev === 'number') {
          try {
            const retried = await api<{ revision?: number; chart_id?: string | null; chart_ids?: string[] } | null>(
              `workspaces/${activeWorkspace.id}/charts/${updated.id}`,
              { ...payload, revision: currentRev },
              'PATCH'
            );
            updated.revision = retried?.revision ?? currentRev + 1;
            updated.chart_id = retried?.chart_id ?? updated.chart_id ?? null;
            updated.chart_ids = retried?.chart_ids ?? (retried?.chart_id ? [retried.chart_id] : updated.chart_ids ?? []);
          } catch {
            savedLocallyOnly = true;
          }
        } else {
          savedLocallyOnly = true;
        }
      }
    }

    setSongs((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      if (exists) {
        return prev.map((s) => (s.id === updated.id ? updated : s));
      }
      return [updated, ...prev];
    });
    // Redirect directly to the view page of the edited lyrics song
    lastLoadedInitialSongRef.current = updated.title;
    setViewingSong(updated);
    setEditingSong(null);
    setIsFromRecent(false);
    if (updated.folder_id) {
      setSelectedFolderId(updated.folder_id);
    } else {
      setSelectedFolderId('__unfiled__');
    }
    setMobileScreen('contents');
    setModalType(null);
    clearLyricsEditSession(draftScope);
    saveNavState({
      screen: 'library',
      mode: 'lyrics',
      folderId: updated.folder_id || null,
      viewingSongTitle: updated.title,
      viewingSongId: updated.id,
      editingSongTitle: null,
      editingSongId: null,
      action: null,
      mobileScreen: 'contents',
      showTrash: false,
      openedFromRecent: false,
    });
    showToast(
      savedLocallyOnly
        ? `Saved "${trimmedTitle}" locally — will sync when connection stabilizes`
        : `Lyrics for "${trimmedTitle}" updated successfully`
    );
  }

  async function handleCreateLyricsSong() {
    if (!canEdit) {
      showToast('You do not have permission to add songs here.');
      return;
    }
    const title = newSongTitle.trim();
    if (!title) {
      showToast('Please enter a song title');
      return;
    }

    const modeFolders = folders.filter((f) => (!f.mode ? (mode as string) === 'chords' : f.mode === mode) && f.id !== '__unfiled__');
    const folderExistsInMode = modeFolders.some((f) => f.id === selectedFolderId);
    const folderId =
      selectedFolderId === '__unfiled__'
        ? null
        : folderExistsInMode
        ? selectedFolderId
        : activeFolder && activeFolder.id !== '__unfiled__' && modeFolders.some((f) => f.id === activeFolder.id)
        ? activeFolder.id
        : (modeFolders[0]?.id || null);

    if (hasDuplicateSongTitle(title, folderId, 'lyrics')) {
      const existingTitles = songs
        .filter((s) => !s.trashed_at && (s.mode || 'chords') === 'lyrics' && (s.folder_id || null) === (folderId || null))
        .map((s) => s.title);
      const copyName = getUniqueCopyName(title, existingTitles);
      setDuplicateNamePrompt({
        kind: 'file',
        originalName: title,
        copyName,
        onConfirmCopy: (resolved) => createLyricsSongWithTitle(resolved, folderId),
      });
      return;
    }

    await createLyricsSongWithTitle(title, folderId);
  }

  async function createLyricsSongWithTitle(title: string, folderId: string | null) {
    const newSong: LibrarySong = {
      id: crypto.randomUUID(),
      folder_id: folderId,
      title,
      key: null,
      bpm: null,
      revision: 1,
      mode: 'lyrics',
      content: {
        schemaVersion: 1,
        text: newSongContent.trim(),
      },
      lyrics: newSongContent.trim(),
      chart_id: isAdminForLink ? (editLyricsChartIds[0] ?? null) : null,
      chart_ids: isAdminForLink ? editLyricsChartIds : [],
      updatedAt: 'Just now',
      created_by: account.email,
    };

    if (activeWorkspace?.id) {
      const payload: Record<string, any> = {
        id: newSong.id,
        title: newSong.title,
        folderId: newSong.folder_id,
        mode: 'lyrics',
        lyrics: newSong.lyrics,
        content: newSong.content,
        created_by: account.email,
        revision: newSong.revision,
      };
      if (isAdminForLink) {
        payload.chart_id = editLyricsChartIds[0] ?? null;
        payload.chart_ids = editLyricsChartIds;
      }
      try {
        const saved = await api<{ revision?: number; chart_id?: string | null; chart_ids?: string[] } | null>(`workspaces/${activeWorkspace.id}/charts`, payload, 'POST');
        newSong.revision = saved?.revision ?? newSong.revision;
        newSong.chart_id = saved?.chart_id ?? newSong.chart_id ?? null;
        newSong.chart_ids = saved?.chart_ids ?? (saved?.chart_id ? [saved.chart_id] : newSong.chart_ids ?? []);
      } catch {
        showToast('Could not save the new lyrics sheet. Try again.');
        return;
      }
    }

    setSongs((prev) => [
      newSong,
      ...prev.filter((s) => s.id !== newSong.id),
    ]);
    if (onTrackRecentlyOpened) onTrackRecentlyOpened(newSong, 'lyrics');
    // Redirect to the view page of the newly created lyrics song; backing out moves to the folder
    lastLoadedInitialSongRef.current = newSong.title;
    setViewingSong(newSong);
    setEditingSong(null);
    setIsFromRecent(false);
    setHomeCreateOrigin(null);
    if (onClearOpenedFromHomeCreate) onClearOpenedFromHomeCreate();
    clearOpenedFromSetlist();
    if (folderId) {
      setSelectedFolderId(folderId);
    } else {
      setSelectedFolderId('__unfiled__');
    }
    setModalType(null);
    clearLyricsEditSession(draftScope);
    setMobileScreen('contents');
    setNewSongTitle('');
    setNewSongContent('');
    setEditLyricsChartIds([]);
    clearNewSongModalDraft(draftScope);
    saveNavState({
      screen: 'library',
      mode: 'lyrics',
      folderId: folderId || null,
      viewingSongTitle: newSong.title,
      viewingSongId: newSong.id,
      editingSongTitle: null,
      editingSongId: null,
      action: null,
      mobileScreen: 'contents',
      showTrash: false,
      openedFromRecent: false,
    });
    const folderName = folderId ? folders.find((f) => f.id === folderId)?.name : 'Library Root';
    showToast(`Added "${title}" to ${folderName || 'Library Root'}`);
  }

  // Sync when initialFolderId prop changes
  useEffect(() => {
    if (initialFolderId) {
      setSelectedFolderId(initialFolderId);
      setMobileScreen('contents');
    } else if (initialFolderId === null && !initialAction && !initialSongTitle) {
      // When opening library without a specific folder (e.g. "View All"), show the gallery of all folders!
      setMobileScreen('gallery');
      setViewingSong(null);
      setEditingSong(null);
      setModalType(null);
    }
  }, [initialFolderId, initialAction, initialSongTitle]);

  // Sync when initialAction prop changes - protected against re-runs on songs state changes
  useEffect(() => {
    if (!initialAction && !initialSongTitle) {
      lastHandledActionRef.current = null;
      setViewingSong(null);
      setEditingSong(null);
      return;
    }
    if (initialSongTitle && initialAction !== 'editSong') {
      const activeLyricsDraft = mode === 'lyrics' ? getLyricsEditSession(draftScope) : null;
      if (!activeLyricsDraft || activeLyricsDraft.workspaceId !== activeWorkspace.id) {
        setModalType(null);
      }
      setEditingSong(null);
      return;
    }
    const actionKey = initialAction ?? null;
    if (lastHandledActionRef.current === actionKey && !initialSongTitle) {
      return;
    }
    lastHandledActionRef.current = actionKey;

    if (initialAction === 'newFolder') {
      clearOpenedFromSetlist();
      setNewFolderNameInput('');
      setSelectedThemeInput(pickRandomFolderThemeId(folders, mode));
      setModalType('newFolder');
      setViewingSong(null);
      setEditingSong(null);
    } else if (initialAction === 'newSong') {
      clearOpenedFromSetlist();
      if (mode === 'chords') {
        setEditingSong('new');
        setModalType(null);
      } else {
        setNewSongTitle('');
        setNewSongContent('');
        setModalType('newSong');
        setEditingSong(null);
        const modeFolders = folders.filter((f) => (!f.mode ? (mode as string) === 'chords' : f.mode === mode) && f.id !== '__unfiled__');
        if (modeFolders.length > 0 && !modeFolders.some((f) => f.id === selectedFolderId)) {
          setSelectedFolderId(modeFolders[0].id);
        }
      }
      setViewingSong(null);
      setMobileScreen('contents');
    } else if (initialAction === 'editSong') {
      if (initialSongTitle) {
        const allSongs = songsRef.current.length > 0 ? songsRef.current : (propSongs && propSongs.length > 0 ? propSongs : DEFAULT_SONGS);
        const match = allSongs.find(
          (s) => s.title.toLowerCase().trim() === initialSongTitle.toLowerCase().trim()
        ) || allSongs.find(
          (s) => s.id === initialSongTitle
        );
        if (match) {
          setEditingSong(match);
          setViewingSong(null);
          setMobileScreen('contents');
        }
      }
    }
  }, [initialAction, initialSongTitle]);

  // Track whether the active song was opened from Homepage's "Recently Opened"
  const [isFromRecent, setIsFromRecent] = useState<boolean>(() => {
    const saved = getSavedNavState();
    return !!(propOpenedFromRecent || saved?.openedFromRecent);
  });

  // Track whether a new song or folder was triggered from Homepage (+ icon)
  const [homeCreateOrigin, setHomeCreateOrigin] = useState<'newSong' | 'newFolder' | null>(() => {
    if (propOpenedFromHomeCreate === 'newSong' || propOpenedFromHomeCreate === 'newFolder') {
      return propOpenedFromHomeCreate;
    }
    const saved = getSavedNavState();
    if (saved?.openedFromHomeCreate === 'newSong' || saved?.openedFromHomeCreate === 'newFolder') {
      return saved.openedFromHomeCreate;
    }
    return null;
  });

  const isSavingChartRef = useRef<boolean>(false);

  useEffect(() => {
    if (propOpenedFromHomeCreate !== undefined) {
      if (propOpenedFromHomeCreate === 'newSong' || propOpenedFromHomeCreate === 'newFolder') {
        setHomeCreateOrigin(propOpenedFromHomeCreate);
      } else {
        setHomeCreateOrigin(null);
      }
    }
  }, [propOpenedFromHomeCreate]);

  const handleCloseNewFolderModal = useCallback(() => {
    setModalType(null);
    setNewFolderNameInput('');
    setNewFolderParentId(null);
    if (homeCreateOrigin === 'newFolder') {
      setHomeCreateOrigin(null);
      if (onClearOpenedFromHomeCreate) onClearOpenedFromHomeCreate();
      onBackHome();
    }
  }, [homeCreateOrigin, onClearOpenedFromHomeCreate, onBackHome]);

  const handleCloseNewSongModal = useCallback(() => {
    setModalType(null);
    setNewSongTitle('');
    setNewSongContent('');
    setEditLyricsChartIds([]);
    clearNewSongModalDraft(draftScope);
    if (homeCreateOrigin === 'newSong') {
      setHomeCreateOrigin(null);
      if (onClearOpenedFromHomeCreate) onClearOpenedFromHomeCreate();
      onBackHome();
    }
  }, [homeCreateOrigin, onClearOpenedFromHomeCreate, onBackHome]);

  useEffect(() => {
    if (propOpenedFromRecent !== undefined) {
      setIsFromRecent(!!propOpenedFromRecent);
    }
  }, [propOpenedFromRecent]);

  // Register parent-based hierarchical back handler with StudioProvider
  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (modalType !== null) {
        setModalType(null);
        return true;
      }
      if (showTrash) {
        setShowTrash(false);
        return true;
      }
      const currentFolder = folders.find((f) => f.id === selectedFolderId);
      const libraryLevel = editingSong
        ? 'editor'
        : viewingSong
        ? 'viewer'
        : mobileScreen === 'contents' || Boolean(currentFolder?.parent_id)
        ? 'contents'
        : 'gallery';
      const action = resolveHierarchicalBack({
        screen: 'library',
        libraryLevel,
        libraryFolderId: selectedFolderId,
        openedFromRecent: isFromRecent,
        openedFromSetlist: isOpenedFromSetlist,
        openedFromBookmarks,
        openedFromHomeCreate:
          homeCreateOrigin === 'newSong' || homeCreateOrigin === 'newFolder' ? homeCreateOrigin : null,
      });
      switch (action.type) {
        case 'close_editor':
          setEditingSong(null);
          return true;
        case 'go_bookmarks':
          lastLoadedInitialSongRef.current = null;
          setViewingSong(null);
          setOpenSongTabs([]);
          onBackToBookmarks?.();
          return true;
        case 'go_setlist_detail':
          handleCloseViewer();
          return true;
        case 'go_home':
          if (viewingSong) {
            handleCloseViewer();
          } else {
            setHomeCreateOrigin(null);
            onClearOpenedFromHomeCreate?.();
            onBackHome();
          }
          return true;
        case 'close_viewer':
          handleCloseViewer();
          return true;
        case 'go_library_main':
          if (currentFolder?.parent_id) {
            setSelectedFolderId(currentFolder.parent_id);
            setMobileScreen('contents');
          } else {
            setMobileScreen('gallery');
          }
          return true;
        default:
          return false;
      }
    });
    return () => onRegisterBackHandler(null);
  }, [
    onRegisterBackHandler,
    modalType,
    showTrash,
    folders,
    editingSong,
    viewingSong,
    mobileScreen,
    selectedFolderId,
    isFromRecent,
    isOpenedFromSetlist,
    openedFromBookmarks,
    homeCreateOrigin,
    onBackToBookmarks,
    onClearOpenedFromHomeCreate,
    onBackHome,
  ]);

  // Synchronize internal navigation state to localStorage and address bar (replaceState only)
  useEffect(() => {
    const isInsideFolder = mobileScreen === 'contents';
    const effectiveFolderId = isInsideFolder ? selectedFolderId : null;

    if (editingSong) {
      saveNavState({
        screen: 'library',
        mode,
        folderId: effectiveFolderId,
        editingSongTitle: editingSong === 'new' ? 'new' : editingSong.title,
        editingSongId: editingSong === 'new' ? 'new' : editingSong.id,
        action: editingSong === 'new' ? 'newSong' : 'editSong',
        viewingSongTitle: null,
        viewingSongId: null,
        mobileScreen,
        showTrash,
        openedFromRecent: isFromRecent,
        openedFromSetlist: isOpenedFromSetlist,
        openedFromHomeCreate: homeCreateOrigin,
      });
    } else if (viewingSong) {
      saveNavState({
        screen: 'library',
        mode,
        folderId: viewingSong.folder_id || effectiveFolderId,
        viewingSongTitle: viewingSong.title,
        viewingSongId: viewingSong.id,
        editingSongTitle: null,
        editingSongId: null,
        action: null,
        mobileScreen,
        showTrash: false,
        openedFromRecent: isFromRecent,
        openedFromSetlist: isOpenedFromSetlist,
        openedFromHomeCreate: null,
      });
    } else {
      saveNavState({
        screen: 'library',
        mode,
        folderId: effectiveFolderId,
        viewingSongTitle: null,
        viewingSongId: null,
        editingSongTitle: null,
        editingSongId: null,
        action: modalType === 'newSong' ? 'newSong' : modalType === 'newFolder' ? 'newFolder' : null,
        mobileScreen,
        showTrash,
        openedFromRecent: false,
        openedFromSetlist: false,
        openedFromHomeCreate: (modalType === 'newSong' || modalType === 'newFolder') ? homeCreateOrigin : null,
      });
    }
  }, [selectedFolderId, viewingSong, editingSong, mobileScreen, showTrash, mode, modalType, isFromRecent, isOpenedFromSetlist, homeCreateOrigin]);

  // Close folder/song 3-dots menus when clicking outside or scrolling
  useEffect(() => {
    if (!activeMenuFolderId && !activeMenuSongId) return;
    const handleOutsideClick = () => {
      setActiveMenuFolderId(null);
      setFolderMenuAnchor(null);
      setActiveMenuSongId(null);
      setSongMenuAnchor(null);
    };
    window.addEventListener('click', handleOutsideClick);
    window.addEventListener('scroll', handleOutsideClick, true);
    window.addEventListener('resize', handleOutsideClick);
    return () => {
      window.removeEventListener('click', handleOutsideClick);
      window.removeEventListener('scroll', handleOutsideClick, true);
      window.removeEventListener('resize', handleOutsideClick);
    };
  }, [activeMenuFolderId, activeMenuSongId]);

  // Keep open tabs synchronized with current viewing song
  useEffect(() => {
    if (!viewingSong) return;
    const isLyrics =
      viewingSong.mode === 'lyrics' ||
      (Boolean(viewingSong.lyrics) && (!viewingSong.content?.sections || (viewingSong.content?.sections as any[]).length === 0) && !viewingSong.key);
    const folder = folders.find((f) => f.id === viewingSong.folder_id);

    setOpenSongTabs((prev) => {
      const exists = prev.find((t) => t.id === viewingSong.id);
      if (exists) {
        return prev.map((t) =>
          t.id === viewingSong.id
            ? {
                ...t,
                title: viewingSong.title,
                mode: isLyrics ? 'lyrics' : 'chords',
                key: viewingSong.key,
                bpm: viewingSong.bpm,
                folderName: folder?.name,
                song: viewingSong,
              }
            : t
        );
      }
      return [
        ...prev,
        {
          id: viewingSong.id,
          title: viewingSong.title,
          mode: isLyrics ? 'lyrics' : 'chords',
          key: viewingSong.key,
          bpm: viewingSong.bpm,
          folderName: folder?.name,
          song: viewingSong,
        },
      ];
    });
  }, [viewingSong, folders]);

  const handleSelectSongTab = useCallback(
    (tab: SongTabItem) => {
      lastLoadedInitialSongRef.current = tab.song.title;
      setViewingSong(tab.song);
      setEditingSong(null);
      setModalType(null);
      setTransposeSteps(0);
      if (tab.song.folder_id) setSelectedFolderId(tab.song.folder_id);
      if (onTrackRecentlyOpened) onTrackRecentlyOpened(tab.song, tab.mode);
      saveNavState({
        screen: 'library',
        viewingSongTitle: tab.song.title,
        viewingSongId: tab.song.id,
      });
    },
    [onTrackRecentlyOpened]
  );

  function handleCloseViewer() {
    lastLoadedInitialSongRef.current = null;
    const wasFromSetlist = isOpenedFromSetlist;
    setViewingSong(null);
    setOpenSongTabs([]);
    clearOpenedFromSetlist();
    if (wasFromSetlist && onBackToSetlist) {
      onBackToSetlist();
      return;
    }
    // User rule: When opened from Recently Opened or Home creation, closing redirects to Home, NOT Library!
    if (isFromRecent || homeCreateOrigin === 'newSong') {
      setIsFromRecent(false);
      setHomeCreateOrigin(null);
      if (onClearOpenedFromHomeCreate) onClearOpenedFromHomeCreate();
      onBackHome();
    }
  }

  const handleCloseSongTab = useCallback(
    (tabId: string) => {
      setOpenSongTabs((prev) => {
        const targetIndex = prev.findIndex((t) => t.id === tabId);
        const remaining = prev.filter((t) => t.id !== tabId);

        if (viewingSong?.id === tabId) {
          if (remaining.length > 0) {
            const nextIndex = Math.min(targetIndex, remaining.length - 1);
            const nextTab = remaining[nextIndex];
            setTimeout(() => {
              handleSelectSongTab(nextTab);
            }, 0);
          } else {
            setTimeout(() => {
              handleCloseViewer();
            }, 0);
          }
        }

        return remaining;
      });
    },
    [viewingSong, handleSelectSongTab]
  );

  const handleOpenSongInTab = useCallback(
    (song: LibrarySong) => {
      const isLyrics =
        song.mode === 'lyrics' ||
        (Boolean(song.lyrics) && (!song.content?.sections || (song.content?.sections as any[]).length === 0) && !song.key);
      const folder = folders.find((f) => f.id === song.folder_id);

      const newTab: SongTabItem = {
        id: song.id,
        title: song.title,
        mode: isLyrics ? 'lyrics' : 'chords',
        key: song.key,
        bpm: song.bpm,
        folderName: folder?.name,
        song,
      };

      setOpenSongTabs((prev) => {
        const exists = prev.some((t) => t.id === song.id);
        return exists ? prev : [...prev, newTab];
      });

      clearOpenedFromSetlist();
      handleSelectSongTab(newTab);
    },
    [folders, handleSelectSongTab, clearOpenedFromSetlist]
  );

  function handleSelectSong(song: LibrarySong) {
    if (song.folder_id) {
      setSelectedFolderId(song.folder_id);
    }
    // When opened from within Library, closing returns to Library (not Home or Setlist)
    setIsFromRecent(false);
    clearOpenedFromSetlist();
    lastLoadedInitialSongRef.current = song.title;
    setViewingSong(song);
    setEditingSong(null);
    setModalType(null);
    setTransposeSteps(0);
    setMobileScreen('contents');
    if (song.mode === 'lyrics' && mode !== 'lyrics' && onModeChange) {
      onModeChange('lyrics');
    }
    if (onTrackRecentlyOpened) onTrackRecentlyOpened(song, song.mode || mode);
  }

  // Sync when initialSongTitle prop changes - protected against infinite update cycles and hijacking newly created songs
  useEffect(() => {
    if (initialAction === 'editSong') return;
    if (!initialSongTitle) {
      lastLoadedInitialSongRef.current = null;
      return;
    }
    if (lastLoadedInitialSongRef.current === initialSongTitle) return;

    const allSongs = songsRef.current.length > 0 ? songsRef.current : songs;
    const isSongLyrics = (s: LibrarySong) =>
      s.mode === 'lyrics' ||
      (Boolean(s.lyrics) && (!s.content?.sections || (s.content?.sections as any[]).length === 0) && !s.key);

    const match =
      allSongs.find(
        (s) =>
          (s.title.toLowerCase().trim() === initialSongTitle.toLowerCase().trim() || s.id === initialSongTitle) &&
          (mode === 'lyrics' ? isSongLyrics(s) : !isSongLyrics(s))
      ) ||
      allSongs.find(
        (s) => s.title.toLowerCase().trim() === initialSongTitle.toLowerCase().trim() || s.id === initialSongTitle
      ) ||
      allSongs.find(
        (s) => s.title.toLowerCase().includes(initialSongTitle.toLowerCase())
      );

    if (match) {
      lastLoadedInitialSongRef.current = initialSongTitle;
      if (match.folder_id) setSelectedFolderId(match.folder_id);
      setViewingSong(match);
      setEditingSong(null);
      setModalType(null);
      setTransposeSteps(0);
      setIsFromRecent(!!propOpenedFromRecent);
      if (openedFromSetlist) {
        if (mode === 'lyrics') {
          setLyricsFullScreen(true);
        } else {
          setLyricsFullScreen(false);
        }
      }
      // Never switch mode if opened from setlist!
      if (!openedFromSetlist && match.mode === 'lyrics' && mode !== 'lyrics' && onModeChangeRef.current) {
        onModeChangeRef.current('lyrics');
      }
      if (onTrackRecentlyOpenedRef.current) onTrackRecentlyOpenedRef.current(match, match.mode || mode);
      setMobileScreen('contents');
    }
  }, [initialSongTitle, initialAction, propOpenedFromRecent, openedFromSetlist, mode]);

  async function handleSaveChartFromEditor(chartData: ChordChartData, targetFolderId?: string | null): Promise<void> {
    const plainText = chartData.rawText !== undefined ? chartData.rawText : chartToPlainText(chartData);
    const nowStr = 'Just now';
    const songLibraryMode = 'chords';

    // 1. Resolve target folder ID
    let resolvedFolderId: string | null = null;
    let newlyCreatedFolderId: string | null = null;

    if (targetFolderId && targetFolderId.startsWith('new:')) {
      const folderName = targetFolderId.slice(4).trim();
      if (folderName) {
        const parentId = activeFolder && activeFolder.id !== '__unfiled__' ? activeFolder.id : null;
        const newFolder: LibraryFolder = {
          id: crypto.randomUUID(),
          name: folderName,
          parent_id: parentId,
          themeId: DEFAULT_THEME_ID,
          manualOrder: folders.length + 1,
          updatedAt: 'Just now',
          mode: songLibraryMode,
          created_by: account?.email,
          revision: 1,
        };
        setFolders((prev) => [...prev, newFolder]);
        resolvedFolderId = newFolder.id;
        newlyCreatedFolderId = newFolder.id;
        if (activeWorkspace?.id) {
          try {
            await api(`workspaces/${activeWorkspace.id}/folders`, {
              id: newFolder.id,
              name: newFolder.name,
              parentId: newFolder.parent_id,
              themeId: newFolder.themeId,
              mode: newFolder.mode,
              created_by: account?.email,
              revision: 1,
            }, 'POST');
          } catch (err) {
            console.error('[LibraryView] Failed to save folder to server:', err);
          }
        }
      } else {
        resolvedFolderId = null;
      }
    } else if (targetFolderId !== undefined) {
      resolvedFolderId = targetFolderId === '__unfiled__' ? null : targetFolderId;
    } else if (typeof editingSong === 'object' && editingSong?.folder_id !== undefined) {
      resolvedFolderId = editingSong.folder_id === '__unfiled__' ? null : editingSong.folder_id;
    } else if (selectedFolderId && selectedFolderId !== '__unfiled__') {
      resolvedFolderId = selectedFolderId;
    } else {
      resolvedFolderId = null;
    }

    // 2. Check if this is a newly created song or an update to an existing song
    const isNew =
      editingSong === 'new' ||
      !editingSong ||
      (typeof editingSong === 'object' && (
        editingSong.id.startsWith('new_') ||
        !songs.some((s) => s.id === editingSong.id)
      ));

    const existingSong = typeof editingSong === 'object' ? editingSong : null;
    const candidateTitle = (chartData.title || existingSong?.title || 'Untitled Song').trim();
    const excludeId = !isNew && existingSong && !existingSong.id.startsWith('new_') ? existingSong.id : undefined;
    if (hasDuplicateSongTitle(candidateTitle, resolvedFolderId, songLibraryMode, excludeId)) {
      const existingTitles = songs
        .filter(
          (s) =>
            !s.trashed_at &&
            s.id !== excludeId &&
            (s.mode || 'chords') === songLibraryMode &&
            (s.folder_id || null) === (resolvedFolderId || null)
        )
        .map((s) => s.title);
      const copyName = getUniqueCopyName(candidateTitle, existingTitles);
      setDuplicateNamePrompt({
        kind: 'file',
        originalName: candidateTitle,
        copyName,
        onConfirmCopy: (resolved) => handleSaveChartFromEditor({ ...chartData, title: resolved }, resolvedFolderId ?? '__unfiled__'),
      });
      return;
    }

    const songId =
      !isNew && existingSong && !existingSong.id.startsWith('new_')
        ? existingSong.id
        : crypto.randomUUID();

    const baseRevision = isNew ? 1 : (existingSong?.revision || 1);

    const savedSong: LibrarySong = {
      id: songId,
      folder_id: resolvedFolderId,
      title: chartData.title || existingSong?.title || 'Untitled Song',
      key: chartData.key,
      bpm: chartData.bpm,
      revision: isNew ? 1 : (baseRevision + 1),
      mode: songLibraryMode,
      content: {
        schemaVersion: 1,
        key: chartData.key,
        bpm: chartData.bpm,
        timeSignature: chartData.timeSignature,
        text: plainText,
        rawText: chartData.rawText || plainText,
        sections: chartData.sections,
      },
      lyrics: existingSong?.lyrics,
      updatedAt: nowStr,
      created_by: account?.email,
    };

    // Synchronize to shared backend / band server store so all band members and devices stay in sync
    if (activeWorkspace?.id) {
      try {
        if (isNew) {
          const res = await api<{ id?: string; revision?: number }>(`workspaces/${activeWorkspace.id}/charts`, {
            id: savedSong.id,
            title: savedSong.title,
            folderId: savedSong.folder_id ? savedSong.folder_id : null,
            content: savedSong.content,
            key: savedSong.key || undefined,
            bpm: savedSong.bpm !== undefined && savedSong.bpm !== null ? String(savedSong.bpm) : undefined,
            mode: songLibraryMode,
            revision: 1,
            lyrics: savedSong.lyrics || undefined,
            created_by: account?.email || undefined,
          });
          if (res?.revision) {
            savedSong.revision = res.revision;
          }
        } else {
          // Expected base revision is existingSong's current revision
          const res = await api<{ id?: string; revision?: number }>(`workspaces/${activeWorkspace.id}/charts/${savedSong.id}`, {
            title: savedSong.title,
            folderId: savedSong.folder_id ? savedSong.folder_id : null,
            content: savedSong.content,
            key: savedSong.key || undefined,
            bpm: savedSong.bpm !== undefined && savedSong.bpm !== null ? String(savedSong.bpm) : undefined,
            mode: songLibraryMode,
            revision: baseRevision,
            lyrics: savedSong.lyrics || undefined,
            created_by: account?.email || undefined,
          }, 'PATCH');
          if (res?.revision) {
            savedSong.revision = res.revision;
          }
        }
      } catch (err) {
        console.error('[LibraryView] Server sync error during save:', err);
      }
    }

    // 3. Save into songs state and synchronize across storage
    setSongs((prev) => {
      const exists = prev.some((s) => s.id === savedSong.id);
      if (exists) {
        return prev.map((s) => (s.id === savedSong.id ? savedSong : s));
      } else {
        return [savedSong, ...prev];
      }
    });

    // 4. Update folder selection so user is situated inside the destination folder
    if (newlyCreatedFolderId) {
      setSelectedFolderId(newlyCreatedFolderId);
    } else if (resolvedFolderId) {
      setSelectedFolderId(resolvedFolderId);
    } else {
      setSelectedFolderId('__unfiled__');
    }

    isSavingChartRef.current = true;
    setHomeCreateOrigin(null);
    if (onClearOpenedFromHomeCreate) onClearOpenedFromHomeCreate();
    setEditingSong(null);
    lastLoadedInitialSongRef.current = savedSong.title;
    setViewingSong(savedSong);
    clearOpenedFromSetlist();
    if (onTrackRecentlyOpened) onTrackRecentlyOpened(savedSong, 'chords');

    const folderObj = resolvedFolderId ? folders.find((f) => f.id === resolvedFolderId) : null;
    const folderDisplayName = folderObj ? folderObj.name : (resolvedFolderId ? 'Selected Folder' : 'Library Root');
    showToast(`Saved "${savedSong.title}" to ${folderDisplayName}`);
  }

  // Chart Creation Dialog (Chords Chart)
  const [chartCreationModalOpen, setChartCreationModalOpen] = useState(false);
  const [creationSongTitle, setCreationSongTitle] = useState('New Song');
  const [creationSongKey, setCreationSongKey] = useState('G');
  const [creationSongTimeSig, setCreationSongTimeSig] = useState('4/4');
  const [creationSongBpm, setCreationSongBpm] = useState('120');
  const [creationTargetFolderId, setCreationTargetFolderId] = useState('__unfiled__');

  function handleOpenChartCreationModal() {
    setCreationSongTitle('New Song');
    setCreationSongKey('G');
    setCreationSongTimeSig('4/4');
    setCreationSongBpm('120');
    // If inside a folder, default to that folder; otherwise default to __unfiled__
    setCreationTargetFolderId(selectedFolderId || '__unfiled__');
    setChartCreationModalOpen(true);
  }

  function handleConfirmCreateChart() {
    const title = creationSongTitle.trim() || 'New Song';
    const key = creationSongKey.trim() || 'G';
    const timeSignature = creationSongTimeSig.trim() || '4/4';
    const bpm = creationSongBpm.trim() || '120';
    const targetFolderId =
      !creationTargetFolderId || creationTargetFolderId === '__unfiled__'
        ? null
        : creationTargetFolderId;

    const sections = [createSection('Intro', 8, 0)];

    const newSong: LibrarySong = {
      id: crypto.randomUUID(),
      folder_id: targetFolderId,
      title,
      key,
      bpm,
      content: {
        schemaVersion: 1,
        key,
        bpm,
        timeSignature,
        sections,
      } as any,
      revision: 1,
      updatedAt: 'Just now',
      mode: 'chords',
    };

    setChartCreationModalOpen(false);
    setSelectedFolderId(targetFolderId || '__unfiled__');
    setEditingSong(newSong);
  }

  // New Song Form Inputs
  const [newSongTitle, setNewSongTitle] = useState(() => {
    if (initialAction === 'newSong' && initialSongTitle) return initialSongTitle;
    const draft = getNewSongModalDraft(draftScope);
    return draft?.title || '';
  });
  const [newSongKey, setNewSongKey] = useState(() => {
    const draft = getNewSongModalDraft(draftScope);
    return draft?.key || 'G';
  });
  const [newSongBpm, setNewSongBpm] = useState(() => {
    const draft = getNewSongModalDraft(draftScope);
    return draft?.bpm || '72 BPM';
  });
  const [newSongContent, setNewSongContent] = useState(() => {
    const draft = getNewSongModalDraft(draftScope);
    return draft?.content || '';
  });

  useEffect(() => {
    if (
      restoredLyricsSession.current ||
      mode !== 'lyrics' ||
      initialAction ||
      modalType ||
      editingSong
    ) {
      return;
    }

    const session = getLyricsEditSession(draftScope);
    if (!session || session.workspaceId !== activeWorkspace.id) {
      restoredLyricsSession.current = true;
      return;
    }

    if (session.songId === 'new') {
      restoredLyricsSession.current = true;
      setNewSongTitle(session.title);
      setNewSongContent(session.content);
      setEditLyricsChartIds(
        session.linkedChartIds && session.linkedChartIds.length > 0
          ? session.linkedChartIds
          : session.linkedChartId
            ? [session.linkedChartId]
            : []
      );
      if (session.folderId) setSelectedFolderId(session.folderId);
      setModalType('newSong');
      return;
    }

    const song = songs.find((candidate) => candidate.id === session.songId);
    if (!song) return;
    restoredLyricsSession.current = true;
    setViewingSong(song);
    setEditLyricsTitle(session.title);
    setEditLyricsContent(session.content);
    setEditLyricsChartIds(
      session.linkedChartIds && session.linkedChartIds.length > 0
        ? session.linkedChartIds
        : session.linkedChartId
          ? [session.linkedChartId]
          : song.chart_ids && song.chart_ids.length > 0
            ? song.chart_ids
            : song.chart_id
              ? [song.chart_id]
              : []
    );
    setModalType('editLyrics');
  }, [
    activeWorkspace.id,
    editingSong,
    initialAction,
    modalType,
    mode,
    songs,
  ]);

  useEffect(() => {
    if (modalType === 'editLyrics' && viewingSong) {
      saveLyricsEditSession({
        accountId: account?.userId,
        workspaceId: activeWorkspace.id,
        songId: viewingSong.id,
        title: editLyricsTitle,
        content: editLyricsContent,
        linkedChartId: editLyricsChartId,
        linkedChartIds: editLyricsChartIds,
        folderId: viewingSong.folder_id,
        lastModified: Date.now(),
      }, draftScope);
    } else if (modalType === 'newSong' && mode === 'lyrics') {
      saveLyricsEditSession({
        accountId: account?.userId,
        workspaceId: activeWorkspace.id,
        songId: 'new',
        title: newSongTitle,
        content: newSongContent,
        linkedChartId: editLyricsChartId,
        linkedChartIds: editLyricsChartIds,
        folderId: selectedFolderId === '__unfiled__' ? null : selectedFolderId,
        lastModified: Date.now(),
      }, draftScope);
    }
  }, [
    account?.userId,
    activeWorkspace.id,
    draftScope,
    editLyricsChartId,
    editLyricsChartIds,
    editLyricsContent,
    editLyricsTitle,
    modalType,
    mode,
    newSongContent,
    newSongTitle,
    selectedFolderId,
    viewingSong,
  ]);

  // Auto-save new song modal draft
  useEffect(() => {
    if (newSongTitle.trim() || newSongContent.trim()) {
      saveNewSongModalDraft({
        title: newSongTitle,
        content: newSongContent,
        key: newSongKey,
        bpm: newSongBpm,
        folderId: selectedFolderId,
      }, draftScope);
    }
  }, [newSongTitle, newSongContent, newSongKey, newSongBpm, selectedFolderId, draftScope]);

  // Notice toast
  const [toastMessage, setToastMessage] = useState('');
  function showToast(msg: string) {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3000);
  }

  const librarySyncVersion = useRef(0);
  const pendingTrash = useRef(0);
  const librarySnapshot = useRef({ folders, songs });
  const syncedFolderSigRef = useRef<Map<string, string>>(new Map());
  const syncedSongSigRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    librarySnapshot.current = { folders, songs };
  }, [folders, songs]);

  useEffect(() => {
    syncedFolderSigRef.current.clear();
    syncedSongSigRef.current.clear();
  }, [activeWorkspace?.id]);

  // Synchronize workspace library across band members and devices in real-time
  useEffect(() => {
    let active = true;
    if (!activeWorkspace?.id) return;

    async function syncBandData() {
      if (pendingTrash.current) return;
      const version = librarySyncVersion.current;
      const snapshot = librarySnapshot.current;
      try {
        const folderSig = (f: LibraryFolder) =>
          `${f.revision || 1}:${f.name}:${f.parent_id || ''}:${f.manualOrder || 0}:${f.themeId || ''}`;
        const songSig = (s: LibrarySong) =>
          `${s.revision || 1}:${s.title}:${s.key || ''}:${s.bpm || ''}:${s.folder_id || ''}:${s.trashed_at || ''}`;

        const foldersToPush = snapshot.folders.filter(
          (f) => syncedFolderSigRef.current.get(f.id) !== folderSig(f)
        );
        const chartsToPush = snapshot.songs.filter(
          (s) => syncedSongSigRef.current.get(s.id) !== songSig(s)
        );

        // Chunk chart payloads below ~700 KB so Vercel's 4.5 MB limit (413) is never exceeded
        const chartBatches: LibrarySong[][] = [];
        let currentBatch: LibrarySong[] = [];
        let currentBytes = 0;
        for (const song of chartsToPush) {
          const approxBytes = JSON.stringify(song).length;
          if (currentBatch.length > 0 && (currentBytes + approxBytes > 700_000 || currentBatch.length >= 20)) {
            chartBatches.push(currentBatch);
            currentBatch = [];
            currentBytes = 0;
          }
          currentBatch.push(song);
          currentBytes += approxBytes;
        }
        if (currentBatch.length > 0 || chartBatches.length === 0) {
          chartBatches.push(currentBatch);
        }

        let syncRes: { folders: any[]; charts: any[]; revision: number } | null = null;
        for (let i = 0; i < chartBatches.length; i += 1) {
          if (!active || version !== librarySyncVersion.current || pendingTrash.current) return;
          syncRes = await api<{
            folders: any[];
            charts: any[];
            revision: number;
          }>(`workspaces/${activeWorkspace.id}/sync`, {
            folders: i === 0 ? foldersToPush : [],
            charts: chartBatches[i],
          });
        }

        if (!active || !syncRes || version !== librarySyncVersion.current || pendingTrash.current) return;

        for (const f of foldersToPush) syncedFolderSigRef.current.set(f.id, folderSig(f));
        for (const s of chartsToPush) syncedSongSigRef.current.set(s.id, songSig(s));

        if (Array.isArray(syncRes.folders) && syncRes.folders.length > 0) {
          const deletedFolderIds = loadDeletedFolderIds(account, activeWorkspace.id, mode);
          setFolders((prev) => {
            const mappedFolders: LibraryFolder[] = syncRes.folders
              .filter((f) => !f.deleted_at && !deletedFolderIds.has(f.id) && (f.mode ? f.mode === mode : mode === 'chords'))
              .map((f: any, i: number) => ({
                id: f.id,
                name: f.name,
                parent_id: f.parent_id || null,
                themeId: f.themeId || DEFAULT_THEME_ID,
                manualOrder: f.manualOrder || i + 1,
                revision: f.revision || 1,
                updatedAt: f.updatedAt || 'Recently',
                mode: f.mode || mode,
              }));
            const serverMap = new Map(mappedFolders.map((f) => [f.id, f]));
            const merged = mappedFolders.map((f) => {
              const existing = prev.find((p) => p.id === f.id);
              if (existing && (existing.revision || 1) > (f.revision || 1)) {
                return existing;
              }
              const preservedTheme =
                existing?.themeId && existing.themeId !== DEFAULT_THEME_ID && f.themeId === DEFAULT_THEME_ID
                  ? existing.themeId
                  : f.themeId;
              const preservedOrder =
                typeof existing?.manualOrder === 'number' && existing.manualOrder > 0
                  ? existing.manualOrder
                  : f.manualOrder;
              return { ...f, themeId: preservedTheme, manualOrder: preservedOrder };
            });
            const localOnly = prev.filter((f) => !serverMap.has(f.id));
            const combined = [...merged, ...localOnly];
            const isDifferent =
              combined.length !== prev.length ||
              merged.some((f) => {
                const existing = prev.find((p) => p.id === f.id);
                return (
                  !existing ||
                  (f.revision || 1) > (existing.revision || 1) ||
                  ((f.revision || 1) === (existing.revision || 1) && (
                    existing.name !== f.name ||
                    existing.manualOrder !== f.manualOrder ||
                    existing.parent_id !== f.parent_id
                  ))
                );
              });
            return isDifferent ? combined : prev;
          });
        }

        if (Array.isArray(syncRes.charts) && syncRes.charts.length > 0) {
          const mappedSongs: LibrarySong[] = syncRes.charts
            .filter((c) => !c.deleted_at && (mode === 'lyrics' ? c.mode === 'lyrics' : c.mode !== 'lyrics'))
            .map((c: any) => ({
            id: c.id,
            folder_id: c.folder_id,
            title: c.title,
            key: c.key || c.musical_key || c.content?.key || 'G',
            bpm: c.bpm || c.content?.bpm || '120',
            timeSignature: c.timeSignature || c.content?.timeSignature || '4/4',
            content: c.content || { schemaVersion: 1, text: c.title, key: c.key || 'G' },
            revision: c.revision || 1,
            mode: c.mode || 'chords',
            lyrics: c.lyrics,
            chart_id: c.chart_id ?? null,
            chart_ids: Array.isArray(c.chart_ids) ? c.chart_ids : (c.chart_id ? [c.chart_id] : []),
            trashed_at: c.trashed_at ?? null,
            trashed_by_name: c.trashed_by_name ?? null,
            updatedAt: c.updatedAt || 'Recently',
            created_by: c.created_by,
          }));

          setSongs((prev) => {
            const serverMap = new Map(mappedSongs.map((s) => [s.id, s]));
            const isBand = activeWorkspace?.kind === 'band';
            const merged = mappedSongs.map((s) => {
              const existing = prev.find((p) => p.id === s.id);
              if (!isBand && existing && (existing.revision || 1) > (s.revision || 1)) {
                return existing;
              }
              return s;
            });
            const localOnly = prev.filter((s) => !serverMap.has(s.id) && (!isBand || !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s.id)));
            const combined = [...merged, ...localOnly];
            const isDifferent =
              combined.length !== prev.length ||
              merged.some((s) => {
                const existing = prev.find((p) => p.id === s.id);
                return (
                  !existing ||
                  (s.revision || 1) !== (existing.revision || 1) ||
                  s.trashed_at !== existing.trashed_at ||
                  s.chart_id !== existing.chart_id ||
                  JSON.stringify(s.chart_ids || []) !== JSON.stringify(existing.chart_ids || []) ||
                  s.title !== existing.title ||
                  s.key !== existing.key ||
                  s.bpm !== existing.bpm ||
                  s.timeSignature !== existing.timeSignature ||
                  s.folder_id !== existing.folder_id ||
                  s.lyrics !== existing.lyrics ||
                  JSON.stringify(s.content || null) !== JSON.stringify(existing.content || null)
                );
              });
            return isDifferent ? combined : prev;
          });
        }
      } catch {
        // Fallback gracefully if network offline
      }
    }

    void syncBandData();

    // Periodic live sync every 3.5 seconds so all band devices stay in lockstep
    const interval = setInterval(syncBandData, 3500);

    // Also sync whenever user returns to this browser window / tab
    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void syncBandData();
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [activeWorkspace?.id, api, mode]);

  // Helper to find all nested descendant folder IDs of a folder
  function getAllDescendantFolderIds(folderId: string, allFolders: LibraryFolder[]): string[] {
    const result: string[] = [];
    const queue = [folderId];
    while (queue.length > 0) {
      const parentId = queue.shift()!;
      const children = allFolders.filter((f) => f.parent_id === parentId);
      for (const child of children) {
        result.push(child.id);
        queue.push(child.id);
      }
    }
    return result;
  }

  // Helper to get top-level ancestor folder ID for active highlighting in the left pane
  function getTopLevelFolderId(folderId: string | null | undefined, allFolders: LibraryFolder[]): string | null {
    if (!folderId || folderId === '__unfiled__') return folderId || null;
    let curr = allFolders.find((f) => f.id === folderId);
    let depth = 0;
    while (curr && curr.parent_id && depth < 10) {
      const parent = allFolders.find((f) => f.id === curr!.parent_id);
      if (!parent) break;
      curr = parent;
      depth++;
    }
    return curr?.id || folderId;
  }

  // Folder ID to Folder Map for fast lookup
  const folderMap = useMemo(() => {
    const map = new Map<string, LibraryFolder>();
    for (const f of folders) {
      map.set(f.id, f);
    }
    return map;
  }, [folders]);

  // Comprehensive Song Matcher: matches title, key, bpm, lyrics text, chords in bars, section names, and parent folder name
  const matchSong = useCallback((song: LibrarySong, query: string): boolean => {
    if (!query || !query.trim()) return true;
    const q = query.toLowerCase().trim();
    if (song.title.toLowerCase().includes(q)) return true;
    if (song.key && song.key.toLowerCase().includes(q)) return true;
    if (song.bpm && String(song.bpm).includes(q)) return true;
    // Parent folder name match
    if (song.folder_id && folderMap.has(song.folder_id)) {
      const f = folderMap.get(song.folder_id);
      if (f && f.name.toLowerCase().includes(q)) return true;
    }
    // Lyrics text match
    if (song.lyrics && song.lyrics.toLowerCase().includes(q)) return true;
    // Chords and section content
    if (Array.isArray(song.content?.sections)) {
      for (const rawSec of (song.content.sections as any[])) {
        const sec: any = rawSec;
        if (sec && sec.name && typeof sec.name === 'string' && sec.name.toLowerCase().includes(q)) return true;
        if (sec && Array.isArray(sec.lines)) {
          for (const line of sec.lines) {
            if (line && Array.isArray(line.bars)) {
              for (const bar of line.bars) {
                if (bar && Array.isArray(bar.chords)) {
                  for (const chord of bar.chords) {
                    if (chord) {
                      if (chord.root && typeof chord.root === 'string' && chord.root.toLowerCase().includes(q)) return true;
                      if (chord.quality && typeof chord.quality === 'string' && chord.quality.toLowerCase().includes(q)) return true;
                      const fullChord = `${chord.root || ''}${chord.quality || ''}`;
                      if (fullChord.toLowerCase().includes(q)) return true;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    return false;
  }, [folderMap]);

  // All accessible songs in current library mode matching folderSearch
  const galleryMatchingSongs = useMemo(() => {
    const q = folderSearch.trim();
    if (!q && folderSearchScope !== 'files') return [];
    return songs.filter((s) => {
      if (s.trashed_at) return false;
      const songMode = s.mode || (s.lyrics && !s.content?.sections ? 'lyrics' : 'chords');
      if (songMode !== mode) return false;
      return q ? matchSong(s, q) : true;
    });
  }, [songs, folderSearch, folderSearchScope, mode, matchSong]);

  const unfiledModeSongs = useMemo(() => {
    return songs.filter((s) => {
      if (s.trashed_at) return false;
      const songMode = s.mode || (s.lyrics && !s.content?.sections ? 'lyrics' : 'chords');
      if (songMode !== mode) return false;
      return !s.folder_id || s.folder_id === '__unfiled__' || !folderMap.has(s.folder_id);
    });
  }, [songs, mode, folderMap]);

  // Set of folder IDs that contain matching songs (including parent folders of subfolders)
  const foldersWithMatchingSongs = useMemo(() => {
    const set = new Set<string>();
    for (const s of galleryMatchingSongs) {
      if (s.folder_id) {
        set.add(s.folder_id);
        let cur = folderMap.get(s.folder_id);
        while (cur && cur.parent_id) {
          set.add(cur.parent_id);
          cur = folderMap.get(cur.parent_id);
        }
      }
    }
    return set;
  }, [galleryMatchingSongs, folderMap]);

  // Global Header Search live results across all songs and folders in active mode
  const headerSearchResults = useMemo(() => {
    if (!headerSearchQuery.trim()) return { songs: [], folders: [] };
    const q = headerSearchQuery.trim();

    const matchedSongs = songs.filter((s) => {
      if (s.trashed_at) return false;
      const songMode = s.mode || (s.lyrics && !s.content?.sections ? 'lyrics' : 'chords');
      if (songMode !== mode) return false;
      return matchSong(s, q);
    });

    const matchedFolders = folders.filter((f) => {
      const folderMode = f.mode || 'chords';
      if (folderMode !== mode) return false;
      return f.name.toLowerCase().includes(q.toLowerCase());
    });

    return { songs: matchedSongs, folders: matchedFolders };
  }, [songs, folders, headerSearchQuery, mode, matchSong]);

  // Filtered & Sorted Folders for the active Library Mode
  // Subfolders (folders created inside another folder) are kept inside their parent and NOT shown separately in the Library gallery/list
  const displayedFolders = useMemo(() => {
    let list = folders.filter((f) => {
      const folderMode = f.mode || 'chords';
      if (folderMode !== mode) return false;
      // When creating a folder inside a folder, do not show separately in library gallery
      if (f.parent_id) return false;

      // If user selected 'files' only, hide folders
      if (folderSearch.trim() && folderSearchScope === 'files') {
        return false;
      }

      if (!folderSearch.trim()) return true;

      // If scope is 'folders', match only folder name
      if (folderSearchScope === 'folders') {
        return f.name.toLowerCase().includes(folderSearch.toLowerCase().trim());
      }

      // Default 'all' scope: Match folder name OR folders containing matching files!
      const nameMatches = f.name.toLowerCase().includes(folderSearch.toLowerCase().trim());
      const hasMatchingFiles = foldersWithMatchingSongs.has(f.id);
      return nameMatches || hasMatchingFiles;
    });

    if (folderSort === 'name') {
      list.sort((a, b) => a.name.localeCompare(b.name));
    } else if (folderSort === 'manual') {
      list.sort((a, b) => a.manualOrder - b.manualOrder);
    }
    return list;
  }, [folders, folderSearch, folderSearchScope, foldersWithMatchingSongs, folderSort, mode]);

  // Virtual folder representing the Library Root (for independent songs saved without a folder)
  const unfiledVirtualFolder: LibraryFolder = useMemo(() => ({
    id: '__unfiled__',
    name: 'Unfiled Songs',
    themeId: 'personal',
    manualOrder: 0,
    updatedAt: 'Always available',
    mode: mode,
  }), [mode]);

  // Selected folder object (finds top-level folder, subfolder, or unfiled)
  const activeFolder = useMemo(() => {
    if (selectedFolderId === '__unfiled__') return unfiledVirtualFolder;
    const found = folders.find((f) => f.id === selectedFolderId && (!f.mode || f.mode === mode));
    if (found) return found;
    return displayedFolders[0] || unfiledVirtualFolder;
  }, [folders, displayedFolders, selectedFolderId, unfiledVirtualFolder, mode]);

  // Active Folder Theme
  const activeTheme = useMemo(() => {
    return FOLDER_THEMES[activeFolder?.themeId || DEFAULT_THEME_ID] || FOLDER_THEMES.worship;
  }, [activeFolder]);

  const tabBarElement = viewingSong && openSongTabs.length > 0 ? (
    <SongTabBar
      tabs={openSongTabs}
      activeTabId={viewingSong.id}
      onSelectTab={handleSelectSongTab}
      onCloseTab={handleCloseSongTab}
      allSongs={songs}
      onOpenSongInTab={handleOpenSongInTab}
      onBack={handleCloseViewer}
      showAreaSwitcher={showAreaSwitcher}
      mode={mode}
      backLabel={
        isOpenedFromSetlist
          ? 'Back to Setlists'
          : isFromRecent
          ? 'Back to Home'
          : `Back to ${activeFolder?.name || 'Library'}`
      }
    />
  ) : null;

  // Synchronize selectedFolderId when library mode changes
  useEffect(() => {
    if (selectedFolderId === '__unfiled__') return;
    const exists = folders.some((f) => f.id === selectedFolderId && (!f.mode || f.mode === mode));
    if (!exists && displayedFolders.length > 0) {
      setSelectedFolderId(displayedFolders[0].id);
    }
  }, [mode, displayedFolders, selectedFolderId, folders]);

  // Click outside to close header search dropdown
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(`.${styles.headerSearchWrapper}`)) {
        setIsHeaderSearchOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Filtered & sorted songs in the selected folder or unfiled root
  const displayedSongs = useMemo(() => {
    if (!activeFolder) return [];

    const list = songs.filter((s) => {
      if (s.trashed_at) return false;
      if (activeFolder.id === '__unfiled__') {
        const isUnfiled = s.folder_id === null || s.folder_id === '' || s.folder_id === '__unfiled__';
        if (!isUnfiled) return false;
        const songMode = s.mode || (s.lyrics && !s.content?.sections ? 'lyrics' : 'chords');
        return songMode === mode;
      }
      return s.folder_id === activeFolder.id;
    }).filter((s) => !songSearch.trim() || matchSong(s, songSearch));

    if (songSort === 'title') {
      list.sort((a, b) => a.title.localeCompare(b.title));
    } else if (songSort === 'key') {
      list.sort((a, b) => (a.key || '').localeCompare(b.key || ''));
    } else if (songSort === 'updated') {
      list.sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
    } else if (songSort === 'bpm') {
      const getBpm = (s: LibrarySong) => (s.bpm ? parseInt(s.bpm, 10) || 0 : 0);
      list.sort((a, b) => getBpm(b) - getBpm(a));
    }
    return list;
  }, [songs, activeFolder, songSearch, songSort, mode, matchSong]);

  // Count of independent songs in the current library mode saved directly to Library root
  const unfiledCount = useMemo(() => {
    return songs.filter((s) => {
      if (s.trashed_at) return false;
      const isUnfiled = s.folder_id === null || s.folder_id === '' || s.folder_id === '__unfiled__';
      if (!isUnfiled) return false;
      const songMode = s.mode || (s.lyrics && !s.content?.sections ? 'lyrics' : 'chords');
      return songMode === mode;
    }).length;
  }, [songs, mode]);

  // Subfolders contained within the active folder
  const currentSubfolders = useMemo(() => {
    if (!activeFolder || activeFolder.id === '__unfiled__') return [];
    return folders.filter((f) => f.parent_id === activeFolder.id && (!f.mode || f.mode === mode));
  }, [folders, activeFolder, mode]);

  // Dynamic Total Counts for info bar (reflecting top-level folders displayed in Library)
  const totalFoldersCount = displayedFolders.length;
  const totalAccessibleSongsCount = songs.filter(
    (s) => !s.trashed_at && (mode === 'lyrics' ? (s.mode === 'lyrics' || (!s.mode && s.lyrics && !s.content?.sections)) : (!s.mode || s.mode === 'chords'))
  ).length;

  // Folder Actions
  function handleSelectFolder(id: string) {
    clearOpenedFromSetlist();
    if (window.innerWidth > 899 && viewingSong) {
      setViewingSong(null);
      setOpenSongTabs((tabs) => tabs.filter((tab) => tab.id !== viewingSong.id));
      setIsFromRecent(false);
      if (homeCreateOrigin === 'newSong') {
        setHomeCreateOrigin(null);
        onClearOpenedFromHomeCreate?.();
      }
    }
    setSelectedFolderId(id);
    setMobileScreen('contents');
    setActiveMenuFolderId(null);
  }

  const [folderNameError, setFolderNameError] = useState<string | null>(null);
  const [duplicateNamePrompt, setDuplicateNamePrompt] = useState<{
    kind: 'folder' | 'file';
    originalName: string;
    copyName: string;
    onConfirmCopy: (resolvedName: string) => void | Promise<void>;
  } | null>(null);

  function getUniqueCopyName(baseName: string, existingNames: string[]): string {
    const trimmed = baseName.trim();
    const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
    const first = `${trimmed} (Copy)`;
    if (!taken.has(first.toLowerCase())) return first;
    let index = 2;
    while (taken.has(`${trimmed} (Copy ${index})`.toLowerCase())) {
      index += 1;
    }
    return `${trimmed} (Copy ${index})`;
  }

  function hasDuplicateFolderName(candidateName: string, excludeFolderId?: string): boolean {
    const normalized = candidateName.trim().toLowerCase();
    if (!normalized) return false;
    return folders.some(
      (f) =>
        f.id !== excludeFolderId &&
        f.id !== '__unfiled__' &&
        (!f.mode || f.mode === mode) &&
        f.name.trim().toLowerCase() === normalized
    );
  }

  function hasDuplicateSongTitle(
    candidateTitle: string,
    targetFolderId: string | null | undefined,
    targetMode: 'chords' | 'lyrics',
    excludeSongId?: string
  ): boolean {
    const normalized = candidateTitle.trim().toLowerCase();
    if (!normalized) return false;
    const normalizedFolder = targetFolderId && targetFolderId !== '__unfiled__' ? targetFolderId : null;
    return songs.some(
      (s) =>
        !s.trashed_at &&
        s.id !== excludeSongId &&
        (s.mode || 'chords') === targetMode &&
        (s.folder_id || null) === normalizedFolder &&
        s.title.trim().toLowerCase() === normalized
    );
  }

  function createFolderWithName(name: string) {
    setFolderNameError(null);

    // Subfolder parent_id resolution:
    // If newFolderParentId was specified, it is a subfolder inside that parent folder.
    // If null/empty, it is a top-level library folder.
    const parentId =
      newFolderParentId && newFolderParentId !== '__unfiled__'
        ? newFolderParentId
        : null;

    const newFolder: LibraryFolder = {
      id: crypto.randomUUID(),
      name,
      parent_id: parentId,
      themeId: selectedThemeInput || DEFAULT_THEME_ID,
      manualOrder: folders.length + 1,
      updatedAt: 'Just now',
      mode: mode,
      created_by: account.email,
    };

    setFolders((prev) => [...prev, newFolder]);
    if (activeWorkspace?.id) {
      void api<{ id?: string; revision?: number }>(`workspaces/${activeWorkspace.id}/folders`, {
        id: newFolder.id,
        name: newFolder.name,
        parentId: newFolder.parent_id,
        themeId: newFolder.themeId,
        mode: newFolder.mode,
      })
        .then((saved) => {
          if (saved?.id && saved.id !== newFolder.id) {
            setFolders((prev) =>
              prev.map((f) =>
                f.id === newFolder.id
                  ? { ...f, id: saved.id!, revision: saved.revision ?? f.revision }
                  : f
              )
            );
            setSelectedFolderId((curr) => (curr === newFolder.id ? saved.id! : curr));
          }
        })
        .catch(() => {});
    }
    setSelectedFolderId(newFolder.id);
    setMobileScreen('contents');
    setModalType(null);
    setNewFolderNameInput('');
    setNewFolderParentId(null);
    setHomeCreateOrigin(null);
    if (onClearOpenedFromHomeCreate) onClearOpenedFromHomeCreate();
    const parentName = parentId ? folders.find((f) => f.id === parentId)?.name : null;
    showToast(parentId ? `Created subfolder "${name}" inside ${parentName || 'folder'}` : `Created folder "${name}"`);
  }

  function handleCreateFolder(e: FormEvent) {
    e.preventDefault();
    if (!canEdit) {
      showToast('You do not have permission to create folders in this library.');
      return;
    }
    const name = newFolderNameInput.trim();
    if (!name) return;
    if (hasDuplicateFolderName(name)) {
      const existingNames = folders
        .filter((f) => f.id !== '__unfiled__' && (!f.mode || f.mode === mode))
        .map((f) => f.name);
      const copyName = getUniqueCopyName(name, existingNames);
      setFolderNameError(`A folder named "${name}" already exists.`);
      setDuplicateNamePrompt({
        kind: 'folder',
        originalName: name,
        copyName,
        onConfirmCopy: (resolved) => createFolderWithName(resolved),
      });
      return;
    }
    createFolderWithName(name);
  }

  function renameFolderWithName(target: LibraryFolder, name: string) {
    setFolderNameError(null);
    if (activeWorkspace?.id) {
      void api(`workspaces/${activeWorkspace.id}/folders/${target.id}`, { name }, 'PATCH').catch(() => {});
    }
    setFolders((prev) =>
      prev.map((f) => (f.id === target.id ? { ...f, name, updatedAt: 'Just now' } : f))
    );
    setModalType(null);
    setTargetFolderForModal(null);
    showToast(`Renamed folder to "${name}"`);
  }

  function handleRenameFolder(e: FormEvent) {
    e.preventDefault();
    if (!canEdit || !targetFolderForModal) return;
    const name = newFolderNameInput.trim();
    if (!name) return;
    if (hasDuplicateFolderName(name, targetFolderForModal.id)) {
      const existingNames = folders
        .filter((f) => f.id !== targetFolderForModal.id && f.id !== '__unfiled__' && (!f.mode || f.mode === mode))
        .map((f) => f.name);
      const copyName = getUniqueCopyName(name, existingNames);
      setFolderNameError(`A folder named "${name}" already exists.`);
      const target = targetFolderForModal;
      setDuplicateNamePrompt({
        kind: 'folder',
        originalName: name,
        copyName,
        onConfirmCopy: (resolved) => renameFolderWithName(target, resolved),
      });
      return;
    }
    renameFolderWithName(targetFolderForModal, name);
  }

  function handleChangeCover() {
    if (!canEdit || !targetFolderForModal) return;
    if (activeWorkspace?.id) {
      void api(`workspaces/${activeWorkspace.id}/folders/${targetFolderForModal.id}`, { themeId: selectedThemeInput }, 'PATCH').catch(() => {});
    }
    setFolders((prev) =>
      prev.map((f) =>
        f.id === targetFolderForModal.id
          ? { ...f, themeId: selectedThemeInput, revision: (f.revision || 1) + 1 }
          : f
      )
    );
    setModalType(null);
    setTargetFolderForModal(null);
    showToast('Updated folder visual style');
  }

  async function handleTrashFolder(folder: LibraryFolder) {
    if (!canEdit) {
      showToast('You do not have permission to delete this folder.');
      return;
    }
    const isSub = Boolean(folder.parent_id);
    const msg = isSub
      ? `Move subfolder "${folder.name}" and all its contents to trash?`
      : `Move folder "${folder.name}" and all its contents to trash?`;

    if (confirm(msg)) {
      const descendantIds = new Set([folder.id, ...getAllDescendantFolderIds(folder.id, folders)]);
      const trashedAt = new Date().toISOString();

      if (activeWorkspace?.id) {
        librarySyncVersion.current += 1;
        pendingTrash.current += 1;
        try {
          for (const song of songs) {
            if (song.folder_id && descendantIds.has(song.folder_id) && !song.trashed_at) {
              try {
                await api(`workspaces/${activeWorkspace.id}/charts/${song.id}`, { title: song.title, mode, trashed_at: trashedAt }, 'PATCH');
              } catch (err: any) {
                if (err?.status !== 404) throw err;
              }
            }
          }
          for (const folderId of [...descendantIds].reverse()) {
            try {
              await api(`workspaces/${activeWorkspace.id}/folders/${folderId}`, undefined, 'DELETE');
            } catch (err: any) {
              if (err?.status !== 404) throw err;
            }
          }
        } catch {
          showToast('Could not move the entire folder to Trash. Try again.');
          return;
        } finally {
          pendingTrash.current -= 1;
        }
      }

      markFoldersDeleted(account, activeWorkspace.id, [...descendantIds], mode);
      setFolders((prev) => prev.filter((f) => !descendantIds.has(f.id)));
      setSongs((prev) =>
        prev.map((s) => (s.folder_id && descendantIds.has(s.folder_id) && !s.trashed_at ? { ...s, trashed_at: trashedAt } : s))
      );

      if (descendantIds.has(selectedFolderId)) {
        if (folder.parent_id) {
          setSelectedFolderId(folder.parent_id);
        } else {
          const remaining = displayedFolders.filter((f) => !descendantIds.has(f.id));
          if (remaining.length) setSelectedFolderId(remaining[0].id);
          else setSelectedFolderId('__unfiled__');
        }
      }
      setActiveMenuFolderId(null);
      showToast(`Moved "${folder.name}" to Trash`);
    }
  }

  // Folder Reordering (Touch, Tablet & Desktop Drag & Drop)
  const [draggingFolderIndex, setDraggingFolderIndex] = useState<number | null>(null);
  const didReorderFolderByTouch = useRef(false);
  const [dragOverFolderIndex, setDragOverFolderIndex] = useState<number | null>(null);
  const dragItemIndex = useRef<number | null>(null);
  const dragOverItemIndex = useRef<number | null>(null);

  function persistReorderedFolders(orderMap: Map<string, number>) {
    const changedFolders: Array<{ id: string; manualOrder: number; mode?: 'chords' | 'lyrics' }> = [];
    const reordered = folders.map((f) => {
      if (orderMap.has(f.id)) {
        const nextOrder = orderMap.get(f.id)!;
        if (f.manualOrder !== nextOrder) {
          changedFolders.push({ id: f.id, manualOrder: nextOrder, mode: f.mode || mode });
          return { ...f, manualOrder: nextOrder, revision: (f.revision || 1) + 1 };
        }
      }
      return f;
    });
    setFolders(reordered);
    if (activeWorkspace?.id && changedFolders.length > 0 && (activeWorkspace.id.startsWith('ws-') || activeWorkspace.id.startsWith('demo-'))) {
      for (const changed of changedFolders) {
        void api(
          `workspaces/${activeWorkspace.id}/folders/${changed.id}`,
          { manualOrder: changed.manualOrder, mode: changed.mode },
          'PATCH'
        ).catch(() => {});
      }
    }
  }

  function executeFolderReorder(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
    const topFolders = [...displayedFolders];
    const draggedItem = topFolders[fromIndex];
    if (!draggedItem) return;
    topFolders.splice(fromIndex, 1);
    topFolders.splice(toIndex, 0, draggedItem);
    const orderMap = new Map(topFolders.map((f, i) => [f.id, i + 1]));
    persistReorderedFolders(orderMap);
    showToast('Folders reordered');
  }

  function handleFolderDragStart(index: number) {
    dragItemIndex.current = index;
    setDraggingFolderIndex(index);
  }

  function handleFolderDragEnter(index: number) {
    dragOverItemIndex.current = index;
    setDragOverFolderIndex(index);
  }

  function handleFolderDragEnd() {
    if (dragItemIndex.current !== null && dragOverItemIndex.current !== null && dragItemIndex.current !== dragOverItemIndex.current) {
      executeFolderReorder(dragItemIndex.current, dragOverItemIndex.current);
    }
    dragItemIndex.current = null;
    dragOverItemIndex.current = null;
    setDraggingFolderIndex(null);
    setDragOverFolderIndex(null);
  }

  // Pointer Event Handlers for Tablets, Phones (iOS & Android Touch) and Desktop Mouse
  function handlePointerDownHandle(index: number, e: React.PointerEvent<HTMLElement>) {
    if (!canEdit) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    setDraggingFolderIndex(index);
    setDragOverFolderIndex(index);
  }

  function handlePointerMoveHandle(e: React.PointerEvent<HTMLElement>) {
    if (draggingFolderIndex === null) return;
    const element = document.elementFromPoint(e.clientX, e.clientY);
    if (!element) return;
    const card = element.closest('[data-folder-index]');
    if (card) {
      const idx = Number(card.getAttribute('data-folder-index'));
      if (!isNaN(idx) && idx !== dragOverFolderIndex) {
        setDragOverFolderIndex(idx);
      }
    }
  }

  function handlePointerUpHandle(e: React.PointerEvent<HTMLElement>) {
    if (draggingFolderIndex !== null) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {}
      if (dragOverFolderIndex !== null && draggingFolderIndex !== dragOverFolderIndex) {
        executeFolderReorder(draggingFolderIndex, dragOverFolderIndex);
      }
      setDraggingFolderIndex(null);
      setDragOverFolderIndex(null);
    }
  }

  function handlePointerCancelHandle(e: React.PointerEvent<HTMLElement>) {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
    setDraggingFolderIndex(null);
    setDragOverFolderIndex(null);
  }

  function handleMoveFolderOrder(folderId: string, direction: 'up' | 'down') {
    const index = displayedFolders.findIndex((f) => f.id === folderId);
    if (index < 0) return;
    if (direction === 'up' && index === 0) return;
    if (direction === 'down' && index === displayedFolders.length - 1) return;

    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    const topFolders = [...displayedFolders];
    const item = topFolders[index];
    topFolders[index] = topFolders[targetIndex];
    topFolders[targetIndex] = item;

    const orderMap = new Map(topFolders.map((f, i) => [f.id, i + 1]));
    persistReorderedFolders(orderMap);
    showToast(`Folder moved ${direction}`);
    setActiveMenuFolderId(null);
  }

  // Song Actions
  function findWholeSongBookmark(songId: string) {
    return bookmarks.find((bookmark) =>
      bookmark.workspaceId === activeWorkspace.id && bookmark.chartId === songId
      && bookmark.sectionId == null && bookmark.barId == null
    );
  }

  async function toggleSongBookmark(songId: string) {
    if (!onSaveBookmark || !onDeleteBookmark) return;
    const workspaceId = activeWorkspace.id;
    const pendingKey = JSON.stringify([workspaceId, songId]);
    if (pendingBookmarkToggles.current.has(pendingKey)) return;

    pendingBookmarkToggles.current.add(pendingKey);
    try {
      const bookmark = findWholeSongBookmark(songId);
      if (bookmark) {
        await onDeleteBookmark(bookmark.id);
        showToast('Bookmark removed');
      } else {
        await onSaveBookmark({ workspaceId, chartId: songId, sectionId: null, targetLabel: 'Whole song' });
        showToast('Bookmark added');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not change bookmark.');
    } finally {
      pendingBookmarkToggles.current.delete(pendingKey);
    }
  }

  function isSongFavorited(songId: string): boolean {
    if (favoritesProp) {
      return favoritesProp.some(
        (f) =>
          f.workspaceId === activeWorkspace.id &&
          f.itemId === songId &&
          f.version === mode,
      );
    }
    return favorites.includes(songId);
  }

  function handleToggleFavorite(songId: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (onToggleFavoriteProp) {
      const targetSong = songs.find((s) => s.id === songId) || displayedSongs.find((s) => s.id === songId) || (viewingSong?.id === songId ? viewingSong : null);
      if (targetSong) {
        void onToggleFavoriteProp(targetSong, mode, activeWorkspace.id).catch(() => {
          showToast('Could not update Favorites. Please try again.');
        });
        return;
      }
    }
    setFavorites((prev) =>
      prev.includes(songId) ? prev.filter((id) => id !== songId) : [...prev, songId]
    );
  }

  function createSongWithTitle(title: string, folderId: string | null) {
    const newSong: LibrarySong = {
      id: crypto.randomUUID(),
      folder_id: folderId,
      title,
      key: newSongKey,
      bpm: newSongBpm,
      revision: 1,
      mode: mode,
      content: {
        schemaVersion: 1,
        key: newSongKey,
        text: newSongContent.trim() || `[Chorus]\n| ${newSongKey} . . . | D . . . |\n${title}`,
      },
      lyrics: newSongContent.trim() || `[Chorus]\n${title}\nLord we praise Your name`,
      updatedAt: 'Just now',
      created_by: account.email,
    };

    setSongs((prev) => [newSong, ...prev]);
    if (activeWorkspace?.id) {
      void api(`workspaces/${activeWorkspace.id}/charts`, {
        id: newSong.id,
        title: newSong.title,
        folderId: newSong.folder_id,
        content: newSong.content,
        key: newSong.key,
        bpm: newSong.bpm,
        mode: newSong.mode,
        revision: newSong.revision,
        lyrics: newSong.lyrics,
      }).catch(() => {});
    }
    clearOpenedFromSetlist();
    if (onTrackRecentlyOpened) onTrackRecentlyOpened(newSong, 'lyrics');
    setModalType(null);
    setNewSongTitle('');
    setNewSongContent('');
    setEditLyricsChartIds([]);
    clearNewSongModalDraft(draftScope);
    const folderName = folderId ? folders.find((f) => f.id === folderId)?.name : 'Library Root';
    showToast(`Added "${title}" to ${folderName || 'Library Root'}`);
  }

  function handleCreateSong(e: FormEvent) {
    e.preventDefault();
    if (!canEdit) {
      showToast('You do not have permission to add songs here.');
      return;
    }
    const title = newSongTitle.trim();
    if (!title) return;

    const modeFolders = folders.filter((f) => (!f.mode ? mode === 'chords' : f.mode === mode) && f.id !== '__unfiled__');
    const folderExistsInMode = modeFolders.some((f) => f.id === selectedFolderId);
    const folderId =
      activeFolder && activeFolder.id !== '__unfiled__' && modeFolders.some((f) => f.id === activeFolder.id)
        ? activeFolder.id
        : (folderExistsInMode ? selectedFolderId : (modeFolders[0]?.id || null));

    if (hasDuplicateSongTitle(title, folderId, mode)) {
      const existingTitles = songs
        .filter((s) => !s.trashed_at && (s.mode || 'chords') === mode && (s.folder_id || null) === (folderId || null))
        .map((s) => s.title);
      const copyName = getUniqueCopyName(title, existingTitles);
      setDuplicateNamePrompt({
        kind: 'file',
        originalName: title,
        copyName,
        onConfirmCopy: (resolved) => createSongWithTitle(resolved, folderId),
      });
      return;
    }

    createSongWithTitle(title, folderId);
  }

  async function handleTrashSong(song: LibrarySong) {
    if (!canEdit) {
      showToast('You do not have permission to delete this song.');
      return;
    }
    const trashedDate = new Date().toISOString();
    const trashedByName = account.email.split('@')[0];
    if (activeWorkspace?.id) {
      librarySyncVersion.current += 1;
      pendingTrash.current += 1;
      try {
        await api(`workspaces/${activeWorkspace.id}/charts/${song.id}`, {
          title: song.title,
          mode,
          trashed_at: trashedDate,
          trashed_by_name: trashedByName,
        }, 'PATCH');
      } catch {
        showToast('Could not move this file to Trash. Try again.');
        return;
      } finally {
        pendingTrash.current -= 1;
      }
    }
    setSongs((prev) =>
      prev.map((s) => (s.id === song.id ? { ...s, trashed_at: trashedDate, trashed_by_name: trashedByName } : s))
    );

    // Clean up active edit session and draft history so deleted song never auto-resurrects
    try {
      const active = getActiveSession(draftScope);
      if (active && active.songId === song.id) {
        clearActiveSession(draftScope);
      }
      clearDraftHistory(song.id, draftScope);
    } catch {}

    // Purge from recently opened storage
    if (typeof window !== 'undefined') {
      try {
        const chordsKey = 'chordly_recently_opened_chords';
        const rawChords = localStorage.getItem(chordsKey);
        if (rawChords) {
          const parsed = JSON.parse(rawChords);
          if (Array.isArray(parsed)) {
            localStorage.setItem(
              chordsKey,
              JSON.stringify(parsed.filter((r: RecentlyOpenedRecord) => r.songId !== song.id && r.title.toLowerCase().trim() !== song.title.toLowerCase().trim()))
            );
          }
        }
        const lyricsKey = 'chordly_recently_opened_lyrics';
        const rawLyrics = localStorage.getItem(lyricsKey);
        if (rawLyrics) {
          const parsed = JSON.parse(rawLyrics);
          if (Array.isArray(parsed)) {
            localStorage.setItem(
              lyricsKey,
              JSON.stringify(parsed.filter((r: RecentlyOpenedRecord) => r.songId !== song.id && r.title.toLowerCase().trim() !== song.title.toLowerCase().trim()))
            );
          }
        }
      } catch {}
    }

    setActiveMenuSongId(null);
    if (viewingSong?.id === song.id) setViewingSong(null);
    showToast(`Moved "${song.title}" to Trash`);
  }

  function handleRestoreSong(song: LibrarySong) {
    const folderStillExists = !song.folder_id || folders.some((f) => f.id === song.folder_id);
    const restoredFolderId = folderStillExists ? song.folder_id : null;
    if (activeWorkspace?.id) {
      void api(`workspaces/${activeWorkspace.id}/charts/${song.id}`, {
        title: song.title,
        folderId: restoredFolderId,
        trashed_at: null,
        trashed_by_name: null,
      }, 'PATCH').catch(() => {});
    }
    setSongs((prev) =>
      prev.map((s) => (s.id === song.id ? { ...s, folder_id: restoredFolderId, trashed_at: null, trashed_by_name: null } : s))
    );
    showToast(restoredFolderId === null && song.folder_id ? `Restored "${song.title}" to Library Root` : `Restored "${song.title}"`);
  }

  function handlePermanentDeleteSong(song: LibrarySong) {
    if (!canPurge) {
      showToast('Permission denied: Permanent deletion requires Admin rights.');
      return;
    }
    if (confirm(`Permanently delete "${song.title}"? This action is irreversible.`)) {
      if (activeWorkspace?.id) {
        void api(`workspaces/${activeWorkspace.id}/charts/${song.id}`, undefined, 'DELETE').catch(() => {});
      }
      if (onDeleteSong) {
        onDeleteSong(song.id);
      } else {
        setSongs((prev) => prev.filter((s) => s.id !== song.id && s.title.toLowerCase().trim() !== song.title.toLowerCase().trim()));
      }
      try {
        clearDraftHistory(song.id, draftScope);
        const active = getActiveSession(draftScope);
        if (active && active.songId === song.id) {
          clearActiveSession(draftScope);
        }
      } catch {}
      showToast(`Permanently deleted "${song.title}"`);
    }
  }

  // Multi-Select Batch Operations
  function handleToggleSelectSong(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    setSelectedSongIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function handleBatchTrash() {
    if (!canEdit) return;
    if (confirm(`Move ${selectedSongIds.length} songs to Trash?`)) {
      const trashedAt = new Date().toISOString();
      if (activeWorkspace?.id) {
        for (const sId of selectedSongIds) {
          const s = songs.find((x) => x.id === sId);
          if (s) {
            void api(`workspaces/${activeWorkspace.id}/charts/${sId}`, { title: s.title, trashed_at: trashedAt }, 'PATCH').catch(() => {});
          }
        }
      }
      setSongs((prev) =>
        prev.map((s) => (selectedSongIds.includes(s.id) ? { ...s, trashed_at: trashedAt } : s))
      );
      setSelectedSongIds([]);
      setIsMultiSelectMode(false);
      showToast(`Moved ${selectedSongIds.length} songs to Trash`);
    }
  }

  async function handleBatchMove(targetFolderId: string) {
    const isUuid = (val?: string | null) =>
      Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));
    let resolvedTargetFolderId = targetFolderId;
    const targetFolderObj = folders.find((f) => f.id === targetFolderId);

    if (activeWorkspace?.id && isUuid(activeWorkspace.id) && targetFolderObj && !isUuid(targetFolderId)) {
      const migratedFolderId = crypto.randomUUID();
      try {
        const createdFolder = await api<{ id?: string }>(`workspaces/${activeWorkspace.id}/folders`, {
          id: migratedFolderId,
          name: targetFolderObj.name,
          parentId: targetFolderObj.parent_id && isUuid(targetFolderObj.parent_id) ? targetFolderObj.parent_id : null,
          themeId: targetFolderObj.themeId,
          mode: targetFolderObj.mode || mode,
        }, 'POST');
        resolvedTargetFolderId = createdFolder?.id || migratedFolderId;
        setFolders((prev) =>
          prev.map((f) => (f.id === targetFolderId ? { ...f, id: resolvedTargetFolderId } : f))
        );
      } catch {
        // Folder may already exist on the server (409 duplicate_folder_name); look up its real UUID
        try {
          const lib = await api<{ folders?: LibraryFolder[] }>(
            `workspaces/${activeWorkspace.id}/${mode === 'lyrics' ? 'lyrics' : 'library'}`
          );
          const match = (lib?.folders || []).find(
            (f) => f.name.toLowerCase().trim() === targetFolderObj.name.toLowerCase().trim() && isUuid(f.id)
          );
          if (match) {
            resolvedTargetFolderId = match.id;
            setFolders((prev) =>
              prev.map((f) => (f.id === targetFolderId ? { ...f, id: match.id } : f))
            );
          }
        } catch {}
      }
    }

    const movingIds = [...selectedSongIds];
    setSongs((prev) =>
      prev.map((s) =>
        movingIds.includes(s.id)
          ? { ...s, folder_id: resolvedTargetFolderId, revision: (s.revision || 1) + 1 }
          : s
      )
    );

    if (activeWorkspace?.id) {
      for (const sId of movingIds) {
        const s = songs.find((x) => x.id === sId);
        if (!s) continue;
        const songMode = s.mode || mode;
        if (isUuid(activeWorkspace.id) && !isUuid(sId)) {
          const migratedSongId = crypto.randomUUID();
          void api<{ id?: string; revision?: number }>(`workspaces/${activeWorkspace.id}/charts`, {
            id: migratedSongId,
            title: s.title,
            folderId: resolvedTargetFolderId,
            content: s.content,
            key: s.key,
            bpm: s.bpm,
            mode: songMode,
            revision: 1,
            lyrics: s.lyrics,
          }, 'POST')
            .then((saved) => {
              const finalId = saved?.id || migratedSongId;
              setSongs((prev) =>
                prev.map((item) =>
                  item.id === sId ? { ...item, id: finalId, folder_id: resolvedTargetFolderId, revision: saved?.revision ?? 1 } : item
                )
              );
            })
            .catch(() => {});
        } else {
          void api<{ revision?: number }>(`workspaces/${activeWorkspace.id}/charts/${sId}`, {
            title: s.title,
            folderId: resolvedTargetFolderId,
            mode: songMode,
          }, 'PATCH')
            .then((saved) => {
              if (saved?.revision) {
                setSongs((prev) =>
                  prev.map((item) => (item.id === sId ? { ...item, revision: saved.revision! } : item))
                );
              }
            })
            .catch(async () => {
              if (isUuid(activeWorkspace.id) && targetFolderObj) {
                try {
                  const ensuredId = isUuid(resolvedTargetFolderId) ? resolvedTargetFolderId : crypto.randomUUID();
                  await api(`workspaces/${activeWorkspace.id}/folders`, {
                    id: ensuredId,
                    name: targetFolderObj.name,
                    parentId: targetFolderObj.parent_id && isUuid(targetFolderObj.parent_id) ? targetFolderObj.parent_id : null,
                    themeId: targetFolderObj.themeId,
                    mode: targetFolderObj.mode || mode,
                  }, 'POST').catch(() => {});
                  const retried = await api<{ revision?: number }>(`workspaces/${activeWorkspace.id}/charts/${sId}`, {
                    title: s.title,
                    folderId: ensuredId,
                    mode: songMode,
                  }, 'PATCH');
                  if (retried?.revision) {
                    setSongs((prev) =>
                      prev.map((item) => (item.id === sId ? { ...item, folder_id: ensuredId, revision: retried.revision! } : item))
                    );
                  }
                } catch {}
              }
            });
        }
      }
    }

    const target = targetFolderObj?.name || 'Folder';
    showToast(`Moved ${movingIds.length} songs to ${target}`);
    setSelectedSongIds([]);
    setIsMultiSelectMode(false);
    setModalType(null);
  }

  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const didLongPressRef = useRef(false);

  function cancelTouchLongPress() {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }

  function startTouchLongPress(e: React.PointerEvent<HTMLElement>, onHold: () => void) {
    if (e.pointerType === 'mouse') return;
    cancelTouchLongPress();
    didLongPressRef.current = false;
    longPressStartRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      didLongPressRef.current = true;
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(15);
        }
      } catch {}
      onHold();
    }, 480);
  }

  function moveTouchLongPress(e: React.PointerEvent<HTMLElement>) {
    if (!longPressStartRef.current || !longPressTimerRef.current) return;
    const dx = Math.abs(e.clientX - longPressStartRef.current.x);
    const dy = Math.abs(e.clientY - longPressStartRef.current.y);
    if (dx > 10 || dy > 10) {
      cancelTouchLongPress();
    }
  }

  function enterFolderMultiSelectWith(folderId: string) {
    if (!canEdit) return;
    setIsFolderMultiSelectMode(true);
    setSelectedFolderIds((prev) => (prev.includes(folderId) ? prev : [...prev, folderId]));
  }

  function enterSongMultiSelectWith(songId: string) {
    setIsMultiSelectMode(true);
    setSelectedSongIds((prev) => (prev.includes(songId) ? prev : [...prev, songId]));
  }

  function handleToggleSelectFolder(folderId: string, e?: React.MouseEvent | React.ChangeEvent) {
    if (e) e.stopPropagation();
    setSelectedFolderIds((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId]
    );
  }

  async function handleBatchDeleteFolders() {
    if (!canEdit || selectedFolderIds.length === 0) return;
    const count = selectedFolderIds.length;
    if (!confirm(`Move ${count} ${count === 1 ? 'folder' : 'folders'} and all their contents to trash?`)) {
      return;
    }

    const allFolderIds = new Set<string>();
    for (const fId of selectedFolderIds) {
      allFolderIds.add(fId);
      for (const descId of getAllDescendantFolderIds(fId, folders)) {
        allFolderIds.add(descId);
      }
    }

    const trashedAt = new Date().toISOString();
    if (activeWorkspace?.id) {
      librarySyncVersion.current += 1;
      pendingTrash.current += 1;
      try {
        for (const song of songs) {
          if (song.folder_id && allFolderIds.has(song.folder_id) && !song.trashed_at) {
            await api(`workspaces/${activeWorkspace.id}/charts/${song.id}`, { title: song.title, mode, trashed_at: trashedAt }, 'PATCH');
          }
        }
        for (const folderId of [...allFolderIds].reverse()) {
          await api(`workspaces/${activeWorkspace.id}/folders/${folderId}`, undefined, 'DELETE');
        }
      } catch {
        showToast('Could not move all selected folders to Trash. Try again.');
        return;
      } finally {
        pendingTrash.current -= 1;
      }
      markFoldersDeleted(account, activeWorkspace.id, [...allFolderIds], mode);
    }

    const remainingFolders = folders.filter((f) => !allFolderIds.has(f.id));
    setFolders(remainingFolders);
    setSongs((prev) =>
      prev.map((s) => (s.folder_id && allFolderIds.has(s.folder_id) && !s.trashed_at ? { ...s, trashed_at: trashedAt } : s))
    );
    if (allFolderIds.has(selectedFolderId)) {
      const nextTop = remainingFolders.filter((f) => !f.parent_id && (!f.mode || f.mode === mode));
      setSelectedFolderId(nextTop[0]?.id ?? '__unfiled__');
    }
    setSelectedFolderIds([]);
    setIsFolderMultiSelectMode(false);
    showToast(`Moved ${count} ${count === 1 ? 'folder' : 'folders'} to Trash`);
  }

  function handleBatchMoveFolders(targetParentId: string | null) {
    if (!canEdit || selectedFolderIds.length === 0) return;
    if (activeWorkspace?.id) {
      for (const fId of selectedFolderIds) {
        void api(`workspaces/${activeWorkspace.id}/folders/${fId}`, { parentId: targetParentId, mode }, 'PATCH').catch(() => {});
      }
    }
    setFolders((prev) =>
      prev.map((f) =>
        selectedFolderIds.includes(f.id)
          ? { ...f, parent_id: targetParentId, revision: (f.revision || 1) + 1, updatedAt: 'Just now' }
          : f
      )
    );
    const targetName = targetParentId ? (folders.find((f) => f.id === targetParentId)?.name || 'Folder') : 'Library Root';
    showToast(`Moved ${selectedFolderIds.length} ${selectedFolderIds.length === 1 ? 'folder' : 'folders'} to ${targetName}`);
    setSelectedFolderIds([]);
    setIsFolderMultiSelectMode(false);
    setModalType(null);
  }

  // Beforeunload protection for new song modal draft
  useEffect(() => {
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (modalType === 'newSong' && (newSongTitle.trim() || newSongContent.trim())) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [modalType, newSongTitle, newSongContent]);

  // Keyboard shortcut to close popups
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setActiveMenuFolderId(null);
        setFolderMenuAnchor(null);
        setActiveMenuSongId(null);
        setSongMenuAnchor(null);
        if (modalType === 'newFolder') {
          handleCloseNewFolderModal();
        } else if (modalType === 'newSong') {
          handleCloseNewSongModal();
        } else {
          setModalType(null);
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalType, handleCloseNewFolderModal, handleCloseNewSongModal]);

  if (editingSong) {
    const active = getActiveSession(draftScope);
    const isMatchingSession =
      active &&
      active.isDirty &&
      active.songId === (editingSong === 'new' ? 'new' : (typeof editingSong === 'object' ? editingSong.id : ''));

    const chartData =
      editingSong === 'new' && initialChartDraft
        ? initialChartDraft
        : isMatchingSession && active?.chart
        ? active.chart
        : editingSong === 'new'
        ? {
            title: (initialAction === 'newSong' && initialSongTitle) ? initialSongTitle : 'New Song',
            key: 'G',
            timeSignature: '4/4',
            bpm: '120',
            sections: [createSection('Intro', 8, 0)],
          }
        : normalizeChartData(
            editingSong.title,
            editingSong.content,
            editingSong.key || 'G',
            editingSong.bpm || '120',
            (editingSong.content as any)?.timeSignature || '4/4'
          );

    const initialFolderIdForEditor =
      editingSong === 'new'
        ? (initialChartDraft ? undefined : selectedFolderId === '__unfiled__' ? null : selectedFolderId)
        : (editingSong?.folder_id ?? null);

    return (
      <ChordEditor
        key={editingSong === 'new' ? initialChartDraft?.id : undefined}
        initialChart={chartData}
        accountId={account?.userId}
        workspaceId={activeWorkspace?.id}
        restoreDraftByTitle={false}
        folderName={activeFolder?.name || 'Library Root'}
        folderId={initialFolderIdForEditor}
        folders={folders.map((f) => ({ id: f.id, name: f.name, mode: f.mode }))}
        libraryMode={mode}
        onSave={handleSaveChartFromEditor}
        onClose={() => {
          clearActiveSession(draftScope);
          const wasSaving = isSavingChartRef.current;
          isSavingChartRef.current = false;
          setEditingSong(null);
          if (!wasSaving && homeCreateOrigin === 'newSong') {
            setHomeCreateOrigin(null);
            if (onClearOpenedFromHomeCreate) onClearOpenedFromHomeCreate();
            onBackHome();
          }
        }}
        readOnly={false}
      />
    );
  }

  const isViewingSongLyrics = Boolean(
    viewingSong &&
      (viewingSong.mode === 'lyrics' ||
        (Boolean(viewingSong.lyrics) && (!viewingSong.content?.sections || (viewingSong.content?.sections as any[]).length === 0) && !viewingSong.key))
  );

  if (viewingSong && !isViewingSongLyrics) {
    const viewerChart = normalizeChartData(
      viewingSong.title,
      viewingSong.content,
      viewingSong.key || 'G',
      viewingSong.bpm || '120',
      (viewingSong.content as any)?.timeSignature || '4/4'
    );

    const songFolder = folders.find((f) => f.id === viewingSong.folder_id);

    return (
      <ChordViewer
        chart={viewerChart}
        folderName={songFolder?.name || activeFolder?.name || 'Worship'}
        canEdit={canEdit}
        onEdit={() => {
          setEditingSong(viewingSong);
        }}
        onBack={openedFromBookmarks && onBackToBookmarks ? onBackToBookmarks : handleCloseViewer}
        initialSectionId={initialSectionId}
        isBookmarked={Boolean(findWholeSongBookmark(viewingSong.id))}
        onToggleBookmark={onSaveBookmark && onDeleteBookmark ? () => void toggleSongBookmark(viewingSong.id) : undefined}
        bookmarkToast={toastMessage}
        backToHome={isFromRecent}
        backToSetlist={isOpenedFromSetlist}
        onBackToSetlist={isOpenedFromSetlist ? onBackToSetlist : undefined}
        initialFullScreen={isOpenedFromSetlist}
        topTabBar={tabBarElement}
        isStarred={isSongFavorited(viewingSong.id)}
        onToggleFavorite={() => handleToggleFavorite(viewingSong.id, { stopPropagation: () => {} } as any)}
        onDownloadOffline={() => {
          downloadOfflineCharts(viewingSong.title, [
            {
              title: viewingSong.title,
              text: viewingSong.content?.text || viewingSong.lyrics || '',
            },
          ]);
          showToast(`Downloaded "${viewingSong.title}" for offline`);
        }}
        onOpenLiveSync={onOpenLiveSync ? () => onOpenLiveSync(viewingSong.id) : undefined}
        canPrint={canPrintArea(activeWorkspace, 'chords')}
        onOpenPrintStudio={
          onOpenPrintStudio
            ? () => onOpenPrintStudio({ studioType: 'chords', songIds: [viewingSong.id] })
            : undefined
        }
      />
    );
  }

  return (
    <div
      className={`${styles.libraryWorkspace} ${mode === 'chords' ? styles.chordsLibrary : styles.lyricsLibrary}`}
      data-mode={mode}
    >
      {/* Toast Notification */}
      {toastMessage && (
        <div style={{
          position: 'fixed',
          bottom: '2rem',
          right: '2rem',
          background: 'rgba(20, 17, 26, 0.96)',
          border: '1px solid #f59e0b',
          color: '#ffffff',
          padding: '0.75rem 1.25rem',
          borderRadius: '10px',
          boxShadow: '0 12px 35px rgba(0, 0, 0, 0.85)',
          zIndex: 9999,
          fontSize: '0.88rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
        }}>
          <span style={{ color: '#a3e635', fontWeight: 800 }}>✓</span>
          <span>{toastMessage}</span>
        </div>
      )}

      {/* UNIFIED APPLICATION SIDEBAR */}
      <Sidebar
        activeNav="library"
        sidebarOpen={sidebarOpen}
        onCloseSidebar={() => setSidebarOpen(false)}
        onNavigateHome={() => {
          setSidebarOpen(false);
          onBackHome();
        }}
        onNavigateLibrary={() => {
          setSidebarOpen(false);
        }}
        onNavigateSetlists={() => {
          setSidebarOpen(false);
          if (onOpenSetlists) onOpenSetlists();
          else showToast('Setlists workspace ready');
        }}
        onNavigateFavorites={onOpenFavorites ? () => {
          setSidebarOpen(false);
          onOpenFavorites();
        } : undefined}
        onNavigateBookmarks={onOpenBookmarks ? () => {
          setSidebarOpen(false);
          onOpenBookmarks();
        } : undefined}
        onPrint={() => (onOpenPrintStudio ? onOpenPrintStudio({ studioType: mode }) : window.print())}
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
          MAIN APPLICATION AREA (TOP HEADER + 2-PANE SPLIT WORKSPACE)
          ========================================================================= */}
      <main className={styles.mainArea}>
        {/* TOP HEADER */}
        <header className={styles.topHeader}>
          <div className={styles.headerLeft}>
            <button
              type="button"
              className={styles.hamburgerBtn}
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="3" y1="12" x2="21" y2="12"></line>
                <line x1="3" y1="6" x2="21" y2="6"></line>
                <line x1="3" y1="18" x2="21" y2="18"></line>
              </svg>
            </button>

            {/* Breadcrumb as per 2.2.1: Library / Parent / Subfolder */}
            <div className={styles.breadcrumbs}>
              <button
                type="button"
                className={styles.breadcrumbRoot}
                onClick={() => {
                  clearOpenedFromSetlist();
                  setMobileScreen('gallery');
                  setShowTrash(false);
                  const topId = getTopLevelFolderId(activeFolder?.id, folders);
                  if (topId) setSelectedFolderId(topId);
                }}
              >
                Library
              </button>
              {activeFolder?.parent_id && !showTrash && (() => {
                const parentFolder = folders.find((f) => f.id === activeFolder.parent_id);
                if (!parentFolder) return null;
                return (
                  <>
                    <span className={styles.breadcrumbSeparator}>/</span>
                    <button
                      type="button"
                      className={styles.breadcrumbRoot}
                      style={{ cursor: 'pointer', color: 'var(--nb-accent-text)' }}
                      onClick={() => handleSelectFolder(parentFolder.id)}
                    >
                      {capitalizeName(parentFolder.name)}
                    </button>
                  </>
                );
              })()}
              <span className={styles.breadcrumbSeparator}>/</span>
              <span className={styles.breadcrumbCurrent}>
                {showTrash ? 'Trash' : capitalizeName(activeFolder?.name || 'All Folders')}
              </span>
            </div>
          </div>

          {/* Global Header Search across accessible songs and folders */}
          <div
            className={`${styles.headerSearchWrapper} ${
              showMobileHeaderSearch ? styles.headerSearchWrapperMobileOpen : ''
            }`}
          >
            <svg className={styles.headerSearchIcon} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <input
              type="text"
              placeholder={`Search ${mode === 'chords' ? 'song charts' : 'lyrics files'}, folders, keys...`}
              className={styles.headerSearchInput}
              value={headerSearchQuery}
              onFocus={() => setIsHeaderSearchOpen(true)}
              onChange={(e) => {
                setHeaderSearchQuery(e.target.value);
                setIsHeaderSearchOpen(true);
              }}
            />
            {headerSearchQuery && (
              <button
                type="button"
                className={styles.headerSearchClearBtn}
                onClick={() => {
                  setHeaderSearchQuery('');
                  setIsHeaderSearchOpen(false);
                }}
                title="Clear search"
              >
                ✕
              </button>
            )}


            {showMobileHeaderSearch && (
              <button
                type="button"
                className={styles.mobileCloseSearchBtn}
                onClick={() => {
                  setShowMobileHeaderSearch(false);
                  setIsHeaderSearchOpen(false);
                }}
              >
                Close
              </button>
            )}



            {/* Dropdown for live results */}
            {isHeaderSearchOpen && headerSearchQuery.trim() && (
              <div className={styles.headerSearchResultsDropdown}>
                <div className={styles.searchDropdownTabs}>
                  <button
                    type="button"
                    className={`${styles.searchDropdownTab} ${headerSearchScope === 'all' ? styles.searchDropdownTabActive : ''}`}
                    onClick={() => setHeaderSearchScope('all')}
                  >
                    All ({headerSearchResults.songs.length + headerSearchResults.folders.length})
                  </button>
                  <button
                    type="button"
                    className={`${styles.searchDropdownTab} ${headerSearchScope === 'files' ? styles.searchDropdownTabActive : ''}`}
                    onClick={() => setHeaderSearchScope('files')}
                  >
                    {mode === 'chords' ? '🎵 Song Charts' : '🎤 Lyrics'} ({headerSearchResults.songs.length})
                  </button>
                  <button
                    type="button"
                    className={`${styles.searchDropdownTab} ${headerSearchScope === 'folders' ? styles.searchDropdownTabActive : ''}`}
                    onClick={() => setHeaderSearchScope('folders')}
                  >
                    📁 Folders ({headerSearchResults.folders.length})
                  </button>
                </div>

                {/* Files / Songs Section */}
                {(headerSearchScope === 'all' || headerSearchScope === 'files') && (
                  <div>
                    <div className={styles.searchDropdownSectionTitle}>
                      <span>{mode === 'chords' ? 'Song Charts' : 'Lyrics Files'} ({headerSearchResults.songs.length})</span>
                    </div>
                    {headerSearchResults.songs.length === 0 ? (
                      <div style={{ fontSize: '0.78rem', color: '#9f9aa8', padding: '0.4rem 0.6rem' }}>
                        No files matching &ldquo;{headerSearchQuery}&rdquo;
                      </div>
                    ) : (
                      headerSearchResults.songs.slice(0, 10).map((s) => {
                        const folder = s.folder_id ? folderMap.get(s.folder_id) : null;
                        return (
                          <div
                            key={s.id}
                            className={styles.searchDropdownItem}
                            onClick={() => {
                              handleSelectSong(s);
                              setIsHeaderSearchOpen(false);
                              setShowMobileHeaderSearch(false);
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                              <span>{mode === 'chords' ? '🎵' : '🎤'}</span>
                              <span className={styles.searchDropdownItemTitle}>{capitalizeName(s.title)}</span>
                              {folder && (
                                <span className={styles.searchDropdownItemFolderBadge}>📁 {capitalizeName(folder.name)}</span>
                              )}


                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}>
                              {s.key && <span className={styles.searchDropdownItemKeyBadge}>{s.key}</span>}
                              {s.bpm ? <span style={{ fontSize: '0.7rem', color: '#a8a29e' }}>{s.bpm} BPM</span> : null}
                            </div>
                          </div>
                        );
                      })
                    )}


                  </div>
                )}



                {/* Folders Section */}
                {(headerSearchScope === 'all' || headerSearchScope === 'folders') && (
                  <div>
                    <div className={styles.searchDropdownSectionTitle}>
                      <span>Folders ({headerSearchResults.folders.length})</span>
                    </div>
                    {headerSearchResults.folders.length === 0 ? (
                      <div style={{ fontSize: '0.78rem', color: '#9f9aa8', padding: '0.4rem 0.6rem' }}>
                        No folders matching &ldquo;{headerSearchQuery}&rdquo;
                      </div>
                    ) : (
                      headerSearchResults.folders.slice(0, 8).map((f) => (
                        <div
                          key={f.id}
                          className={styles.searchDropdownItem}
                          onClick={() => {
                            handleSelectFolder(f.id);
                            setIsHeaderSearchOpen(false);
                            setShowMobileHeaderSearch(false);
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                            <span>📁</span>
                            <span className={styles.searchDropdownItemTitle}>{capitalizeName(f.name)}</span>
                          </div>
                          <span style={{ fontSize: '0.7rem', color: 'var(--nb-accent-text)', fontWeight: 600 }}>Open Folder →</span>
                        </div>
                      ))
                    )}


                  </div>
                )}


              </div>
            )}


          </div>

          <div className={styles.headerRight}>
            {/* Mobile Search Button */}
            <button
              type="button"
              className={styles.mobileHeaderSearchBtn}
              onClick={() => {
                setShowMobileHeaderSearch(true);
                setIsHeaderSearchOpen(true);
              }}
              title="Search files and folders"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
            </button>
            {isReadOnlyMode && (
              <div className={styles.readOnlyBannerPill} title="Read-only browsing mode">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                  <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                </svg>
                <span>Read-Only</span>
              </div>
            )}



            {/* Trash View Toggle */}
            <button
              type="button"
              className={`${styles.trashToggleBtn} ${showTrash ? styles.activeTrash : ''}`}
              onClick={() => setShowTrash(!showTrash)}
              title="View Trash"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
              <span>Trash</span>
            </button>

            {/* Hierarchical Back Button (Module Sub-page -> Module Root -> Home) */}
            <button
              type="button"
              className={styles.backHomeBtn}
              onClick={() => {
                clearOpenedFromSetlist();
                const isMobile = typeof window !== 'undefined' && window.innerWidth <= 899;
                if (isMobile && mobileScreen === 'contents') {
                  if (activeFolder?.parent_id) {
                    setSelectedFolderId(activeFolder.parent_id);
                  } else {
                    setMobileScreen('gallery');
                  }
                } else {
                  onBackHome();
                }
              }}
              title={typeof window !== 'undefined' && window.innerWidth <= 899 && mobileScreen === 'contents' ? (activeFolder?.parent_id ? 'Back to Parent Folder' : 'Back to All Folders') : 'Back to Home'}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="19" y1="12" x2="5" y2="12"></line>
                <polyline points="12 19 5 12 12 5"></polyline>
              </svg>
              <span className={styles.backHomeText}>
                {typeof window !== 'undefined' && window.innerWidth <= 899 && mobileScreen === 'contents' ? (activeFolder?.parent_id ? 'Parent Folder' : 'All Folders') : 'Back to Home'}
              </span>
            </button>
          </div>
        </header>

        {/* =========================================================================
            SPLIT CONTAINER:
            Left/Middle Pane: Folder Gallery
            Right Pane: Selected Folder Contents OR Interactive Viewer
            ========================================================================= */}
        <div className={styles.splitContainer}>
          {/* -----------------------------------------------------------------------
              LEFT PANE: FOLDER GALLERY
              ----------------------------------------------------------------------- */}
          <section
            className={`${styles.folderGalleryPane} ${
              mobileScreen === 'contents' ? styles.hiddenOnMobile : ''
            }`}
            style={{ width: folderPaneWidth }}
            aria-label="Folder Gallery"
          >
            {/* Folder Gallery Controls */}
            <div className={styles.paneHeader}>
              <div className={styles.paneTitleRow}>
                <div>
                  <h1 className={styles.paneTitle}>My Library</h1>
                  <p className={styles.paneSubtitle}>
                    {mode === 'chords' ? 'Chord sheets & band arrangements' : 'Lyrics & vocal lead sheets'}
                  </p>
                </div>

                {canEdit && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    {displayedFolders.length > 0 && (
                      <button
                        type="button"
                        className={`${styles.batchBtn} ${isFolderMultiSelectMode ? styles.activeBatchBtn : ''}`}
                        onClick={() => {
                          setIsFolderMultiSelectMode(!isFolderMultiSelectMode);
                          setSelectedFolderIds([]);
                        }}
                        style={{ padding: '0.45rem 0.75rem' }}
                      >
                        {isFolderMultiSelectMode ? 'Cancel' : 'Select'}
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.paneActionBtn}
                      onClick={() => {
                        setNewFolderNameInput('');
                        setSelectedThemeInput(pickRandomFolderThemeId(folders, mode));
                        setModalType('newFolder');
                      }}
                    >
                      <span>+ New Folder</span>
                    </button>
                  </div>
                )}


              </div>

              {/* Search, Sort, View Mode Toggle */}
              <div className={styles.paneControlsRow}>
                <div className={styles.paneSearchInputWrapper}>
                  <svg className={styles.paneSearchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="11" cy="11" r="8"></circle>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                  </svg>
                  <input
                    type="text"
                    placeholder={
                      folderSearchScope === 'files'
                        ? `Search ${mode === 'chords' ? 'charts' : 'lyrics'}...`
                        : folderSearchScope === 'folders'
                        ? 'Search folders...'
                        : `Search ${mode === 'chords' ? 'charts' : 'lyrics'} & folders...`
                    }
                    className={styles.paneSearchInput}
                    value={folderSearch}
                    onChange={(e) => setFolderSearch(e.target.value)}
                  />
                  {folderSearch && (
                    <button
                      type="button"
                      className={styles.clearSearchBtn}
                      onClick={() => setFolderSearch('')}
                    >
                      ✕
                    </button>
                  )}


                </div>

                <div className={styles.viewModeToggle}>
                  <button
                    type="button"
                    className={`${styles.viewModeBtn} ${folderViewMode === 'grid' ? styles.activeView : ''}`}
                    onClick={() => setFolderViewMode('grid')}
                    title="Grid view"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="3" width="7" height="7"></rect>
                      <rect x="14" y="3" width="7" height="7"></rect>
                      <rect x="14" y="14" width="7" height="7"></rect>
                      <rect x="3" y="14" width="7" height="7"></rect>
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`${styles.viewModeBtn} ${folderViewMode === 'list' ? styles.activeView : ''}`}
                    onClick={() => setFolderViewMode('list')}
                    title="List view"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="8" y1="6" x2="21" y2="6"></line>
                      <line x1="8" y1="12" x2="21" y2="12"></line>
                      <line x1="8" y1="18" x2="21" y2="18"></line>
                      <line x1="3" y1="6" x2="3.01" y2="6"></line>
                      <line x1="3" y1="12" x2="3.01" y2="12"></line>
                      <line x1="3" y1="18" x2="3.01" y2="18"></line>
                    </svg>
                  </button>
                </div>
              </div>

              {/* Search Scope Filter: All | Files | Folders */}
              <div className={styles.searchScopeGroup}>
                <button
                  type="button"
                  className={`${styles.searchScopeBtn} ${folderSearchScope === 'all' ? styles.searchScopeBtnActive : ''}`}
                  onClick={() => setFolderSearchScope('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`${styles.searchScopeBtn} ${folderSearchScope === 'files' ? styles.searchScopeBtnActive : ''}`}
                  onClick={() => setFolderSearchScope('files')}
                >
                  <span>{mode === 'chords' ? '🎵 Song Charts' : '🎤 Lyrics'}</span>
                  {folderSearch.trim() && (
                    <span className={styles.searchScopeBadge}>{galleryMatchingSongs.length}</span>
                  )}


                </button>
                <button
                  type="button"
                  className={`${styles.searchScopeBtn} ${folderSearchScope === 'folders' ? styles.searchScopeBtnActive : ''}`}
                  onClick={() => setFolderSearchScope('folders')}
                >
                  <span>📁 Folders</span>
                  {folderSearch.trim() && (
                    <span className={styles.searchScopeBadge}>{displayedFolders.length}</span>
                  )}


                </button>
              </div>
            </div>

            {/* Folder Items Container */}
            <div className={styles.paneBodyScroll}>
              {/* When searching or filtering to Files, display matching files immediately! */}
              {(folderSearchScope === 'files' || (folderSearch.trim() && folderSearchScope === 'all')) && (
                <div className={styles.searchMatchingFilesSection}>
                  <div className={styles.searchMatchingFilesHeader}>
                    <h4 className={styles.searchMatchingTitle}>
                      <span>{mode === 'chords' ? '🎵' : '🎤'}</span>
                      <span>
                        {folderSearch.trim()
                          ? `Matching ${mode === 'chords' ? 'Song Charts' : 'Lyrics Files'} (${galleryMatchingSongs.length})`
                          : `All ${mode === 'chords' ? 'Song Charts' : 'Lyrics Files'} (${galleryMatchingSongs.length})`}
                      </span>
                    </h4>
                    <span className={styles.searchMatchingHint}>Click any file to open directly</span>
                  </div>

                  {galleryMatchingSongs.length === 0 ? (
                    <div style={{ fontSize: '0.8rem', color: '#9f9aa8', padding: '0.5rem 0' }}>
                      {folderSearch.trim()
                        ? <>No files matched &ldquo;{folderSearch}&rdquo; in this library.</>
                        : `No ${mode === 'chords' ? 'song charts' : 'lyrics files'} found in this library.`}
                    </div>
                  ) : (
                    <div className={styles.searchMatchingFilesGrid}>
                      {galleryMatchingSongs.map((song) => {
                        const folder = song.folder_id ? folderMap.get(song.folder_id) : null;
                        return (
                          <div
                            key={song.id}
                            className={styles.searchMatchingFileCard}
                            onClick={() => handleSelectSong(song)}
                          >
                            <div className={styles.searchMatchingFileLeft}>
                              <span className={styles.searchMatchingFileIcon}>
                                {mode === 'chords' ? '🎵' : '🎤'}
                              </span>
                              <div className={styles.searchMatchingFileInfo}>
                                <span className={styles.searchMatchingFileTitle}>{capitalizeName(song.title)}</span>
                                <div className={styles.searchMatchingFileMeta}>
                                  {folder && (
                                    <span className={styles.searchMatchingFileFolderBadge}>
                                      📁 {capitalizeName(folder.name)}
                                    </span>
                                  )}


                                  {song.key && (
                                    <span className={styles.searchMatchingFileKeyBadge}>
                                      {song.key}
                                    </span>
                                  )}


                                  {song.bpm ? (
                                    <span>{song.bpm} BPM</span>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                            <button type="button" className={styles.searchMatchingFileOpenBtn}>
                              Open →
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}


                </div>
              )}



              {isFolderMultiSelectMode && displayedFolders.length > 0 && (
                <div className={styles.multiSelectActionBar} style={{ marginBottom: '0.75rem' }}>
                  <span className={styles.multiSelectCount}>
                    {selectedFolderIds.length} {selectedFolderIds.length === 1 ? 'folder' : 'folders'} selected
                  </span>
                  <div className={styles.multiSelectActions}>
                    <button
                      type="button"
                      className={styles.batchBtn}
                      onClick={() => setSelectedFolderIds(displayedFolders.map((f) => f.id))}
                    >
                      Select All
                    </button>
                    {selectedFolderIds.length > 0 && (
                      <>
                        <button
                          type="button"
                          className={styles.batchBtn}
                          onClick={() => setModalType('moveFoldersToFolder')}
                        >
                          Move to Folder
                        </button>
                        <button
                          type="button"
                          className={styles.batchBtn}
                          style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.4)' }}
                          onClick={handleBatchDeleteFolders}
                        >
                          Move to Trash
                        </button>
                        <button
                          type="button"
                          className={styles.batchBtn}
                          onClick={() => setSelectedFolderIds([])}
                        >
                          Deselect All
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {folderSearchScope === 'files' ? null : displayedFolders.length === 0 ? (
                <div className={styles.emptyStateContainer}>
                  <div className={styles.emptyStateIcon}>📁</div>
                  <h3 className={styles.emptyStateTitle}>
                    {folderSearch ? 'No matching folders' : 'No folders yet'}
                  </h3>
                  <p className={styles.emptyStateText}>
                    {folderSearch
                      ? `No folders matched "${folderSearch}". Clear search to see all folders.`
                      : 'Create your first folder to organize your chord sheets and lyrics.'}
                  </p>
                  {folderSearch ? (
                    <button
                      type="button"
                      className={styles.paneActionBtn}
                      onClick={() => setFolderSearch('')}
                    >
                      Clear Search
                    </button>
                  ) : (
                    canEdit && (
                      <button
                        type="button"
                        className={styles.paneActionBtn}
                        onClick={() => setModalType('newFolder')}
                      >
                        + Create Folder
                      </button>
                    )
                  )}


                </div>
              ) : folderViewMode === 'grid' ? (
                /* GRID VIEW (BESPOKE PROCEDURAL CARDS) */
                <div className={styles.folderGrid}>
                  {displayedFolders.map((folder, index) => {
                    const rootSelectedFolderId = getTopLevelFolderId(selectedFolderId, folders);
                    const isSelected = (folder.id === selectedFolderId || folder.id === rootSelectedFolderId) && !showTrash;
                    const descendantIds = getAllDescendantFolderIds(folder.id, folders);
                    const allFolderIds = new Set([folder.id, ...descendantIds]);
                    const folderSongCount = songs.filter((s) => {
                      if (!s.folder_id || !allFolderIds.has(s.folder_id) || s.trashed_at) return false;
                      const songMode = s.mode || (s.lyrics && !s.content?.sections ? 'lyrics' : 'chords');
                      return songMode === mode;
                    }).length;
                    const subfolderCount = descendantIds.length;
                    const folderTheme = FOLDER_THEMES[folder.themeId] || FOLDER_THEMES.worship;
                    const isFolderChecked = selectedFolderIds.includes(folder.id);

                    return (
                      <div
                        key={folder.id}
                        data-folder-index={index}
                        data-is-dragging={draggingFolderIndex === index ? 'true' : undefined}
                        data-is-drag-over={dragOverFolderIndex === index && draggingFolderIndex !== index ? 'true' : undefined}
                        className={`${styles.folderCard} studio-folder-cover ${isSelected && !isFolderMultiSelectMode ? styles.selectedFolder : ''} ${activeMenuFolderId === folder.id ? styles.hasActiveMenu : ''}`}
                        style={{
                          background: 'var(--folder-cover)',
                          '--folder-accent': folderTheme.accentColor,
                          ...(isFolderMultiSelectMode && isFolderChecked ? { outline: '2.5px solid #d97706', outlineOffset: '2px' } : {}),
                        } as React.CSSProperties}
                        onPointerDownCapture={(e) => {
                          didReorderFolderByTouch.current = false;
                          startTouchLongPress(e, () => enterFolderMultiSelectWith(folder.id));
                        }}
                        onPointerMoveCapture={moveTouchLongPress}
                        onPointerUpCapture={cancelTouchLongPress}
                        onPointerCancelCapture={cancelTouchLongPress}
                        onContextMenu={(e) => {
                          if (didLongPressRef.current || isFolderMultiSelectMode) e.preventDefault();
                        }}
                        onClick={(e) => {
                          if (didLongPressRef.current) {
                            didLongPressRef.current = false;
                            e.preventDefault();
                            return;
                          }
                          if (isFolderMultiSelectMode) {
                            handleToggleSelectFolder(folder.id, e);
                            return;
                          }
                          if (e.detail === 0 || !didReorderFolderByTouch.current) handleSelectFolder(folder.id);
                        }}
                        draggable={canEdit && !isFolderMultiSelectMode}
                        onDragStart={() => handleFolderDragStart(index)}
                        onDragEnter={() => handleFolderDragEnter(index)}
                        onDragEnd={handleFolderDragEnd}
                        onDragOver={(e) => e.preventDefault()}
                      >
                        {/* Procedural Canvas Background & Shimmer */}
                        <div className={styles.folderBackgroundCanvas}>
                          <ProceduralArtworkSvg type={folderTheme.iconType} className={styles.proceduralSvgArtwork} />
                          <div className={styles.folderCardShimmer} />
                          <div className={styles.folderCardDarkOverlay} />
                        </div>

                        {/* Top Action Buttons & Folder Name Pill */}
                        <div className={styles.folderCardTop}>
                          {isFolderMultiSelectMode && (
                            <input
                              type="checkbox"
                              checked={isFolderChecked}
                              onChange={(e) => handleToggleSelectFolder(folder.id, e)}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Select folder ${folder.name}`}
                              style={{ width: '17px', height: '17px', accentColor: '#d97706', cursor: 'pointer', flexShrink: 0 }}
                            />
                          )}
                          <span
                            className={styles.themeBadgePill}
                            title={folder.name}
                            data-reorderable={canEdit || undefined}
                            onPointerDown={(e) => {
                              if (e.pointerType !== 'mouse') handlePointerDownHandle(index, e);
                            }}
                            onPointerMove={(e) => {
                              if (e.pointerType !== 'mouse') handlePointerMoveHandle(e);
                            }}
                            onPointerUp={(e) => {
                              if (e.pointerType === 'mouse') return;
                              didReorderFolderByTouch.current = draggingFolderIndex !== null
                                && dragOverFolderIndex !== null
                                && draggingFolderIndex !== dragOverFolderIndex;
                              handlePointerUpHandle(e);
                            }}
                            onPointerCancel={(e) => {
                              if (e.pointerType !== 'mouse') handlePointerCancelHandle(e);
                            }}
                          >
                            {capitalizeName(folder.name)}
                          </span>

                          <div className={styles.folderTopButtons}>
                            {canEdit && (
                              <div className={styles.folderMenuWrapper}>
                                <button
                                  type="button"
                                  className={styles.folderMenuBtn}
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
                                  title="Folder menu"
                                >
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                    <circle cx="12" cy="5" r="1.5"></circle>
                                    <circle cx="12" cy="12" r="1.5"></circle>
                                    <circle cx="12" cy="19" r="1.5"></circle>
                                  </svg>
                                </button>
                              </div>
                            )}


                          </div>
                        </div>

                        {/* Bottom Info: Icon Badge + Song Count (Only shows how many lyrics) */}
                        <div className={styles.folderCardBottom}>
                          <div className={styles.folderIconBadge}>
                            <FolderBadgeIcon type={folderTheme.iconType} accent="currentColor" />
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <h3 className={styles.folderCardHeading} title={`${folderSongCount} ${mode === 'chords' ? 'Charts' : 'Lyrics'}`}>
                              {folderSongCount} {folderSongCount === 1 ? (mode === 'chords' ? 'Chart' : 'Lyric') : (mode === 'chords' ? 'Charts' : 'Lyrics')}
                              {subfolderCount > 0 ? ` • ${subfolderCount} sub` : ''}
                            </h3>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* LIST VIEW */
                <div className={styles.folderList}>
                  {displayedFolders.map((folder, index) => {
                    const rootSelectedFolderId = getTopLevelFolderId(selectedFolderId, folders);
                    const isSelected = (folder.id === selectedFolderId || folder.id === rootSelectedFolderId) && !showTrash;
                    const descendantIds = getAllDescendantFolderIds(folder.id, folders);
                    const allFolderIds = new Set([folder.id, ...descendantIds]);
                    const folderSongCount = songs.filter((s) => {
                      if (!s.folder_id || !allFolderIds.has(s.folder_id) || s.trashed_at) return false;
                      const songMode = s.mode || (s.lyrics && !s.content?.sections ? 'lyrics' : 'chords');
                      return songMode === mode;
                    }).length;
                    const subfolderCount = descendantIds.length;
                    const folderTheme = FOLDER_THEMES[folder.themeId] || FOLDER_THEMES.worship;
                    const isFolderChecked = selectedFolderIds.includes(folder.id);

                    return (
                      <div
                        key={folder.id}
                        data-folder-index={index}
                        data-is-dragging={draggingFolderIndex === index ? 'true' : undefined}
                        data-is-drag-over={dragOverFolderIndex === index && draggingFolderIndex !== index ? 'true' : undefined}
                        className={`${styles.folderListRow} ${isSelected && !isFolderMultiSelectMode ? styles.selectedFolder : ''} ${activeMenuFolderId === folder.id ? styles.hasActiveMenu : ''}`}
                        style={isFolderMultiSelectMode && isFolderChecked ? { outline: '2px solid #d97706', outlineOffset: '1px' } : undefined}
                        onPointerDownCapture={(e) => startTouchLongPress(e, () => enterFolderMultiSelectWith(folder.id))}
                        onPointerMoveCapture={moveTouchLongPress}
                        onPointerUpCapture={cancelTouchLongPress}
                        onPointerCancelCapture={cancelTouchLongPress}
                        onContextMenu={(e) => {
                          if (didLongPressRef.current || isFolderMultiSelectMode) e.preventDefault();
                        }}
                        onClick={(e) => {
                          if (didLongPressRef.current) {
                            didLongPressRef.current = false;
                            e.preventDefault();
                            return;
                          }
                          if (isFolderMultiSelectMode) {
                            handleToggleSelectFolder(folder.id, e);
                            return;
                          }
                          handleSelectFolder(folder.id);
                        }}
                        draggable={canEdit && !isFolderMultiSelectMode}
                        onDragStart={() => handleFolderDragStart(index)}
                        onDragEnter={() => handleFolderDragEnter(index)}
                        onDragEnd={handleFolderDragEnd}
                        onDragOver={(e) => e.preventDefault()}
                      >
                        <div className={styles.folderListLeft}>
                          {isFolderMultiSelectMode && (
                            <input
                              type="checkbox"
                              checked={isFolderChecked}
                              onChange={(e) => handleToggleSelectFolder(folder.id, e)}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Select folder ${folder.name}`}
                              style={{ width: '17px', height: '17px', accentColor: '#d97706', cursor: 'pointer', flexShrink: 0 }}
                            />
                          )}
                          <div
                            className={`${styles.folderThumbMini} studio-folder-cover`}
                            style={{ background: 'var(--folder-overlay)', '--folder-accent': folderTheme.accentColor } as React.CSSProperties}
                          >
                            <FolderBadgeIcon type={folderTheme.iconType} accent="#ffffff" />
                          </div>
                          <div>
                            <h3 className={styles.folderNameText}>{capitalizeName(folder.name)}</h3>
                            <p className={styles.folderCountText}>
                              {folderSongCount} {mode === 'chords' ? 'Charts' : 'Lyrics'}
                              {subfolderCount > 0 ? ` • ${subfolderCount} sub` : ''}
                            </p>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                          {canEdit && (
                            <button
                              type="button"
                              className={`${styles.folderReorderHandle} ${draggingFolderIndex === index ? styles.isDraggingHandle : ''}`}
                              title="Drag to reorder folder"
                              aria-label="Drag to reorder folder"
                              onPointerDown={(e) => handlePointerDownHandle(index, e)}
                              onPointerMove={handlePointerMoveHandle}
                              onPointerUp={handlePointerUpHandle}
                              onPointerCancel={handlePointerCancelHandle}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                                <circle cx="9" cy="6" r="1.5"></circle>
                                <circle cx="15" cy="6" r="1.5"></circle>
                                <circle cx="9" cy="12" r="1.5"></circle>
                                <circle cx="15" cy="12" r="1.5"></circle>
                                <circle cx="9" cy="18" r="1.5"></circle>
                                <circle cx="15" cy="18" r="1.5"></circle>
                              </svg>
                            </button>
                          )}


                          {canEdit && (
                            <div className={styles.folderMenuWrapper}>
                              <button
                                type="button"
                                className={styles.folderMenuBtn}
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
                                title="Folder menu"
                              >
                                ⋯
                              </button>
                            </div>
                          )}


                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {!folderSearch.trim() && folderSearchScope === 'all' && unfiledModeSongs.length > 0 && (
                <div className={styles.searchMatchingFilesSection} style={{ marginTop: '1rem' }}>
                  <div className={styles.searchMatchingFilesHeader}>
                    <h4 className={styles.searchMatchingTitle}>
                      <span>{mode === 'chords' ? '🎵' : '🎤'}</span>
                      <span>Unfiled {mode === 'chords' ? 'Charts' : 'Lyrics'} ({unfiledModeSongs.length})</span>
                    </h4>
                    <span className={styles.searchMatchingHint}>Click any file to open</span>
                  </div>
                  <div className={styles.searchMatchingFilesGrid}>
                    {unfiledModeSongs.map((song) => (
                      <div
                        key={song.id}
                        className={styles.searchMatchingFileCard}
                        onClick={() => handleSelectSong(song)}
                      >
                        <div className={styles.searchMatchingFileLeft}>
                          <span className={styles.searchMatchingFileIcon}>
                            {mode === 'chords' ? '🎵' : '🎤'}
                          </span>
                          <div className={styles.searchMatchingFileInfo}>
                            <span className={styles.searchMatchingFileTitle}>{capitalizeName(song.title)}</span>
                          </div>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            className={styles.batchBtn}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSongIds([song.id]);
                              setModalType('moveToFolder');
                            }}
                            title="Move to Folder"
                            style={{ flexShrink: 0, fontSize: '0.75rem', padding: '0.25rem 0.55rem' }}
                          >
                            📁 Move
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>

            {/* Bottom Dynamic Counts Info Bar */}
            <div className={styles.paneBottomInfoBar}>
              <span>
                {mode === 'lyrics' ? (
                  <><strong>{totalFoldersCount}</strong> {totalFoldersCount === 1 ? 'Folder' : 'Folders'} • <strong>{totalAccessibleSongsCount}</strong> {totalAccessibleSongsCount === 1 ? 'Lyric' : 'Lyrics'}</>
                ) : (
                  <><strong>{totalFoldersCount}</strong> {totalFoldersCount === 1 ? 'Folder' : 'Folders'} • <strong>{totalAccessibleSongsCount}</strong> {totalAccessibleSongsCount === 1 ? 'Chart' : 'Charts'}</>
                )}


              </span>
              <span>{activeWorkspace.name}</span>
            </div>
          </section>

          {/* RESIZABLE DIVIDER ON DESKTOP */}
          <div
            className={`${styles.resizeDivider} ${isResizing ? styles.resizing : ''}`}
            onMouseDown={handleResizeStart}
            title="Drag to resize gallery pane"
          />

          {/* -----------------------------------------------------------------------
              RIGHT PANE: SELECTED FOLDER CONTENTS OR INTERACTIVE VIEWER
              ----------------------------------------------------------------------- */}
          <section
            className={`${styles.folderContentsPane} ${
              mobileScreen === 'contents' ? styles.visibleOnMobile : ''
            }`}
            aria-label="Folder Contents"
          >
            {/* TRASH CONTEXT VIEW */}
            {showTrash ? (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                <div className={styles.paneHeader}>
                  <div className={styles.paneTitleRow}>
                    <div>
                      <h2 className={styles.paneTitle} style={{ color: '#ef4444' }}>Trash</h2>
                      <p className={styles.paneSubtitle}>Soft-deleted charts and lyric sheets</p>
                    </div>
                    <button
                      type="button"
                      className={styles.exitTrashBtn}
                      onClick={() => setShowTrash(false)}
                    >
                      Exit Trash
                    </button>
                  </div>
                </div>

                <div className={styles.paneBodyScroll}>
                  {trashedSongs.length === 0 ? (
                    <div className={styles.emptyStateContainer}>
                      <div className={styles.emptyStateIcon} style={{ color: '#9f9aa8' }}>🗑️</div>
                      <h3 className={styles.emptyStateTitle}>Trash is empty</h3>
                      <p className={styles.emptyStateText}>No songs have been moved to trash.</p>
                    </div>
                  ) : (
                    <div className={styles.songList}>
                      {trashedSongs.map((song) => (
                        <div key={song.id} className={styles.songRow}>
                          <div className={styles.songRowLeft}>
                            <div className={styles.songIconBox}>🎵</div>
                            <div>
                              <h4 className={styles.songTitle}>{capitalizeName(song.title)}</h4>
                              <p className={styles.songSubtitle}>
                                Trashed by {song.trashed_by_name || 'member'} • {new Date(song.trashed_at || Date.now()).toLocaleDateString()}
                              </p>
                            </div>
                          </div>
                          <div className={styles.songRowRight}>
                            <button
                              type="button"
                              className={styles.batchBtn}
                              onClick={() => handleRestoreSong(song)}
                            >
                              Restore
                            </button>
                            {canPurge && (
                              <button
                                type="button"
                                className={styles.batchBtn}
                                style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.4)' }}
                                onClick={() => handlePermanentDeleteSong(song)}
                              >
                                Delete Permanently
                              </button>
                            )}


                          </div>
                        </div>
                      ))}
                    </div>
                  )}


                </div>
              </div>
            ) : viewingSong ? (
              /* ===================================================================
                 INTERACTIVE SONG VIEWER (CHORD VIEWER / LYRICS VIEWER)
                 =================================================================== */
              <>
                {/* ── Full Screen Lyrics Overlay ── */}
                {lyricsFullScreen && (
                  <div className={styles.lyricsFullScreenOverlay}>
                    <button
                      type="button"
                      className={chordStyles.fullScreenCloseIconBtn}
                      onClick={handleExitLyricsFullScreen}
                      aria-label="Close full screen"
                      title="Close (Esc)"
                    >
                      ✕
                    </button>
                    {lyricsFullScreenToast && (
                      <div className={styles.lyricsFullScreenToast} role="status">
                        {lyricsFullScreenToast}
                      </div>
                    )}

                    <div className={styles.lyricsFullScreenWrapper}>
                      <div className={`${chordStyles.parchmentContainer} ${styles.lyricsParchmentSheet} ${styles.lyricsFullScreenParchment}`}>
                        <GoldFiligreeCorner position="topLeft" />
                        <GoldFiligreeCorner position="topRight" />
                        <GoldFiligreeCorner position="bottomLeft" />
                        <GoldFiligreeCorner position="bottomRight" />
                        <div className={chordStyles.decorativeFrame} />

                        <h2 className={styles.lyricsParchmentTitle}>{capitalizeName(viewingSong.title)}</h2>
                        <div className={styles.lyricsParchmentDivider} />
                        <div className={styles.lyricsParchmentBody}>
                          <VocalLeadSheet
                            lyrics={capitalizeLyricHeadings(viewingSong.lyrics || viewingSong.content?.text || '')}
                            zoom={lyricsZoom}
                            contrast={lyricsContrast}
                            className={styles.lyricsParchmentPre}
                          />
                        </div>
                      </div>
                    </div>

                    <DraggableZoomPill
                      zoom={lyricsZoom}
                      min={50}
                      max={250}
                      onZoomOut={() => setLyricsZoom((z) => Math.max(50, z - 10))}
                      onZoomIn={() => setLyricsZoom((z) => Math.min(250, z + 10))}
                      onReset={() => setLyricsZoom(100)}
                      className={chordStyles.fullScreenBottomZoom}
                      buttonClassName={chordStyles.fullScreenToolBtn}
                      valueClassName={chordStyles.fullScreenZoomVal}
                      storageKey="chordly_fullscreen_zoom_pos"
                      title="Drag anywhere to move · Adjust Lyrics Text Size"
                    />
                  </div>
                )}



                <div className={styles.songViewerContainer}>
                  {tabBarElement}
                  <div className={styles.songViewerTopBar}>
                    <div className={styles.songViewerTitleGroup}>
                      <button
                        type="button"
                        className={styles.backHomeBtn}
                        onClick={handleCloseViewer}
                      >
                        {isOpenedFromSetlist ? '← Back to Setlists' : isFromRecent ? '← Back to Home' : `← Back to ${activeFolder?.name}`}
                      </button>
                      <div>
                        <h2 className={styles.songViewerTitle}>{capitalizeName(viewingSong.title)}</h2>
                        <span style={{ fontSize: '0.78rem', color: '#9f9aa8' }}>
                          {mode === 'lyrics' || viewingSong.mode === 'lyrics' ? (
                            <>
                              <span style={{ color: 'var(--nb-accent-text)', fontWeight: 600 }}>Lyrics Sheet</span> • {activeFolder?.name || 'My Library'}
                            </>
                          ) : (
                            <>
                              Key: <strong style={{ color: 'var(--nb-accent-text)' }}>{viewingSong.key || 'G'}</strong> • Tempo: {viewingSong.bpm || '72 BPM'} • {activeFolder?.name}
                            </>
                          )}


                        </span>
                      </div>
                    </div>

                    <div className={styles.songViewerActions}>
                      {/* Key Transpose Controls */}
                      {mode === 'chords' && (
                        <div className={styles.transposeGroup}>
                          <button
                            type="button"
                            className={styles.transposeBtn}
                            onClick={() => setTransposeSteps((s) => Math.max(-12, s - 1))}
                            title="Transpose down"
                          >
                            −
                          </button>
                          <span className={styles.transposeDisplay}>
                            {transposeSteps > 0 ? `+${transposeSteps}` : transposeSteps === 0 ? 'Original' : transposeSteps}
                          </span>
                          <button
                            type="button"
                            className={styles.transposeBtn}
                            onClick={() => setTransposeSteps((s) => Math.min(12, s + 1))}
                            title="Transpose up"
                          >
                            +
                          </button>
                          {transposeSteps !== 0 && (
                            <button
                              type="button"
                              style={{ background: 'transparent', border: 'none', color: '#9f9aa8', fontSize: '0.72rem', cursor: 'pointer' }}
                              onClick={() => setTransposeSteps(0)}
                            >
                              Reset
                            </button>
                          )}


                        </div>
                      )}



                      {/* Lyrics Text Zoom Controls (+ / -) */}
                      {(mode === 'lyrics' || viewingSong.mode === 'lyrics') && (
                        <div className={styles.lyricsZoomGroup} title="Adjust Lyrics Text Size">
                          <button
                            type="button"
                            className={styles.lyricsZoomBtn}
                            onClick={() => setLyricsZoom((z) => Math.max(50, z - 10))}
                            title="Zoom Out (−)"
                            aria-label="Zoom Out"
                          >
                            −
                          </button>
                          <span className={styles.lyricsZoomVal}>{lyricsZoom}%</span>
                          <button
                            type="button"
                            className={styles.lyricsZoomBtn}
                            onClick={() => setLyricsZoom((z) => Math.min(250, z + 10))}
                            title="Zoom In (+)"
                            aria-label="Zoom In"
                          >
                            +
                          </button>
                          {lyricsZoom !== 100 && (
                            <button
                              type="button"
                              className={styles.lyricsZoomResetBtn}
                              onClick={() => setLyricsZoom(100)}
                              title="Reset to 100%"
                            >
                              Reset
                            </button>
                          )}

                          <button
                            type="button"
                            className={styles.lyricsZoomResetBtn}
                            onClick={() =>
                              setLyricsContrast((c) =>
                                c === 'parchment' ? 'high-contrast' : c === 'high-contrast' ? 'stage-dark' : 'parchment'
                              )
                            }
                            title="Cycle Stage Contrast Mode"
                            aria-label="Toggle Contrast Mode"
                          >
                            {lyricsContrast === 'parchment'
                              ? '◐ Contrast'
                              : lyricsContrast === 'high-contrast'
                              ? '☀ High'
                              : '🌙 Stage'}
                          </button>

                        </div>
                      )}



                      {/* Edit Lyrics (lyrics mode + canEdit) */}
                      {(mode === 'lyrics' || viewingSong.mode === 'lyrics') && canEdit && (
                        <button
                          type="button"
                          className={styles.lyricsEditBtn}
                          onClick={() => {
                            const fresh = songs.find((s) => s.id === viewingSong.id) ?? viewingSong;
                            setViewingSong(fresh);
                            setEditLyricsTitle(fresh.title);
                            setEditLyricsContent(fresh.lyrics || fresh.content?.text || '');
                            setEditLyricsChartIds(
                              fresh.chart_ids && fresh.chart_ids.length > 0
                                ? fresh.chart_ids
                                : fresh.chart_id
                                  ? [fresh.chart_id]
                                  : []
                            );
                            setModalType('editLyrics');
                          }}
                          title="Edit Lyrics"
                        >
                          ✏️ Edit Lyrics
                        </button>
                      )}



                      {/* Full Screen (lyrics mode) */}
                      {(mode === 'lyrics' || viewingSong.mode === 'lyrics') && (
                        <button
                          type="button"
                          className={styles.batchBtn}
                          onClick={() => setLyricsFullScreen(true)}
                          title="Full Screen (Esc to exit)"
                        >
                          ⛶ Full Screen
                        </button>
                      )}



                      {/* Print / Save PDF */}
                      {canPrintArea(activeWorkspace, viewingSong.mode === 'lyrics' || mode === 'lyrics' ? 'lyrics' : 'chords') && (
                        <button
                          type="button"
                          className={styles.batchBtn}
                          onClick={() => {
                            const targetStudio = viewingSong.mode === 'lyrics' || mode === 'lyrics' ? 'lyrics' : 'chords';
                            if (onOpenPrintStudio) {
                              onOpenPrintStudio({ studioType: targetStudio, songIds: [viewingSong.id] });
                            } else {
                              window.print();
                            }
                          }}
                          title="Open in Print Studio"
                        >
                          🖨️ Print / PDF
                        </button>
                      )}

                      {/* Offline Download */}
                      <button
                        type="button"
                        className={styles.batchBtn}
                        onClick={() => {
                          downloadOfflineCharts(viewingSong.title, [
                            {
                              title: viewingSong.title,
                              text: viewingSong.content?.text || viewingSong.lyrics || '',
                            },
                          ]);
                          showToast(`Downloaded "${viewingSong.title}" for offline`);
                        }}
                        title="Download offline chart"
                      >
                        ⬇ Offline
                      </button>

                      {/* Bookmark Ribbon */}
                      {onSaveBookmark && onDeleteBookmark && (
                        <button
                          type="button"
                          className={styles.starBtn}
                          onClick={(e) => {
                            e.stopPropagation();
                            void toggleSongBookmark(viewingSong.id);
                          }}
                          title={findWholeSongBookmark(viewingSong.id) ? 'Remove Bookmark' : 'Add Bookmark'}
                          aria-label={findWholeSongBookmark(viewingSong.id) ? 'Remove Bookmark' : 'Add Bookmark'}
                          aria-pressed={Boolean(findWholeSongBookmark(viewingSong.id))}
                        >
                          <svg
                            width="19"
                            height="19"
                            viewBox="0 0 24 24"
                            fill={findWholeSongBookmark(viewingSong.id) ? '#fbbf24' : 'none'}
                            stroke={findWholeSongBookmark(viewingSong.id) ? '#fbbf24' : 'currentColor'}
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                          </svg>
                        </button>
                      )}

                      {/* Heart Favorite */}
                      <button
                        type="button"
                        className={`${styles.starBtn} ${isSongFavorited(viewingSong.id) ? styles.starred : ''}`}
                        onClick={(e) => handleToggleFavorite(viewingSong.id, e)}
                        title={isSongFavorited(viewingSong.id) ? 'Remove from Favorites' : 'Add to Favorites'}
                        aria-label={isSongFavorited(viewingSong.id) ? 'Remove from Favorites' : 'Add to Favorites'}
                        aria-pressed={isSongFavorited(viewingSong.id)}
                      >
                        <HeartIcon filled={isSongFavorited(viewingSong.id)} size={20} />
                      </button>
                    </div>
                  </div>

                  {/* Song Text Rendering */}
                  <div className={styles.sheetContentScroll}>
                    {mode === 'chords' ? (
                      <pre className={styles.chordSheetPre}>
                        {transposeText(viewingSong.content?.text || '', transposeSteps)}
                      </pre>
                    ) : (
                      <div className={`${chordStyles.viewerParchmentWrapper} ${styles.lyricsViewerWrapper}`} style={{ minHeight: 0, height: 'auto' }}>
                        <div
                          className={`${chordStyles.parchmentContainer} ${styles.lyricsParchmentSheet}`}
                          style={{ minHeight: 'fit-content', height: 'auto', flex: '0 0 auto' }}
                        >
                          {/* Authentic Gold Filigree and Frame identical to Chord section */}
                          <GoldFiligreeCorner position="topLeft" />
                          <GoldFiligreeCorner position="topRight" />
                          <GoldFiligreeCorner position="bottomLeft" />
                          <GoldFiligreeCorner position="bottomRight" />
                          <div className={chordStyles.decorativeFrame} />

                          <h2 className={styles.lyricsParchmentTitle}>{capitalizeName(viewingSong.title)}</h2>
                          <div className={styles.lyricsParchmentDivider} />
                          <div className={styles.lyricsParchmentBody}>
                            <VocalLeadSheet
                              lyrics={capitalizeLyricHeadings(viewingSong.lyrics || viewingSong.content?.text || '')}
                              zoom={lyricsZoom}
                              contrast={lyricsContrast}
                              className={styles.lyricsParchmentPre}
                            />
                          </div>
                        </div>
                      </div>
                    )}


                  </div>
                </div>
              </>
            ) : activeFolder ? (
              /* ===================================================================
                 FOLDER CONTENT DISPLAY (BANNER, SEARCH, SONGS LIST/GRID)
                 =================================================================== */
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  minHeight: 0,
                }}
              >
                {/* Folder Hero Banner with Custom Procedural Gradient & Vector Art */}
                <header
                  className={`${styles.folderHeroBanner} studio-folder-cover`}
                  style={{ background: 'var(--folder-cover)', '--folder-accent': activeTheme.accentColor } as React.CSSProperties}
                >
                  <ProceduralArtworkSvg type={activeTheme.iconType} className={styles.bannerVectorBackground} />
                  <div className={styles.folderHeroOverlay} />

                  <div className={styles.folderHeroContent}>
                    <div className={styles.folderHeroLeft}>
                      {/* Back button for mobile portrait / subfolder navigation */}
                      {activeFolder.parent_id ? (
                        <button
                          type="button"
                          className={styles.mobileBackBtn}
                          onClick={() => handleSelectFolder(activeFolder.parent_id || '__unfiled__')}
                          style={{ display: 'inline-flex', marginBottom: '0.4rem', color: 'var(--nb-accent-text)' }}
                        >
                          ↑ Back to {folders.find((f) => f.id === activeFolder.parent_id)?.name || 'Parent Folder'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={styles.mobileBackBtn}
                          onClick={() => setMobileScreen('gallery')}
                        >
                          ← All Folders
                        </button>
                      )}



                      <h2 className={styles.folderHeroTitle}>{capitalizeName(activeFolder.name)}</h2>
                      <div className={styles.folderHeroMeta}>
                        <span style={{ color: 'var(--nb-accent-text)', fontWeight: 700 }}>
                          {activeTheme.label}
                        </span>
                        <span>•</span>
                        <span>
                          {displayedSongs.length} {mode === 'chords' ? 'Charts' : 'Lyrics'}
                        </span>
                        <span>•</span>
                        <span>Updated {activeFolder.updatedAt || 'Recently'}</span>
                      </div>
                    </div>

                    <div className={styles.folderHeroRight}>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            className={styles.paneActionBtn}
                            onClick={() => {
                              if (mode === 'chords') {
                                handleOpenChartCreationModal();
                              } else {
                                setNewSongTitle('');
                                setNewSongContent('');
                                setModalType('newSong');
                              }
                            }}
                          >
                            <span>+ Add {mode === 'chords' ? 'Song Chart' : 'Lyrics'}</span>
                          </button>

                          <button
                            type="button"
                            className={styles.batchBtn}
                            onClick={() => {
                              setNewFolderNameInput('');
                              setSelectedThemeInput(activeFolder?.themeId || DEFAULT_THEME_ID);
                              setNewFolderParentId(activeFolder && activeFolder.id !== '__unfiled__' ? activeFolder.id : null);
                              setModalType('newFolder');
                            }}
                            title={`Create a new subfolder inside ${activeFolder.name}`}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.4rem',
                              borderColor: 'rgba(245, 158, 11, 0.4)',
                              color: 'var(--nb-accent-text)',
                            }}
                          >
                            <span>📁 + Subfolder</span>
                          </button>

                          {activeFolder.parent_id && (
                            <div style={{ position: 'relative' }}>
                              <button
                                type="button"
                                className={styles.batchBtn}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setTargetFolderForModal(activeFolder);
                                  if (activeMenuFolderId === activeFolder.id) {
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
                                    setActiveMenuFolderId(activeFolder.id);
                                  }
                                }}
                                title="Subfolder options"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                              >
                                <span>⚙️ Options</span>
                              </button>
                            </div>
                          )}


                        </>
                      )}



                      <button
                        type="button"
                        className={styles.batchBtn}
                        onClick={() => {
                          setIsMultiSelectMode(!isMultiSelectMode);
                          setSelectedSongIds([]);
                        }}
                      >
                        {isMultiSelectMode ? 'Cancel' : 'Select'}
                      </button>
                    </div>
                  </div>
                </header>

                {/* Sub-header: Folder-scoped Search & Song Controls */}
                <div className={styles.paneHeader} style={{ padding: '0.85rem 1.25rem' }}>
                  <div className={styles.paneControlsRow}>
                    <div className={styles.paneSearchInputWrapper}>
                      <svg className={styles.paneSearchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="11" cy="11" r="8"></circle>
                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                      </svg>
                      <input
                        type="text"
                        placeholder={`Search within ${activeFolder.name}...`}
                        className={styles.paneSearchInput}
                        value={songSearch}
                        onChange={(e) => setSongSearch(e.target.value)}
                      />
                      {songSearch && (
                        <button
                          type="button"
                          className={styles.clearSearchBtn}
                          onClick={() => setSongSearch('')}
                        >
                          ✕
                        </button>
                      )}


                    </div>

                    <select
                      className={styles.sortSelect}
                      value={songSort}
                      onChange={(e) => setSongSort(e.target.value as any)}
                      title="Sort songs"
                    >
                      <option value="title">Title (A-Z)</option>
                      {mode === 'chords' && <option value="key">Musical Key</option>}
                      <option value="updated">Recently Updated</option>
                    </select>

                    <div className={styles.viewModeToggle}>
                      <button
                        type="button"
                        className={`${styles.viewModeBtn} ${songViewMode === 'list' ? styles.activeView : ''}`}
                        onClick={() => setSongViewMode('list')}
                        title="List view"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <line x1="8" y1="6" x2="21" y2="6"></line>
                          <line x1="8" y1="12" x2="21" y2="12"></line>
                          <line x1="8" y1="18" x2="21" y2="18"></line>
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={`${styles.viewModeBtn} ${songViewMode === 'grid' ? styles.activeView : ''}`}
                        onClick={() => setSongViewMode('grid')}
                        title="Grid view"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="3" y="3" width="7" height="7"></rect>
                          <rect x="14" y="3" width="7" height="7"></rect>
                          <rect x="14" y="14" width="7" height="7"></rect>
                          <rect x="3" y="14" width="7" height="7"></rect>
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Song Content Body */}
                <div className={styles.paneBodyScroll}>
                  {/* Multi-Select Action Bar */}
                  {isMultiSelectMode && selectedSongIds.length > 0 && (
                    <div className={styles.multiSelectActionBar}>
                      <span className={styles.multiSelectCount}>
                        {selectedSongIds.length} {selectedSongIds.length === 1 ? 'song' : 'songs'} selected
                      </span>
                      <div className={styles.multiSelectActions}>
                        <button
                          type="button"
                          className={styles.batchBtn}
                          onClick={() => setModalType('moveToFolder')}
                        >
                          Move to Folder
                        </button>
                        <button
                          type="button"
                          className={styles.batchBtn}
                          onClick={() => {
                            showToast(`Added ${selectedSongIds.length} songs to setlist`);
                            setSelectedSongIds([]);
                            setIsMultiSelectMode(false);
                          }}
                        >
                          Add to Setlist
                        </button>
                        {canPrintArea(activeWorkspace, mode === 'lyrics' ? 'lyrics' : 'chords') && (
                          <button
                            type="button"
                            className={styles.batchBtn}
                            onClick={() => {
                              if (onOpenPrintStudio) {
                                onOpenPrintStudio({
                                  studioType: mode === 'lyrics' ? 'lyrics' : 'chords',
                                  songIds: selectedSongIds,
                                });
                              } else {
                                window.print();
                              }
                            }}
                          >
                            Print Selected
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            className={styles.batchBtn}
                            style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.4)' }}
                            onClick={handleBatchTrash}
                          >
                            Move to Trash
                          </button>
                        )}


                        <button
                          type="button"
                          className={styles.batchBtn}
                          onClick={() => setSelectedSongIds([])}
                        >
                          Deselect All
                        </button>
                      </div>
                    </div>
                  )}



                  {/* Subfolders inside this folder */}
                  {currentSubfolders.length > 0 && (
                    <div style={{ marginBottom: '1.25rem', paddingBottom: '0.85rem', borderBottom: '1px solid rgba(255, 255, 255, 0.08)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.65rem' }}>
                        <span style={{ fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--nb-accent-text)', fontWeight: 750 }}>
                          📁 Folders inside {capitalizeName(activeFolder.name)} ({currentSubfolders.length})
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setNewFolderNameInput('');
                              setSelectedThemeInput(activeFolder?.themeId || DEFAULT_THEME_ID);
                              setNewFolderParentId(activeFolder.id);
                              setModalType('newFolder');
                            }}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              color: 'var(--nb-accent-text)',
                              fontSize: '0.78rem',
                              cursor: 'pointer',
                              fontWeight: 700,
                            }}
                          >
                            + Add Subfolder
                          </button>
                        )}


                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '0.65rem' }}>
                        {currentSubfolders.map((sub) => {
                          const subDescendantIds = getAllDescendantFolderIds(sub.id, folders);
                          const subAllFolderIds = new Set([sub.id, ...subDescendantIds]);
                          const subSongCount = songs.filter((s) => {
                            if (!s.folder_id || !subAllFolderIds.has(s.folder_id) || s.trashed_at) return false;
                            const songMode = s.mode || (s.lyrics && !s.content?.sections ? 'lyrics' : 'chords');
                            return songMode === mode;
                          }).length;
                          const subTheme = FOLDER_THEMES[sub.themeId || DEFAULT_THEME_ID] || FOLDER_THEMES.worship;
                          const isSubChecked = selectedFolderIds.includes(sub.id);
                          return (
                            <div
                              key={sub.id}
                              className="studio-folder-cover"
                              onPointerDownCapture={(e) => startTouchLongPress(e, () => enterFolderMultiSelectWith(sub.id))}
                              onPointerMoveCapture={moveTouchLongPress}
                              onPointerUpCapture={cancelTouchLongPress}
                              onPointerCancelCapture={cancelTouchLongPress}
                              onContextMenu={(e) => {
                                if (didLongPressRef.current || isFolderMultiSelectMode) e.preventDefault();
                              }}
                              onClick={(e) => {
                                if (didLongPressRef.current) {
                                  didLongPressRef.current = false;
                                  e.preventDefault();
                                  return;
                                }
                                if (isFolderMultiSelectMode) {
                                  handleToggleSelectFolder(sub.id, e);
                                  return;
                                }
                                handleSelectFolder(sub.id);
                              }}
                              style={{
                                background: 'var(--folder-cover)',
                                '--folder-accent': subTheme.accentColor,
                                border: isFolderMultiSelectMode && isSubChecked ? '2px solid #d97706' : 'var(--nb-control-border)',
                                borderRadius: '8px',
                                padding: '0.75rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)',
                                transition: 'transform 0.1s ease',
                                position: 'relative',
                              } as React.CSSProperties}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                {isFolderMultiSelectMode && (
                                  <input
                                    type="checkbox"
                                    checked={isSubChecked}
                                    onChange={(e) => handleToggleSelectFolder(sub.id, e)}
                                    onClick={(e) => e.stopPropagation()}
                                    aria-label={`Select folder ${sub.name}`}
                                    style={{ width: '17px', height: '17px', accentColor: '#d97706', cursor: 'pointer', flexShrink: 0 }}
                                  />
                                )}
                                <span style={{ fontSize: '1.35rem' }}>📁</span>
                                <div>
                                  <h4 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 750, color: 'var(--nb-ink)' }}>{sub.name}</h4>
                                  <p style={{ margin: '0.15rem 0 0', fontSize: '0.76rem', color: 'var(--nb-ink)', fontWeight: 500 }}>
                                    {subSongCount} {subSongCount === 1 ? (mode === 'chords' ? 'chart' : 'lyric') : (mode === 'chords' ? 'charts' : 'lyrics')}
                                  </p>
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                {canEdit && (
                                  <button
                                    type="button"
                                    title="Subfolder Options"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setTargetFolderForModal(sub);
                                      if (activeMenuFolderId === sub.id) {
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
                                        setActiveMenuFolderId(sub.id);
                                      }
                                    }}
                                    style={{
                                      background: 'rgba(0, 0, 0, 0.45)',
                                      border: '1px solid rgba(255, 255, 255, 0.25)',
                                      borderRadius: '4px',
                                      color: '#ffffff',
                                      padding: '0.2rem 0.45rem',
                                      cursor: 'pointer',
                                      fontSize: '0.75rem',
                                    }}
                                  >
                                    •••
                                  </button>
                                )}


                                <span style={{ color: 'rgba(255, 255, 255, 0.6)', fontSize: '0.9rem' }}>→</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}



                  {/* Songs Empty State */}
                  {displayedSongs.length === 0 ? (
                    <div className={styles.emptyStateContainer}>
                      <div className={styles.emptyStateIcon}>🎵</div>
                      <h3 className={styles.emptyStateTitle}>
                        {songSearch ? 'No matching songs' : (currentSubfolders.length > 0 ? 'No songs in root of this folder' : 'Folder is empty')}
                      </h3>
                      <p className={styles.emptyStateText}>
                        {songSearch
                          ? `No songs matched "${songSearch}". Clear search to see all songs in this folder.`
                          : (currentSubfolders.length > 0
                              ? `You have ${currentSubfolders.length} subfolders above. You can also create songs directly here.`
                              : `There are no songs in "${activeFolder.name}" yet.`)}
                      </p>
                      {songSearch ? (
                        <button
                          type="button"
                          className={styles.paneActionBtn}
                          onClick={() => setSongSearch('')}
                        >
                          Clear Search
                        </button>
                      ) : (
                        canEdit && (
                          <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className={styles.paneActionBtn}
                              onClick={() => {
                                if (mode === 'chords') {
                                  handleOpenChartCreationModal();
                                } else {
                                  setModalType('newSong');
                                }
                              }}
                            >
                              + Add {mode === 'chords' ? 'Song Chart' : 'Lyrics'}
                            </button>
                            <button
                              type="button"
                              className={styles.batchBtn}
                              onClick={() => {
                                setNewFolderNameInput('');
                                setSelectedThemeInput(activeFolder?.themeId || DEFAULT_THEME_ID);
                                setNewFolderParentId(activeFolder && activeFolder.id !== '__unfiled__' ? activeFolder.id : null);
                                setModalType('newFolder');
                              }}
                              style={{ borderColor: 'rgba(245, 158, 11, 0.4)', color: 'var(--nb-accent-text)' }}
                            >
                              📁 + New Folder
                            </button>
                          </div>
                        )
                      )}


                    </div>
                  ) : songViewMode === 'list' ? (
                    /* SONG LIST VIEW */
                    <div className={styles.songList}>
                      {displayedSongs.map((song, index) => {
                        const isStarred = isSongFavorited(song.id);
                        const isSelected = selectedSongIds.includes(song.id);
                        const isMenuOpen = activeMenuSongId === song.id;
                        return (
                          <div
                            key={song.id}
                            className={`${styles.songRow} ${isSelected ? styles.selectedSong : ''} ${isMenuOpen ? styles.hasActiveMenu : ''}`}
                            onPointerDownCapture={(e) => startTouchLongPress(e, () => enterSongMultiSelectWith(song.id))}
                            onPointerMoveCapture={moveTouchLongPress}
                            onPointerUpCapture={cancelTouchLongPress}
                            onPointerCancelCapture={cancelTouchLongPress}
                            onContextMenu={(e) => {
                              if (didLongPressRef.current || isMultiSelectMode) e.preventDefault();
                            }}
                            onClick={(e) => {
                              if (didLongPressRef.current) {
                                didLongPressRef.current = false;
                                e.preventDefault();
                                return;
                              }
                              if (isMultiSelectMode) {
                                setSelectedSongIds((prev) =>
                                  prev.includes(song.id) ? prev.filter((id) => id !== song.id) : [...prev, song.id]
                                );
                              } else {
                                handleSelectSong(song);
                              }
                            }}
                          >
                            <div className={styles.songRowLeft}>
                              {isMultiSelectMode && (
                                <input
                                  type="checkbox"
                                  className={styles.songCheckbox}
                                  checked={isSelected}
                                  onChange={() => {}}
                                  onClick={(e) => handleToggleSelectSong(song.id, e)}
                                />
                              )}



                              <div className={styles.songIconBox}>
                                {mode === 'lyrics' || song.mode === 'lyrics' ? (
                                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                    <polyline points="14 2 14 8 20 8"></polyline>
                                    <line x1="16" y1="13" x2="8" y2="13"></line>
                                    <line x1="16" y1="17" x2="8" y2="17"></line>
                                  </svg>
                                ) : (
                                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <path d="M9 18V5l12-2v13"></path>
                                    <circle cx="6" cy="18" r="3"></circle>
                                    <circle cx="18" cy="16" r="3"></circle>
                                  </svg>
                                )}


                              </div>

                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                                  <h4 className={styles.songTitle}>{capitalizeName(song.title)}</h4>
                                  {mode === 'chords' && (song.timeSignature || song.content?.timeSignature) && (
                                    <span className={styles.bpmBadge} title="Time Signature">
                                      {song.timeSignature || song.content?.timeSignature}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className={styles.songRowRight}>
                              {mode === 'chords' && song.key && (
                                <span className={styles.keyBadge}>{song.key}</span>
                              )}


                              {mode === 'chords' && song.bpm && (
                                <span className={styles.bpmBadge}>{song.bpm}</span>
                              )}


                              {mode === 'lyrics' && (
                                <span className={styles.lyricsTagBadge}>LYRICS</span>
                              )}



                              {/* Bookmark Ribbon */}
                              {onSaveBookmark && onDeleteBookmark && (
                                <button
                                  type="button"
                                  className={styles.starBtn}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void toggleSongBookmark(song.id);
                                  }}
                                  title={findWholeSongBookmark(song.id) ? 'Remove Bookmark' : 'Add Bookmark'}
                                  aria-label={findWholeSongBookmark(song.id) ? 'Remove Bookmark' : 'Add Bookmark'}
                                  aria-pressed={Boolean(findWholeSongBookmark(song.id))}
                                >
                                  <svg
                                    width="18"
                                    height="18"
                                    viewBox="0 0 24 24"
                                    fill={findWholeSongBookmark(song.id) ? '#fbbf24' : 'none'}
                                    stroke={findWholeSongBookmark(song.id) ? '#fbbf24' : 'currentColor'}
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                                  </svg>
                                </button>
                              )}

                      {/* Heart Favorite */}
                              <button
                                type="button"
                                className={`${styles.starBtn} ${isStarred ? styles.starred : ''}`}
                                onClick={(e) => handleToggleFavorite(song.id, e)}
                                title={isStarred ? 'Remove from Favorites' : 'Add to Favorites'}
                                aria-label={isStarred ? 'Remove from Favorites' : 'Add to Favorites'}
                                aria-pressed={isStarred}
                              >
                                <HeartIcon filled={isStarred} size={18} />
                              </button>

                              {/* Song Three-dot Menu */}
                              <div className={styles.songMenuWrapper}>
                                <button
                                  type="button"
                                  className={styles.songMenuBtn}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (activeMenuSongId === song.id) {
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
                                      setActiveMenuSongId(song.id);
                                    }
                                  }}
                                  title="Song options"
                                >
                                  ⋯
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    /* SONG GRID VIEW */
                    <div className={styles.songGrid}>
                      {displayedSongs.map((song) => {
                        const isStarred = isSongFavorited(song.id);
                        const isSelected = selectedSongIds.includes(song.id);
                        return (
                          <div
                            key={song.id}
                            className={`${styles.songGridCard} ${isSelected ? styles.selectedSong : ''}`}
                            style={isMultiSelectMode && isSelected ? { outline: '2px solid #d97706', outlineOffset: '1px' } : undefined}
                            onPointerDownCapture={(e) => startTouchLongPress(e, () => enterSongMultiSelectWith(song.id))}
                            onPointerMoveCapture={moveTouchLongPress}
                            onPointerUpCapture={cancelTouchLongPress}
                            onPointerCancelCapture={cancelTouchLongPress}
                            onContextMenu={(e) => {
                              if (didLongPressRef.current || isMultiSelectMode) e.preventDefault();
                            }}
                            onClick={(e) => {
                              if (didLongPressRef.current) {
                                didLongPressRef.current = false;
                                e.preventDefault();
                                return;
                              }
                              if (isMultiSelectMode) {
                                setSelectedSongIds((prev) =>
                                  prev.includes(song.id) ? prev.filter((id) => id !== song.id) : [...prev, song.id]
                                );
                              } else {
                                handleSelectSong(song);
                              }
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.4rem' }}>
                              <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                {isMultiSelectMode && (
                                  <input
                                    type="checkbox"
                                    className={styles.songCheckbox}
                                    checked={isSelected}
                                    onChange={() => {}}
                                    onClick={(e) => handleToggleSelectSong(song.id, e)}
                                  />
                                )}
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', minWidth: 0 }}>
                                  <h4 className={styles.songTitle}>
                                    {capitalizeName(song.title)}
                                  </h4>
                                  {mode === 'chords' && (song.timeSignature || song.content?.timeSignature) && (
                                    <span className={styles.bpmBadge} title="Time Signature">
                                      {song.timeSignature || song.content?.timeSignature}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                className={`${styles.starBtn} ${isStarred ? styles.starred : ''}`}
                                onClick={(e) => handleToggleFavorite(song.id, e)}
                                title={isStarred ? 'Remove from Favorites' : 'Add to Favorites'}
                                aria-label={isStarred ? 'Remove from Favorites' : 'Add to Favorites'}
                                aria-pressed={isStarred}
                              >
                                <HeartIcon filled={isStarred} size={18} />
                              </button>
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.5rem', flexWrap: 'wrap', gap: '0.3rem' }}>
                              <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                                {mode === 'chords' && song.key && (
                                  <span className={styles.keyBadge}>{song.key}</span>
                                )}


                                {mode === 'chords' && song.bpm && (
                                  <span className={styles.bpmBadge}>{song.bpm}</span>
                                )}


                                {mode === 'lyrics' && (
                                  <span className={styles.lyricsTagBadge}>LYRICS</span>
                                )}


                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}



                  {/* Folder Contents Summary & Quick Actions Shelf */}
                  {displayedSongs.length > 0 && (
                    <div className={styles.folderContentsFooter}>
                      <div className={styles.folderFooterSummary}>
                        <div className={styles.folderFooterIconBox}>
                          <FolderBadgeIcon type={activeTheme.iconType} accent={activeTheme.accentColor} />
                        </div>
                        <div>
                          <p className={styles.folderFooterTitle}>
                            {capitalizeName(activeFolder.name)} • {displayedSongs.length} {displayedSongs.length === 1 ? (mode === 'chords' ? 'Chart' : 'Sheet') : (mode === 'chords' ? 'Charts' : 'Sheets')}
                          </p>
                          <p className={styles.folderFooterSubtitle}>
                            {mode === 'chords'
                              ? 'Interactive bar chords with semitone transposition and print export'
                              : 'Vocal lead sheets with section markers and typography formatting'}
                          </p>
                        </div>
                      </div>

                      <div className={styles.folderFooterActions}>
                        {canEdit && (
                          <button
                            type="button"
                            className={styles.folderFooterBtn}
                            onClick={() => {
                              if (mode === 'chords') handleOpenChartCreationModal();
                              else setModalType('newSong');
                            }}
                          >
                            <span>+ Add Another {mode === 'chords' ? 'Chart' : 'Song'}</span>
                          </button>
                        )}


                        <button
                          type="button"
                          className={styles.folderFooterBtnSecondary}
                          onClick={() => {
                            downloadOfflineCharts(
                              activeFolder.name,
                              displayedSongs.map((s) => ({ title: s.title, text: s.content?.text || s.lyrics || '' }))
                            );
                            showToast(`Downloaded all charts in "${activeFolder.name}" for offline use`);
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                            <polyline points="7 10 12 15 17 10"></polyline>
                            <line x1="12" y1="15" x2="12" y2="3"></line>
                          </svg>
                          <span>Offline Pack</span>
                        </button>
                      </div>
                    </div>
                  )}


                </div>
              </div>
            ) : null}
          </section>
        </div>

        {/* =========================================================================
            MOBILE 4-TAB BOTTOM NAVIGATION
            ========================================================================= */}
        <MobileBottomNav
          activeTab="library"
          onHome={onBackHome}
          onLibrary={() => setMobileScreen('gallery')}
          onSetlists={() => {
            if (onOpenSetlists) onOpenSetlists();
            else showToast('Setlists tab ready');
          }}
          onTools={() => {
            if (onOpenTools) onOpenTools();
            else setSidebarOpen(true);
          }}
        />
      </main>

      {/* =========================================================================
          STUDIO LYRICS EDITOR: FULL-SCREEN 2-COLUMN WORKSPACE FOR LYRICS
          (Active for both Editing existing lyrics and Creating new lyrics inside/outside folders & from main page)
          ========================================================================= */}
      {((modalType === 'editLyrics' && viewingSong) || (modalType === 'newSong' && mode === 'lyrics')) && (
        <StudioLyricsEditorModal
          key={modalType === 'editLyrics' ? `edit-${viewingSong?.id || 'song'}` : 'new-lyrics'}
          isEdit={modalType === 'editLyrics'}
          title={modalType === 'editLyrics' ? editLyricsTitle : newSongTitle}
          onTitleChange={modalType === 'editLyrics' ? setEditLyricsTitle : setNewSongTitle}
          content={modalType === 'editLyrics' ? editLyricsContent : newSongContent}
          onContentChange={modalType === 'editLyrics' ? setEditLyricsContent : setNewSongContent}
          folders={folders.filter((f) => (!f.mode ? (mode as string) === 'chords' : f.mode === mode) && f.id !== '__unfiled__')}
          selectedFolderId={modalType === 'editLyrics' ? (viewingSong?.folder_id || null) : selectedFolderId}
          onFolderChange={(id) => setSelectedFolderId(id)}
          onSave={modalType === 'editLyrics' ? () => handleSaveLyricsEdit(editLyricsTitle, editLyricsContent) : handleCreateLyricsSong}
          onClose={() => {
            const closingModal = modalType;
            setModalType(null);
            if (closingModal === 'editLyrics' || (closingModal === 'newSong' && mode === 'lyrics')) {
              clearLyricsEditSession(draftScope);
            }
            if (homeCreateOrigin === 'newSong') {
              setHomeCreateOrigin(null);
              if (onClearOpenedFromHomeCreate) onClearOpenedFromHomeCreate();
              onBackHome();
            } else if (modalType === 'newSong') {
              handleCloseNewSongModal();
            }
          }}
          canEdit={canEdit}
          canLinkChart={isAdminForLink}
          linkedChartId={editLyricsChartId}
          linkedChartIds={editLyricsChartIds}
          initialLinkedTitles={
            modalType === 'editLyrics' && viewingSong?.linked_charts
              ? Object.fromEntries(viewingSong.linked_charts.map((c) => [c.id, c.title]))
              : undefined
          }
          onLinkedChartChange={setEditLyricsChartId}
          onLinkedChartIdsChange={setEditLyricsChartIds}
          workspaceId={activeWorkspace.id}
          api={api}
        />
      )}

      {/* =========================================================================
          MODALS: NEW FOLDER, RENAME, CHANGE COVER, CHORD CHART, MOVE TO FOLDER
          ========================================================================= */}
      {modalType && modalType !== 'editLyrics' && !(modalType === 'newSong' && mode === 'lyrics') && (
        <div
          className={styles.modalOverlay}
          onClick={() => {
            if (modalType === 'newFolder') {
              handleCloseNewFolderModal();
            } else if (modalType === 'newSong') {
              handleCloseNewSongModal();
            } else {
              setModalType(null);
            }
          }}
        >
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            {/* Modal: New Folder */}
            {modalType === 'newFolder' && (
              <form onSubmit={handleCreateFolder}>
                <div className={styles.modalHeader}>
                  <h3 className={styles.modalTitle}>
                    {newFolderParentId && newFolderParentId !== '__unfiled__'
                      ? `Create Folder inside "${folders.find((f) => f.id === newFolderParentId)?.name || 'Folder'}"`
                      : 'Create New Folder'}
                  </h3>
                  <button type="button" className={styles.modalCloseBtn} onClick={handleCloseNewFolderModal}>✕</button>
                </div>
                <div className={styles.modalBody}>
                  <div>
                    <label style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 650 }}>Folder Name</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Worship, Malayalam, Christmas, Practice..."
                      value={newFolderNameInput}
                      onChange={(e) => {
                        setNewFolderNameInput(e.target.value);
                        if (folderNameError) setFolderNameError(null);
                      }}
                      className={styles.chartCreationField}
                      style={{
                        padding: '0.6rem 0.85rem',
                        marginTop: '0.35rem',
                        ...(folderNameError ? { borderColor: '#dc2626' } : {}),
                      }}
                      autoFocus
                    />
                    {folderNameError && (
                      <p role="alert" style={{ margin: '0.35rem 0 0', fontSize: '0.78rem', fontWeight: 600, color: '#dc2626' }}>
                        {folderNameError}
                      </p>
                    )}
                  </div>

                  <div style={{ marginTop: '0.85rem' }}>
                    <label style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 650 }}>Location / Parent Folder</label>
                    <select
                      value={newFolderParentId || ''}
                      onChange={(e) => setNewFolderParentId(e.target.value || null)}
                      className={styles.chartCreationField}
                    >
                      <option value="">🏠 Top-level Library Root (Shown in Library gallery)</option>
                      {folders
                        .filter((f) => (!f.mode || f.mode === mode) && f.id !== '__unfiled__')
                        .map((f) => (
                          <option key={f.id} value={f.id}>
                            📁 Inside: {capitalizeName(f.name)} {f.parent_id ? '(Subfolder)' : ''}
                          </option>
                        ))}
                    </select>
                    {newFolderParentId && newFolderParentId !== '__unfiled__' && (
                      <p style={{ margin: '0.4rem 0 0', fontSize: '0.74rem', color: 'var(--nb-accent-text)', opacity: 0.9 }}>
                        ℹ️ This folder will be created inside <strong>{folders.find((f) => f.id === newFolderParentId)?.name}</strong> and will not show separately in the Library gallery.
                      </p>
                    )}


                  </div>

                  <div style={{ marginTop: '0.85rem' }}>
                    <label style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 650, display: 'block', marginBottom: '0.5rem' }}>
                      Select Visual Theme
                    </label>
                    <div className={styles.themePickerGrid}>
                      {Object.values(FOLDER_THEMES).map((thm) => (
                        <div
                          key={thm.id}
                          className={`${styles.themeOptionCard} studio-folder-cover ${selectedThemeInput === thm.id ? styles.selectedTheme : ''}`}
                          aria-pressed={selectedThemeInput === thm.id}
                          style={{ background: 'var(--folder-cover)', '--folder-accent': thm.accentColor } as React.CSSProperties}
                          onClick={() => setSelectedThemeInput(thm.id)}
                        >
                          <span className="studio-folder-theme-label">{thm.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                <div className={styles.modalFooter}>
                  <button type="button" className={styles.batchBtn} onClick={handleCloseNewFolderModal}>Cancel</button>
                  <button type="submit" className={styles.paneActionBtn}>Create Folder</button>
                </div>
              </form>
            )}



            {/* Modal: Rename Folder */}
            {modalType === 'renameFolder' && (
              <form onSubmit={handleRenameFolder}>
                <div className={styles.modalHeader}>
                  <h3 className={styles.modalTitle}>Rename Folder</h3>
                  <button type="button" className={styles.modalCloseBtn} onClick={() => setModalType(null)}>✕</button>
                </div>
                <div className={styles.modalBody}>
                  <label style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 650 }}>Folder Name</label>
                  <input
                    type="text"
                    required
                    value={newFolderNameInput}
                    onChange={(e) => {
                      setNewFolderNameInput(e.target.value);
                      if (folderNameError) setFolderNameError(null);
                    }}
                    className={styles.chartCreationField}
                    style={{
                      padding: '0.6rem 0.85rem',
                      marginTop: '0.35rem',
                      ...(folderNameError ? { borderColor: '#dc2626' } : {}),
                    }}
                    autoFocus
                  />
                  {folderNameError && (
                    <p role="alert" style={{ margin: '0.35rem 0 0', fontSize: '0.78rem', fontWeight: 600, color: '#dc2626' }}>
                      {folderNameError}
                    </p>
                  )}
                </div>
                <div className={styles.modalFooter}>
                  <button type="button" className={styles.batchBtn} onClick={() => setModalType(null)}>Cancel</button>
                  <button type="submit" className={styles.paneActionBtn}>Save Name</button>
                </div>
              </form>
            )}



            {/* Modal: Change Visual Style */}
            {modalType === 'changeCover' && (
              <div>
                <div className={styles.modalHeader}>
                  <h3 className={styles.modalTitle}>Choose Visual Theme</h3>
                  <button type="button" className={styles.modalCloseBtn} onClick={() => setModalType(null)}>✕</button>
                </div>
                <div className={styles.modalBody}>
                  <p style={{ fontSize: '0.84rem', color: 'var(--nb-muted)', margin: 0 }}>
                    Select a procedural visual identity for this folder:
                  </p>
                  <div className={styles.themePickerGrid}>
                    {Object.values(FOLDER_THEMES).map((thm) => (
                      <div
                        key={thm.id}
                        className={`${styles.themeOptionCard} studio-folder-cover ${selectedThemeInput === thm.id ? styles.selectedTheme : ''}`}
                        style={{ background: 'var(--folder-cover)', '--folder-accent': thm.accentColor } as React.CSSProperties}
                        onClick={() => setSelectedThemeInput(thm.id)}
                      >
                        <span className="studio-folder-theme-label">{thm.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className={styles.modalFooter}>
                  <button type="button" className={styles.batchBtn} onClick={() => setModalType(null)}>Cancel</button>
                  <button type="button" className={styles.paneActionBtn} onClick={handleChangeCover}>Apply Theme</button>
                </div>
              </div>
            )}



            {/* Modal: Add New Chord Chart (Lyrics sheets use StudioLyricsEditorModal) */}
            {modalType === 'newSong' && mode === 'chords' && (
              <form onSubmit={handleCreateSong}>
                <div className={styles.modalHeader}>
                  <h3 className={styles.modalTitle}>
                    Add New Chord Chart
                  </h3>
                  <button type="button" className={styles.modalCloseBtn} onClick={handleCloseNewSongModal}>✕</button>
                </div>
                <div className={styles.modalBody}>
                  <div>
                    <label style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 650 }}>Song Title</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Athishayamaya Sneham, How Great Thou Art..."
                      value={newSongTitle}
                      onChange={(e) => setNewSongTitle(e.target.value)}
                      className={styles.chartCreationField}
                      style={{
                        padding: '0.55rem 0.85rem',
                        marginTop: '0.35rem',
                      }}
                      autoFocus
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 650 }}>Target Folder</label>
                    <div style={{ position: 'relative', width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box' }}>
                      <select
                        value={selectedFolderId}
                        onChange={(e) => setSelectedFolderId(e.target.value)}
                        className={styles.chartCreationField}
                        style={{
                          padding: '0.55rem 2.2rem 0.55rem 0.85rem',
                          marginTop: '0.35rem',
                          appearance: 'none',
                          WebkitAppearance: 'none',
                          MozAppearance: 'none',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          display: 'block',
                          cursor: 'pointer',
                        }}
                      >
                        {folders
                          .filter((f) => (!f.mode ? mode === 'chords' : f.mode === mode) && f.id !== '__unfiled__')
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              📁 {capitalizeName(f.name)}
                            </option>
                          ))}
                      </select>
                      <div
                        style={{
                          position: 'absolute',
                          right: '0.85rem',
                          top: 'calc(50% + 0.17rem)',
                          transform: 'translateY(-50%)',
                          pointerEvents: 'none',
                          color: '#f59e0b',
                          fontSize: '0.75rem',
                        }}
                      >
                        ▼
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                    <div>
                      <label style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 650 }}>Key</label>
                      <input
                        type="text"
                        value={newSongKey}
                        onChange={(e) => setNewSongKey(e.target.value)}
                        placeholder="e.g. G, Am, C..."
                        className={styles.chartCreationField}
                        style={{
                          padding: '0.55rem 0.85rem',
                          marginTop: '0.35rem',
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 650 }}>Tempo</label>
                      <input
                        type="text"
                        placeholder="e.g. 72 BPM"
                        value={newSongBpm}
                        onChange={(e) => setNewSongBpm(e.target.value)}
                        className={styles.chartCreationField}
                        style={{
                          padding: '0.55rem 0.85rem',
                          marginTop: '0.35rem',
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 650 }}>
                      Chord Chart Text / Bars
                    </label>
                    <textarea
                      rows={6}
                      placeholder={'[Verse 1]\n| G . . . | D . . . |\nYou are here...'}
                      value={newSongContent}
                      onChange={(e) => setNewSongContent(e.target.value)}
                      className={styles.chartCreationField}
                      style={{
                        padding: '0.65rem 0.85rem',
                        fontFamily: 'monospace',
                        marginTop: '0.35rem',
                        resize: 'vertical',
                      }}
                    />
                  </div>
                </div>
                <div className={styles.modalFooter}>
                  <button type="button" className={styles.batchBtn} onClick={handleCloseNewSongModal}>Cancel</button>
                  <button type="submit" className={styles.paneActionBtn}>Save Chart</button>
                </div>
              </form>
            )}



            {/* Modal: Move To Destination Folder */}
            {modalType === 'moveToFolder' && (
              <div>
                <div className={styles.modalHeader}>
                  <h3 className={styles.modalTitle}>Move to Folder</h3>
                  <button type="button" className={styles.modalCloseBtn} onClick={() => setModalType(null)}>✕</button>
                </div>
                <div className={styles.modalBody}>
                  <p style={{ fontSize: '0.85rem', color: 'var(--nb-muted)', margin: 0 }}>
                    Select destination folder for {selectedSongIds.length} {selectedSongIds.length === 1 ? 'song' : 'songs'}:
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
                    {folders
                      .filter((f) => (!f.mode ? mode === 'chords' : f.mode === mode) && f.id !== '__unfiled__')
                      .map((f) => {
                        const theme = FOLDER_THEMES[f.themeId] || FOLDER_THEMES.worship;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          className={styles.folderListRow}
                          onClick={() => handleBatchMove(f.id)}
                        >
                          <div className={styles.folderListLeft}>
                            <div
                              className={`${styles.folderThumbMini} studio-folder-cover`}
                              style={{ background: 'var(--folder-overlay)', '--folder-accent': theme.accentColor } as React.CSSProperties}
                            >
                              <FolderBadgeIcon type={theme.iconType} accent="#ffffff" />
                            </div>
                            <span style={{ fontWeight: 600, color: 'var(--nb-ink)' }}>{capitalizeName(f.name)}</span>
                          </div>
                          <span style={{ fontSize: '0.75rem', color: 'var(--nb-accent-text)' }}>Move here →</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className={styles.modalFooter}>
                  <button type="button" className={styles.batchBtn} onClick={() => setModalType(null)}>Cancel</button>
                </div>
              </div>
            )}

            {/* Modal: Move Selected Folders To Destination Folder */}
            {modalType === 'moveFoldersToFolder' && (() => {
              const excludedIds = new Set<string>(selectedFolderIds);
              for (const fId of selectedFolderIds) {
                for (const descId of getAllDescendantFolderIds(fId, folders)) {
                  excludedIds.add(descId);
                }
              }
              const destinationFolders = folders.filter(
                (f) => (!f.mode ? mode === 'chords' : f.mode === mode) && f.id !== '__unfiled__' && !excludedIds.has(f.id)
              );
              return (
                <div>
                  <div className={styles.modalHeader}>
                    <h3 className={styles.modalTitle}>Move Folders</h3>
                    <button type="button" className={styles.modalCloseBtn} onClick={() => setModalType(null)}>✕</button>
                  </div>
                  <div className={styles.modalBody}>
                    <p style={{ fontSize: '0.85rem', color: 'var(--nb-muted)', margin: 0 }}>
                      Select destination for {selectedFolderIds.length} {selectedFolderIds.length === 1 ? 'folder' : 'folders'}:
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem', maxHeight: '300px', overflowY: 'auto' }}>
                      <button
                        type="button"
                        className={styles.folderListRow}
                        onClick={() => handleBatchMoveFolders(null)}
                      >
                        <div className={styles.folderListLeft}>
                          <span style={{ fontSize: '1.1rem' }}>🏠</span>
                          <span style={{ fontWeight: 600, color: 'var(--nb-ink)' }}>Top-level Library Root</span>
                        </div>
                        <span style={{ fontSize: '0.75rem', color: 'var(--nb-accent-text)' }}>Move here →</span>
                      </button>
                      {destinationFolders.map((f) => {
                        const theme = FOLDER_THEMES[f.themeId] || FOLDER_THEMES.worship;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            className={styles.folderListRow}
                            onClick={() => handleBatchMoveFolders(f.id)}
                          >
                            <div className={styles.folderListLeft}>
                              <div
                                className={`${styles.folderThumbMini} studio-folder-cover`}
                                style={{ background: 'var(--folder-overlay)', '--folder-accent': theme.accentColor } as React.CSSProperties}
                              >
                                <FolderBadgeIcon type={theme.iconType} accent="#ffffff" />
                              </div>
                              <span style={{ fontWeight: 600, color: 'var(--nb-ink)' }}>{capitalizeName(f.name)}</span>
                            </div>
                            <span style={{ fontSize: '0.75rem', color: 'var(--nb-accent-text)' }}>Move here →</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className={styles.modalFooter}>
                    <button type="button" className={styles.batchBtn} onClick={() => setModalType(null)}>Cancel</button>
                  </div>
                </div>
              );
            })()}


          </div>
        </div>
      )}
      {/* =========================================================================
          MODAL: CHART CREATION DIALOG (CHORDS ONLY vs LYRICS + CHORDS)
          ========================================================================= */}
      {chartCreationModalOpen && (
        <div className={styles.modalOverlay}>
          <div
            className={styles.modalCard}
            style={{ maxWidth: '540px' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-chart-heading"
          >
            <div className={styles.modalHeader}>
              <h3 id="create-chart-heading" className={styles.modalTitle}>Create New Chart</h3>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.chartCreationFields}>
                <label>
                  Song Title
                  <input
                    type="text"
                    className={styles.chartCreationField}
                    value={creationSongTitle}
                    onChange={(e) => setCreationSongTitle(e.target.value)}
                    placeholder="e.g. Uyiril Thodum, Build My Life..."
                    autoFocus
                  />
                </label>

                <div className={styles.chartCreationMetadata}>
                  <label>
                    Key
                    <input
                      type="text"
                      className={styles.chartCreationField}
                      value={creationSongKey}
                      onChange={(e) => setCreationSongKey(e.target.value)}
                      placeholder="e.g. C, Am, G, F#m..."
                    />
                  </label>
                  <label>
                    Time Signature
                    <input
                      type="text"
                      list="create-chart-time-sigs"
                      className={styles.chartCreationField}
                      value={creationSongTimeSig}
                      onChange={(e) => setCreationSongTimeSig(e.target.value)}
                      placeholder="e.g. 4/4, 3/4, 6/8..."
                    />
                    <datalist id="create-chart-time-sigs">
                      <option value="4/4" />
                      <option value="3/4" />
                      <option value="6/8" />
                      <option value="2/4" />
                      <option value="12/8" />
                    </datalist>
                  </label>
                  <label>
                    Tempo / BPM
                    <input
                      type="text"
                      className={styles.chartCreationField}
                      value={creationSongBpm}
                      onChange={(e) => setCreationSongBpm(e.target.value)}
                      placeholder="e.g. 120"
                    />
                  </label>
                </div>

                <label>
                  📁 Save to Folder
                  <select
                    className={styles.chartCreationField}
                    value={creationTargetFolderId}
                    onChange={(e) => setCreationTargetFolderId(e.target.value)}
                  >
                    <option value="__unfiled__">🏠 Library Root (Unfiled Song)</option>
                    {folders
                      .filter((f) => (!f.mode || f.mode === mode) && f.id !== '__unfiled__')
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          📁 {capitalizeName(f.name)} {f.parent_id ? '(Subfolder)' : ''}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button
                type="button"
                className={styles.batchBtn}
                onClick={() => setChartCreationModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.paneActionBtn}
                onClick={handleConfirmCreateChart}
              >
                Create Chart →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          PORTAL: SONG THREE-DOT POPUP MENU (Rendered into document.body)
          Immune to scroll container overflow clipping and stacking contexts
          ========================================================================= */}
      {activeMenuSongId && songMenuAnchor && typeof document !== 'undefined' && (() => {
        const activeSong = songs.find((s) => s.id === activeMenuSongId) || displayedSongs.find((s) => s.id === activeMenuSongId);
        if (!activeSong) return null;
        const rect = songMenuAnchor;
        const menuHeight = canEdit && mode === 'chords' ? 215 : 175;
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
                handleSelectSong(activeSong);
                setActiveMenuSongId(null);
                setSongMenuAnchor(null);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
              <span>View Song</span>
            </button>
            {canEdit && mode === 'chords' && (
              <button
                type="button"
                className={styles.dropdownItem}
                onClick={() => {
                  setEditingSong(activeSong);
                  if (onTrackRecentlyOpened) onTrackRecentlyOpened(activeSong, 'chords');
                  setActiveMenuSongId(null);
                  setSongMenuAnchor(null);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                </svg>
                <span>Edit Chart</span>
              </button>
            )}


            {canEdit && mode === 'lyrics' && (
              <button
                type="button"
                className={styles.dropdownItem}
                onClick={() => {
                  setViewingSong(activeSong);
                  setEditLyricsTitle(activeSong.title);
                  setEditLyricsContent(activeSong.lyrics || activeSong.content?.text || '');
                  setEditLyricsChartIds(
                    activeSong.chart_ids && activeSong.chart_ids.length > 0
                      ? activeSong.chart_ids
                      : activeSong.chart_id
                        ? [activeSong.chart_id]
                        : []
                  );
                  setModalType('editLyrics');
                  if (onTrackRecentlyOpened) onTrackRecentlyOpened(activeSong, 'lyrics');
                  setActiveMenuSongId(null);
                  setSongMenuAnchor(null);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                </svg>
                <span>Edit Lyrics</span>
              </button>
            )}


            <button
              type="button"
              className={styles.dropdownItem}
              onClick={(e) => {
                handleToggleFavorite(activeSong.id, e);
                setActiveMenuSongId(null);
                setSongMenuAnchor(null);
              }}
            >
              <HeartIcon filled={isSongFavorited(activeSong.id)} size={14} />
              <span>{isSongFavorited(activeSong.id) ? 'Remove from Favorites' : 'Add to Favorites'}</span>
            </button>
            {onSaveBookmark && onDeleteBookmark && (
              <button
                type="button"
                className={styles.dropdownItem}
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleSongBookmark(activeSong.id);
                  setActiveMenuSongId(null);
                  setSongMenuAnchor(null);
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill={findWholeSongBookmark(activeSong.id) ? '#fbbf24' : 'none'}
                  stroke={findWholeSongBookmark(activeSong.id) ? '#fbbf24' : 'currentColor'}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                </svg>
                <span>{findWholeSongBookmark(activeSong.id) ? 'Remove Bookmark' : 'Add Bookmark'}</span>
              </button>
            )}
            <button
              type="button"
              className={styles.dropdownItem}
              onClick={() => {
                showToast(`Added "${activeSong.title}" to setlist`);
                setActiveMenuSongId(null);
                setSongMenuAnchor(null);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="8" y1="6" x2="21" y2="6"></line>
                <line x1="8" y1="12" x2="21" y2="12"></line>
                <line x1="8" y1="18" x2="21" y2="18"></line>
                <line x1="3" y1="6" x2="3.01" y2="6"></line>
                <line x1="3" y1="12" x2="3.01" y2="12"></line>
                <line x1="3" y1="18" x2="3.01" y2="18"></line>
              </svg>
              <span>Add to Setlist</span>
            </button>
            {canEdit && (
              <button
                type="button"
                className={styles.dropdownItem}
                onClick={() => {
                  setSelectedSongIds([activeSong.id]);
                  setModalType('moveToFolder');
                  setActiveMenuSongId(null);
                  setSongMenuAnchor(null);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                </svg>
                <span>Move to Folder</span>
              </button>
            )}


            {canEdit && (
              <button
                type="button"
                className={`${styles.dropdownItem} ${styles.destructive}`}
                onClick={() => {
                  setActiveMenuSongId(null);
                  setSongMenuAnchor(null);
                  handleTrashSong(activeSong);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                </svg>
                <span>Move to Trash</span>
              </button>
            )}


          </div>,
          document.body
        );
      })()}

      {/* =========================================================================
          PORTAL: FOLDER THREE-DOT POPUP MENU (Rendered into document.body)
          Immune to scroll container overflow clipping and stacking contexts
          ========================================================================= */}
      {activeMenuFolderId && folderMenuAnchor && typeof document !== 'undefined' && (() => {
        const activeFolderItem = folders.find((f) => f.id === activeMenuFolderId);
        if (!activeFolderItem) return null;
        const rect = folderMenuAnchor;
        const isSubfolder = Boolean(activeFolderItem.parent_id);
        const menuHeight = canEdit ? 145 : 50;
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
                handleSelectFolder(activeFolderItem.id);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
              <span>Open Folder</span>
            </button>
            {canEdit && (
              <>
                <button
                  type="button"
                  className={styles.dropdownItem}
                  onClick={() => {
                    setTargetFolderForModal(activeFolderItem);
                    setNewFolderNameInput(activeFolderItem.name);
                    setModalType('renameFolder');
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
                    setTargetFolderForModal(activeFolderItem);
                    setSelectedThemeInput(activeFolderItem.themeId || DEFAULT_THEME_ID);
                    setModalType('changeCover');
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
                    setActiveMenuFolderId(null);
                    setFolderMenuAnchor(null);
                    handleTrashFolder(activeFolderItem);
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                  </svg>
                  <span>{isSubfolder ? 'Delete Subfolder' : 'Move to Trash'}</span>
                </button>
              </>
            )}


          </div>,
          document.body
        );
      })()}

      {duplicateNamePrompt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Duplicate name confirmation"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9000,
            background: 'rgba(0, 0, 0, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
          onClick={() => setDuplicateNamePrompt(null)}
        >
          <div
            style={{
              width: 'min(100%, 420px)',
              background: 'var(--nb-surface)',
              color: 'var(--nb-ink)',
              border: 'var(--nb-border)',
              borderRadius: 'var(--nb-radius)',
              boxShadow: 'var(--nb-shadow)',
              padding: '1.25rem',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', fontWeight: 750 }}>
              {duplicateNamePrompt.kind === 'folder' ? 'Folder Already Exists' : 'File Already Exists'}
            </h3>
            <p style={{ margin: '0 0 1rem', fontSize: '0.88rem', color: 'var(--nb-muted)', lineHeight: 1.5 }}>
              A {duplicateNamePrompt.kind} named <strong>&ldquo;{duplicateNamePrompt.originalName}&rdquo;</strong> already exists.
              Would you like to save it as <strong>&ldquo;{duplicateNamePrompt.copyName}&rdquo;</strong>?
            </p>
            <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setDuplicateNamePrompt(null)}
                style={{
                  padding: '0.55rem 0.95rem',
                  borderRadius: 'var(--nb-control-radius)',
                  border: 'var(--nb-control-border)',
                  background: 'var(--nb-surface)',
                  color: 'var(--nb-ink)',
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                Don&apos;t Save
              </button>
              <button
                type="button"
                onClick={() => {
                  const prompt = duplicateNamePrompt;
                  setDuplicateNamePrompt(null);
                  void prompt.onConfirmCopy(prompt.copyName);
                }}
                style={{
                  padding: '0.55rem 0.95rem',
                  borderRadius: 'var(--nb-control-radius)',
                  border: 'var(--nb-control-border)',
                  background: 'var(--nb-lime)',
                  color: 'var(--nb-on-accent)',
                  fontWeight: 750,
                  boxShadow: '2px 2px 0 var(--nb-on-accent)',
                  cursor: 'pointer',
                }}
              >
                Save as &ldquo;{duplicateNamePrompt.copyName}&rdquo;
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
