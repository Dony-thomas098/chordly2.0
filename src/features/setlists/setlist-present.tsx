'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import styles from './setlist.module.css';
import libStyles from '../library/library.module.css';
import chordStyles from '../library/chord-editor/chord-editor.module.css';
import { GoldFiligreeCorner, ParchmentSheet } from '../library/chord-editor/parchment-sheet';
import { ChartDisplayProvider, isFlatKey, resolveInstrumentDefault, useChartDisplay } from '../library/chord-editor/chart-display-context';
import { ChordEditor } from '../library/chord-editor/chord-editor';
import { normalizeChartData, type BarSeparator, type ChordChartData } from '../library/chord-editor/chord-types';
import type { LibrarySong, LibrarySetlist, LibraryFolder } from '../library/library-view';
import type { Workspace } from '../shared/types';
import { getOfflineSetlistSnapshot } from '../library/offline-chart';
import { transposeBars, transposeLine, transposeText, getSemitoneDistance } from '../library/transpose';
import { usePinchZoom } from '../shared/use-pinch-zoom';
import { useAirGestures } from '../shared/use-air-gestures';
import { AirGesturesHud } from '../shared/air-gestures-hud';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

export interface PresentSongEntry {
  position: number; // 1-based position in setlist
  songId: string;
  song: LibrarySong | null;
  title: string;
  folderLabel: string;
  isAvailable: boolean;
  keyOverride?: string;
  bpmOverride?: string;
}

export interface SetlistPresentProps {
  setlist: LibrarySetlist;
  songs: LibrarySong[];
  folders?: LibraryFolder[];
  activeWorkspace?: Workspace;
  initialSongIndex?: number;
  mode: 'chords' | 'lyrics';
  api?: Api;
  onExit: () => void;
  onSongChange?: (index: number) => void;
}

function transposeChartData(
  chart: ChordChartData,
  steps: number,
  targetKey: string
): ChordChartData {
  if (!steps) return { ...chart, key: targetKey || chart.key };
  return {
    ...chart,
    key: targetKey || chart.key,
    sections: chart.sections.map((section) => ({
      ...section,
      lines: section.lines.map((line) => ({
        ...line,
        bars: line.bars.map((bar) => ({
          ...bar,
          chord: transposeBars(bar.chord, steps),
          events: bar.events?.map((ev: any) => ({
            ...ev,
            chord: transposeBars(ev.chord, steps),
          })),
        })),
        lyricText: line.lyricText ? transposeLine(line.lyricText, steps) : line.lyricText,
      })),
    })),
  };
}

