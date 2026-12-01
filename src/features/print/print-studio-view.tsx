'use client';

import { capitalizeName } from '../shared/display-name';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import styles from './print-studio.module.css';
import {
  canPrintArea,
  getAllowedPrintStudios,
  resolveDefaultPrintStudio,
  type PrintStudioType,
} from './print-permissions';
import {
  DEFAULT_PRINT_OPTIONS,
  loadScopedPrintState,
  saveScopedPrintState,
  type PageOrientation,
  type PaperSize,
  type PrintMarginPreset,
  type PrintOptions,
  type PrintQueueItem,
} from './print-types';
import { CleanPrintDocument } from './clean-print-document';
import type { Account, Workspace } from '../shared/types';
import type {
  LibraryFolder,
  LibrarySetlist,
  LibrarySong,
  RecentlyOpenedRecord,
} from '../library/library-view';
import { normalizeChartData } from '../library/chord-editor/chord-types';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

export interface PrintStudioViewProps {
  account: Account;
  activeWorkspace: Workspace;
  preferredMode: 'chords' | 'lyrics';
  initialStudioType?: PrintStudioType | null;
  initialSongIds?: string[] | null;
  initialSetlistId?: string | null;
  songs: LibrarySong[];
  folders: LibraryFolder[];
  setlists: LibrarySetlist[];
  recentlyOpenedChords: RecentlyOpenedRecord[];
  recentlyOpenedLyrics: RecentlyOpenedRecord[];
  onBackHome: () => void;
  onClearInitialTargets?: () => void;
  api: Api;
}

type MobileStep = 'select' | 'queue' | 'options' | 'preview';
type BrowseTab = 'all' | 'folders' | 'favorites' | 'recent' | 'setlists';

function makeQueueId(): string {
  return 'pq-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
}

export function PrintStudioView({
  account,
  activeWorkspace,
  preferredMode,
  initialStudioType,
  initialSongIds,
  initialSetlistId,
  songs,
  folders,
  setlists,
  recentlyOpenedChords,
  recentlyOpenedLyrics,
  onBackHome,
  onClearInitialTargets,
  api,
}: PrintStudioViewProps) {
  const allowedStudios = useMemo(
    () => getAllowedPrintStudios(activeWorkspace, false),
    [activeWorkspace]
  );

  const [studioType, setStudioType] = useState<PrintStudioType>(() => {
    if (initialStudioType && allowedStudios.includes(initialStudioType)) {
      return initialStudioType;
    }
    return resolveDefaultPrintStudio(activeWorkspace, preferredMode, false) ?? 'chords';
  });

  useEffect(() => {
    if (initialStudioType && allowedStudios.includes(initialStudioType)) {
      setStudioType(initialStudioType);
      return;
    }
    if (!allowedStudios.includes(studioType) && allowedStudios.length > 0) {
      setStudioType(allowedStudios[0]);
    }
  }, [initialStudioType, allowedStudios, studioType]);

  const hasAccess = canPrintArea(activeWorkspace, studioType, false);

  // Scoped queue & print options isolated per (userId, workspaceId, studioType)
  const [queue, setQueue] = useState<PrintQueueItem[]>([]);
  const [options, setOptions] = useState<PrintOptions>(DEFAULT_PRINT_OPTIONS);
  const [hydratedScopeKey, setHydratedScopeKey] = useState<string>('');

  const scopeKey = `${account.userId}::${activeWorkspace.id}::${studioType}`;

  useEffect(() => {
    const loaded = loadScopedPrintState(account.userId, activeWorkspace.id, studioType);
    setQueue(loaded.queue);
    setOptions(loaded.options);
    setHydratedScopeKey(scopeKey);
    setBlockedIssues([]);
    setSelectedSongIds(new Set());
  }, [scopeKey, account.userId, activeWorkspace.id, studioType]);

  useEffect(() => {
    if (hydratedScopeKey !== scopeKey) return;
    saveScopedPrintState(account.userId, activeWorkspace.id, studioType, { queue, options });
  }, [hydratedScopeKey, scopeKey, account.userId, activeWorkspace.id, studioType, queue, options]);

  // Selection & browsing state (preserved across folder/search changes)
  const [browseTab, setBrowseTab] = useState<BrowseTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [selectedSongIds, setSelectedSongIds] = useState<Set<string>>(new Set());

  // Responsive layout state
  const [mobileStep, setMobileStep] = useState<MobileStep>('select');
  const [tabletShowPreview, setTabletShowPreview] = useState(false);
  const [fullScreenPreview, setFullScreenPreview] = useState(false);
  const [previewSongIndex, setPreviewSongIndex] = useState(0);

  const safePreviewIndex = Math.max(0, Math.min(previewSongIndex, Math.max(0, queue.length - 1)));
  useEffect(() => {
    if (queue.length === 0 && fullScreenPreview) {
      setFullScreenPreview(false);
    } else if (previewSongIndex !== safePreviewIndex) {
      setPreviewSongIndex(safePreviewIndex);
    }
  }, [queue.length, fullScreenPreview, previewSongIndex, safePreviewIndex]);

  useEffect(() => {
    if (!fullScreenPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullScreenPreview(false);
      } else if (e.key === 'ArrowLeft') {
        setPreviewSongIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight') {
        setPreviewSongIndex((i) => Math.min(Math.max(0, queue.length - 1), i + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullScreenPreview, queue.length]);

  // Queue UI state
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);
  const [expandedSectionsForQueueId, setExpandedSectionsForQueueId] = useState<string | null>(null);
  const [draggedQueueId, setDraggedQueueId] = useState<string | null>(null);
  const [dropQueueId, setDropQueueId] = useState<string | null>(null);
  const queuePane = useRef<HTMLDivElement>(null);
  const queueDrag = useRef<{ id: string; pointerId: number; x: number; y: number; frame: number } | null>(null);
  useEffect(() => () => {
    if (queueDrag.current) cancelAnimationFrame(queueDrag.current.frame);
  }, []);
  const [batchTransposeInput, setBatchTransposeInput] = useState<number>(0);

  // Validation & print portal state
  const [blockedIssues, setBlockedIssues] = useState<{ queueId: string; title: string; reason: string }[]>([]);
  const [isValidatingPrint, setIsValidatingPrint] = useState(false);
  const [isPrintPortalActive, setIsPrintPortalActive] = useState(false);
  const [validatedPrint, setValidatedPrint] = useState<{
    queue: PrintQueueItem[];
    workspace: Workspace;
    studio: PrintStudioType;
  } | null>(null);
  const readyToPrint = validatedPrint?.queue === queue
    && validatedPrint.workspace === activeWorkspace && validatedPrint.studio === studioType;

  useEffect(() => {
    function finishPrinting() {
      setIsPrintPortalActive(false);
    }
    window.addEventListener('afterprint', finishPrinting);
    return () => window.removeEventListener('afterprint', finishPrinting);
  }, []);
  const appliedInitialRef = useRef<string>('');

  const folderMap = useMemo(() => {
    const map = new Map<string, LibraryFolder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const eligibleSongs = useMemo(() => {
    return songs.filter((s) => {
      if (s.trashed_at) return false;
      const isLyrics = s.mode === 'lyrics';
      return studioType === 'lyrics' ? isLyrics : !isLyrics;
    });
  }, [songs, studioType]);

  const eligibleSongMap = useMemo(() => {
    const map = new Map<string, LibrarySong>();
    for (const s of eligibleSongs) map.set(s.id, s);
    return map;
  }, [eligibleSongs]);

  const eligibleFolders = useMemo(() => {
    return folders.filter((f) => {
      const mode = f.mode || 'chords';
      return studioType === 'lyrics' ? mode === 'lyrics' : mode !== 'lyrics';
    });
  }, [folders, studioType]);

  const eligibleSetlists = useMemo(() => {
    return setlists.filter((stl) => {
      const mode = stl.mode || 'chords';
      return studioType === 'lyrics' ? mode === 'lyrics' : mode !== 'lyrics';
    });
  }, [setlists, studioType]);

  const toQueueItem = useCallback(
    (song: LibrarySong): PrintQueueItem => {
      const folderName = song.folder_id
        ? folderMap.get(song.folder_id)?.name || 'Folder'
        : 'Library Root';
      return {
        queueId: makeQueueId(),
        songId: song.id,
        title: song.title,
        sourceFolderName: folderName,
        key: song.key || song.content?.key || undefined,
        revision: song.revision ?? 1,
        transposeSteps: 0,
        selectedSectionIds: null,
      };
    },
    [folderMap]
  );

  // Apply initial songIds or setlistId passed from Viewer / Library / Setlists
  useEffect(() => {
    if (hydratedScopeKey !== scopeKey || !hasAccess) return;
    const token = `${scopeKey}::${(initialSongIds || []).join(',')}::${initialSetlistId || ''}`;
    if (!initialSongIds?.length && !initialSetlistId) return;
    if (appliedInitialRef.current === token) return;
    appliedInitialRef.current = token;

    const toAdd: PrintQueueItem[] = [];
    if (initialSetlistId) {
      const stl = eligibleSetlists.find((s) => s.id === initialSetlistId);
      if (stl) {
        for (const sid of stl.songs || []) {
          const song = eligibleSongMap.get(sid);
          if (song) toAdd.push(toQueueItem(song));
        }
      }
    } else if (initialSongIds?.length) {
      for (const sid of initialSongIds) {
        const song = eligibleSongMap.get(sid);
        if (song) toAdd.push(toQueueItem(song));
      }
    }

    if (toAdd.length > 0) {
      setQueue((prev) => [...prev, ...toAdd]);
      setMobileStep('queue');
    }
    onClearInitialTargets?.();
  }, [
    hydratedScopeKey,
    scopeKey,
    hasAccess,
    initialSongIds,
    initialSetlistId,
    eligibleSetlists,
    eligibleSongMap,
    toQueueItem,
    onClearInitialTargets,
  ]);

  // Filtered songs for browser pane
  const filteredSongs = useMemo(() => {
    let list = eligibleSongs;

    if (browseTab === 'folders' && selectedFolderId !== 'all') {
      list =
        selectedFolderId === '__root__'
          ? list.filter((s) => !s.folder_id)
          : list.filter((s) => s.folder_id === selectedFolderId);
    } else if (browseTab === 'favorites') {
      list = list.filter((s) => Boolean((s as { isStarred?: boolean; favorite?: boolean }).isStarred || (s as { favorite?: boolean }).favorite));
    } else if (browseTab === 'recent') {
      const recents = studioType === 'lyrics' ? recentlyOpenedLyrics : recentlyOpenedChords;
      const recentIds = new Set(recents.map((r) => r.songId));
      list = list.filter((s) => recentIds.has(s.id));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((s) => {
        const folderName = s.folder_id ? (folderMap.get(s.folder_id)?.name || '').toLowerCase() : '';
        const keyStr = (s.key || s.content?.key || '').toLowerCase();
        return (
          s.title.toLowerCase().includes(q) ||
          folderName.includes(q) ||
          keyStr.includes(q)
        );
      });
    }
    return list;
  }, [
    eligibleSongs,
    browseTab,
    selectedFolderId,
    studioType,
    recentlyOpenedLyrics,
    recentlyOpenedChords,
    searchQuery,
    folderMap,
  ]);

  const toggleSelectSong = (songId: string) => {
    setSelectedSongIds((prev) => {
      const next = new Set(prev);
      if (next.has(songId)) next.delete(songId);
      else next.add(songId);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedSongIds((prev) => {
      const next = new Set(prev);
      for (const s of filteredSongs) next.add(s.id);
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedSongIds(new Set());
  };

  const handleAddSelectedToQueue = () => {
    if (selectedSongIds.size === 0) return;
    const items: PrintQueueItem[] = [];
    for (const sid of selectedSongIds) {
      const song = eligibleSongMap.get(sid);
      if (song) items.push(toQueueItem(song));
    }
    if (items.length > 0) {
      setQueue((prev) => [...prev, ...items]);
      setSelectedSongIds(new Set());
      setBlockedIssues([]);
    }
  };

  const handleImportSetlist = (setlist: LibrarySetlist) => {
    const items: PrintQueueItem[] = [];
    for (const sid of setlist.songs || []) {
      const song = eligibleSongMap.get(sid);
      if (song) items.push(toQueueItem(song));
    }
    if (items.length > 0) {
      setQueue((prev) => [...prev, ...items]);
      setBlockedIssues([]);
    }
  };

  const handleAddAllFromFolder = (folderId: string) => {
    const matches = eligibleSongs.filter((s) =>
      folderId === '__root__' ? !s.folder_id : s.folder_id === folderId
    );
    if (matches.length === 0) return;
    setQueue((prev) => [...prev, ...matches.map(toQueueItem)]);
    setBlockedIssues([]);
  };

  const moveQueueItem = (id: string, destination: string | -1 | 1) => {
    setQueue((prev) => {
      const index = prev.findIndex((item) => item.queueId === id);
      const target = typeof destination === 'number'
        ? index + destination
        : prev.findIndex((item) => item.queueId === destination);
      if (index < 0 || target < 0 || target >= prev.length || index === target) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  function queueItemAt(x: number, y: number) {
    const card = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-print-queue-id]');
    return card && queuePane.current?.contains(card) ? card.dataset.printQueueId ?? null : null;
  }

  function startQueueDrag(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0 || queueDrag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const drag = { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, frame: 0 };
    queueDrag.current = drag;
    setDraggedQueueId(id);

    function trackDrop() {
      if (queueDrag.current !== drag) return;
      const pane = queuePane.current;
      if (pane) {
        const { top, bottom, left, right } = pane.getBoundingClientRect();
        if (drag.x >= left && drag.x <= right && drag.y >= top && drag.y <= bottom) {
          const edge = Math.min(40, (bottom - top) / 4);
          if (drag.y < top + edge) pane.scrollTop -= 8;
          if (drag.y > bottom - edge) pane.scrollTop += 8;
        }
      }
      setDropQueueId(queueItemAt(drag.x, drag.y));
      drag.frame = requestAnimationFrame(trackDrop);
    }
    drag.frame = requestAnimationFrame(trackDrop);
  }

  function endQueueDrag(event: React.PointerEvent<HTMLButtonElement>, shouldDrop: boolean) {
    const drag = queueDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    queueDrag.current = null;
    cancelAnimationFrame(drag.frame);
    const destination = shouldDrop ? queueItemAt(event.clientX, event.clientY) : null;
    if (destination) moveQueueItem(drag.id, destination);
    setDraggedQueueId(null);
    setDropQueueId(null);
  }

  const duplicateQueueItem = (index: number) => {
    setQueue((prev) => {
      const item = prev[index];
      if (!item) return prev;
      const copy = [...prev];
      copy.splice(index + 1, 0, { ...item, queueId: makeQueueId() });
      return copy;
    });
  };

  const removeQueueItem = (queueId: string) => {
    setQueue((prev) => prev.filter((item) => item.queueId !== queueId));
    setBlockedIssues((prev) => prev.filter((b) => b.queueId !== queueId));
  };

  const updateQueueItem = (queueId: string, patch: Partial<PrintQueueItem>) => {
    setQueue((prev) =>
      prev.map((item) => (item.queueId === queueId ? { ...item, ...patch } : item))
    );
  };

  const handleApplyBatchTranspose = () => {
    setQueue((prev) =>
      prev.map((item) => ({
        ...item,
        transposeSteps: Math.max(-6, Math.min(6, batchTransposeInput)),
      }))
    );
  };

  // Count occurrences of each songId in queue for duplicate warning
  const songCountsInQueue = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of queue) {
      counts.set(item.songId, (counts.get(item.songId) || 0) + 1);
    }
    return counts;
  }, [queue]);

  // Estimate page count (at least 1 fresh page per queued song)
  const estimatedPages = useMemo(() => {
    let total = 0;
    for (const item of queue) {
      const song = eligibleSongMap.get(item.songId);
      if (!song) {
        total += 1;
        continue;
      }
      if (studioType === 'lyrics') {
        const lines = (song.lyrics || song.content?.text || '').split('\n').length;
        total += Math.max(1, Math.ceil(lines / 34));
      } else {
        const secs = song.content?.sections?.length || 1;
        total += Math.max(1, Math.ceil(secs / 5));
      }
    }
    return total;
  }, [queue, eligibleSongMap, studioType]);

  function openPrintDialog() {
    flushSync(() => setIsPrintPortalActive(true));
    setValidatedPrint(null);
    try {
      window.print();
    } catch {
      setIsPrintPortalActive(false);
      setBlockedIssues([{
        queueId: 'print-dialog',
        title: 'Print dialog unavailable',
        reason: 'Your browser could not open the print dialog. Try again in a browser that supports printing.',
      }]);
    }
  }

  // Pre-print authorization & availability recheck before opening browser print dialog
  const handlePrintOrPdf = async () => {
    if (queue.length === 0) return;
    if (readyToPrint) {
      openPrintDialog();
      return;
    }
    setIsValidatingPrint(true);
    setBlockedIssues([]);

    try {
      if (!canPrintArea(activeWorkspace, studioType, false)) {
        setBlockedIssues([
          {
            queueId: 'auth',
            title: 'Workspace Permission',
            reason: 'Your current band role does not permit printing in this studio.',
          },
        ]);
        return;
      }

      const issues: { queueId: string; title: string; reason: string }[] = [];

      if (activeWorkspace.kind === 'band') {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setBlockedIssues([
            {
              queueId: 'offline-band',
              title: 'Online Check Required',
              reason: 'Band printing requires an online permission check before output.',
            },
          ]);
          return;
        }
        try {
          const lib = await api<{ charts?: { id: string; trashed_at?: string | null; revision?: number }[]; sheets?: { id: string; trashed_at?: string | null; revision?: number }[] }>(
            `workspaces/${activeWorkspace.id}/${studioType === 'lyrics' ? 'lyrics' : 'library'}`
          );
          const serverItems = studioType === 'lyrics' ? (lib?.sheets || lib?.charts || []) : (lib?.charts || []);
          const serverMap = new Map(serverItems.map((c) => [c.id, c]));
          for (const item of queue) {
            const localSong = eligibleSongMap.get(item.songId);
            const serverEntry = serverMap.get(item.songId);
            if (!localSong || !serverEntry) {
              issues.push({
                queueId: item.queueId,
                title: item.title,
                reason: 'Chart is missing or no longer accessible.',
              });
            } else if (serverEntry?.trashed_at) {
              issues.push({
                queueId: item.queueId,
                title: item.title,
                reason: 'Chart was moved to Trash.',
              });
            }
          }
        } catch {
          issues.push({
            queueId: 'auth-check',
            title: 'Authorization Check Failed',
            reason: 'Could not verify band permissions with the server. Check connection and retry.',
          });
        }
      } else {
        for (const item of queue) {
          if (!eligibleSongMap.has(item.songId)) {
            issues.push({
              queueId: item.queueId,
              title: item.title,
              reason: 'Chart is missing or trashed.',
            });
          }
        }
      }

      if (issues.length > 0) {
        setBlockedIssues(issues);
        return;
      }

      if (navigator.userActivation?.isActive === false) {
        setValidatedPrint({ queue, workspace: activeWorkspace, studio: studioType });
        return;
      }
      openPrintDialog();
    } finally {
      setIsValidatingPrint(false);
    }
  };

  if (allowedStudios.length === 0 || !hasAccess) {
    return (
      <div className={styles.studioShell}>
        <header className={styles.topBar}>
          <div className={styles.topBarLeft}>
            <button type="button" className={styles.secondaryBtn} onClick={onBackHome}>
              ← Back to Home
            </button>
            <h1 className={styles.title}>Print Studio</h1>
          </div>
        </header>
        <div style={{ maxWidth: '520px', margin: '3rem auto', padding: '1.5rem', background: 'var(--nb-surface)', borderRadius: '1rem', border: 'var(--nb-border)' }}>
          <h2 style={{ marginTop: 0, color: 'var(--nb-ink)' }}>Print Studio Unavailable</h2>
          <p style={{ color: 'var(--nb-muted)', lineHeight: 1.55 }}>
            In band workspaces, Print Studio is available only to instrumentalists with Chords edit access (Chord Print Studio) or singers with Lyrics edit access (Lyrics Print Studio).
            You can always print your own charts and lyric sheets from your Personal Workspace.
          </p>
          <button type="button" className={styles.primaryBtn} onClick={onBackHome}>
            Return to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={styles.studioShell}>
        {/* Top Bar */}
        <header className={styles.topBar}>
          <div className={styles.topBarLeft}>
            <button type="button" className={styles.secondaryBtn} onClick={onBackHome}>
              ← Home
            </button>
            <h1 className={styles.title}>
              {studioType === 'lyrics' ? 'Lyrics Print Studio' : 'Chord Print Studio'}
            </h1>
            <span className={styles.workspaceTag}>{activeWorkspace.name}</span>
          </div>

          <div className={styles.topBarActions}>
            {allowedStudios.length > 1 && (
              <div className={styles.studioSwitch} role="group" aria-label="Print Studio type">
                <button
                  type="button"
                  onClick={() => setStudioType('chords')}
                  aria-pressed={studioType === 'chords'}
                  className={`${styles.switchBtn} ${studioType === 'chords' ? styles.switchBtnActive : ''}`}
                >
                  Chords
                </button>
                <button
                  type="button"
                  onClick={() => setStudioType('lyrics')}
                  aria-pressed={studioType === 'lyrics'}
                  className={`${styles.switchBtn} ${studioType === 'lyrics' ? styles.switchBtnActive : ''}`}
                >
                  Lyrics
                </button>
              </div>
            )}

            <button
              type="button"
              className={styles.primaryBtn}
              disabled={queue.length === 0 || isValidatingPrint}
              onClick={() => void handlePrintOrPdf()}
            >
              {isValidatingPrint
                ? 'Checking…'
                : readyToPrint ? 'Open print dialog'
                : `Print / PDF (${queue.length} · ${estimatedPages}p)`}
            </button>
          </div>
        </header>

        {blockedIssues.length > 0 && (
          <div className={styles.errorBanner} role="alert">
            <div style={{ fontWeight: 700, marginBottom: '0.35rem' }}>
              Print output blocked:
            </div>
            <ul style={{ margin: '0 0 0.5rem', paddingLeft: '1.1rem' }}>
              {blockedIssues.map((iss, i) => (
                <li key={i}>
                  <strong>{iss.title}:</strong> {iss.reason}
                </li>
              ))}
            </ul>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={styles.miniBtn}
                onClick={() => {
                  const badIds = new Set(blockedIssues.map((b) => b.queueId));
                  setQueue((prev) => prev.filter((item) => !badIds.has(item.queueId)));
                  setBlockedIssues([]);
                }}
              >
                Remove unavailable
              </button>
              <button
                type="button"
                className={styles.miniBtn}
                onClick={() => setBlockedIssues([])}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Mobile Step Bar */}
        <nav className={styles.mobileStepper} aria-label="Print Studio steps">
          {(
            [
              { id: 'select', label: `1. Select (${selectedSongIds.size})` },
              { id: 'queue', label: `2. Queue (${queue.length})` },
              { id: 'options', label: '3. Options' },
              { id: 'preview', label: '4. Preview' },
            ] as { id: MobileStep; label: string }[]
          ).map((step) => (
            <button
              key={step.id}
              type="button"
              onClick={() => setMobileStep(step.id)}
              className={`${styles.stepChip} ${mobileStep === step.id ? styles.stepChipActive : ''}`}
            >
              {step.label}
            </button>
          ))}
        </nav>

        {/* 3-Pane Desktop / 2-Pane Tablet / Step-Based Mobile Workspace */}
        <div className={styles.mainGrid}>
          {/* Pane 1: Search & Song Selection */}
          <section
            className={`${styles.pane} ${mobileStep !== 'select' ? styles.hideOnMobile : ''} ${tabletShowPreview ? `${styles.hideOnTablet} ${styles.hideOnExpanded}` : ''}`}
            aria-label="Select songs for printing"
          >
            <div className={styles.paneHeader}>
              <h2 className={styles.paneTitle}>Select Songs ({filteredSongs.length})</h2>
              {selectedSongIds.size > 0 && (
                <button type="button" className={styles.primaryBtn} style={{ minHeight: '34px', padding: '0.3rem 0.7rem', fontSize: '0.8rem' }} onClick={handleAddSelectedToQueue}>
                  Add Selected ({selectedSongIds.size})
                </button>
              )}
            </div>

            <div className={styles.paneBody}>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, folder, or key…"
                aria-label="Search songs by title, folder, or key"
                className={styles.searchInput}
              />

              <div className={styles.filterTabs}>
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'folders', label: 'Folders' },
                    { id: 'favorites', label: 'Favorites' },
                    { id: 'recent', label: 'Recent' },
                    { id: 'setlists', label: 'Setlists' },
                  ] as { id: BrowseTab; label: string }[]
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setBrowseTab(t.id)}
                    className={`${styles.filterTab} ${browseTab === t.id ? styles.filterTabActive : ''}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {browseTab === 'folders' && (
                <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                  <select
                    value={selectedFolderId}
                    onChange={(e) => setSelectedFolderId(e.target.value)}
                    aria-label="Filter by folder"
                    className={styles.selectInput}
                  >
                    <option value="all">All Folders</option>
                    <option value="__root__">Library Root</option>
                    {eligibleFolders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  {selectedFolderId !== 'all' && (
                    <button
                      type="button"
                      className={styles.miniBtn}
                      onClick={() => handleAddAllFromFolder(selectedFolderId)}
                    >
                      + Folder
                    </button>
                  )}
                </div>
              )}

              {browseTab === 'setlists' ? (
                eligibleSetlists.length === 0 ? (
                  <p style={{ color: 'var(--nb-muted)', fontSize: '0.84rem' }}>No {studioType} setlists available.</p>
                ) : (
                  eligibleSetlists.map((stl) => (
                    <div key={stl.id} className={styles.queueCard}>
                      <div className={styles.queueCardTop}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{capitalizeName(stl.name)}</div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--nb-muted)' }}>
                            {(stl.songs || []).length} {(stl.songs || []).length === 1 ? 'song' : 'songs'}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={() => handleImportSetlist(stl)}
                        >
                          Import Setlist
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : (
                <>
                  <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <button type="button" className={styles.miniBtn} onClick={handleSelectAllFiltered}>
                      Select all eligible results
                    </button>
                    {selectedSongIds.size > 0 && (
                      <button type="button" className={styles.miniBtn} onClick={handleClearSelection}>
                        Clear selection ({selectedSongIds.size})
                      </button>
                    )}
                  </div>

                  {filteredSongs.length === 0 ? (
                    <p style={{ color: 'var(--nb-muted)', fontSize: '0.84rem' }}>No matching {studioType} items found.</p>
                  ) : (
                    filteredSongs.map((song) => {
                      const checked = selectedSongIds.has(song.id);
                      const folderName = song.folder_id
                        ? folderMap.get(song.folder_id)?.name || 'Folder'
                        : 'Library Root';
                      const keyLabel = song.key || song.content?.key;
                      return (
                        <label
                          key={song.id}
                          className={`${styles.songRow} ${checked ? styles.songRowSelected : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectSong(song.id)}
                            style={{ width: '18px', height: '18px', accentColor: '#d4af37' }}
                          />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontWeight: 650, fontSize: '0.88rem', color: 'var(--nb-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {capitalizeName(song.title)}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--nb-muted)' }}>
                              {folderName}{keyLabel ? ` · Key ${keyLabel}` : ''}
                            </div>
                          </div>
                        </label>
                      );
                    })
                  )}
                </>
              )}
            </div>
          </section>

          {/* Pane 2: Queue & Print Options */}
          <section
            className={`${styles.pane} ${mobileStep !== 'queue' && mobileStep !== 'options' ? styles.hideOnMobile : ''} ${tabletShowPreview ? `${styles.hideOnTablet} ${styles.hideOnExpanded}` : ''}`}
            aria-label="Print queue and options"
          >
            <div className={styles.paneHeader}>
              <h2 className={styles.paneTitle}>
                Print Queue ({queue.length}) · ~{estimatedPages}p
              </h2>
              {queue.length > 0 && !confirmClearQueue && (
                <button
                  type="button"
                  className={styles.dangerBtn}
                  style={{ minHeight: '32px', padding: '0.25rem 0.6rem', fontSize: '0.76rem' }}
                  onClick={() => setConfirmClearQueue(true)}
                >
                  Clear Queue
                </button>
              )}
            </div>

            <div className={styles.paneBody} ref={queuePane}>
              {confirmClearQueue && (
                <div className={styles.warningBanner}>
                  <div style={{ marginBottom: '0.5rem' }}>Clear all {queue.length} songs from the print queue? Original Library charts are untouched.</div>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button
                      type="button"
                      className={styles.dangerBtn}
                      onClick={() => {
                        setQueue([]);
                        setConfirmClearQueue(false);
                        setBlockedIssues([]);
                      }}
                    >
                      Confirm Clear
                    </button>
                    <button
                      type="button"
                      className={styles.miniBtn}
                      onClick={() => setConfirmClearQueue(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}


              {/* Print Options (shown on desktop/tablet always, and on mobile Options step) */}
              <div className={mobileStep === 'queue' ? styles.hideOnMobile : ''}>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--nb-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.4rem' }}>
                  Page &amp; Print Settings
                </div>
                <div className={styles.optionsBox}>
                  <label style={{ fontSize: '0.78rem', color: 'var(--nb-muted)' }}>
                    Paper Size
                    <select
                      value={options.paperSize}
                      onChange={(e) => setOptions((o) => ({ ...o, paperSize: e.target.value as PaperSize }))}
                      className={styles.selectInput}
                    >
                      <option value="A4">A4</option>
                      <option value="A5">A5</option>
                      <option value="Letter">US Letter</option>
                      <option value="Legal">Legal</option>
                    </select>
                  </label>

                  <label style={{ fontSize: '0.78rem', color: 'var(--nb-muted)' }}>
                    Orientation
                    <select
                      value={options.orientation}
                      onChange={(e) => setOptions((o) => ({ ...o, orientation: e.target.value as PageOrientation }))}
                      className={styles.selectInput}
                    >
                      <option value="portrait">Portrait</option>
                      <option value="landscape">Landscape</option>
                    </select>
                  </label>

                  <label style={{ fontSize: '0.78rem', color: 'var(--nb-muted)' }}>
                    Margins
                    <select
                      value={options.margins}
                      onChange={(e) => setOptions((o) => ({ ...o, margins: e.target.value as PrintMarginPreset }))}
                      className={styles.selectInput}
                    >
                      <option value="compact">Compact</option>
                      <option value="standard">Standard</option>
                      <option value="wide">Wide</option>
                    </select>
                  </label>

                  <label style={{ fontSize: '0.78rem', color: 'var(--nb-muted)' }}>
                    Scale
                    <select
                      value={options.scalePercent}
                      onChange={(e) => setOptions((o) => ({ ...o, scalePercent: Number(e.target.value) }))}
                      className={styles.selectInput}
                    >
                      <option value={85}>85%</option>
                      <option value={95}>95%</option>
                      <option value={100}>100%</option>
                      <option value={110}>110%</option>
                      <option value={115}>115%</option>
                    </select>
                  </label>

                  <label style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', color: 'var(--nb-muted)', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={options.showPageNumbers}
                      onChange={(e) => setOptions((o) => ({ ...o, showPageNumbers: e.target.checked }))}
                      style={{ accentColor: '#d4af37' }}
                    />
                    Show song page footer
                  </label>
                </div>

                {studioType === 'chords' && queue.length > 0 && (
                  <div className={styles.queueCard} style={{ marginTop: '0.6rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.8rem', fontWeight: 650 }}>Batch Transpose (Print Only)</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <select
                          value={batchTransposeInput}
                          onChange={(e) => setBatchTransposeInput(Number(e.target.value))}
                          aria-label="Batch transpose semitones"
                          className={styles.selectInput}
                          style={{ width: '90px', minHeight: '32px' }}
                        >
                          {[-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].map((st) => (
                            <option key={st} value={st}>
                              {st > 0 ? `+${st}` : st}
                            </option>
                          ))}
                        </select>
                        <button type="button" className={styles.miniBtn} onClick={handleApplyBatchTranspose}>
                          Apply all
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Queue Items */}
              <div className={mobileStep === 'options' ? styles.hideOnMobile : ''} style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                {queue.length === 0 ? (
                  <p style={{ color: 'var(--nb-muted)', fontSize: '0.84rem' }}>
                    Your print queue is empty. Select songs or import a setlist to begin.
                  </p>
                ) : (
                  queue.map((item, idx) => {
                    const song = eligibleSongMap.get(item.songId);
                    const isDup = (songCountsInQueue.get(item.songId) || 0) > 1;
                    const chartSections =
                      studioType === 'chords' && song
                        ? normalizeChartData(song.title, song.content, song.key || 'C').sections
                        : [];
                    const sectionsExpanded = expandedSectionsForQueueId === item.queueId;

                    return (
                      <div
                        key={item.queueId}
                        data-print-queue-id={item.queueId}
                        className={`${styles.queueCard} ${draggedQueueId === item.queueId ? styles.queueDragging : ''} ${dropQueueId === item.queueId && draggedQueueId !== item.queueId ? styles.queueDropTarget : ''}`}
                      >
                        <div className={styles.queueCardTop}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--nb-ink)' }}>
                              {idx + 1}. {capitalizeName(item.title)}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--nb-muted)' }}>
                              {item.sourceFolderName}
                              {item.key ? ` · Key ${item.key}` : ''}
                              {item.transposeSteps !== 0 ? ` (${item.transposeSteps > 0 ? `+${item.transposeSteps}` : item.transposeSteps})` : ''}
                              {!song ? ' · ⚠️ Missing' : ''}
                            </div>
                            {isDup && (
                              <div style={{ fontSize: '0.72rem', color: 'var(--nb-accent-text)', marginTop: '0.15rem' }}>
                                Duplicate entry in queue (independent overrides)
                              </div>
                            )}
                          </div>

                          <div className={styles.queueActions}>
                            <button
                              type="button"
                              className={`${styles.miniBtn} ${styles.queueDragHandle}`}
                              disabled={queue.length < 2}
                              aria-label={`Reorder ${item.title}, position ${idx + 1} of ${queue.length}`}
                              aria-keyshortcuts="ArrowUp ArrowDown"
                              title="Drag to reorder, or use the Up and Down arrow keys"
                              onPointerDown={(event) => startQueueDrag(event, item.queueId)}
                              onPointerMove={(event) => {
                                const drag = queueDrag.current;
                                if (drag?.pointerId === event.pointerId) {
                                  drag.x = event.clientX;
                                  drag.y = event.clientY;
                                }
                              }}
                              onPointerUp={(event) => endQueueDrag(event, true)}
                              onPointerCancel={(event) => endQueueDrag(event, false)}
                              onLostPointerCapture={(event) => endQueueDrag(event, false)}
                              onKeyDown={(event) => {
                                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                                  event.preventDefault();
                                  moveQueueItem(item.queueId, event.key === 'ArrowUp' ? -1 : 1);
                                }
                              }}
                            >
                              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                                {[4, 8, 12].map((y) => <React.Fragment key={y}><circle cx="6" cy={y} r="1.2" /><circle cx="10" cy={y} r="1.2" /></React.Fragment>)}
                              </svg>
                            </button>
                            <button
                              type="button"
                              className={styles.miniBtn}
                              title="Duplicate entry"
                              onClick={() => duplicateQueueItem(idx)}
                            >
                              Copy
                            </button>
                            <button
                              type="button"
                              className={styles.miniBtn}
                              aria-label={`Remove ${item.title}`}
                              onClick={() => removeQueueItem(item.queueId)}
                            >
                              ✕
                            </button>
                          </div>
                        </div>

                        {studioType === 'chords' && song && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap', paddingTop: '0.25rem', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                            <span style={{ fontSize: '0.74rem', color: 'var(--nb-muted)' }}>Transpose:</span>
                            <button
                              type="button"
                              className={styles.miniBtn}
                              onClick={() => updateQueueItem(item.queueId, { transposeSteps: Math.max(-6, item.transposeSteps - 1) })}
                            >
                              −
                            </button>
                            <span style={{ fontSize: '0.78rem', fontWeight: 700, minWidth: '24px', textAlign: 'center' }}>
                              {item.transposeSteps > 0 ? `+${item.transposeSteps}` : item.transposeSteps}
                            </span>
                            <button
                              type="button"
                              className={styles.miniBtn}
                              onClick={() => updateQueueItem(item.queueId, { transposeSteps: Math.min(6, item.transposeSteps + 1) })}
                            >
                              +
                            </button>
                            {chartSections.length > 1 && (
                              <button
                                type="button"
                                className={styles.miniBtn}
                                onClick={() => setExpandedSectionsForQueueId(sectionsExpanded ? null : item.queueId)}
                              >
                                Sections ({item.selectedSectionIds ? item.selectedSectionIds.length : 'All'})
                              </button>
                            )}
                          </div>
                        )}

                        {sectionsExpanded && chartSections.length > 0 && (
                          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', paddingTop: '0.35rem' }}>
                            {chartSections.map((sec) => {
                              const included = !item.selectedSectionIds || item.selectedSectionIds.includes(sec.id);
                              return (
                                <label key={sec.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.75rem', color: 'var(--nb-muted)' }}>
                                  <input
                                    type="checkbox"
                                    checked={included}
                                    onChange={() => {
                                      const current = item.selectedSectionIds ?? chartSections.map((s) => s.id);
                                      const next = included
                                        ? current.filter((id) => id !== sec.id)
                                        : [...current, sec.id];
                                      updateQueueItem(item.queueId, {
                                        selectedSectionIds: next.length === chartSections.length ? null : next,
                                      });
                                    }}
                                  />
                                  {sec.name}
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>

          {/* Pane 3: Live Clean Print Preview */}
          <section
            className={`${styles.previewPane} ${mobileStep !== 'preview' ? styles.hideOnMobile : ''} ${tabletShowPreview ? `${styles.fullOnTablet} ${styles.fullExpandedPreview}` : ''}`}
            aria-label="Clean Print Preview"
          >
            <div className={styles.paneHeader}>
              <h2 className={styles.paneTitle}>
                Clean Print Preview · {options.paperSize} {options.orientation} ({queue.length} {queue.length === 1 ? 'song' : 'songs'} · ~{estimatedPages}p)
              </h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  style={{ minHeight: '34px', padding: '0.3rem 0.65rem', fontSize: '0.78rem' }}
                  disabled={queue.length === 0}
                  onClick={() => {
                    setPreviewSongIndex(0);
                    setFullScreenPreview(true);
                  }}
                >
                  ⛶ Full Screen
                </button>
                <button
                  type="button"
                  className={`${styles.secondaryBtn} ${styles.tabletOnlyBtn}`}
                  onClick={() => setTabletShowPreview((p) => !p)}
                >
                  {tabletShowPreview ? 'Exit Full Preview' : 'Expand Preview'}
                </button>
              </div>
            </div>

            <div className={styles.paneBody}>
              {queue.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--nb-muted)' }}>
                  Add songs to the print queue to preview Clean Print pages (white paper, black musical text only).
                </div>
              ) : (
                <CleanPrintDocument
                  studioType={studioType}
                  queue={queue}
                  songMap={eligibleSongMap}
                  options={options}
                />
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Full-Screen Single-Song Preview with Prev/Next Song Arrows */}
      {fullScreenPreview && queue.length > 0 && queue[safePreviewIndex] && (
        <div
          className={styles.fullScreenPreviewOverlay}
          role="dialog"
          aria-modal="true"
          aria-label="Full Screen Print Preview"
        >
          <header className={styles.fullScreenTopBar}>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ minHeight: '36px', padding: '0.35rem 0.7rem', fontSize: '0.82rem' }}
              onClick={() => setFullScreenPreview(false)}
            >
              ✕ Exit
            </button>
            <div style={{ fontWeight: 750, fontSize: '0.95rem', color: 'var(--nb-ink)', textAlign: 'center', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {capitalizeName(queue[safePreviewIndex].title)}
            </div>
            <button
              type="button"
              className={styles.primaryBtn}
              style={{ minHeight: '36px', padding: '0.35rem 0.75rem', fontSize: '0.8rem' }}
              disabled={isValidatingPrint}
              onClick={() => void handlePrintOrPdf()}
            >
              {isValidatingPrint ? 'Checking…' : 'Print / PDF'}
            </button>
          </header>

          <div className={styles.fullScreenBody}>
            <CleanPrintDocument
              studioType={studioType}
              queue={[queue[safePreviewIndex]]}
              songMap={eligibleSongMap}
              options={options}
            />
          </div>

          <footer className={styles.fullScreenBottomBar}>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ minHeight: '40px', padding: '0.4rem 0.9rem' }}
              disabled={safePreviewIndex <= 0}
              aria-label="Previous song"
              onClick={() => setPreviewSongIndex((i) => Math.max(0, i - 1))}
            >
              ← Prev
            </button>
            <span className={styles.fullScreenPosPill}>
              {safePreviewIndex + 1} / {queue.length}
            </span>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ minHeight: '40px', padding: '0.4rem 0.9rem' }}
              disabled={safePreviewIndex >= queue.length - 1}
              aria-label="Next song"
              onClick={() => setPreviewSongIndex((i) => Math.min(queue.length - 1, i + 1))}
            >
              Next →
            </button>
          </footer>
        </div>
      )}

      {/* Combined Print Portal (mounted in document.body for physical printing / Save as PDF) */}
      {isPrintPortalActive &&
        typeof document !== 'undefined' &&
        createPortal(
          <CleanPrintDocument
            studioType={studioType}
            queue={queue}
            songMap={eligibleSongMap}
            options={options}
            isPrintPortal
          />,
          document.body
        )}
    </>
  );
}