export function SetlistPresent({
  setlist,
  songs,
  folders = [],
  activeWorkspace,
  initialSongIndex = 0,
  mode,
  api,
  onExit,
  onSongChange,
}: SetlistPresentProps) {
  const parentDisplay = useChartDisplay();
  // Ordered entries representing every saved slot without title deduplication
  const orderedEntries = useMemo<PresentSongEntry[]>(() => {
    if (!setlist.songs || setlist.songs.length === 0) return [];

    // Optional offline fallback snapshot if songs aren't in memory
    const offlineSnapshot = activeWorkspace?.id
      ? getOfflineSetlistSnapshot(activeWorkspace.id, mode, setlist.id)
      : null;

    const folderMap = new Map<string, string>();
    for (const f of folders) {
      folderMap.set(f.id, f.name);
    }

    const entries: PresentSongEntry[] = [];
    let pos = 1;

    for (const songId of setlist.songs) {
      if (!songId) continue;

      // Find candidate from active library
      let candidate = songs.find((s) => s.id === songId && !s.trashed_at) || null;

      // Check offline snapshot if candidate not found in live memory
      if (!candidate && offlineSnapshot) {
        const offlineEntry = offlineSnapshot.entries.find((e) => e.songId === songId);
        if (offlineEntry?.song) {
          candidate = offlineEntry.song;
        }
      }

      // If this song does not exist in the library or offline cache,
      // it is a deleted or orphaned reference - do not include it in the presentation queue
      if (!candidate) {
        continue;
      }

      // Ensure mode isolation (chords vs lyrics)
      const isLyrics =
        candidate.mode === 'lyrics' ||
        (Boolean(candidate.lyrics) &&
          (!candidate.content?.sections || (candidate.content?.sections as any[]).length === 0) &&
          !candidate.key);

      if (mode === 'lyrics') {
        if (!isLyrics && candidate.mode !== 'lyrics') continue;
      } else {
        if (isLyrics && candidate.mode !== 'chords') continue;
      }

      const overrides = setlist.songOverrides?.[songId];
      const folderLabel = candidate.folder_id
        ? folderMap.get(candidate.folder_id) || 'Folder'
        : 'Library Root';

      entries.push({
        position: pos++,
        songId,
        song: candidate,
        title: candidate.title,
        folderLabel,
        isAvailable: true,
        keyOverride: overrides?.key,
        bpmOverride: overrides?.bpm,
      });
    }

    return entries;
  }, [setlist.songs, setlist.id, setlist.songOverrides, songs, folders, activeWorkspace?.id, mode]);

  // Restore saved position if valid, clamped to entry bounds
  const [currentIndex, setCurrentIndex] = useState(() => {
    if (orderedEntries.length === 0) return 0;
    if (initialSongIndex >= 0 && initialSongIndex < orderedEntries.length) {
      return initialSongIndex;
    }
    if (typeof window !== 'undefined' && activeWorkspace?.id) {
      try {
        const savedPos = localStorage.getItem(`chordly_present_pos_${activeWorkspace.id}_${mode}_${setlist.id}`);
        if (savedPos !== null) {
          const parsed = parseInt(savedPos, 10);
          if (!isNaN(parsed) && parsed >= 0 && parsed < orderedEntries.length) {
            return parsed;
          }
        }
      } catch {}
    }
    return 0;
  });

  // Clamp index if orderedEntries change
  useEffect(() => {
    if (orderedEntries.length === 0) {
      setCurrentIndex(0);
    } else if (currentIndex >= orderedEntries.length) {
      setCurrentIndex(orderedEntries.length - 1);
    }
  }, [orderedEntries.length, currentIndex]);

  // Persist current position
  useEffect(() => {
    if (activeWorkspace?.id && orderedEntries.length > 0) {
      try {
        localStorage.setItem(
          `chordly_present_pos_${activeWorkspace.id}_${mode}_${setlist.id}`,
          currentIndex.toString()
        );
      } catch {}
    }
  }, [currentIndex, activeWorkspace?.id, mode, setlist.id, orderedEntries.length]);

  // UI state
  const [screenLocked, setScreenLocked] = useState(false);
  const [showLockToast, setShowLockToast] = useState(false);
  const zoomStorageKey = `chordly_present_zoom_${activeWorkspace?.id || 'default'}_${mode}_${setlist.id}`;
  const [zoomBySong, setZoomBySong] = useState<Record<string, number>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem(zoomStorageKey);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(zoomStorageKey);
      const parsed = raw ? JSON.parse(raw) : null;
      setZoomBySong(parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {});
    } catch {
      setZoomBySong({});
    }
  }, [zoomStorageKey]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(zoomStorageKey, JSON.stringify(zoomBySong));
    } catch {}
  }, [zoomStorageKey, zoomBySong]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [brightness, setBrightness] = useState(100); // 40 - 100
  const [showMenu, setShowMenu] = useState(false);
  const [manualShifts, setManualShifts] = useState<Record<string, number>>({});
  const [editingChart, setEditingChart] = useState(false);
  const [repeatMode, setRepeatMode] = useState(false);
  const [isRefreshingChart, setIsRefreshingChart] = useState(false);
  const [pendingSaveChart, setPendingSaveChart] = useState<ChordChartData | null>(null);
  const [saveChoice, setSaveChoice] = useState<'overwrite' | 'existing_folder' | 'new_folder' | 'copy'>('overwrite');
  const [saveTargetFolderId, setSaveTargetFolderId] = useState<string>('');
  const [saveNewFolderName, setSaveNewFolderName] = useState('');
  const [saveCopyTitle, setSaveCopyTitle] = useState('');
  const [isConfirmingSave, setIsConfirmingSave] = useState(false);
  const [presentToast, setPresentToast] = useState<string | null>(null);
  const showPresentToast = useCallback((msg: string) => {
    setPresentToast(msg);
    window.setTimeout(() => {
      setPresentToast((cur) => (cur === msg ? null : cur));
    }, 2800);
  }, []);

  // Dynamic detail fetching map
  const [fetchedDetailsMap, setFetchedDetailsMap] = useState<Record<string, LibrarySong>>({});
  const [isDetailLoading, setIsDetailLoading] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const drawerToggleBtnRef = useRef<HTMLButtonElement>(null);
  const wakeLockRef = useRef<any>(null);

  // Close 3-dot menu on outside click or tap
  useEffect(() => {
    if (!showMenu) return;
    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, [showMenu]);

  // Active entry resolution
  const activeEntry = orderedEntries[currentIndex] || null;
  const activeSong = useMemo(() => {
    if (!activeEntry?.song) return null;
    return fetchedDetailsMap[activeEntry.songId] || activeEntry.song;
  }, [activeEntry, fetchedDetailsMap]);

  // Screen Wake Lock
  const requestWakeLock = useCallback(async () => {
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        const wl = await (navigator as any).wakeLock?.request('screen');
        wakeLockRef.current = wl;
      } catch {
        // Denied or unsupported platform gracefully handled
      }
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }, []);

  useEffect(() => {
    requestWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      releaseWakeLock();
    };
  }, [requestWakeLock, releaseWakeLock]);

  const touchSwipeRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const handleExit = useCallback(() => {
    releaseWakeLock();
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    onExit();
  }, [onExit, releaseWakeLock]);

  // Fetch full details if content is missing
  useEffect(() => {
    if (!activeSong || !api || !activeWorkspace || !activeWorkspace.id) return;
    if (activeWorkspace.id.startsWith('ws-demo') || activeSong.id.startsWith('demo-')) return;

    const isLyrics =
      mode === 'lyrics' ||
      activeSong.mode === 'lyrics' ||
      (Boolean(activeSong.lyrics) && (!activeSong.content?.sections || (activeSong.content?.sections as any[]).length === 0));

    const hasFullContent = isLyrics
      ? Boolean(activeSong.lyrics || activeSong.content?.rawText || activeSong.content?.text)
      : Boolean((activeSong.content?.sections && (activeSong.content.sections as any[]).length > 0) || activeSong.content?.text || activeSong.content?.rawText);

    if (hasFullContent) return;

    let cancelled = false;
    setIsDetailLoading(true);

    const endpoint = isLyrics
      ? `/workspaces/${activeWorkspace.id}/lyrics/${activeSong.id}`
      : `/workspaces/${activeWorkspace.id}/charts/${activeSong.id}`;

    api<any>(endpoint)
      .then((detail) => {
        if (cancelled || !detail) return;
        setFetchedDetailsMap((prev) => ({
          ...prev,
          [activeSong.id]: {
            ...activeSong,
            ...detail,
            content: detail.content || activeSong.content,
            lyrics: detail.lyrics || activeSong.lyrics,
          },
        }));
      })
      .catch((err) => {
        console.warn('Could not fetch song detail for Present view:', err);
      })
      .finally(() => {
        if (!cancelled) setIsDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSong?.id, api, activeWorkspace?.id, mode]);

  // Flash lock toast
  useEffect(() => {
    if (screenLocked) {
      setShowLockToast(true);
      const timer = setTimeout(() => {
        setShowLockToast(false);
      }, 1200);
      return () => clearTimeout(timer);
    } else {
      setShowLockToast(false);
    }
  }, [screenLocked]);

  // Song transition helper
  const goToSong = useCallback(
    (index: number) => {
      if (screenLocked) return;
      if (index >= 0 && index < orderedEntries.length) {
        setCurrentIndex(index);
        onSongChange?.(index);
      }
    },
    [orderedEntries.length, onSongChange, screenLocked]
  );

  const goToNextSong = useCallback(() => {
    if (currentIndex < orderedEntries.length - 1) {
      goToSong(currentIndex + 1);
    }
  }, [currentIndex, orderedEntries.length, goToSong]);

  const goToPrevSong = useCallback(() => {
    if (currentIndex > 0) {
      goToSong(currentIndex - 1);
    }
  }, [currentIndex, goToSong]);

  // Lyric / Chord sheet type detection
  const isLyricsSong = Boolean(
    activeSong &&
      (mode === 'lyrics' ||
        (activeSong.mode === 'lyrics' && (!activeSong.content?.sections || (activeSong.content?.sections as any[]).length === 0) && !activeSong.key) ||
        (Boolean(activeSong.lyrics) && (!activeSong.content?.sections || (activeSong.content?.sections as any[]).length === 0) && !activeSong.key))
  );

  // Manual transposition offset for active song
  const currentManualShift = activeEntry ? (manualShifts[activeEntry.songId] || 0) : 0;

  const handleTranspose = useCallback((delta: number) => {
    if (!activeEntry || screenLocked) return;
    setManualShifts((prev) => {
      const current = prev[activeEntry.songId] || 0;
      return {
        ...prev,
        [activeEntry.songId]: current + delta,
      };
    });
  }, [activeEntry, screenLocked]);

  const handleResetTranspose = useCallback(() => {
    if (!activeEntry || screenLocked) return;
    setManualShifts((prev) => ({
      ...prev,
      [activeEntry.songId]: 0,
    }));
  }, [activeEntry, screenLocked]);

  // Normalize chord chart once so displayed and repeat-edited charts share identical IDs
  const baseChordChart = useMemo<ChordChartData | null>(() => {
    if (!activeSong || isLyricsSong) return null;

    const hasStructuredSections =
      activeSong.content?.sections &&
      Array.isArray(activeSong.content.sections) &&
      activeSong.content.sections.length > 0;
    const hasRawText = Boolean(activeSong.content?.text || activeSong.content?.rawText);

    // Reject incomplete chart data before normalization where it would produce placeholder default G/120 chart
    if (!hasStructuredSections && !hasRawText) {
      return null;
    }

    const baseKey = activeSong.key || activeSong.content?.key || 'G';
    const baseBpm = activeEntry?.bpmOverride || activeSong.bpm || activeSong.content?.bpm || '120';
    const baseTimeSig = (activeSong.content as any)?.timeSignature || '4/4';

    return normalizeChartData(
      activeSong.title,
      activeSong.content,
      baseKey,
      baseBpm,
      baseTimeSig
    );
  }, [activeSong, isLyricsSong, activeEntry?.bpmOverride]);

  const chordChart = useMemo<ChordChartData | null>(() => {
    if (!baseChordChart) return null;
    let normalized = baseChordChart;

    // Apply key override transposition if specified and different
    if (activeEntry?.keyOverride && activeEntry.keyOverride !== normalized.key) {
      const semitoneShift = getSemitoneDistance(normalized.key, activeEntry.keyOverride);
      normalized = transposeChartData(normalized, semitoneShift, activeEntry.keyOverride);
    }

    // Apply manual live transpose from 3-dot options menu
    if (currentManualShift !== 0) {
      const targetKey = transposeBars(normalized.key, currentManualShift);
      normalized = transposeChartData(normalized, currentManualShift, targetKey);
    }

    return normalized;
  }, [baseChordChart, activeEntry?.keyOverride, currentManualShift]);

  // Displayed key badge
  const baseKey = activeEntry?.keyOverride || activeSong?.key || chordChart?.key || '';
  const displayedKey = useMemo(() => {
    if (!baseKey) return null;
    return currentManualShift !== 0 ? transposeBars(baseKey, currentManualShift) : baseKey;
  }, [baseKey, currentManualShift]);

  // Lyrics (never transposed)
  const rawLyrics = activeSong?.lyrics || activeSong?.content?.rawText || activeSong?.content?.text || '';
  const displayedLyrics = useMemo(() => {
    if (!rawLyrics) return 'No lyrics available for this sheet.';
    return rawLyrics;
  }, [rawLyrics]);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editingChart) return;
      // If typing in an input or textarea, skip presentation shortcuts
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }

      if (screenLocked) {
        if (e.key === 'l' || e.key === 'L') {
          e.preventDefault();
          setScreenLocked(false);
        }
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        goToNextSong();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goToPrevSong();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (showMenu) {
          setShowMenu(false);
        } else if (drawerOpen) {
          setDrawerOpen(false);
          drawerToggleBtnRef.current?.focus();
        } else {
          handleExit();
        }
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setScreenLocked(true);
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        setDrawerOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [goToNextSong, goToPrevSong, handleExit, screenLocked, drawerOpen, showMenu, editingChart]);

  const activeZoomKey = `${isLyricsSong ? 'lyrics' : 'chords'}:${activeSong?.id || `idx-${currentIndex}`}`;
  const zoomLevel = zoomBySong[activeZoomKey] ?? 100;
  const setZoomLevel = (updater: number | ((prev: number) => number)) => {
    setZoomBySong((prev) => {
      const current = prev[activeZoomKey] ?? 100;
      const next = typeof updater === 'function' ? updater(current) : updater;
      if (next === 100) {
        const rest = { ...prev };
        delete rest[activeZoomKey];
        return rest;
      }
      return { ...prev, [activeZoomKey]: next };
    });
  };

  // Zoom handlers
  const handleZoomIn = () => {
    if (screenLocked) return;
    setZoomLevel((z) => Math.min(250, z + 10));
  };

  const handleZoomOut = () => {
    if (screenLocked) return;
    setZoomLevel((z) => Math.max(70, z - 10));
  };

  const handleResetZoom = () => {
    if (screenLocked) return;
    setZoomLevel(100);
  };

  const [airGesturesEnabled, setAirGesturesEnabled] = useState(false);
  const setlistScrollRef = useRef<HTMLElement | null>(null);
  const pinchZoom = usePinchZoom({
    zoom: zoomLevel,
    setZoom: setZoomLevel,
    min: 70,
    max: 250,
    disabled: screenLocked,
  });
  const airGestures = useAirGestures({
    enabled: airGesturesEnabled && !screenLocked,
    onDisable: () => setAirGesturesEnabled(false),
    zoom: zoomLevel,
    setZoom: setZoomLevel,
    minZoom: 70,
    maxZoom: 250,
    scrollContainerRef: setlistScrollRef,
    onNextSong: goToNextSong,
    onPrevSong: goToPrevSong,
  });

  const canEditCurrentChart = Boolean(
    activeWorkspace &&
      api &&
      activeSong &&
      !isLyricsSong &&
      (activeWorkspace.kind !== 'band' ||
        activeWorkspace.member_role === 'owner' ||
        activeWorkspace.member_role === 'admin' ||
        activeWorkspace.member_role === 'editor' ||
        Boolean(activeWorkspace.chords_admin))
  );

  // Direct repeat mark editing on the Present page is restricted to admins/owners (or personal workspace)
  const canSetRepeats = Boolean(
    activeWorkspace &&
      api &&
      activeSong &&
      !isLyricsSong &&
      (activeWorkspace.kind !== 'band' ||
        activeWorkspace.member_role === 'owner' ||
        activeWorkspace.member_role === 'admin' ||
        Boolean(activeWorkspace.chords_admin))
  );

  const handleRefreshCurrentChart = async () => {
    if (!api || !activeWorkspace?.id || isRefreshingChart) return;
    const uniqueEntries = Array.from(
      new Map(
        orderedEntries
          .filter((entry) => entry.songId && !entry.songId.startsWith('demo-'))
          .map((entry) => [entry.songId, entry])
      ).values()
    );
    if (uniqueEntries.length === 0) {
      showPresentToast('No songs to refresh');
      return;
    }
    setIsRefreshingChart(true);
    try {
      const results = await Promise.allSettled(
        uniqueEntries.map(async (entry) => {
          const baseSong = fetchedDetailsMap[entry.songId] || entry.song;
          const entryIsLyrics =
            mode === 'lyrics' ||
            baseSong?.mode === 'lyrics' ||
            (!baseSong?.content?.sections?.length && Boolean(baseSong?.lyrics));
          const endpoint = entryIsLyrics
            ? `workspaces/${activeWorkspace.id}/lyrics/${entry.songId}`
            : `workspaces/${activeWorkspace.id}/charts/${entry.songId}`;
          const detail = await api<Partial<LibrarySong>>(endpoint);
          if (!detail || !detail.id) return null;
          return {
            songId: entry.songId,
            merged: {
              ...(baseSong || ({ id: entry.songId, title: entry.title } as LibrarySong)),
              ...detail,
              content: detail.content ?? baseSong?.content,
              key: detail.key || (detail as { musical_key?: string }).musical_key || baseSong?.key,
              bpm: detail.bpm || baseSong?.bpm,
            } as LibrarySong,
          };
        })
      );

      const updates: Record<string, LibrarySong> = {};
      let updatedCount = 0;
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) {
          updates[r.value.songId] = r.value.merged;
          latestChartBySongRef.current.delete(r.value.songId);
          if (typeof r.value.merged.revision === 'number') {
            latestRevBySongRef.current.set(r.value.songId, r.value.merged.revision);
          } else {
            latestRevBySongRef.current.delete(r.value.songId);
          }
          updatedCount += 1;
        }
      }

      const failedCount = results.length - updatedCount;
      if (updatedCount > 0) {
        setFetchedDetailsMap((prev) => ({ ...prev, ...updates }));
        showPresentToast(
          failedCount > 0
            ? `Refreshed ${updatedCount} of ${results.length} charts (${failedCount} failed)`
            : updatedCount === 1
              ? 'Refreshed 1 chart'
              : `Refreshed all ${updatedCount} charts`
        );
      } else {
        showPresentToast('Could not refresh charts — check connection');
      }
    } catch {
      showPresentToast('Could not refresh charts — check connection');
    } finally {
      setIsRefreshingChart(false);
    }
  };

  const repeatSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const latestChartBySongRef = useRef<Map<string, ChordChartData>>(new Map());
  const latestRevBySongRef = useRef<Map<string, number>>(new Map());
  const repeatSaveSeqRef = useRef<Map<string, number>>(new Map());

  const persistRepeatUpdate = async (targetSongId: string, nextChart: ChordChartData) => {
    if (!api || !activeWorkspace?.id || !activeSong?.id) return;
    const targetEndpoint = `workspaces/${activeWorkspace.id}/charts/${targetSongId}`;
    const targetFolderId = activeSong.folder_id ?? null;
    const payloadContent: ChordChartData = { ...nextChart };
    const seq = (repeatSaveSeqRef.current.get(targetSongId) ?? 0) + 1;
    repeatSaveSeqRef.current.set(targetSongId, seq);
    latestChartBySongRef.current.set(targetSongId, payloadContent);

    // Update UI immediately (optimistic)
    setFetchedDetailsMap((prev) => ({
      ...prev,
      [targetSongId]: {
        ...(prev[targetSongId] || activeSong),
        content: payloadContent,
      },
    }));

    // Serialize saves so rapid repeat taps never race on stale chart revisions.
    // On completion, only overwrite `content` if this is still the latest tap for the song
    // so an older response never snaps a newer repeat mark back to its previous position.
    repeatSaveChainRef.current = repeatSaveChainRef.current.then(async () => {
      try {
        let latestRev = latestRevBySongRef.current.get(targetSongId);
        if (!latestRev) {
          const fresh = await api<Partial<LibrarySong>>(targetEndpoint);
          latestRev = fresh?.revision ?? activeSong.revision ?? 1;
          latestRevBySongRef.current.set(targetSongId, latestRev);
        }
        const sendPatch = (rev: number) =>
          api<Partial<LibrarySong>>(
            targetEndpoint,
            {
              title: payloadContent.title,
              content: { ...payloadContent, schemaVersion: 1 },
              key: payloadContent.key,
              bpm: payloadContent.bpm,
              timeSignature: payloadContent.timeSignature,
              folderId: targetFolderId,
              revision: rev,
            },
            'PATCH'
          );
        let saved: Partial<LibrarySong>;
        try {
          saved = await sendPatch(latestRev);
        } catch (err: unknown) {
          if ((err as { status?: number } | null)?.status === 409) {
            const fresh = await api<Partial<LibrarySong>>(targetEndpoint);
            const freshRev = fresh?.revision ?? latestRev;
            saved = await sendPatch(freshRev);
            latestRev = freshRev;
          } else {
            throw err;
          }
        }
        const nextRev = saved?.revision ?? (latestRev + 1);
        latestRevBySongRef.current.set(targetSongId, nextRev);
        const isLatest = repeatSaveSeqRef.current.get(targetSongId) === seq;
        setFetchedDetailsMap((prev) => {
          const cur = prev[targetSongId] || activeSong;
          return {
            ...prev,
            [targetSongId]: {
              ...cur,
              ...(isLatest ? { content: payloadContent } : {}),
              revision: nextRev,
            },
          };
        });
        if (isLatest) {
          showPresentToast('Repeat updated — members can tap Refresh');
        }
      } catch (err: unknown) {
        const status = (err as { status?: number } | null)?.status;
        showPresentToast(
          status === 403
            ? 'No permission to save repeats'
            : status === 409
              ? 'Chart changed on server — tap Refresh and retry'
              : 'Could not save repeat — check connection'
        );
      }
    });
    await repeatSaveChainRef.current;
  };

  const handleTogglePresentRepeatStart = (sectionId: string, lineId: string) => {
    if (!baseChordChart || !activeSong?.id || !canSetRepeats || screenLocked) return;
    const sourceChart = latestChartBySongRef.current.get(activeSong.id) || baseChordChart;
    const nextSections = sourceChart.sections.map((sec) => {
      if (sec.id !== sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== lineId) return line;
          const current = line.startSeparator || '||';
          const next: BarSeparator = current === '||:' || current === '|:' ? '||' : '||:';
          return { ...line, startSeparator: next };
        }),
      };
    });
    void persistRepeatUpdate(activeSong.id, { ...sourceChart, sections: nextSections });
  };

  const handleCyclePresentBarSeparator = (sectionId: string, lineId: string, barId: string) => {
    if (!baseChordChart || !activeSong?.id || !canSetRepeats || screenLocked) return;
    const sourceChart = latestChartBySongRef.current.get(activeSong.id) || baseChordChart;
    const nextSections = sourceChart.sections.map((sec) => {
      if (sec.id !== sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== lineId) return line;
          const barIdx = line.bars.findIndex((b) => b.id === barId);
          if (barIdx < 0) return line;
          const isGroupEnd = (barIdx + 1) % 4 === 0 || barIdx === line.bars.length - 1;
          const current = line.bars[barIdx].separator || (isGroupEnd ? '||' : '|');
          const cycle: BarSeparator[] = ['|', '||', ':||', '||:', ':||:'];
          const nextIdx = (cycle.indexOf(current as BarSeparator) + 1) % cycle.length;
          const nextSep = cycle[nextIdx];
          return {
            ...line,
            bars: line.bars.map((bar) => (bar.id === barId ? { ...bar, separator: nextSep } : bar)),
          };
        }),
      };
    });
    void persistRepeatUpdate(activeSong.id, { ...sourceChart, sections: nextSections });
  };

  const handleSaveEditedChart = async (updated: ChordChartData) => {
    if (!api || !activeWorkspace?.id || !activeSong?.id) return;
    const defaultFolder =
      activeSong.folder_id ||
      folders.find((f) => f.id !== '__unfiled__' && (!f.mode || f.mode === 'chords'))?.id ||
      '';
    setSaveChoice('overwrite');
    setSaveTargetFolderId(defaultFolder);
    setSaveNewFolderName('');
    setSaveCopyTitle(`${updated.title || activeSong.title} (Copy)`);
    setPendingSaveChart(updated);
  };

  const handleConfirmSaveChoice = async () => {
    if (!api || !activeWorkspace?.id || !activeSong?.id || !pendingSaveChart || isConfirmingSave) return;
    setIsConfirmingSave(true);
    const updated = pendingSaveChart;
    try {
      if (saveChoice === 'copy') {
        const copyTitle = saveCopyTitle.trim() || `${updated.title || activeSong.title} (Copy)`;
        await api<Partial<LibrarySong>>(
          `workspaces/${activeWorkspace.id}/charts`,
          {
            title: copyTitle,
            content: { ...updated, title: copyTitle },
            key: updated.key,
            bpm: updated.bpm,
            timeSignature: updated.timeSignature,
            folderId: saveTargetFolderId || activeSong.folder_id || null,
          },
          'POST'
        );
        setPendingSaveChart(null);
        setEditingChart(false);
        showPresentToast(`Saved copy "${copyTitle}" — original unchanged`);
        return;
      }

      let targetFolderId: string | null | undefined = activeSong.folder_id ?? null;
      if (saveChoice === 'existing_folder') {
        targetFolderId = saveTargetFolderId || null;
      } else if (saveChoice === 'new_folder') {
        const folderName = saveNewFolderName.trim();
        if (!folderName) {
          showPresentToast('Enter a folder name first');
          setIsConfirmingSave(false);
          return;
        }
        const newFolder = await api<{ id?: string }>(
          `workspaces/${activeWorkspace.id}/folders`,
          { name: folderName, mode: 'chords' },
          'POST'
        );
        if (!newFolder?.id) {
          throw new Error('Could not create folder');
        }
        targetFolderId = newFolder.id;
      }

      const chartEndpoint = `workspaces/${activeWorkspace.id}/charts/${activeSong.id}`;
      const payloadContent: ChordChartData = { ...updated };
      const fresh = await api<Partial<LibrarySong>>(chartEndpoint).catch(() => null);
      const latestRev = fresh?.revision ?? activeSong.revision ?? 1;
      const saved = await api<Partial<LibrarySong>>(
        chartEndpoint,
        {
          title: payloadContent.title,
          content: { ...payloadContent, schemaVersion: 1 },
          key: payloadContent.key,
          bpm: payloadContent.bpm,
          timeSignature: payloadContent.timeSignature,
          folderId: targetFolderId,
          revision: latestRev,
        },
        'PATCH'
      );
      const nextSavedRev = saved?.revision ?? ((activeSong.revision || 1) + 1);
      latestChartBySongRef.current.delete(activeSong.id);
      latestRevBySongRef.current.set(activeSong.id, nextSavedRev);
      setFetchedDetailsMap((prev) => ({
        ...prev,
        [activeSong.id]: {
          ...activeSong,
          ...(saved || {}),
          title: updated.title,
          key: updated.key || activeSong.key,
          bpm: updated.bpm || activeSong.bpm,
          timeSignature: updated.timeSignature || activeSong.timeSignature,
          folder_id: targetFolderId,
          content: updated,
          revision: nextSavedRev,
        },
      }));
      setPendingSaveChart(null);
      setEditingChart(false);
      showPresentToast(
        saveChoice === 'new_folder'
          ? `Saved to new folder "${saveNewFolderName.trim()}"`
          : saveChoice === 'existing_folder'
            ? 'Saved to selected folder — members can press Refresh'
            : 'Saved — members can press Refresh to see updates'
      );
    } catch (err: unknown) {
      const status = (err as { status?: number } | null)?.status;
      showPresentToast(
        status === 403
          ? 'No permission to save this chart'
          : status === 409
            ? 'Chart changed on server — tap Refresh and retry'
            : 'Could not save chart — check connection'
      );
    } finally {
      setIsConfirmingSave(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className={styles.presentView}
      tabIndex={0}
      role="region"
      aria-label="Presentation Mode"
    >
      {/* In-app brightness dimmer overlay */}
      {brightness < 100 && (
        <div
          className={styles.presentBrightnessOverlay}
          style={{ opacity: (100 - brightness) / 100 }}
          aria-hidden="true"
        />
      )}

      {/* TOP HEADER BAR */}
      <header className={styles.presentTopBar}>
        {/* Top Left: Setlist, Lock */}
        <div className={styles.presentNavLeft}>
          <button
            ref={drawerToggleBtnRef}
            type="button"
            className={`${styles.presentToolBtn} ${drawerOpen ? styles.presentToolBtnActive : ''}`}
            onClick={() => {
              if (!screenLocked) setDrawerOpen((o) => !o);
            }}
            disabled={screenLocked}
            title={drawerOpen ? 'Close Setlist Drawer (S)' : 'Open Setlist Drawer (S)'}
            aria-label="Toggle Setlist Drawer"
            aria-expanded={drawerOpen}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
            <span>Setlist</span>
          </button>

          <button
            type="button"
            className={`${styles.presentToolBtn} ${screenLocked ? styles.presentToolBtnActive : ''}`}
            onClick={() => setScreenLocked((l) => !l)}
            title={screenLocked ? 'Unlock Screen Controls (L)' : 'Lock Screen Controls (L)'}
            aria-label={screenLocked ? 'Unlock Screen Controls' : 'Lock Screen Controls'}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              {screenLocked ? (
                <>
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </>
              ) : (
                <>
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                </>
              )}
            </svg>
          </button>
        </div>

        {/* Top Right: Refresh, Edit, 3-dot Menu (Brightness, Transpose, Zoom) & Exit X */}
        <div className={styles.presentNavRight}>
          {api && activeWorkspace?.id && activeSong && (
            <button
              type="button"
              className={styles.presentToolBtn}
              onClick={() => void handleRefreshCurrentChart()}
              disabled={screenLocked || isRefreshingChart}
              title="Refresh all charts in this setlist to get latest edits from band members"
              aria-label="Refresh all charts in setlist"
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
                style={{
                  transform: isRefreshingChart ? 'rotate(180deg)' : 'none',
                  transition: 'transform 0.35s ease',
                }}
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
            </button>
          )}
          {canSetRepeats && chordChart && (
            <button
              type="button"
              className={`${styles.presentToolBtn} ${repeatMode ? styles.presentToolBtnActive : ''}`}
              onClick={() => {
                if (!screenLocked) setRepeatMode((r) => !r);
              }}
              disabled={screenLocked}
              title={repeatMode ? 'Exit repeat editing' : 'Toggle repeat marks (||: / :|| / |) directly on this page'}
              aria-label={repeatMode ? 'Exit repeat editing' : 'Set repeat marks'}
              aria-pressed={repeatMode}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="17 1 21 5 17 9" />
                <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                <polyline points="7 23 3 19 7 15" />
                <path d="M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
            </button>
          )}
          {canEditCurrentChart && chordChart && (
            <button
              type="button"
              className={styles.presentToolBtn}
              onClick={() => {
                if (!screenLocked) {
                  setRepeatMode(false);
                  setEditingChart(true);
                }
              }}
              disabled={screenLocked}
              title="Edit this chart without leaving setlist"
              aria-label="Edit chart"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
            </button>
          )}
          <div className={styles.presentMenuContainer} ref={menuRef}>
            <button
              type="button"
              className={`${styles.presentToolBtn} ${showMenu ? styles.presentToolBtnActive : ''}`}
              onClick={() => {
                if (!screenLocked) setShowMenu((m) => !m);
              }}
              disabled={screenLocked}
              title={isLyricsSong ? 'Options (Brightness, Zoom)' : 'Options (Brightness, Transpose, Zoom)'}
              aria-label="Options Menu"
              aria-expanded={showMenu}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="5" r="1.5" fill="currentColor" />
                <circle cx="12" cy="12" r="1.5" fill="currentColor" />
                <circle cx="12" cy="19" r="1.5" fill="currentColor" />
              </svg>
            </button>

            {showMenu && (
              <div className={styles.presentOptionsMenu} role="menu" aria-label="Performance Options">
                {/* Transpose Controls (Chords only) */}
                {!isLyricsSong && (
                  <div className={styles.presentMenuRow}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span className={styles.presentMenuLabel}>Transpose</span>
                      {currentManualShift !== 0 && (
                        <button
                          type="button"
                          className={styles.presentMenuResetBtn}
                          onClick={handleResetTranspose}
                        >
                          Reset
                        </button>
                      )}
                    </div>
                    <div className={styles.presentTransposeControls}>
                      <button
                        type="button"
                        className={styles.presentMenuSmallBtn}
                        onClick={() => handleTranspose(-1)}
                        title="Transpose Flat (-1 semitone)"
                      >
                        ♭ -1
                      </button>
                      <div className={styles.presentKeyBadge}>
                        <span>{displayedKey || 'Key'}</span>
                        {currentManualShift !== 0 && (
                          <span className={styles.presentShiftIndicator}>
                            ({currentManualShift > 0 ? `+${currentManualShift}` : currentManualShift})
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className={styles.presentMenuSmallBtn}
                        onClick={() => handleTranspose(1)}
                        title="Transpose Sharp (+1 semitone)"
                      >
                        ♯ +1
                      </button>
                    </div>
                  </div>
                )}

                {/* Zoom Controls */}
                <div className={styles.presentMenuRow}>
                  <span className={styles.presentMenuLabel}>Zoom</span>
                  <div className={styles.presentZoomControls}>
                    <button
                      type="button"
                      className={styles.presentMenuSmallBtn}
                      onClick={handleZoomOut}
                      disabled={zoomLevel <= 70}
                      title="Zoom Out"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      className={styles.presentZoomValueBtn}
                      onClick={handleResetZoom}
                      title="Reset Zoom to 100%"
                    >
                      {zoomLevel}%
                    </button>
                    <button
                      type="button"
                      className={styles.presentMenuSmallBtn}
                      onClick={handleZoomIn}
                      disabled={zoomLevel >= 250}
                      title="Zoom In"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Air Gestures (Hands-Free Camera Control) */}
                <div className={styles.presentMenuRow}>
                  <span className={styles.presentMenuLabel}>Air Gestures</span>
                  <button
                    type="button"
                    className={styles.presentMenuSmallBtn}
                    onClick={() => {
                      setAirGesturesEnabled((v) => !v);
                      setShowMenu(false);
                    }}
                    style={{
                      padding: '0.32rem 0.65rem',
                      borderColor: airGesturesEnabled ? '#b7ef16' : undefined,
                      color: airGesturesEnabled ? '#b7ef16' : undefined,
                    }}
                  >
                    🖐️ {airGesturesEnabled ? 'On' : 'Off'}
                  </button>
                </div>

                {/* Brightness Control */}
                <div className={styles.presentMenuRow}>
                  <div className={styles.presentBrightnessHeader}>
                    <span className={styles.presentMenuLabel}>Brightness</span>
                    <span className={styles.presentBrightnessValue}>{brightness}%</span>
                  </div>
                  <input
                    type="range"
                    min="40"
                    max="100"
                    step="5"
                    value={brightness}
                    onChange={(e) => setBrightness(parseInt(e.target.value, 10))}
                    className={styles.presentBrightnessSlider}
                    aria-label="In-App Brightness Slider"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Exit Present Mode X Button */}
          <button
            type="button"
            className={styles.presentExitIconBtn}
            onClick={handleExit}
            disabled={screenLocked}
            title="Exit Presentation Mode (Esc)"
            aria-label="Exit Presentation Mode"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </header>

      {/* MAIN BODY AREA */}
      <div className={styles.presentBody}>
        {/* Mobile Backdrop for drawer */}
        {drawerOpen && (
          <div
            className={styles.presentDrawerBackdrop}
            onClick={() => setDrawerOpen(false)}
            aria-label="Close Setlist Drawer"
          />
        )}

        {/* LEFT SETLIST DRAWER / PANEL */}
        <aside
          className={`${styles.presentDrawer} ${drawerOpen ? styles.presentDrawerOpen : ''}`}
          aria-label="Setlist Song Drawer"
        >
          <div className={styles.presentDrawerHeader}>
            <div className={styles.presentDrawerHeaderTitle}>
              <span>Setlist Songs</span>
              <span className={styles.presentDrawerBadge}>{orderedEntries.length}</span>
            </div>
            <button
              type="button"
              className={styles.presentDrawerCloseBtn}
              onClick={() => {
                setDrawerOpen(false);
                drawerToggleBtnRef.current?.focus();
              }}
              title="Close Drawer"
              aria-label="Close Setlist Drawer"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          <div className={styles.presentDrawerList}>
            {orderedEntries.map((entry, idx) => {
              const isActive = idx === currentIndex;
              return (
                <button
                  key={`${entry.position}-${entry.songId}`}
                  type="button"
                  className={`${styles.presentDrawerItem} ${isActive ? styles.presentDrawerItemActive : ''} ${!entry.isAvailable ? styles.presentDrawerItemUnavailable : ''}`}
                  onClick={() => {
                    goToSong(idx);
                    if (window.innerWidth <= 980) {
                      setDrawerOpen(false);
                    }
                  }}
                  disabled={screenLocked}
                >
                  <span className={styles.presentDrawerIndex}>#{entry.position}</span>
                  <div className={styles.presentDrawerInfo}>
                    <span className={styles.presentDrawerSongTitle}>{entry.title}</span>
                    <div className={styles.presentDrawerMeta}>
                      <span className={styles.presentDrawerFolder}>{entry.folderLabel}</span>
                      {entry.keyOverride ? (
                        <span className={styles.presentDrawerKeyOverride}>Key: {entry.keyOverride}</span>
                      ) : entry.song?.key ? (
                        <span className={styles.presentDrawerKey}>Key: {entry.song.key}</span>
                      ) : null}
                      {!entry.isAvailable && <span className={styles.presentDrawerWarning}>Unavailable</span>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* CENTER SHEET AREA */}
        <AirGesturesHud
          enabled={airGesturesEnabled && !screenLocked}
          state={airGestures}
          hasSongNav={orderedEntries.length > 1}
          onClose={() => setAirGesturesEnabled(false)}
        />
        <main
          ref={setlistScrollRef}
          className={styles.presentSheetContainer}
          style={{ touchAction: 'pan-x pan-y' }}
          onTouchStart={(e) => {
            pinchZoom.onTouchStart(e);
            if (screenLocked || e.touches.length !== 1) {
              touchSwipeRef.current = null;
              return;
            }
            touchSwipeRef.current = {
              x: e.touches[0].clientX,
              y: e.touches[0].clientY,
              time: Date.now(),
            };
          }}
          onTouchMove={pinchZoom.onTouchMove}
          onTouchEnd={(e) => {
            pinchZoom.onTouchEnd(e);
            const start = touchSwipeRef.current;
            touchSwipeRef.current = null;
            if (!start || screenLocked || e.changedTouches.length !== 1) return;
            const dx = e.changedTouches[0].clientX - start.x;
            const dy = e.changedTouches[0].clientY - start.y;
            const dt = Date.now() - start.time;
            if (dt < 600 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.35) {
              if (dx < 0) {
                goToNextSong();
              } else {
                goToPrevSong();
              }
            }
          }}
        >
          {isDetailLoading && (
            <div className={styles.presentLoadingIndicator} role="status">
              <span className={styles.presentSpinner} />
              <span>Loading song content...</span>
            </div>
          )}

          {activeEntry ? (
            activeEntry.isAvailable && activeSong ? (
              isLyricsSong ? (
                <div className={styles.presentLyricsWrapper}>
                  <div
                    className={`${chordStyles.parchmentContainer} ${libStyles.lyricsParchmentSheet} ${styles.presentLyricsParchment}`}
                  >
                    <GoldFiligreeCorner position="topLeft" />
                    <GoldFiligreeCorner position="topRight" />
                    <GoldFiligreeCorner position="bottomLeft" />
                    <GoldFiligreeCorner position="bottomRight" />
                    <div className={chordStyles.decorativeFrame} />

                    <h2 className={libStyles.lyricsParchmentTitle}>{activeSong.title}</h2>
                    {activeEntry.folderLabel && (
                      <div className={styles.presentSheetFolderMeta}>{activeEntry.folderLabel}</div>
                    )}
                    <div className={libStyles.lyricsParchmentDivider} />
                    <div className={libStyles.lyricsParchmentBody}>
                      <pre
                        className={libStyles.lyricsParchmentPre}
                        style={{
                          ['--lyrics-zoom' as any]: zoomLevel / 100,
                          fontSize: zoomLevel !== 100 ? `calc(clamp(1rem, 2vw, 1.15rem) * ${zoomLevel / 100})` : undefined,
                        }}
                      >
                        {displayedLyrics}
                      </pre>
                    </div>
                  </div>
                </div>
              ) : (
                <div className={styles.presentChordsWrapper}>
                  {chordChart ? (
                    <ChartDisplayProvider
                      value={{
                        defaultInstrument:
                          activeWorkspace?.kind === 'band'
                            ? resolveInstrumentDefault(activeWorkspace.instrument)
                            : parentDisplay.defaultInstrument,
                        isPersonalWorkspace: activeWorkspace?.kind !== 'band',
                        onChangePersonalInstrument: parentDisplay.onChangePersonalInstrument,
                        capoFret: activeSong?.id && parentDisplay.getSongCapo ? parentDisplay.getSongCapo(activeSong.id) : 0,
                        preferFlats: isFlatKey(chordChart.key),
                        getSongCapo: parentDisplay.getSongCapo,
                        setSongCapo: parentDisplay.setSongCapo,
                      }}
                    >
                      {repeatMode && canSetRepeats && !screenLocked && (
                        <div
                          role="status"
                          style={{
                            width: '100%',
                            background: 'var(--nb-lime, #d7ed79)',
                            color: '#171717',
                            borderBottom: '2px solid #171717',
                            padding: '0.4rem 0.9rem',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.75rem',
                            fontSize: '0.8rem',
                            fontWeight: 700,
                            flexWrap: 'wrap',
                            boxSizing: 'border-box',
                          }}
                        >
                          <span>Repeat mode: tap any barline to toggle ||: / :|| / |</span>
                          <button
                            type="button"
                            onClick={() => setRepeatMode(false)}
                            style={{
                              background: '#171717',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: '6px',
                              padding: '0.2rem 0.65rem',
                              fontSize: '0.76rem',
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            Done
                          </button>
                        </div>
                      )}
                      <ParchmentSheet
                        chart={chordChart}
                        isEditing={false}
                        allowRepeatEdit={repeatMode && canSetRepeats && !screenLocked}
                        onToggleLineStartRepeat={handleTogglePresentRepeatStart}
                        onCycleBarSeparator={handleCyclePresentBarSeparator}
                        zoom={zoomLevel}
                        fullScreen={true}
                        className={styles.presentChordsParchment}
                      />
                    </ChartDisplayProvider>
                  ) : (
                    <div className={styles.presentSheetContent}>
                      {activeSong.content?.text || activeSong.content?.rawText || 'No chord notation available for this chart.'}
                    </div>
                  )}
                </div>
              )
            ) : (
              /* Unavailable Item in Setlist */
              <div className={styles.presentUnavailableState} role="alert">
                <div className={styles.emptyQueueIcon}>
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                </div>
                <h3 className={styles.emptyQueueTitle}>Song Unavailable</h3>
                <p className={styles.emptyQueueText}>
                  This chart (ID: <code>{activeEntry.songId}</code>) could not be found or loaded from your workspace.
                </p>
                <div className={styles.presentUnavailableActions}>
                  {currentIndex < orderedEntries.length - 1 && (
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      onClick={goToNextSong}
                      disabled={screenLocked}
                    >
                      Skip to Next Song
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() => setDrawerOpen(true)}
                    disabled={screenLocked}
                  >
                    Select From Setlist
                  </button>
                </div>
              </div>
            )
          ) : (
            /* Empty Setlist (zero saved songs) */
            <div className={styles.emptyQueueState}>
              <div className={styles.emptyQueueIcon}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M9 18V5l12-2v13" />
                  <circle cx="6" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                </svg>
              </div>
              <h3 className={styles.emptyQueueTitle}>Empty Setlist</h3>
              <p className={styles.emptyQueueText}>
                This setlist doesn&apos;t have any songs added to it yet.
              </p>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={handleExit}
                disabled={screenLocked}
              >
                Back to Setlists
              </button>
            </div>
          )}
        </main>
      </div>

      {/* BOTTOM PERFORMANCE TOOLBAR */}
      <footer className={styles.presentBottomBar} role="toolbar" aria-label="Performance Navigation Toolbar">
        <div className={styles.presentBottomNavCentered}>
          <button
            type="button"
            className={styles.presentBottomBtn}
            onClick={goToPrevSong}
            disabled={screenLocked || currentIndex === 0}
            title="Previous Song (Left Arrow / PageUp)"
            aria-label="Previous Song"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M15 18l-6-6 6-6" />
            </svg>
            <span>Prev</span>
          </button>

          <div className={styles.presentBottomPositionPill}>
            <span>
              {orderedEntries.length > 0 ? `${currentIndex + 1} / ${orderedEntries.length}` : '0 / 0'}
            </span>
            {displayedKey && (
              <span className={styles.presentBottomKeyPill}>
                {displayedKey}
              </span>
            )}
          </div>

          <button
            type="button"
            className={`${styles.presentBottomBtn} ${styles.presentBottomBtnNext}`}
            onClick={goToNextSong}
            disabled={screenLocked || currentIndex >= orderedEntries.length - 1}
            title="Next Song (Right Arrow / Space / PageDown)"
            aria-label="Next Song"
          >
            <span>Next</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </div>
      </footer>

      {/* Screen Lock Banner Notification */}
      {showLockToast && (
        <div className={styles.screenLockBanner} role="status">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span>Screen Locked for Live Performance</span>
          <button
            type="button"
            className={styles.screenUnlockBtn}
            onClick={() => {
              setScreenLocked(false);
              setShowLockToast(false);
            }}
          >
            Unlock (L)
          </button>
        </div>
      )}

      {presentToast && (
        <div
          role="status"
          style={{
            position: 'fixed',
            bottom: '4.75rem',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1200,
            background: '#171717',
            color: '#f7f7eb',
            border: '1.5px solid #d4af37',
            borderRadius: '999px',
            padding: '0.45rem 0.95rem',
            fontSize: '0.8rem',
            fontWeight: 700,
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            whiteSpace: 'nowrap',
            maxWidth: 'calc(100vw - 1.5rem)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {presentToast}
        </div>
      )}

      {editingChart && chordChart && activeSong && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1300,
            background: 'var(--nb-bg, #f6f4df)',
            overflow: 'auto',
          }}
        >
          <ChordEditor
            initialChart={chordChart}
            workspaceId={activeWorkspace?.id ?? null}
            folderId={activeSong.folder_id ?? null}
            folders={folders}
            libraryMode="chords"
            onSave={handleSaveEditedChart}
            onClose={() => {
              setPendingSaveChart(null);
              setEditingChart(false);
            }}
          />
        </div>
      )}

      {pendingSaveChart && activeSong && (() => {
        const chordFolders = folders.filter(
          (f) => f.id !== '__unfiled__' && (!f.mode || f.mode === 'chords')
        );
        const cardStyle = (active: boolean): React.CSSProperties => ({
          background: active ? 'var(--nb-lime, #d7ed79)' : 'var(--nb-surface, #fffef6)',
          border: '2px solid var(--nb-line, #171717)',
          borderRadius: '8px',
          padding: '0.75rem 0.85rem',
          marginBottom: '0.55rem',
          cursor: 'pointer',
          boxShadow: active ? '3px 3px 0 var(--nb-line, #171717)' : 'none',
          color: '#171717',
        });
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Save chart options"
            onClick={() => !isConfirmingSave && setPendingSaveChart(null)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 1400,
              background: 'rgba(0,0,0,0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: '460px',
                background: 'var(--nb-surface, #fffef6)',
                border: '2px solid var(--nb-line, #171717)',
                borderRadius: '12px',
                boxShadow: '5px 5px 0 var(--nb-line, #171717)',
                padding: '1.1rem 1.2rem',
                color: '#171717',
              }}
            >
              <h3 style={{ margin: '0 0 0.25rem', fontSize: '1.05rem', fontWeight: 800 }}>
                Save Changes
              </h3>
              <p style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', color: '#3f3f46' }}>
                Choose how to save &ldquo;{pendingSaveChart.title || activeSong.title}&rdquo;:
              </p>

              <div style={cardStyle(saveChoice === 'overwrite')} onClick={() => setSaveChoice('overwrite')}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={saveChoice === 'overwrite'}
                    onChange={() => setSaveChoice('overwrite')}
                    style={{ accentColor: '#171717' }}
                  />
                  Overwrite existing chart
                </label>
                <div style={{ fontSize: '0.77rem', color: '#27272a', paddingLeft: '1.5rem', marginTop: '0.2rem' }}>
                  Updates it directly in its current folder.
                </div>
              </div>

              <div style={cardStyle(saveChoice === 'existing_folder')} onClick={() => setSaveChoice('existing_folder')}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={saveChoice === 'existing_folder'}
                    onChange={() => setSaveChoice('existing_folder')}
                    style={{ accentColor: '#171717' }}
                  />
                  Save to existing folder
                </label>
                {saveChoice === 'existing_folder' && (
                  <div style={{ paddingLeft: '1.5rem', marginTop: '0.45rem' }}>
                    <select
                      value={saveTargetFolderId}
                      onChange={(e) => setSaveTargetFolderId(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '0.42rem 0.6rem',
                        borderRadius: '6px',
                        border: '2px solid #171717',
                        background: '#ffffff',
                        color: '#171717',
                        fontWeight: 600,
                        fontSize: '0.84rem',
                      }}
                    >
                      <option value="">Library Root (No Folder)</option>
                      {chordFolders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div style={cardStyle(saveChoice === 'new_folder')} onClick={() => setSaveChoice('new_folder')}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={saveChoice === 'new_folder'}
                    onChange={() => setSaveChoice('new_folder')}
                    style={{ accentColor: '#171717' }}
                  />
                  Save to new folder
                </label>
                {saveChoice === 'new_folder' && (
                  <div style={{ paddingLeft: '1.5rem', marginTop: '0.45rem' }}>
                    <input
                      type="text"
                      value={saveNewFolderName}
                      onChange={(e) => setSaveNewFolderName(e.target.value)}
                      placeholder="New folder name…"
                      autoFocus
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        padding: '0.42rem 0.6rem',
                        borderRadius: '6px',
                        border: '2px solid #171717',
                        background: '#ffffff',
                        color: '#171717',
                        fontWeight: 600,
                        fontSize: '0.84rem',
                      }}
                    />
                  </div>
                )}
              </div>

              <div style={cardStyle(saveChoice === 'copy')} onClick={() => setSaveChoice('copy')}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={saveChoice === 'copy'}
                    onChange={() => setSaveChoice('copy')}
                    style={{ accentColor: '#171717' }}
                  />
                  Make a copy (keep original)
                </label>
                {saveChoice === 'copy' && (
                  <div style={{ paddingLeft: '1.5rem', marginTop: '0.45rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                    <input
                      type="text"
                      value={saveCopyTitle}
                      onChange={(e) => setSaveCopyTitle(e.target.value)}
                      placeholder="Copy title…"
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        padding: '0.42rem 0.6rem',
                        borderRadius: '6px',
                        border: '2px solid #171717',
                        background: '#ffffff',
                        color: '#171717',
                        fontWeight: 600,
                        fontSize: '0.84rem',
                      }}
                    />
                    <select
                      value={saveTargetFolderId}
                      onChange={(e) => setSaveTargetFolderId(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '0.42rem 0.6rem',
                        borderRadius: '6px',
                        border: '2px solid #171717',
                        background: '#ffffff',
                        color: '#171717',
                        fontWeight: 600,
                        fontSize: '0.84rem',
                      }}
                    >
                      <option value="">Library Root (No Folder)</option>
                      {chordFolders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem', marginTop: '0.9rem' }}>
                <button
                  type="button"
                  onClick={() => setPendingSaveChart(null)}
                  disabled={isConfirmingSave}
                  style={{
                    background: '#ffffff',
                    color: '#171717',
                    border: '2px solid #171717',
                    borderRadius: '8px',
                    padding: '0.45rem 0.9rem',
                    fontWeight: 700,
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmSaveChoice()}
                  disabled={isConfirmingSave}
                  style={{
                    background: 'var(--nb-lime, #d7ed79)',
                    color: '#171717',
                    border: '2px solid #171717',
                    borderRadius: '8px',
                    padding: '0.45rem 1rem',
                    fontWeight: 800,
                    fontSize: '0.85rem',
                    boxShadow: '2px 2px 0 #171717',
                    cursor: isConfirmingSave ? 'wait' : 'pointer',
                  }}
                >
                  {isConfirmingSave ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
