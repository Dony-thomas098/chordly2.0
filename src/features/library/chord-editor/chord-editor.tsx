'use client';

import { capitalizeName } from '../../shared/display-name';
import { StudioBrand } from '../../shared/studio-appearance';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import styles from './chord-editor.module.css';
import { ParchmentSheet, GoldFiligreeCorner, MusicalRepeatSign, type SelectedBarPos } from './parchment-sheet';
import { ChordSymbol } from './chord-symbol';
import {
  type ChordChartData,
  type ChartSection,
  type ChartLine,
  type ChartBar,
  type BarSeparator,
  SECTION_PALETTE,
  pickNextSectionColor,
  TIME_SIGNATURES,
  CHROMATIC_SHARP,
  getBeatsPerBar,
  generateId,
  createEmptyBar,
  createLine,
  createTextLine,
  createSection,
  chartToPlainText,
  chunkBarsIntoGroups,
} from './chord-types';
import {
  saveActiveSession,
  getActiveSession,
  clearActiveSession,
  saveDraftSnapshot,
  getDraftSnapshots,
  clearDraftHistory,
  DraftSnapshot,
  type DraftScope,
} from './draft-history';

function formatTimeAgo(timestamp: number): string {
  const diffSec = Math.floor((Date.now() - timestamp) / 1000);
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export interface ChordEditorFolderItem {
  id: string;
  name: string;
  mode?: 'chords' | 'lyrics' | 'lyrics_chords';
}

export interface ChordEditorProps {
  initialChart: ChordChartData;
  accountId?: string | null;
  workspaceId?: string | null;
  restoreDraftByTitle?: boolean;
  folderName?: string;
  folderId?: string | null;
  folders?: ChordEditorFolderItem[];
  libraryMode?: 'chords' | 'lyrics' | 'lyrics_chords';
  onSave?: (chart: ChordChartData, targetFolderId?: string | null) => Promise<void> | void;
  onClose?: () => void;
  readOnly?: boolean;

  // Phase 2 Live Sync In-Session Editing Props
  isLiveSync?: boolean;
  liveSessionSongTitle?: string;
  hostPlayingSongTitle?: string;
  hasUnappliedLiveChanges?: boolean;
  onApplyToLiveSync?: (chart: ChordChartData) => Promise<boolean | void> | boolean | void;
  onSaveToLibrary?: (chart: ChordChartData) => Promise<void> | void;
  onChartChange?: (chart: ChordChartData) => void;
  liveSessionEnded?: boolean;
  canSaveToLibrary?: boolean;
}

export function ChordEditor({
  initialChart,
  accountId,
  workspaceId,
  restoreDraftByTitle: _restoreDraftByTitle = false,
  folderName = 'Worship',
  folderId,
  folders = [] as ChordEditorFolderItem[],
  libraryMode = 'chords',
  onSave,
  onClose,
  readOnly = false,
  isLiveSync = false,
  liveSessionSongTitle,
  hostPlayingSongTitle,
  hasUnappliedLiveChanges = false,
  onApplyToLiveSync,
  onSaveToLibrary,
  onChartChange,
  liveSessionEnded = false,
  canSaveToLibrary = true,
}: ChordEditorProps) {
  const draftScope: DraftScope = useMemo(
    () => ({ accountId, workspaceId, area: libraryMode }),
    [accountId, workspaceId, libraryMode]
  );

  const shouldRestoreLocalDraft = (session: ReturnType<typeof getActiveSession>) => {
    if (readOnly || !session || !session.isDirty) return false;
    // Only restore local unsaved drafts for brand-new unsaved charts; existing server songs
    // should always load fresh from the server on refresh so admin edits apply cleanly.
    const isNewUnsaved = !initialChart.id || initialChart.id.startsWith('new_');
    return isNewUnsaved && session.songId === 'new';
  };

  // Active session and draft history states
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [draftSnapshots, setDraftSnapshots] = useState<DraftSnapshot[]>([]);
  const [restoredBannerVisible, setRestoredBannerVisible] = useState<boolean>(() => {
    return shouldRestoreLocalDraft(getActiveSession(draftScope));
  });
  const [restoredSessionTime, setRestoredSessionTime] = useState<string>(() => {
    const session = getActiveSession(draftScope);
    if (shouldRestoreLocalDraft(session) && session?.lastModified) {
      return new Date(session.lastModified).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return '';
  });

  // Master chart state with Undo / Redo history
  const [history, setHistory] = useState<ChordChartData[]>(() => {
    const session = getActiveSession(draftScope);
    if (shouldRestoreLocalDraft(session) && session?.chart) {
      return [session.chart];
    }
    return [initialChart];
  });
  const [historyIndex, setHistoryIndex] = useState(0);
  const chart = history[historyIndex] || initialChart;

  // Save Destination Modal States (for saving new or unfiled songs)
  const [saveDestinationModalOpen, setSaveDestinationModalOpen] = useState(false);
  const [destinationChoice, setDestinationChoice] = useState<'root' | 'folder' | 'new_folder'>(
    folderId ? 'folder' : 'root'
  );
  const [selectedTargetFolderId, setSelectedTargetFolderId] = useState<string>(() => {
    if (folderId) return folderId;
    const match = folders.find((f) => !f.mode || f.mode === libraryMode);
    return match?.id || folders[0]?.id || '';
  });
  const [newFolderNameInput, setNewFolderNameInput] = useState('');
  const [isPendingCloseAfterSave, setIsPendingCloseAfterSave] = useState(false);

  // Client mounted state for Portal rendering
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // Unsaved changes confirm modal
  const [unsavedConfirmModalOpen, setUnsavedConfirmModalOpen] = useState(false);
  const [namePromptModal, setNamePromptModal] = useState<{
    kind: 'section' | 'subsection' | 'text';
    value: string;
    barCount: 8 | 4;
    sectionId?: string;
    lineId?: string;
    initialText?: string;
  } | null>(null);
  const [saveConfirmToast, setSaveConfirmToast] = useState<string | null>(null);
  const saveToastTimerRef = useRef<number | null>(null);

  // Selected bar coordinates
  const [selectedBar, setSelectedBar] = useState<SelectedBarPos | null>(() => {
    const firstSec = initialChart.sections[0];
    const firstLine = firstSec?.lines[0];
    const firstB = firstLine?.bars[0];
    return firstSec && firstLine && firstB
      ? { sectionId: firstSec.id, lineId: firstLine.id, barId: firstB.id }
      : null;
  });

  // UI States
  const [paletteTab, setPaletteTab] = useState<'chords' | 'modifiers'>('chords');
  const [activeEventIndex, setActiveEventIndex] = useState<number>(0);
  const [zoom, setZoom] = useState(100);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'draft'>(() => {
    return shouldRestoreLocalDraft(getActiveSession(draftScope)) ? 'draft' : 'saved';
  });

  // Keep editor synced when server pushes updated chart (e.g., admin edits on another device)
  // as long as the user has no active unsaved local edits in this tab.
  useEffect(() => {
    if (saveStatus === 'saved') {
      setHistory([initialChart]);
      setHistoryIndex(0);
    }
  }, [initialChart, saveStatus]);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [showColorDropdown, setShowColorDropdown] = useState(false);
  const [showSubsectionColorDropdown, setShowSubsectionColorDropdown] = useState(false);

  useEffect(() => {
    if (!showColorDropdown && !showSubsectionColorDropdown) return;
    function handleOutsidePointer(e: PointerEvent) {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('[data-color-picker-container="true"]')) return;
      setShowColorDropdown(false);
      setShowSubsectionColorDropdown(false);
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setShowColorDropdown(false);
        setShowSubsectionColorDropdown(false);
      }
    }
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer, true);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [showColorDropdown, showSubsectionColorDropdown]);
  const [mobileLineBarsChoice, setMobileLineBarsChoice] = useState<8 | 4 | 2>(8);
  const [isMobile, setIsMobile] = useState(false);
  const [showMobileMoreMenu, setShowMobileMoreMenu] = useState(false);
  const [showMobileSectionControls, setShowMobileSectionControls] = useState(false);
  const [showMobileKeypad, setShowMobileKeypad] = useState(false);
  const [hideSidePanels, setHideSidePanels] = useState(false);
  const [showMobilePalette, setShowMobilePalette] = useState(false);
  const [showMobileInfo, setShowMobileInfo] = useState(false);

  // Custom text annotation modal
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [textInputVal, setTextInputVal] = useState('');

  // Active section and bar references
  const activeSection = chart.sections.find((s) => s.id === selectedBar?.sectionId) || chart.sections[0];
  const activeLine = activeSection?.lines.find((l) => l.id === selectedBar?.lineId) || activeSection?.lines[0];
  const activeBar = activeLine?.bars.find((b) => b.id === selectedBar?.barId) || activeLine?.bars[0];

  const selectedBarIndex = activeLine && selectedBar ? activeLine.bars.findIndex((b) => b.id === selectedBar.barId) : 0;
  const isLineStartRepeat = selectedBarIndex === 0 && (activeLine?.startSeparator === '||:' || activeLine?.startSeparator === '|:');
  const isBarStartRepeat = selectedBarIndex > 0 && activeLine?.bars[selectedBarIndex - 1]?.separator === '||:';
  const isStartRepeatActive = isLineStartRepeat || isBarStartRepeat;
  const isEndRepeatActive = activeBar?.separator === ':||';
  const currentSelectSeparator = isLineStartRepeat
    ? '||:'
    : (activeBar?.separator || (selectedBarIndex >= 0 && (selectedBarIndex + 1) % 4 === 0 ? '||' : '|'));

  // Detect mobile & tablet devices (or genuinely narrow screens < 960px)
  useEffect(() => {
    function checkViewport() {
      if (typeof window === 'undefined') return;

      const ua = navigator.userAgent || '';
      // iPad detection (including iPad Pro on iOS 13+ which presents as MacIntel with touch points)
      const isIPad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      // Mobile & tablet user agent detection
      const isMobileOrTabletUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Tablet|Silk/i.test(ua);
      // Touch-only primary pointer (phones/tablets without mouse/trackpad hover),
      // so Windows/Mac touchscreen laptops with a fine pointer stay in desktop mode.
      const isTouchOnlyPointer = Boolean(
        window.matchMedia &&
          window.matchMedia('(hover: none) and (pointer: coarse)').matches &&
          !window.matchMedia('(any-pointer: fine)').matches
      );
      const isNarrowScreen = window.innerWidth < 960;

      const shouldUseMobileTabletLayout =
        isIPad || isMobileOrTabletUA || isTouchOnlyPointer || isNarrowScreen;

      setIsMobile(shouldUseMobileTabletLayout);
    }

    checkViewport();
    window.addEventListener('resize', checkViewport);
    window.addEventListener('focus', checkViewport);
    return () => {
      window.removeEventListener('resize', checkViewport);
      window.removeEventListener('focus', checkViewport);
    };
  }, []);

  // Update chart state and push to undo history
  const updateChart = useCallback(
    (newChart: ChordChartData) => {
      setHistory((prev) => {
        const next = prev.slice(0, historyIndex + 1);
        next.push(newChart);
        // Limit history to 50 steps
        if (next.length > 50) next.shift();
        return next;
      });
      setHistoryIndex((prev) => Math.min(prev + 1, 49));
      setSaveStatus('draft');

      // Persist active editing session only for editors (never for read-only users)
      if (!readOnly) {
        saveActiveSession(
          {
            songId: newChart.id || initialChart.id || 'new',
            folderId: folderId || null,
            folderName,
            libraryMode,
            accountId: accountId ?? undefined,
            workspaceId: workspaceId ?? undefined,
            chart: newChart,
            lastModified: Date.now(),
            isDirty: true,
          },
          draftScope
        );
      }

      if (onChartChange) onChartChange(newChart);
    },
    [historyIndex, initialChart.id, folderId, folderName, libraryMode, accountId, workspaceId, draftScope, onChartChange]
  );

  // Undo / Redo
  const handleUndo = useCallback(() => {
    if (historyIndex > 0) {
      const nextIdx = historyIndex - 1;
      setHistoryIndex(nextIdx);
      setSaveStatus('draft');
      if (onChartChange && history[nextIdx]) onChartChange(history[nextIdx]);
    }
  }, [historyIndex, history, onChartChange]);

  const handleRedo = useCallback(() => {
    if (historyIndex < history.length - 1) {
      const nextIdx = historyIndex + 1;
      setHistoryIndex(nextIdx);
      setSaveStatus('draft');
      if (onChartChange && history[nextIdx]) onChartChange(history[nextIdx]);
    }
  }, [historyIndex, history, onChartChange]);

  const [lastSavedChart, setLastSavedChart] = useState<ChordChartData>(initialChart);

  // Check if chart has unsaved modifications compared to last saved chart
  const isDirty = useMemo(() => {
    if (saveStatus === 'saved') return false;
    if (saveStatus === 'draft') return true;
    if (chart.title !== lastSavedChart.title) return true;
    if (chart.key !== lastSavedChart.key) return true;
    if (chart.bpm !== lastSavedChart.bpm) return true;
    if (chart.timeSignature !== lastSavedChart.timeSignature) return true;
    if (chart.sections.length !== lastSavedChart.sections.length) return true;
    try {
      return JSON.stringify(chart) !== JSON.stringify(lastSavedChart);
    } catch {
      return false;
    }
  }, [chart, lastSavedChart, saveStatus]);

  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  const editorGuardActiveRef = useRef(false);

  // Prevent accidental tab closing or refresh when unsaved changes exist
  useEffect(() => {
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if ((saveStatus === 'draft' || isDirty) && !readOnly) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [saveStatus, isDirty, readOnly]);

  // Intercept browser/hardware Back button in edit mode only when unsaved changes exist
  useEffect(() => {
    if (typeof window === 'undefined' || readOnly) return;
    const guardTimer = window.setTimeout(() => {
      if (!editorGuardActiveRef.current) {
        window.history.pushState({ chordlyEditorGuard: true }, '', window.location.href);
        editorGuardActiveRef.current = true;
      }
    }, 50);

    function handleEditorPopState(e: PopStateEvent) {
      if (!editorGuardActiveRef.current) return;
      e.stopImmediatePropagation();
      if (!isDirtyRef.current) {
        editorGuardActiveRef.current = false;
        clearActiveSession(draftScope);
        if (onClose) onClose();
        return;
      }
      window.history.pushState({ chordlyEditorGuard: true }, '', window.location.href);
      setUnsavedConfirmModalOpen(true);
    }

    window.addEventListener('popstate', handleEditorPopState, true);
    return () => {
      window.clearTimeout(guardTimer);
      window.removeEventListener('popstate', handleEditorPopState, true);
    };
  }, [readOnly, draftScope, onClose]);

  function handleRevertToOriginal() {
    setHistory([initialChart]);
    setHistoryIndex(0);
    setSaveStatus('saved');
    clearActiveSession(draftScope);
    setRestoredBannerVisible(false);
  }

  function handleOpenHistory() {
    const songId = chart.id || initialChart.id || 'new';
    const list = getDraftSnapshots(songId, draftScope);
    setDraftSnapshots(list);
    setHistoryModalOpen(true);
  }

  function handleRestoreSnapshot(snap: DraftSnapshot) {
    updateChart(snap.chart);
    setHistoryModalOpen(false);
    setRestoredBannerVisible(false);
  }

  function handleClearHistory() {
    const songId = chart.id || initialChart.id || 'new';
    clearDraftHistory(songId, draftScope);
    setDraftSnapshots([]);
  }

  const matchingFolders = useMemo(() => {
    return folders.filter((f) => !f.mode || f.mode === libraryMode);
  }, [folders, libraryMode]);

  // Keep target folder choice synced when folders or choice changes
  useEffect(() => {
    if (destinationChoice === 'folder') {
      const exists = matchingFolders.some((f) => f.id === selectedTargetFolderId);
      if (!exists && matchingFolders.length > 0) {
        setSelectedTargetFolderId(matchingFolders[0].id);
      }
    }
  }, [destinationChoice, matchingFolders, selectedTargetFolderId]);

  // Save execution handler
  async function executeSave(targetFolderId?: string | null, shouldClose = false) {
    setSaveStatus('saving');
    try {
      if (onSave) {
        await onSave(chart, targetFolderId);
      }
      setLastSavedChart(chart);
      setSaveStatus('saved');
      clearActiveSession(draftScope);
      setRestoredBannerVisible(false);
      setSaveDestinationModalOpen(false);
      if ((shouldClose || isPendingCloseAfterSave) && onClose) {
        onClose();
      } else {
        setSaveConfirmToast(`Saved "${chart.title || 'Untitled'}"`);
        if (saveToastTimerRef.current) window.clearTimeout(saveToastTimerRef.current);
        saveToastTimerRef.current = window.setTimeout(() => setSaveConfirmToast(null), 3000);
      }
    } catch {
      setSaveStatus('draft');
    }
  }

  function handleSaveClick() {
    if (readOnly) return;
    if (folderId === undefined) {
      setIsPendingCloseAfterSave(false);
      setSaveDestinationModalOpen(true);
      return;
    }
    void executeSave(folderId);
  }

  function handleCloseClick() {
    if (isLiveSync || readOnly || !isDirty) {
      clearActiveSession(draftScope);
      if (onClose) onClose();
      return;
    }
    // Only show confirmation dialog when there are unsaved changes
    setUnsavedConfirmModalOpen(true);
  }

  function handleConfirmSaveDestination() {
    if (destinationChoice === 'root') {
      void executeSave(null, isPendingCloseAfterSave);
    } else if (destinationChoice === 'folder') {
      void executeSave(selectedTargetFolderId || null, isPendingCloseAfterSave);
    } else if (destinationChoice === 'new_folder') {
      const trimmed = newFolderNameInput.trim();
      if (!trimmed) {
        alert('Please enter a folder name');
        return;
      }
      void executeSave('new:' + trimmed, isPendingCloseAfterSave);
    }
  }

  // -------------------------------------------------------------------------
  // BAR NAVIGATION & CHORD INPUT
  // -------------------------------------------------------------------------
  const advanceToNextBar = useCallback(() => {
    if (!selectedBar) return;
    const sIdx = chart.sections.findIndex((s) => s.id === selectedBar.sectionId);
    if (sIdx === -1) return;
    const sec = chart.sections[sIdx];
    const lIdx = sec.lines.findIndex((l) => l.id === selectedBar.lineId);
    if (lIdx === -1) return;
    const line = sec.lines[lIdx];
    const bIdx = line.bars.findIndex((b) => b.id === selectedBar.barId);

    // If there is a next bar in current line
    if (bIdx + 1 < line.bars.length) {
      setSelectedBar({ sectionId: sec.id, lineId: line.id, barId: line.bars[bIdx + 1].id });
      return;
    }

    // If there is a next line in current section
    if (lIdx + 1 < sec.lines.length) {
      const nextLine = sec.lines[lIdx + 1];
      if (nextLine.bars.length > 0) {
        setSelectedBar({ sectionId: sec.id, lineId: nextLine.id, barId: nextLine.bars[0].id });
        return;
      }
    }

    // If there is a next section
    if (sIdx + 1 < chart.sections.length) {
      const nextSec = chart.sections[sIdx + 1];
      const nextLine = nextSec.lines[0];
      if (nextLine && nextLine.bars.length > 0) {
        setSelectedBar({ sectionId: nextSec.id, lineId: nextLine.id, barId: nextLine.bars[0].id });
        return;
      }
    }

    // If at the end of the last line and no more lines or sections, automatically add a new line:
    if (!readOnly) {
      const lastChordLine = [...sec.lines].reverse().find((l) => !l.isTextLine && l.bars && l.bars.length > 0);
      const defaultBarsCount = (line.bars && line.bars.length > 0) ? line.bars.length : (lastChordLine?.bars.length || 4);
      const newLine = createLine(defaultBarsCount || 4);
      const nextSections = chart.sections.map((s) => {
        if (s.id !== sec.id) return s;
        return {
          ...s,
          lines: [...s.lines, newLine],
        };
      });
      updateChart({ ...chart, sections: nextSections });
      if (newLine.bars && newLine.bars[0]) {
        setSelectedBar({
          sectionId: sec.id,
          lineId: newLine.id,
          barId: newLine.bars[0].id,
        });
      }
    }
  }, [chart, readOnly, selectedBar, updateChart]);

  const goToPrevBar = useCallback(() => {
    if (!selectedBar) return;
    const sIdx = chart.sections.findIndex((s) => s.id === selectedBar.sectionId);
    if (sIdx === -1) return;
    const sec = chart.sections[sIdx];
    const lIdx = sec.lines.findIndex((l) => l.id === selectedBar.lineId);
    if (lIdx === -1) return;
    const line = sec.lines[lIdx];
    const bIdx = line.bars.findIndex((b) => b.id === selectedBar.barId);

    if (bIdx > 0) {
      setSelectedBar({ sectionId: sec.id, lineId: line.id, barId: line.bars[bIdx - 1].id });
    } else if (lIdx > 0) {
      const prevLine = sec.lines[lIdx - 1];
      if (prevLine.bars.length > 0) {
        setSelectedBar({ sectionId: sec.id, lineId: prevLine.id, barId: prevLine.bars[prevLine.bars.length - 1].id });
      }
    } else if (sIdx > 0) {
      const prevSec = chart.sections[sIdx - 1];
      const prevLine = prevSec.lines[prevSec.lines.length - 1];
      if (prevLine && prevLine.bars.length > 0) {
        setSelectedBar({ sectionId: prevSec.id, lineId: prevLine.id, barId: prevLine.bars[prevLine.bars.length - 1].id });
      }
    }
  }, [chart.sections, selectedBar]);

  // Auto-scroll active bar into view both horizontally and vertically inside its scroll container (mobile + desktop)
  useEffect(() => {
    if (!selectedBar?.barId) return;

    const timer = setTimeout(() => {
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(`[data-bar-id="${selectedBar.barId}"]`));
      const el = candidates.find((node) => {
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }) ?? candidates[0];
      if (!el) return;

      const findScrollParent = (node: HTMLElement, axis: 'x' | 'y'): HTMLElement | null => {
        let cur = node.parentElement;
        while (cur && cur !== document.body && cur !== document.documentElement) {
          const style = window.getComputedStyle(cur);
          const overflow = axis === 'x' ? style.overflowX : style.overflowY;
          const canScroll =
            (overflow === 'auto' || overflow === 'scroll') &&
            (axis === 'x' ? cur.scrollWidth > cur.clientWidth + 2 : cur.scrollHeight > cur.clientHeight + 2);
          if (canScroll) return cur;
          cur = cur.parentElement;
        }
        return null;
      };

      const elRect = el.getBoundingClientRect();

      // 1. Horizontal scroll within nearest horizontally scrollable container (.mobileBarsScrollRow or desktop parchment pane)
      const scrollParentX = findScrollParent(el, 'x');
      if (scrollParentX) {
        const parentRect = scrollParentX.getBoundingClientRect();
        if (elRect.left < parentRect.left + 24) {
          scrollParentX.scrollBy({ left: elRect.left - parentRect.left - 40, behavior: 'smooth' });
        } else if (elRect.right > parentRect.right - 24) {
          scrollParentX.scrollBy({ left: elRect.right - parentRect.right + 40, behavior: 'smooth' });
        }
      }

      // 2. Vertical scroll so the active bar stays in the visible band of its scroll container & viewport
      const scrollParentY = findScrollParent(el, 'y');
      const containerRect = scrollParentY?.getBoundingClientRect();
      const keypad = document.querySelector(`.${styles.dockedMobileKeypad}`);
      const keypadRect = keypad?.getBoundingClientRect();
      const keypadTop = keypadRect && keypadRect.height > 0 ? keypadRect.top : window.innerHeight;
      const header = document.querySelector(`.${styles.mobileHeader}`) || document.querySelector(`.${styles.desktopTopBar}`);
      const headerRect = header?.getBoundingClientRect();
      const headerBottom = headerRect && headerRect.height > 0 ? headerRect.bottom : 60;

      const safeTop = Math.max(headerBottom + 16, containerRect ? containerRect.top + 16 : 0);
      const safeBottom = Math.min(keypadTop - 24, containerRect ? containerRect.bottom - 20 : window.innerHeight - 24);

      if (elRect.top < safeTop) {
        const delta = elRect.top - safeTop;
        if (scrollParentY) {
          scrollParentY.scrollBy({ top: delta, behavior: 'smooth' });
        } else {
          window.scrollBy({ top: delta, behavior: 'smooth' });
        }
      } else if (elRect.bottom > safeBottom) {
        const delta = elRect.bottom - safeBottom + 16;
        if (scrollParentY) {
          scrollParentY.scrollBy({ top: delta, behavior: 'smooth' });
        } else {
          window.scrollBy({ top: delta, behavior: 'smooth' });
        }
      }
    }, 60);

    return () => clearTimeout(timer);
  }, [selectedBar?.barId]);

  function insertLineAfter(lines: ChartLine[], afterLineId: string | undefined, newLine: ChartLine): ChartLine[] {
    const idx = afterLineId ? lines.findIndex((l) => l.id === afterLineId) : -1;
    if (idx < 0) return [...lines, newLine];
    const next = [...lines];
    next.splice(idx + 1, 0, newLine);
    return next;
  }

  // Handle adding line: 8 empty bars (or selected bar count)
  const handleAddLineToSection = useCallback((targetSectionId?: string) => {
    if (readOnly) return;
    const sec = targetSectionId
      ? chart.sections.find((s) => s.id === targetSectionId) || activeSection
      : activeSection;
    if (!sec) return;

    // Look for the last chord line in the section to match bar count (ignoring text lines which have 0 bars)
    const lastChordLine = [...sec.lines].reverse().find((l) => !l.isTextLine && l.bars && l.bars.length > 0);
    const barCount =
      lastChordLine
        ? lastChordLine.bars.length
        : (mobileLineBarsChoice || 4);
    const newLine = createLine(barCount || 4);
    const afterLineId = selectedBar?.sectionId === sec.id ? selectedBar.lineId : undefined;
    const nextSections = chart.sections.map((s) => {
      if (s.id !== sec.id) return s;
      return {
        ...s,
        lines: insertLineAfter(s.lines, afterLineId, newLine),
      };
    });
    updateChart({ ...chart, sections: nextSections });
    if (newLine.bars && newLine.bars[0]) {
      setSelectedBar({
        sectionId: sec.id,
        lineId: newLine.id,
        barId: newLine.bars[0].id,
      });
    }
  }, [activeSection, chart, mobileLineBarsChoice, readOnly, selectedBar?.lineId, selectedBar?.sectionId, updateChart]);

  // Handle adding dedicated text line (e.g. Singing interlude, instrumental solo)
  const commitAddTextLine = useCallback((targetSectionId: string | undefined, cueName: string, initialText = 'Singing interlude') => {
    if (readOnly) return;
    const sec = targetSectionId
      ? chart.sections.find((s) => s.id === targetSectionId) || activeSection
      : activeSection;
    if (!sec) return;

    const newLine = createTextLine(initialText);
    const trimmedCue = cueName.trim();
    if (trimmedCue) {
      newLine.subsectionCue = trimmedCue;
    }
    const afterLineId = selectedBar?.sectionId === sec.id ? selectedBar.lineId : undefined;
    const nextSections = chart.sections.map((s) => {
      if (s.id !== sec.id) return s;
      return {
        ...s,
        lines: insertLineAfter(s.lines, afterLineId, newLine),
      };
    });
    updateChart({ ...chart, sections: nextSections });
    setSelectedBar({
      sectionId: sec.id,
      lineId: newLine.id,
      barId: '',
    });
  }, [activeSection, chart, readOnly, selectedBar?.lineId, selectedBar?.sectionId, updateChart]);

  const handleAddTextLineToSection = useCallback((targetSectionId?: string, initialText = 'Singing interlude') => {
    if (readOnly) return;
    const sec = targetSectionId
      ? chart.sections.find((s) => s.id === targetSectionId) || activeSection
      : activeSection;
    if (!sec) return;
    setNamePromptModal({
      kind: 'text',
      value: '',
      barCount: 4,
      sectionId: sec.id,
      initialText,
    });
  }, [activeSection, chart.sections, readOnly]);

  // Update text content of a text line
  const handleUpdateLineText = useCallback((sectionId: string, lineId: string, text: string) => {
    if (readOnly) return;
    const nextSections = chart.sections.map((s) => {
      if (s.id !== sectionId) return s;
      return {
        ...s,
        lines: s.lines.map((l) => (l.id === lineId ? { ...l, isTextLine: true, text } : l)),
      };
    });
    updateChart({ ...chart, sections: nextSections });
  }, [chart, readOnly, updateChart]);

  // Convert an existing chord line to a text line
  const handleConvertLineToText = useCallback((sectionId: string, lineId: string, text = 'Singing interlude') => {
    if (readOnly) return;
    const nextSections = chart.sections.map((s) => {
      if (s.id !== sectionId) return s;
      return {
        ...s,
        lines: s.lines.map((l) => (l.id === lineId ? { ...l, isTextLine: true, text, bars: [] } : l)),
      };
    });
    updateChart({ ...chart, sections: nextSections });
    if (selectedBar?.lineId === lineId) {
      setSelectedBar(null);
    }
  }, [chart, readOnly, selectedBar?.lineId, updateChart]);

  // Convert a text line back to chord bars
  const handleConvertLineToBars = useCallback((sectionId: string, lineId: string, barCount = 8) => {
    if (readOnly) return;
    const fresh = createLine(barCount);
    const nextSections = chart.sections.map((s) => {
      if (s.id !== sectionId) return s;
      return {
        ...s,
        lines: s.lines.map((l) => {
          if (l.id !== lineId) return l;
          return {
            ...l,
            isTextLine: false,
            text: undefined,
            bars: fresh.bars,
            startSeparator: '||' as const,
          };
        }),
      };
    });
    updateChart({ ...chart, sections: nextSections });
    if (fresh.bars && fresh.bars[0]) {
      setSelectedBar({
        sectionId,
        lineId,
        barId: fresh.bars[0].id,
      });
    }
  }, [chart, readOnly, updateChart]);

  function handleSetLineBars(sectionId: string, targetCount: 8 | 4 | 2) {
    if (readOnly) return;
    setMobileLineBarsChoice(targetCount);

    const targetSec = chart.sections.find((s) => s.id === sectionId);
    if (!targetSec) return;

    // Line to adjust: if a line in targetSec is selected and is not a text line, adjust that line; otherwise adjust the last chord line
    const targetLine =
      (selectedBar?.sectionId === sectionId && targetSec.lines.find((l) => l.id === selectedBar.lineId && !l.isTextLine && l.bars && l.bars.length > 0)) ||
      [...targetSec.lines].reverse().find((l) => !l.isTextLine && l.bars && l.bars.length > 0) ||
      targetSec.lines[targetSec.lines.length - 1];

    if (!targetLine || targetLine.isTextLine || !targetLine.bars) return;

    let newBars = [...targetLine.bars];
    if (newBars.length < targetCount) {
      // Add bars to the right on the same line
      while (newBars.length < targetCount) {
        const nextIdx = newBars.length;
        const isGroupEnd = (nextIdx + 1) % 4 === 0 || nextIdx === targetCount - 1;
        newBars.push(createEmptyBar('', isGroupEnd ? '||' : '|'));
      }
      if (newBars.length > 0) {
        newBars[newBars.length - 1] = {
          ...newBars[newBars.length - 1],
          separator: '||',
        };
      }
    } else if (newBars.length > targetCount) {
      newBars = newBars.slice(0, targetCount);
      if (newBars.length > 0) {
        const lastSep = newBars[newBars.length - 1].separator;
        const closingSep = lastSep === ':||' || lastSep === ':||:' ? lastSep : '||';
        newBars[newBars.length - 1] = {
          ...newBars[newBars.length - 1],
          separator: closingSep,
        };
      }
    }

    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((l) => {
          if (l.id !== targetLine.id) return l;
          return {
            ...l,
            bars: newBars,
          };
        }),
      };
    });

    updateChart({ ...chart, sections: nextSections });

    // Focus bar in adjusted line
    setSelectedBar({
      sectionId,
      lineId: targetLine.id,
      barId: newBars[0]?.id || '',
    });
  }

  function handleDeleteLine(sectionId: string, lineId: string) {
    if (readOnly) return;
    const targetSec = chart.sections.find((s) => s.id === sectionId);
    if (!targetSec) return;

    let nextSections: ChartSection[];
    // If the section only has 1 line and there are other sections, deleting this line removes the section!
    if (targetSec.lines.length <= 1 && chart.sections.length > 1) {
      nextSections = chart.sections.filter((s) => s.id !== sectionId);
    } else {
      nextSections = chart.sections.map((sec) => {
        if (sec.id !== sectionId) return sec;
        const remainingLines = sec.lines.filter((l) => l.id !== lineId);
        const fallbackLine = createLine(8);
        return {
          ...sec,
          lines: remainingLines.length > 0 ? remainingLines : [fallbackLine],
        };
      });
    }
    updateChart({ ...chart, sections: nextSections });

    // Update selected bar if it was in the deleted line
    if (selectedBar?.lineId === lineId || selectedBar?.sectionId === sectionId) {
      const fallbackSec = nextSections.find((s) => s.id === sectionId) || nextSections[0];
      const targetLine = fallbackSec?.lines.find((l) => !l.isTextLine && l.bars && l.bars.length > 0) || fallbackSec?.lines[0];
      if (fallbackSec && targetLine && targetLine.bars && targetLine.bars[0]) {
        setSelectedBar({ sectionId: fallbackSec.id, lineId: targetLine.id, barId: targetLine.bars[0].id });
      } else {
        setSelectedBar(null);
      }
    }
  }

  function handleAddSubsection(sectionId: string, lineId?: string, defaultBars: number = 4) {
    if (readOnly) return;
    setNamePromptModal({
      kind: 'subsection',
      value: '',
      barCount: defaultBars === 8 ? 8 : 4,
      sectionId,
      lineId,
    });
  }

  function commitAddSubsection(sectionId: string, cueName: string, lineId?: string, defaultBars: number = 4) {
    if (readOnly) return;
    const trimmedCue = cueName.trim();
    if (!trimmedCue) return;
    const targetSec = chart.sections.find((s) => s.id === sectionId);
    if (!targetSec) return;

    const targetLine = lineId
      ? targetSec.lines.find((l) => l.id === lineId)
      : selectedBar?.sectionId === sectionId
      ? targetSec.lines.find((l) => l.id === selectedBar.lineId)
      : null;

    const barCount = defaultBars || 4;

    const hasExistingContent = targetLine && !targetLine.isTextLine && (
      Boolean(targetLine.subsectionCue) ||
      (targetLine.bars && targetLine.bars.some((b) => b.chord && b.chord !== '–' && b.chord !== '-'))
    );

    let nextSections: ChartSection[];
    let newSelectedLineId = targetLine?.id;
    let newSelectedBarId = targetLine?.bars?.[0]?.id;

    if (!hasExistingContent && targetLine && !targetLine.isTextLine && targetLine.bars) {
      // Tag the existing blank line
      let updatedBars = targetLine.bars;
      if (barCount === 4 && targetLine.bars.length > 4) {
        updatedBars = targetLine.bars.slice(0, 4);
        updatedBars[3] = { ...updatedBars[3], separator: '||' };
      }
      nextSections = chart.sections.map((sec) => {
        if (sec.id !== sectionId) return sec;
        return {
          ...sec,
          lines: sec.lines.map((l) => (l.id === targetLine.id ? { ...l, subsectionCue: trimmedCue, bars: updatedBars } : l)),
        };
      });
      newSelectedBarId = updatedBars[0]?.id || '';
    } else {
      // Add a brand new subsection line with the selected bar count (default 4 bars)!
      const newLine = createLine(barCount || 4);
      newLine.subsectionCue = trimmedCue;
      newSelectedLineId = newLine.id;
      newSelectedBarId = newLine.bars?.[0]?.id;

      nextSections = chart.sections.map((sec) => {
        if (sec.id !== sectionId) return sec;
        return {
          ...sec,
          lines: insertLineAfter(sec.lines, targetLine?.id, newLine),
        };
      });
    }

    updateChart({ ...chart, sections: nextSections });
    if (newSelectedLineId && newSelectedBarId) {
      setSelectedBar({
        sectionId,
        lineId: newSelectedLineId,
        barId: newSelectedBarId,
      });
    }
  }

  function handleSubsectionCueChange(cue: string) {
    if (!activeSection || !activeLine || readOnly) return;
    const trimmed = cue.trim();
    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== activeSection.id) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== activeLine.id) return line;
          return {
            ...line,
            subsectionCue: trimmed ? trimmed : undefined,
          };
        }),
      };
    });
    updateChart({ ...chart, sections: nextSections });
  }

  const handleBackspace = useCallback(() => {
    if (!selectedBar || readOnly) return;
    if (!selectedBar.barId && activeLine) {
      const curText = activeLine.text ?? activeLine.lyricText ?? '';
      if (curText.length > 0) {
        handleUpdateLineText(selectedBar.sectionId, selectedBar.lineId, curText.slice(0, -1));
      }
      return;
    }
    const isTwoEvent = Boolean(activeBar?.events && activeBar.events.length >= 2);
    const evIdx = isTwoEvent ? Math.min(activeEventIndex, activeBar!.events!.length - 1) : 0;
    const curChord = isTwoEvent ? (activeBar!.events![evIdx]?.chord || '') : (activeBar?.chord || '');
    if (!curChord || curChord === '–' || curChord === '-') {
      goToPrevBar();
      return;
    }
    const nextChord = curChord.slice(0, -1);
    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== selectedBar.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== selectedBar.lineId) return line;
          return {
            ...line,
            bars: line.bars.map((bar) => {
              if (bar.id !== selectedBar.barId) return bar;
              if (!isTwoEvent) {
                return { ...bar, chord: nextChord };
              }
              const nextEvents = bar.events!.map((ev, idx) =>
                idx === evIdx ? { ...ev, chord: nextChord } : ev
              );
              const sorted = [...nextEvents].sort((a, b) => a.beat - b.beat);
              return {
                ...bar,
                events: nextEvents,
                chord: sorted.map((e) => e.chord).filter(Boolean).join('  '),
              };
            }),
          };
        }),
      };
    });
    updateChart({ ...chart, sections: nextSections });
  }, [activeBar?.chord, activeBar?.events, activeEventIndex, chart, goToPrevBar, readOnly, selectedBar, updateChart]);

  const handlePhysicalKeyInput = useCallback((key: string, isShift: boolean) => {
    if (!selectedBar || readOnly) return;
    const isTwoEvent = Boolean(activeBar?.events && activeBar.events.length >= 2);
    const evIdx = isTwoEvent ? Math.min(activeEventIndex, activeBar!.events!.length - 1) : 0;
    const curChord = isTwoEvent ? (activeBar!.events![evIdx]?.chord || '') : (activeBar?.chord || '');

    let nextChord = curChord;
    const lower = key.toLowerCase();
    const upper = key.toUpperCase();

    const segments = curChord ? curChord.split('/') : [''];
    const currentSegment = segments[segments.length - 1];

    if (!curChord || curChord === '–' || curChord === '-') {
      // First letter in a bar is ALWAYS CAPITAL root note (A-G) or '_' for beat rest
      if (['a', 'b', 'c', 'd', 'e', 'f', 'g'].includes(lower)) {
        nextChord = upper;
      } else if (key === '_') {
        nextChord = '_';
      }
    } else if (curChord.endsWith('/')) {
      // Root note after slash (A-G) or '_' for beat rest
      if (['a', 'b', 'c', 'd', 'e', 'f', 'g'].includes(lower)) {
        nextChord = curChord + upper;
      } else if (key === '_') {
        nextChord = curChord + '_';
      }
    } else {
      // Subsequent characters in the current segment
      if (lower === 'm' && !currentSegment.includes('m') && !currentSegment.toLowerCase().includes('maj')) {
        // 'm' for minor
        nextChord = curChord + 'm';
      } else if (lower === 'b' && !currentSegment.includes('b') && !currentSegment.includes('#')) {
        // 'b' for flat (e.g. Bb, Eb, Ab)
        nextChord = curChord + 'b';
      } else if (key === '#' || (key === '3' && isShift)) {
        if (!currentSegment.includes('#')) {
          nextChord = curChord + '#';
        }
      } else if (['7', '6', '9', '4', '2', '5', '1', '3'].includes(key)) {
        nextChord = curChord + key;
      } else if (key === '/') {
        // Add slash to start next chord in the bar (supports e.g. Dm/F#m/A/Gm)
        if (currentSegment && !curChord.endsWith('/')) {
          nextChord = curChord + '/';
        }
      } else if (key === '+') {
        nextChord = curChord + '+';
      } else if (key === '=') {
        nextChord = curChord + '+';
      } else if (key === '-') {
        nextChord = '–';
      } else if (key === '_') {
        if (segments.length > 1) {
          segments[segments.length - 1] = '_';
          nextChord = segments.join('/');
        } else {
          nextChord = '_';
        }
      } else if (['a', 'b', 'c', 'd', 'e', 'f', 'g'].includes(lower)) {
        // Typing another root replaces the current segment's root
        if (segments.length > 1) {
          segments[segments.length - 1] = upper;
          nextChord = segments.join('/');
        } else {
          nextChord = upper;
        }
      }
    }

    if (nextChord !== curChord) {
      const nextSections = chart.sections.map((sec) => {
        if (sec.id !== selectedBar.sectionId) return sec;
        return {
          ...sec,
          lines: sec.lines.map((line) => {
            if (line.id !== selectedBar.lineId) return line;
            return {
              ...line,
              bars: line.bars.map((bar) => {
                if (bar.id !== selectedBar.barId) return bar;
                if (isTwoEvent && bar.events) {
                  const nextEvents = bar.events.map((ev, idx) =>
                    idx === evIdx ? { ...ev, chord: nextChord } : ev
                  );
                  const sorted = [...nextEvents].sort((a, b) => a.beat - b.beat);
                  return {
                    ...bar,
                    events: nextEvents,
                    chord: sorted.map((e) => e.chord).filter(Boolean).join('  '),
                  };
                }
                return { ...bar, chord: nextChord };
              }),
            };
          }),
        };
      });
      updateChart({ ...chart, sections: nextSections });
    }
  }, [activeBar?.chord, chart, readOnly, selectedBar, updateChart]);

  // Keyboard shortcuts and physical typing listener
  const lastEnterTime = useRef(0);
  const lastNextBarTap = useRef(0);

  useEffect(() => {
    if (isFullScreen) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveClick();
        return;
      }

      // Single Enter = Next Bar; Double Enter = Next Line!
      // When a text line is selected (e.g. after tapping a chord button), Enter adds a newline in that same text box.
      if (e.key === 'Enter') {
        e.preventDefault();
        if (selectedBar && activeLine?.isTextLine && !readOnly) {
          const curText = activeLine.text ?? activeLine.lyricText ?? '';
          handleUpdateLineText(selectedBar.sectionId, selectedBar.lineId, `${curText}\n`);
          return;
        }
        const now = Date.now();
        if (now - lastEnterTime.current < 450) {
          handleAddLineToSection();
          lastEnterTime.current = 0;
        } else {
          advanceToNextBar();
          lastEnterTime.current = now;
        }
        return;
      }

      if (e.key === 'Tab' || e.key === ' ') {
        e.preventDefault();
        advanceToNextBar();
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        advanceToNextBar();
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToPrevBar();
        return;
      }

      if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
        return;
      }

      if (e.key === 'Delete') {
        e.preventDefault();
        handleClearBar();
        return;
      }

      // Physical chord typing
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
        handlePhysicalKeyInput(e.key, e.shiftKey);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullScreen, handleUndo, handleRedo, advanceToNextBar, goToPrevBar, handleBackspace, handleAddLineToSection, handlePhysicalKeyInput]);

  function handleNextBarTap() {
    const now = Date.now();
    if (now - lastNextBarTap.current < 450) {
      // Double tap creates next line!
      handleAddLineToSection();
      lastNextBarTap.current = 0;
    } else {
      advanceToNextBar();
      lastNextBarTap.current = now;
    }
  }

  function handleChordInput(token: string) {
    if (readOnly) return;

    let targetSectionId = selectedBar?.sectionId;
    let targetLineId = selectedBar?.lineId;
    let targetBarId = selectedBar?.barId;

    // If a Text line is currently selected (barId === ''), insert chord tokens into the text line
    if (targetSectionId && targetLineId && !targetBarId) {
      const targetSec = chart.sections.find((s) => s.id === targetSectionId);
      const targetLine = targetSec?.lines.find((l) => l.id === targetLineId);
      const isTextTarget = Boolean(
        targetLine && (targetLine.isTextLine || (!targetLine.bars?.length && (targetLine.text !== undefined || targetLine.lyricText !== undefined)))
      );
      if (isTextTarget && targetLine) {
        const curText = targetLine.text ?? targetLine.lyricText ?? '';
        if (token === 'Clear') {
          handleUpdateLineText(targetSectionId, targetLineId, '');
          return;
        }
        let modToken = token;
        if (modToken === 'Maj7' || modToken === 'maj7' || modToken === 'Δ' || modToken === 'Δ7') {
          modToken = 'Δ';
        } else if (modToken === 'maj9') {
          modToken = 'Δ9';
        } else if (modToken === 'dim' || modToken === '°') {
          modToken = '°';
        } else if (modToken === 'dim7') {
          modToken = '°7';
        } else if (modToken === 'aug' || modToken === '+') {
          modToken = '+';
        } else if (modToken === '#') {
          modToken = '♯';
        } else if (modToken === 'b') {
          modToken = '♭';
        }
        const isRoot = ['C', 'D', 'E', 'F', 'G', 'A', 'B'].includes(modToken);
        const needsSpace =
          isRoot &&
          curText.length > 0 &&
          !/[\s/(\n]$/.test(curText);
        const nextText = curText + (needsSpace ? ' ' : '') + modToken;
        handleUpdateLineText(targetSectionId, targetLineId, nextText);
        return;
      }
    }

    // Robust fallback: if no bar is currently selected, select the first bar automatically
    if (!targetSectionId || !targetLineId || !targetBarId) {
      const firstSec = chart.sections[0];
      const firstLineWithBars = firstSec?.lines.find((l) => !l.isTextLine && l.bars && l.bars.length > 0);
      const firstB = firstLineWithBars?.bars[0];
      if (firstSec && firstLineWithBars && firstB) {
        targetSectionId = firstSec.id;
        targetLineId = firstLineWithBars.id;
        targetBarId = firstB.id;
        setSelectedBar({ sectionId: firstSec.id, lineId: firstLineWithBars.id, barId: firstB.id });
      } else {
        return;
      }
    }

    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== targetSectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== targetLineId) return line;
          return {
            ...line,
            bars: line.bars.map((bar) => {
              if (bar.id !== targetBarId) return bar;

              const isTwoEvent = Boolean(bar.events && bar.events.length >= 2);
              const evIdx = isTwoEvent ? Math.min(activeEventIndex, bar.events!.length - 1) : 0;
              let nextChord = isTwoEvent ? (bar.events![evIdx]?.chord || '') : (bar.chord || '');
              if (nextChord === '–' || nextChord === '-') nextChord = '';

              const applyBarUpdate = (updatedSingleChord: string): ChartBar => {
                if (!isTwoEvent) {
                  return { ...bar, chord: updatedSingleChord };
                }
                const nextEvents = bar.events!.map((ev, idx) =>
                  idx === evIdx ? { ...ev, chord: updatedSingleChord } : ev
                );
                const sorted = [...nextEvents].sort((a, b) => a.beat - b.beat);
                return {
                  ...bar,
                  events: nextEvents,
                  chord: sorted.map((e) => e.chord).filter(Boolean).join('  '),
                };
              };

              // Root notes (C, D, E, F, G, A, B)
              if (['C', 'D', 'E', 'F', 'G', 'A', 'B'].includes(token)) {
                if (nextChord.endsWith('/')) {
                  // After slash, append the new root note (e.g. "A/" + "B" -> "A/B")
                  nextChord = nextChord + token;
                } else if (!nextChord) {
                  nextChord = token;
                } else {
                  // Replace current active root note or last chord in slash chain
                  const lastSlashIdx = nextChord.lastIndexOf('/');
                  if (lastSlashIdx >= 0) {
                    nextChord = nextChord.slice(0, lastSlashIdx + 1) + token;
                  } else {
                    nextChord = token;
                  }
                }
                return applyBarUpdate(nextChord);
              }

              if (token === 'Clear') {
                return applyBarUpdate('');
              }

              if (token === '–' || token === '-' || token === '%') {
                return applyBarUpdate(token);
              }

              if (token === '_') {
                if (nextChord.endsWith('/')) {
                  return applyBarUpdate(nextChord + '_');
                }
                if (!nextChord) {
                  return applyBarUpdate('_');
                }
                const lastSlashIdx = nextChord.lastIndexOf('/');
                if (lastSlashIdx >= 0) {
                  return applyBarUpdate(nextChord.slice(0, lastSlashIdx + 1) + '_');
                }
                return applyBarUpdate('_');
              }

              if (token === '/') {
                // RULE: Slash cannot come first in the bar, and cannot be duplicate (//)
                if (!nextChord || nextChord.endsWith('/')) {
                  return bar;
                }
                nextChord = nextChord + '/';
                return applyBarUpdate(nextChord);
              }

              // MODIFIERS & EXTENSIONS:
              // RULE: Additional chords (6th, 7th, 9th, dim, aug, Maj7, m, sus, etc.)
              // DO NOT COME FIRST IN THE BAR (must have a root note first!)
              if (!nextChord || nextChord.endsWith('/')) {
                // Reject! Cannot add modifier/extension without a root note first.
                return bar;
              }

              // Normalize modifier tokens
              let modToken = token;
              if (modToken === 'Maj7' || modToken === 'Δ' || modToken === 'Δ7') {
                modToken = 'maj7';
              } else if (modToken === '°') {
                modToken = 'dim';
              } else if (modToken === '+') {
                modToken = 'aug';
              }

              nextChord = nextChord + modToken;
              return applyBarUpdate(nextChord);
            }),
          };
        }),
      };
    });

    updateChart({ ...chart, sections: nextSections });
  }

  function handleClearBar() {
    handleChordInput('Clear');
  }

  function handleToggleTwoChordBar() {
    if (!selectedBar || readOnly || !activeBar) return;
    const totalBeats = getBeatsPerBar(chart.timeSignature);
    const defaultSecondBeat = totalBeats === 4 ? 3 : totalBeats === 6 ? 4 : 2;
    const hasTwo = Boolean(activeBar.events && activeBar.events.length >= 2);
    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== selectedBar.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== selectedBar.lineId) return line;
          return {
            ...line,
            bars: line.bars.map((bar) => {
              if (bar.id !== selectedBar.barId) return bar;
              if (hasTwo) {
                const firstChord = bar.events?.[0]?.chord || '';
                return { ...bar, events: undefined, chord: firstChord };
              }
              const ev1 = { id: generateId(), chord: bar.chord || '', beat: 1 };
              const ev2 = { id: generateId(), chord: '', beat: defaultSecondBeat };
              return {
                ...bar,
                events: [ev1, ev2],
                chord: ev1.chord,
              };
            }),
          };
        }),
      };
    });
    setActiveEventIndex(hasTwo ? 0 : 1);
    updateChart({ ...chart, sections: nextSections });
  }

  function handleUpdateEventBeat(eventIndex: number, beat: number) {
    if (!selectedBar || readOnly) return;
    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== selectedBar.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== selectedBar.lineId) return line;
          return {
            ...line,
            bars: line.bars.map((bar) => {
              if (bar.id !== selectedBar.barId || !bar.events) return bar;
              const nextEvents = bar.events.map((ev, idx) =>
                idx === eventIndex ? { ...ev, beat } : ev
              );
              const sorted = [...nextEvents].sort((a, b) => a.beat - b.beat);
              return {
                ...bar,
                events: nextEvents,
                chord: sorted.map((e) => e.chord).filter(Boolean).join('  '),
              };
            }),
          };
        }),
      };
    });
    updateChart({ ...chart, sections: nextSections });
  }

  function handleDeleteSelectedBar() {
    if (!selectedBar || readOnly) return;

    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== selectedBar.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== selectedBar.lineId) return line;
          return {
            ...line,
            bars: line.bars.filter((b) => b.id !== selectedBar.barId),
          };
        }),
      };
    });

    updateChart({ ...chart, sections: nextSections });
    // Advance selection
    advanceToNextBar();
  }

  function handleAddBarToLine() {
    if (!selectedBar || readOnly) return;

    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== selectedBar.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== selectedBar.lineId) return line;
          const newBar = createEmptyBar('', '||');
          const updatedExistingBars = line.bars.map((b, idx) => {
            if (idx === line.bars.length - 1) {
              const isGroupEnd = (idx + 1) % 4 === 0;
              return {
                ...b,
                separator: ((b.separator === ':||' || b.separator === ':||:' || b.separator === '||:') ? b.separator : (isGroupEnd ? '||' : '|')) as BarSeparator,
              };
            }
            return b;
          });
          return {
            ...line,
            bars: [...updatedExistingBars, newBar],
          };
        }),
      };
    });

    updateChart({ ...chart, sections: nextSections });
  }

  function handleAdd2BarsToLine() {
    if (!selectedBar || readOnly) return;

    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== selectedBar.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== selectedBar.lineId) return line;
          const b1 = createEmptyBar('', '|');
          const b2 = createEmptyBar('', '||');
          return {
            ...line,
            bars: [...line.bars, b1, b2],
          };
        }),
      };
    });

    updateChart({ ...chart, sections: nextSections });
  }

  function handleSeparatorChange(sep: BarSeparator) {
    if (!selectedBar || readOnly) return;

    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== selectedBar.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== selectedBar.lineId) return line;
          const barIdx = line.bars.findIndex((b) => b.id === selectedBar.barId);
          if (barIdx < 0) return line;

          let nextStartSep = line.startSeparator || '||';

          // When Bar 0 is selected and user chooses start repeat, apply to line start
          if (barIdx === 0) {
            if (sep === '||:' || sep === '|:') {
              nextStartSep = '||:';
              const nextBars = line.bars.map((bar, i) => {
                if (i === 0) {
                  return { ...bar, separator: (bar.separator === '||:' ? '|' : (bar.separator || '|')) as BarSeparator };
                }
                return bar;
              });
              return {
                ...line,
                startSeparator: nextStartSep,
                bars: nextBars,
              };
            } else if (sep === '||' && (nextStartSep === '||:' || nextStartSep === '|:')) {
              nextStartSep = '||';
            }
          }

          // Otherwise update the selected bar's separator (trailing barline)
          const nextBars = line.bars.map((bar) => {
            if (bar.id !== selectedBar.barId) return bar;
            return { ...bar, separator: sep };
          });

          return {
            ...line,
            startSeparator: nextStartSep,
            bars: nextBars,
          };
        }),
      };
    });

    updateChart({ ...chart, sections: nextSections });
  }

  function handleToggleLineStartRepeat(sectionId: string, lineId: string) {
    if (readOnly) return;
    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== lineId) return line;
          const current = line.startSeparator || '||';
          const next: BarSeparator = current === '||:' ? '||' : '||:';
          const nextBars = line.bars.map((bar, idx) => {
            if (idx === 0 && bar.separator === '||:') {
              return { ...bar, separator: '|' as BarSeparator };
            }
            return bar;
          });
          return {
            ...line,
            startSeparator: next,
            bars: nextBars,
          };
        }),
      };
    });
    updateChart({ ...chart, sections: nextSections });
  }

  function handleCycleBarSeparator(sectionId: string, lineId: string, barId: string) {
    if (readOnly) return;
    const nextSections = chart.sections.map((sec) => {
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
            bars: line.bars.map((bar) => {
              if (bar.id !== barId) return bar;
              return { ...bar, separator: nextSep };
            }),
          };
        }),
      };
    });
    updateChart({ ...chart, sections: nextSections });
  }

  function handleToggleStartRepeat() {
    if (!selectedBar || !activeLine || readOnly) return;
    const barIdx = activeLine.bars.findIndex((b) => b.id === selectedBar.barId);
    if (barIdx === 0) {
      handleToggleLineStartRepeat(selectedBar.sectionId, selectedBar.lineId);
    } else if (barIdx > 0) {
      const prevBar = activeLine.bars[barIdx - 1];
      const isGroupEnd = barIdx % 4 === 0;
      const current = prevBar.separator || (isGroupEnd ? '||' : '|');
      const nextSep: BarSeparator = current === '||:' ? (isGroupEnd ? '||' : '|') : '||:';

      const nextSections = chart.sections.map((sec) => {
        if (sec.id !== selectedBar.sectionId) return sec;
        return {
          ...sec,
          lines: sec.lines.map((line) => {
            if (line.id !== selectedBar.lineId) return line;
            return {
              ...line,
              bars: line.bars.map((bar, i) => {
                if (i === barIdx - 1) return { ...bar, separator: nextSep };
                return bar;
              }),
            };
          }),
        };
      });
      updateChart({ ...chart, sections: nextSections });
    }
  }

  function handleToggleEndRepeat() {
    if (!selectedBar || !activeLine || readOnly) return;
    const barIdx = activeLine.bars.findIndex((b) => b.id === selectedBar.barId);
    if (barIdx < 0) return;
    const currentBar = activeLine.bars[barIdx];
    const isGroupEnd = (barIdx + 1) % 4 === 0 || barIdx === activeLine.bars.length - 1;
    const current = currentBar.separator || (isGroupEnd ? '||' : '|');
    const nextSep: BarSeparator = current === ':||' ? (isGroupEnd ? '||' : '|') : ':||';

    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== selectedBar.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== selectedBar.lineId) return line;
          return {
            ...line,
            bars: line.bars.map((bar) => {
              if (bar.id !== selectedBar.barId) return bar;
              return { ...bar, separator: nextSep };
            }),
          };
        }),
      };
    });
    updateChart({ ...chart, sections: nextSections });
  }

  // -------------------------------------------------------------------------
  // SECTION OPERATIONS (ADD, DUPLICATE, DELETE, MOVE UP/DOWN, MERGE)
  // -------------------------------------------------------------------------
  function handleAddSection(barCount?: 8 | 4 | React.MouseEvent) {
    if (readOnly) return;
    const count: 8 | 4 = typeof barCount === 'number' ? barCount : 8;
    setNamePromptModal({
      kind: 'section',
      value: '',
      barCount: count,
    });
  }

  function commitAddSection(sectionName: string, count: 8 | 4 = 8) {
    if (readOnly) return;
    const resolvedName = sectionName.trim() || `Section ${chart.sections.length + 1}`;
    const newSec = createSection(resolvedName, count, chart.sections.length);
    newSec.color = pickNextSectionColor(chart.sections);
    const secIdx = selectedBar?.sectionId
      ? chart.sections.findIndex((s) => s.id === selectedBar.sectionId)
      : -1;

    let nextSections: ChartSection[];
    if (secIdx >= 0) {
      const targetSec = chart.sections[secIdx];
      const lineIdx = selectedBar?.lineId
        ? targetSec.lines.findIndex((l) => l.id === selectedBar.lineId)
        : -1;
      nextSections = [...chart.sections];
      if (lineIdx >= 0 && lineIdx < targetSec.lines.length - 1) {
        const beforeLines = targetSec.lines.slice(0, lineIdx + 1);
        const afterLines = targetSec.lines.slice(lineIdx + 1);
        const splitNewSec: ChartSection = {
          ...newSec,
          lines: [...newSec.lines, ...afterLines],
        };
        nextSections.splice(secIdx, 1, { ...targetSec, lines: beforeLines }, splitNewSec);
      } else {
        nextSections.splice(secIdx + 1, 0, newSec);
      }
    } else {
      nextSections = [...chart.sections, newSec];
    }

    updateChart({
      ...chart,
      sections: nextSections,
    });
    // Target the first bar of new section
    setSelectedBar({
      sectionId: newSec.id,
      lineId: newSec.lines[0].id,
      barId: newSec.lines[0].bars[0].id,
    });
    setMobileLineBarsChoice(count);
  }

  function handleStartSectionAtLine(sectionId: string, lineId: string) {
    if (readOnly) return;
    const index = chart.sections.findIndex((section) => section.id === sectionId);
    const section = chart.sections[index];
    const lineIndex = section?.lines.findIndex((line) => line.id === lineId) ?? -1;
    if (lineIndex <= 0) return;

    const newSection: ChartSection = {
      id: generateId(),
      name: `Section ${chart.sections.length + 1}`,
      color: pickNextSectionColor(chart.sections),
      lines: section.lines.slice(lineIndex),
    };
    const sections = [...chart.sections];
    sections.splice(index, 1, { ...section, lines: section.lines.slice(0, lineIndex) }, newSection);
    updateChart({ ...chart, sections });
    if (selectedBar?.sectionId === sectionId && newSection.lines.some((line) => line.id === selectedBar.lineId)) {
      setSelectedBar({ ...selectedBar, sectionId: newSection.id });
    }
  }

  function handleDuplicateSection(targetSectionId?: string | React.MouseEvent) {
    const secId = typeof targetSectionId === 'string' ? targetSectionId : undefined;
    const secToDuplicate = secId
      ? chart.sections.find((s) => s.id === secId) || activeSection
      : activeSection;
    if (!secToDuplicate || readOnly) return;

    const dupSec: ChartSection = {
      ...secToDuplicate,
      id: generateId(),
      name: `${secToDuplicate.name} (Copy)`,
      lines: secToDuplicate.lines.map((line) => ({
        ...line,
        id: generateId(),
        bars: line.bars ? line.bars.map((b) => ({ ...b, id: generateId() })) : [],
      })),
    };

    const sIdx = chart.sections.findIndex((s) => s.id === secToDuplicate.id);
    const nextSections = [...chart.sections];
    nextSections.splice(sIdx + 1, 0, dupSec);
    updateChart({ ...chart, sections: nextSections });

    // Immediately focus on the first bar of the duplicated section
    const firstLineWithBars = dupSec.lines.find((l) => !l.isTextLine && l.bars && l.bars.length > 0);
    const firstBar = firstLineWithBars?.bars?.[0];
    if (firstLineWithBars && firstBar) {
      setSelectedBar({
        sectionId: dupSec.id,
        lineId: firstLineWithBars.id,
        barId: firstBar.id,
      });
    }
  }

  function handleDeleteSection(targetSectionId?: string | React.MouseEvent) {
    if (readOnly || chart.sections.length <= 1) return;
    const secId = typeof targetSectionId === 'string' ? targetSectionId : undefined;
    const secToDelete = secId
      ? chart.sections.find((s) => s.id === secId) || activeSection
      : activeSection;
    if (!secToDelete) return;

    const nextSections = chart.sections.filter((s) => s.id !== secToDelete.id);
    updateChart({ ...chart, sections: nextSections });
    const fallbackLine = nextSections[0]?.lines?.find((l) => !l.isTextLine && l.bars && l.bars.length > 0);
    const fallbackBar = fallbackLine?.bars?.[0];
    if (nextSections[0] && fallbackLine && fallbackBar) {
      setSelectedBar({
        sectionId: nextSections[0].id,
        lineId: fallbackLine.id,
        barId: fallbackBar.id,
      });
    }
  }

  function handleMoveSection(direction: 'up' | 'down') {
    if (readOnly) return;
    const sIdx = chart.sections.findIndex((s) => s.id === activeSection.id);
    if (sIdx === -1) return;
    const targetIdx = direction === 'up' ? sIdx - 1 : sIdx + 1;
    if (targetIdx < 0 || targetIdx >= chart.sections.length) return;

    const nextSections = [...chart.sections];
    const [moved] = nextSections.splice(sIdx, 1);
    nextSections.splice(targetIdx, 0, moved);
    updateChart({ ...chart, sections: nextSections });
  }

  function handleMergeSection() {
    if (readOnly) return;
    const sIdx = chart.sections.findIndex((s) => s.id === activeSection.id);
    if (sIdx <= 0) return; // Cannot merge the first section

    const prevSec = chart.sections[sIdx - 1];
    const mergedLines = [...prevSec.lines, ...activeSection.lines];

    const nextSections = chart.sections
      .filter((s) => s.id !== activeSection.id)
      .map((s) => (s.id === prevSec.id ? { ...s, lines: mergedLines } : s));

    updateChart({ ...chart, sections: nextSections });
  }

  function handleSectionNameChange(name: string) {
    if (!activeSection || readOnly) return;
    const nextSections = chart.sections.map((s) => (s.id === activeSection.id ? { ...s, name } : s));
    updateChart({ ...chart, sections: nextSections });
  }

  function handleSectionNameChangeById(sectionId: string, name: string) {
    if (readOnly) return;
    const nextSections = chart.sections.map((s) => (s.id === sectionId ? { ...s, name } : s));
    updateChart({ ...chart, sections: nextSections });
  }

  function handleSubsectionCueChangeById(sectionId: string, lineId: string, cue: string) {
    if (readOnly) return;
    const nextSections = chart.sections.map((s) => {
      if (s.id !== sectionId) return s;
      return {
        ...s,
        lines: s.lines.map((l) => (l.id === lineId ? { ...l, subsectionCue: cue } : l)),
      };
    });
    updateChart({ ...chart, sections: nextSections });
  }

  function handleSectionColorChange(color: string) {
    if (!activeSection || readOnly) return;
    const nextSections = chart.sections.map((s) => (s.id === activeSection.id ? { ...s, color } : s));
    updateChart({ ...chart, sections: nextSections });
    setShowColorDropdown(false);
  }

  function handleSubsectionColorChange(color?: string) {
    if (!activeSection || !activeLine || readOnly) return;
    const nextSections = chart.sections.map((s) => {
      if (s.id !== activeSection.id) return s;
      return {
        ...s,
        lines: s.lines.map((l) => (l.id === activeLine.id ? { ...l, subsectionColor: color } : l)),
      };
    });
    updateChart({ ...chart, sections: nextSections });
    setShowSubsectionColorDropdown(false);
  }

  // -------------------------------------------------------------------------
  // LINE NAVIGATION CUE / TEXT ANNOTATION MODAL
  // -------------------------------------------------------------------------
  const [lineCueModalOpen, setLineCueModalOpen] = useState(false);
  const [activeCueTarget, setActiveCueTarget] = useState<{ sectionId: string; lineId: string } | null>(null);
  const [cueInputVal, setCueInputVal] = useState('');

  function handleOpenLineCueModal(sectionId: string, lineId: string, currentCue?: string) {
    if (readOnly) return;
    setActiveCueTarget({ sectionId, lineId });
    setCueInputVal(currentCue || '');
    setLineCueModalOpen(true);
  }

  function handleSaveLineCue(val: string) {
    if (!activeCueTarget || readOnly) return;
    const trimmed = val.trim();
    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== activeCueTarget.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== activeCueTarget.lineId) return line;
          if (line.bars.length === 0) return line;
          const updatedBars = [...line.bars];
          const lastIdx = updatedBars.length - 1;
          updatedBars[lastIdx] = {
            ...updatedBars[lastIdx],
            cue: trimmed ? trimmed : undefined,
          };
          return {
            ...line,
            bars: updatedBars,
          };
        }),
      };
    });
    updateChart({ ...chart, sections: nextSections });
    setLineCueModalOpen(false);
    setActiveCueTarget(null);
  }

  function handleOpenTextModal() {
    if (selectedBar) {
      handleOpenLineCueModal(selectedBar.sectionId, selectedBar.lineId, activeBar?.cue);
    } else {
      setTextInputVal(activeBar?.cue || activeBar?.chord || '');
      setTextModalOpen(true);
    }
  }

  function handleSaveTextModal() {
    if (!selectedBar || readOnly) return;
    const val = textInputVal.trim();
    const nextSections = chart.sections.map((sec) => {
      if (sec.id !== selectedBar.sectionId) return sec;
      return {
        ...sec,
        lines: sec.lines.map((line) => {
          if (line.id !== selectedBar.lineId) return line;
          return {
            ...line,
            bars: line.bars.map((bar) => {
              if (bar.id !== selectedBar.barId) return bar;
              // If text is a cue like "Song...!" or chord notation
              if (val.endsWith('!') || val.startsWith('(') || val.includes('melody')) {
                return { ...bar, cue: val };
              }
              return { ...bar, chord: val };
            }),
          };
        }),
      };
    });
    updateChart({ ...chart, sections: nextSections });
    setTextModalOpen(false);
  }

  useEffect(() => {
    if (!isFullScreen) return;
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setIsFullScreen(false);
    }
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isFullScreen]);


  // Shared Modals (Save Destination, Unsaved Changes, Format Switch, Tab Paste, Text Annotations)
  const renderModals = () => (
    <>
      {/* In-App Section / Subsection Name Modal */}
      {namePromptModal && mounted && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: '1rem',
          }}
          onClick={() => setNamePromptModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              namePromptModal.kind === 'section'
                ? 'Name new section'
                : namePromptModal.kind === 'subsection'
                ? 'Name new subsection'
                : 'Name text line section'
            }
            style={{
              background: '#f5f1df',
              border: '2px solid #171717',
              borderRadius: '12px',
              padding: '1.15rem',
              width: '100%',
              maxWidth: '360px',
              color: '#171717',
              boxShadow: '4px 4px 0 #171717',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
              <h4 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 800 }}>
                {namePromptModal.kind === 'section'
                  ? 'Name New Section'
                  : namePromptModal.kind === 'subsection'
                  ? 'Name New Subsection'
                  : 'Name Text Line Section'}
              </h4>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setNamePromptModal(null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#171717',
                  fontSize: '1rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  padding: '0.15rem 0.35rem',
                }}
              >
                ✕
              </button>
            </div>
            <p style={{ margin: '0 0 0.65rem', fontSize: '0.8rem', color: '#52525b' }}>
              {namePromptModal.kind === 'section'
                ? 'Choose a quick label or type your own section name:'
                : namePromptModal.kind === 'subsection'
                ? 'Choose a quick cue or type your own subsection name:'
                : 'Optional section/cue label for this text line (or leave blank):'}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.75rem' }}>
              {(namePromptModal.kind === 'section'
                ? ['Intro', 'Song', 'Chorus', 'Verse', 'Bridge', 'Bg', 'Ap', 'Interlude', 'Outro']
                : namePromptModal.kind === 'subsection'
                ? ['Violin', 'Flute', 'Guitar', 'Piano', 'Strings', 'Sax', 'Bass', 'Singing', 'Bridge']
                : ['Adlib', 'Str adlib', 'Intro', 'Song', 'Chorus', 'Verse', 'Violin', 'Flute', 'Singing']
              ).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNamePromptModal((prev) => (prev ? { ...prev, value: preset } : prev))}
                  style={{
                    background: namePromptModal.value === preset ? '#b7ef16' : '#ffffff',
                    color: '#171717',
                    border: '1.5px solid #171717',
                    borderRadius: '999px',
                    padding: '0.2rem 0.6rem',
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              autoFocus
              value={namePromptModal.value}
              placeholder={
                namePromptModal.kind === 'section'
                  ? `e.g. Intro, Song, Chorus (or Section ${chart.sections.length + 1})`
                  : namePromptModal.kind === 'subsection'
                  ? 'e.g. Violin, Piano, Bridge...'
                  : 'e.g. Adlib, Str adlib, Song (optional)...'
              }
              onChange={(e) => setNamePromptModal((prev) => (prev ? { ...prev, value: e.target.value } : prev))}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setNamePromptModal(null);
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  const modal = namePromptModal;
                  if (modal.kind === 'section') {
                    commitAddSection(modal.value, modal.barCount);
                    setNamePromptModal(null);
                  } else if (modal.kind === 'subsection' && modal.sectionId && modal.value.trim()) {
                    commitAddSubsection(modal.sectionId, modal.value, modal.lineId, modal.barCount);
                    setNamePromptModal(null);
                  } else if (modal.kind === 'text') {
                    commitAddTextLine(modal.sectionId, modal.value, modal.initialText);
                    setNamePromptModal(null);
                  }
                }
              }}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '0.5rem 0.65rem',
                borderRadius: '8px',
                border: '1.5px solid #171717',
                background: '#ffffff',
                color: '#171717',
                fontSize: '0.9rem',
                fontWeight: 600,
                outline: 'none',
                marginBottom: '0.85rem',
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => setNamePromptModal(null)}
                style={{
                  background: '#ffffff',
                  color: '#171717',
                  border: '1.5px solid #171717',
                  borderRadius: '8px',
                  padding: '0.45rem 0.85rem',
                  fontSize: '0.84rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={namePromptModal.kind === 'subsection' && !namePromptModal.value.trim()}
                onClick={() => {
                  const modal = namePromptModal;
                  if (modal.kind === 'section') {
                    commitAddSection(modal.value, modal.barCount);
                    setNamePromptModal(null);
                  } else if (modal.kind === 'subsection' && modal.sectionId && modal.value.trim()) {
                    commitAddSubsection(modal.sectionId, modal.value, modal.lineId, modal.barCount);
                    setNamePromptModal(null);
                  } else if (modal.kind === 'text') {
                    commitAddTextLine(modal.sectionId, modal.value, modal.initialText);
                    setNamePromptModal(null);
                  }
                }}
                style={{
                  background: '#b7ef16',
                  color: '#171717',
                  border: '1.5px solid #171717',
                  borderRadius: '8px',
                  padding: '0.45rem 0.95rem',
                  fontSize: '0.84rem',
                  fontWeight: 800,
                  cursor: namePromptModal.kind === 'subsection' && !namePromptModal.value.trim() ? 'not-allowed' : 'pointer',
                  opacity: namePromptModal.kind === 'subsection' && !namePromptModal.value.trim() ? 0.5 : 1,
                  boxShadow: '2px 2px 0 #171717',
                }}
              >
                {namePromptModal.kind === 'section'
                  ? 'Add Section'
                  : namePromptModal.kind === 'subsection'
                  ? 'Add Subsection'
                  : 'Add Text Line'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Custom Text / Annotation Modal */}
      {textModalOpen && mounted && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
          onClick={() => setTextModalOpen(false)}
        >
          <div
            style={{
              background: '#251e18',
              border: '1.5px solid #d4af37',
              borderRadius: '10px',
              padding: '1.25rem',
              width: '320px',
              color: 'var(--nb-ink)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h4 style={{ margin: '0 0 0.5rem', fontSize: '1rem' }}>Enter Chord or Cue</h4>
            <p style={{ margin: '0 0 0.75rem', fontSize: '0.8rem', color: '#a89e90' }}>
              Type custom chord notation or an inline cue (e.g. Song...!, Violin melody):
            </p>
            <input
              type="text"
              value={textInputVal}
              onChange={(e) => setTextInputVal(e.target.value)}
              style={{
                width: '100%',
                background: 'var(--nb-soft)',
                border: '1px solid rgba(255,255,255,0.15)',
                borderRadius: '6px',
                padding: '0.5rem',
                color: '#ffffff',
                fontSize: '0.9rem',
                outline: 'none',
              }}
              autoFocus
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
              <button
                type="button"
                className={styles.fitBtn}
                onClick={() => setTextModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.saveBtnDark}
                onClick={handleSaveTextModal}
              >
                Apply
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal: Line Navigation Cue / Text Annotation */}
      {lineCueModalOpen && mounted && createPortal(
        <div
          className={styles.pasteModalOverlay}
          style={{ zIndex: 999999 }}
          onClick={() => setLineCueModalOpen(false)}
        >
          <div
            className={styles.pasteModalBox}
            style={{ maxWidth: '440px', zIndex: 1000000 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className={styles.pasteModalTitle}>
              <span>🔤</span> Section Navigation Cue
            </h3>
            <p className={styles.pasteModalDesc}>
              Add an annotation after this line to tell musicians where to navigate next (e.g. <em>Song...!</em>, <em>to Chorus</em>, <em>Fine</em>):
            </p>

            {/* Quick Section Jump Chips */}
            <div style={{ marginBottom: '0.85rem' }}>
              <div style={{ fontSize: '0.78rem', color: '#deb868', marginBottom: '0.4rem', fontWeight: 650 }}>
                Quick Navigate to Section:
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {chart.sections.map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setCueInputVal(`${sec.name}...!`)}
                    style={{
                      background: 'rgba(212, 175, 55, 0.12)',
                      border: '1px solid rgba(212, 175, 55, 0.35)',
                      borderRadius: '6px',
                      color: 'var(--nb-ink)',
                      fontSize: '0.78rem',
                      fontWeight: 650,
                      padding: '0.28rem 0.6rem',
                      cursor: 'pointer',
                    }}
                  >
                    {sec.name}...!
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setCueInputVal('Fine')}
                  style={{
                    background: 'rgba(255, 255, 255, 0.08)',
                    border: '1px solid rgba(255, 255, 255, 0.2)',
                    borderRadius: '6px',
                    color: '#e2d9ce',
                    fontSize: '0.78rem',
                    fontWeight: 650,
                    padding: '0.28rem 0.6rem',
                    cursor: 'pointer',
                  }}
                >
                  Fine
                </button>
              </div>
            </div>

            <input
              type="text"
              value={cueInputVal}
              onChange={(e) => setCueInputVal(e.target.value)}
              placeholder="e.g. Song...! or to Chorus"
              style={{
                width: '100%',
                background: 'var(--nb-soft)',
                border: '1px solid rgba(212, 175, 55, 0.4)',
                borderRadius: '6px',
                padding: '0.6rem 0.75rem',
                color: '#ffffff',
                fontSize: '0.92rem',
                outline: 'none',
                boxSizing: 'border-box',
              }}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveLineCue(cueInputVal);
                if (e.key === 'Escape') setLineCueModalOpen(false);
              }}
            />

            {/* Option to convert this line into a full text line */}
            {activeCueTarget && (
              <div style={{ marginTop: '0.85rem', paddingTop: '0.8rem', borderTop: '1px solid rgba(255, 255, 255, 0.1)' }}>
                <button
                  type="button"
                  onClick={() => {
                    handleConvertLineToText(activeCueTarget.sectionId, activeCueTarget.lineId, cueInputVal || 'Singing interlude');
                    setLineCueModalOpen(false);
                    setActiveCueTarget(null);
                  }}
                  style={{
                    width: '100%',
                    background: 'rgba(217, 119, 6, 0.15)',
                    border: '1.5px dashed #d97706',
                    borderRadius: '6px',
                    color: 'var(--nb-ink)',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    padding: '0.5rem 0.8rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.4rem',
                  }}
                  title="Replace chord boxes on this line with a freeform text line"
                >
                  <span>🎵</span> Convert Line to Text (instead of chords)
                </button>
              </div>
            )}

            <div className={styles.pasteModalActions}>
              {cueInputVal && (
                <button
                  type="button"
                  className={styles.modalDiscardBtn}
                  onClick={() => handleSaveLineCue('')}
                  style={{ marginRight: 'auto' }}
                >
                  Clear Cue
                </button>
              )}
              <button
                type="button"
                className={styles.modalCancelBtn}
                onClick={() => setLineCueModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.modalSaveBtn}
                onClick={() => handleSaveLineCue(cueInputVal)}
              >
                Apply Cue
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal: Save Destination (Where to Save Folder or Library Root) */}
      {saveDestinationModalOpen && mounted && createPortal(
        <div className={styles.pasteModalOverlay} style={{ zIndex: 999999 }} onClick={() => setSaveDestinationModalOpen(false)}>
          <div
            className={styles.pasteModalBox}
            style={{ maxWidth: '520px', zIndex: 1000000 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className={styles.pasteModalTitle}>
              <span>📁</span> Save Song to Folder
            </h3>
            <p className={styles.pasteModalDesc}>
              Choose where to save &ldquo;{chart.title || 'Untitled Song'}&rdquo; in your{' '}
              <strong
                style={{
                  background: 'var(--nb-lime, #d7ed79)',
                  color: '#171717',
                  border: '1.5px solid #171717',
                  borderRadius: '4px',
                  padding: '0 0.35rem',
                }}
              >
                {libraryMode === 'lyrics' ? 'Lyrics' : 'Chords'}
              </strong>{' '}
              library:
            </p>

            {/* Option A: Library Root / Independent */}
            <div
              className={`${styles.destOptionCard} ${
                destinationChoice === 'root' ? styles.destOptionCardSelected : ''
              }`}
              onClick={() => setDestinationChoice('root')}
            >
              <div className={styles.destOptionHeader}>
                <input
                  type="radio"
                  name="saveDest"
                  checked={destinationChoice === 'root'}
                  onChange={() => setDestinationChoice('root')}
                />
                <span>📄 Library Root (Independent / No Folder)</span>
              </div>
              <p className={styles.destOptionDesc}>
                Save directly to the library root as an unfiled song. You can access it anytime or move it into a folder later.
              </p>
            </div>

            {/* Option B: Existing Folder */}
            <div
              className={`${styles.destOptionCard} ${
                destinationChoice === 'folder' ? styles.destOptionCardSelected : ''
              }`}
              onClick={() => setDestinationChoice('folder')}
            >
              <div className={styles.destOptionHeader}>
                <input
                  type="radio"
                  name="saveDest"
                  checked={destinationChoice === 'folder'}
                  onChange={() => setDestinationChoice('folder')}
                />
                <span>📁 Existing Folder</span>
              </div>
              <p className={styles.destOptionDesc}>File inside one of your existing folders:</p>
              {destinationChoice === 'folder' && (
                <div className={styles.destOptionInputRow}>
                  {matchingFolders.length > 0 ? (
                    <select
                      className={styles.destSelect}
                      value={selectedTargetFolderId}
                      onChange={(e) => setSelectedTargetFolderId(e.target.value)}
                    >
                      {matchingFolders.map((f) => (
                        <option key={f.id} value={f.id}>
                          📁 {f.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p style={{ color: '#ef4444', fontSize: '0.8rem', margin: 0 }}>
                      No existing folders in this library. Select &ldquo;Create New Folder&rdquo; below.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Option C: Create New Folder */}
            <div
              className={`${styles.destOptionCard} ${
                destinationChoice === 'new_folder' ? styles.destOptionCardSelected : ''
              }`}
              onClick={() => setDestinationChoice('new_folder')}
            >
              <div className={styles.destOptionHeader}>
                <input
                  type="radio"
                  name="saveDest"
                  checked={destinationChoice === 'new_folder'}
                  onChange={() => setDestinationChoice('new_folder')}
                />
                <span>➕ Create New Folder</span>
              </div>
              <p className={styles.destOptionDesc}>Create a new folder and save this song inside it:</p>
              {destinationChoice === 'new_folder' && (
                <div className={styles.destOptionInputRow}>
                  <input
                    type="text"
                    className={styles.destInput}
                    placeholder="e.g. Sunday Worship, Malayalam Hits..."
                    value={newFolderNameInput}
                    onChange={(e) => setNewFolderNameInput(e.target.value)}
                    autoFocus
                  />
                </div>
              )}
            </div>

            <div className={styles.pasteModalActions}>
              <button
                type="button"
                className={styles.fitBtn}
                onClick={() => setSaveDestinationModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.saveBtnDark}
                style={{ padding: '0.45rem 1rem' }}
                onClick={handleConfirmSaveDestination}
              >
                💾 Save Song
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Save Confirmation Toast */}
      {saveConfirmToast && mounted && createPortal(
        <div
          role="status"
          style={{
            position: 'fixed',
            bottom: '1.5rem',
            right: '1.5rem',
            background: 'rgba(20, 17, 26, 0.96)',
            border: '1px solid #a3e635',
            color: '#ffffff',
            padding: '0.7rem 1.15rem',
            borderRadius: '10px',
            boxShadow: '0 12px 35px rgba(0, 0, 0, 0.65)',
            zIndex: 999999,
            fontSize: '0.88rem',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <span style={{ color: '#a3e635', fontWeight: 800 }}>✓</span>
          <span>{saveConfirmToast}</span>
        </div>,
        document.body
      )}

      {/* Modal: Confirmation for Back Button in Edit Chart */}
      {unsavedConfirmModalOpen && mounted && createPortal(
        <div
          className={styles.pasteModalOverlay}
          style={{ zIndex: 999999 }}
          onClick={() => setUnsavedConfirmModalOpen(false)}
        >
          <div
            className={styles.pasteModalBox}
            style={{ maxWidth: '480px', zIndex: 1000000 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className={styles.pasteModalTitle}>
              <span>{isDirty ? '⚠️' : '📝'}</span>
              <span>{isDirty ? 'Unsaved Changes' : 'Exit Edit Mode'}</span>
            </h3>
            <p className={styles.pasteModalDesc}>
              {isDirty
                ? `You have unsaved changes in "${chart.title || 'Untitled Song'}". Would you like to save the changes to the chart or cancel?`
                : `Are you sure you want to exit the chart editor?`}
            </p>
            <div className={styles.pasteModalActions}>
              <button
                type="button"
                className={styles.modalCancelBtn}
                onClick={() => setUnsavedConfirmModalOpen(false)}
              >
                Cancel
              </button>
              {isDirty ? (
                <>
                  <button
                    type="button"
                    className={styles.modalDiscardBtn}
                    onClick={() => {
                      editorGuardActiveRef.current = false;
                      setUnsavedConfirmModalOpen(false);
                      clearActiveSession(draftScope);
                      if (onClose) onClose();
                    }}
                  >
                    Discard Changes
                  </button>
                  <button
                    type="button"
                    className={styles.modalSaveBtn}
                    onClick={async () => {
                      setUnsavedConfirmModalOpen(false);
                      if (folderId === undefined) {
                        setIsPendingCloseAfterSave(true);
                        setSaveDestinationModalOpen(true);
                      } else {
                        await executeSave(folderId ?? null, true);
                      }
                    }}
                  >
                    💾 Save Changes
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={styles.modalSaveBtn}
                  onClick={() => {
                    editorGuardActiveRef.current = false;
                    setUnsavedConfirmModalOpen(false);
                    clearActiveSession(draftScope);
                    if (onClose) onClose();
                  }}
                >
                  Exit Editor
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal: Revision History Snapshots */}
      {historyModalOpen && mounted && createPortal(
        <div className={`${styles.pasteModalOverlay} ${styles.revisionHistoryOverlay}`} onClick={() => setHistoryModalOpen(false)}>
          <div
            className={styles.pasteModalBox}
            style={{ maxWidth: '560px', maxHeight: '85dvh', display: 'flex', flexDirection: 'column' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="revision-history-heading"
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h3 id="revision-history-heading" className={styles.pasteModalTitle} style={{ margin: 0 }}>
                <span>📜</span> Revision History
              </h3>
              <button
                type="button"
                className={styles.fitBtn}
                style={{ background: 'transparent', border: 'none', color: 'var(--nb-ink)', fontSize: '1.2rem', cursor: 'pointer', padding: '0.2rem' }}
                aria-label="Close revision history"
                onClick={() => setHistoryModalOpen(false)}
              >
                ✕
              </button>
            </div>

            <p className={styles.pasteModalDesc} style={{ marginBottom: '1rem' }}>
              Automatic snapshots saved while editing &ldquo;{chart.title || 'Untitled Song'}&rdquo;. You can revert or restore any previous edit snapshot.
            </p>

            <div style={{ overflowY: 'auto', flex: 1, maxHeight: '380px', display: 'flex', flexDirection: 'column', gap: '0.6rem', paddingRight: '0.25rem' }}>
              {draftSnapshots.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--nb-muted)', background: 'var(--nb-surface)', borderRadius: '8px', border: 'var(--nb-control-border)' }}>
                  No snapshots recorded yet. Snapshots are created automatically as you edit chords and lyrics.
                </div>
              ) : (
                draftSnapshots.map((snap, idx) => {
                  const timeAgo = formatTimeAgo(snap.timestamp);
                  return (
                    <div
                      key={snap.id}
                      style={{
                        background: idx === 0 ? 'var(--nb-lime-wash)' : 'var(--nb-surface)',
                        border: 'var(--nb-control-border)',
                        borderRadius: '8px',
                        padding: '0.75rem 0.9rem',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.25rem' }}>
                          <span style={{ fontWeight: 700, color: 'var(--nb-ink)', fontSize: '0.9rem' }}>
                            {snap.formattedTime}
                          </span>
                          <span style={{ fontSize: '0.75rem', color: 'var(--nb-muted)' }}>• {timeAgo}</span>
                          {idx === 0 && (
                            <span style={{ fontSize: '0.68rem', padding: '0.1rem 0.45rem', borderRadius: '4px', background: 'var(--nb-lime)', color: 'var(--nb-on-accent)', fontWeight: 700 }}>
                              Most Recent Draft
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--nb-muted)' }}>
                          <strong>{snap.title}</strong> • {snap.sectionsCount} section{snap.sectionsCount !== 1 ? 's' : ''} • Key: {snap.chart.key} • {snap.chart.timeSignature}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '0.4rem', flexShrink: 0 }}>
                        <button
                          type="button"
                          className={styles.saveBtnDark}
                          style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem' }}
                          onClick={() => handleRestoreSnapshot(snap)}
                        >
                          Restore
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div style={{ marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid var(--nb-rule)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              {draftSnapshots.length > 0 ? (
                <button
                  type="button"
                  className={styles.fitBtn}
                  style={{ color: 'var(--nb-danger-text)', background: 'var(--nb-surface)', borderColor: 'var(--nb-control-line)', fontSize: '0.78rem' }}
                  onClick={handleClearHistory}
                >
                  Clear Draft History
                </button>
              ) : <div />}

              <button
                type="button"
                className={styles.fitBtn}
                onClick={() => setHistoryModalOpen(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Shared Modals End */}
    </>
  );

  // Docked bottom chord keypad (available on all devices: Nest Hub, tablets, phones, and desktop with hide option)
  const renderDockedKeypad = () => {
    if (readOnly || !showMobileKeypad) return null;
    return (
      <div className={styles.dockedMobileKeypad}>
        <div className={styles.mobileKeypadTabs}>
          <button
            type="button"
            className={`${styles.mobileKeypadTab} ${
              paletteTab === 'chords' ? styles.mobileKeypadTabActive : ''
            }`}
            onClick={() => setPaletteTab('chords')}
          >
            ⌨ Chords
          </button>
          <button
            type="button"
            className={`${styles.mobileKeypadTab} ${
              paletteTab === 'modifiers' ? styles.mobileKeypadTabActive : ''
            }`}
            onClick={() => setPaletteTab('modifiers')}
          >
            ⧉ Modifiers
          </button>
          <button
            type="button"
            className={styles.mobileKeypadTab}
            style={{
              marginLeft: 'auto',
              background: 'rgba(255,255,255,0.12)',
              color: '#f5f5f4',
              border: '1px solid rgba(255,255,255,0.22)',
              fontWeight: 700,
              flex: '0 0 auto',
              padding: '0.35rem 0.75rem',
            }}
            onClick={() => setShowMobileKeypad(false)}
            title="Hide Keypad"
          >
            ✕ Hide
          </button>
        </div>

        {/* Keypad Grid */}
        <div className={styles.keypadGrid}>
          {paletteTab === 'chords' ? (
            <>
              {['C', 'D', 'E', 'F', 'G', 'A', 'B'].map((note) => (
                <button
                  key={note}
                  type="button"
                  className={styles.keypadBtn}
                  onClick={() => handleChordInput(note)}
                >
                  {note}
                </button>
              ))}
              {['#', 'b', 'm', 'maj7', 'sus4', 'dim', 'aug', '/'].map((mod) => (
                <button
                  key={mod}
                  type="button"
                  className={`${styles.keypadBtn} ${styles.keypadBtnModifier}`}
                  onClick={() => handleChordInput(mod)}
                  title={mod === 'maj7' ? 'Major 7th (Δ)' : mod === 'dim' ? 'Diminished (°)' : mod === 'aug' ? 'Augmented (+)' : mod === '/' ? 'Slash / Multi-chord' : mod}
                >
                  {mod === 'maj7' ? 'Δ' : mod === 'dim' ? 'dim °' : mod === 'aug' ? 'aug +' : mod}
                </button>
              ))}
              <button
                type="button"
                className={`${styles.keypadBtn} ${styles.keypadBtnBackspace}`}
                onClick={handleBackspace}
                aria-label="Backspace"
                title="Backspace (delete last character, or previous bar when empty)"
              >
                ⌫
              </button>
            </>
          ) : (
            <>
              {['sus2', 'sus4', 'dim', 'aug', 'add9', '6', '7', '9', '11', '13', '/', '%', '–', '_'].map(
                (mod) => (
                  <button
                    key={mod}
                    type="button"
                    className={`${styles.keypadBtn} ${styles.keypadBtnModifier}`}
                    onClick={() => handleChordInput(mod)}
                    title={mod === '_' ? 'Beat Rest (_)' : undefined}
                  >
                    {mod}
                  </button>
                )
              )}
              <button
                type="button"
                className={`${styles.keypadBtn} ${styles.keypadBtnModifier}`}
                onClick={handleOpenTextModal}
              >
                Text
              </button>
              <button
                type="button"
                className={`${styles.keypadBtn} ${styles.keypadBtnBackspace}`}
                onClick={handleBackspace}
                aria-label="Backspace"
                title="Backspace (delete last character, or previous bar when empty)"
              >
                ⌫
              </button>
            </>
          )}
        </div>

        {/* Keypad Bottom Row */}
        {activeBar && !readOnly && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', padding: '0.3rem 0.5rem' }}>
            <button
              type="button"
              onClick={handleToggleTwoChordBar}
              style={{
                background: activeBar.events && activeBar.events.length >= 2 ? '#facc15' : 'rgba(250,204,21,0.16)',
                color: activeBar.events && activeBar.events.length >= 2 ? '#18181b' : '#fde047',
                border: '1px solid rgba(250,204,21,0.5)',
                borderRadius: '6px',
                padding: '0.25rem 0.55rem',
                fontSize: '0.72rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {activeBar.events && activeBar.events.length >= 2 ? '2 Chords ✓' : '+ 2 Chords'}
            </button>
            {activeBar.events && activeBar.events.length >= 2 && activeBar.events.map((ev, idx) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => setActiveEventIndex(idx)}
                style={{
                  background: Math.min(activeEventIndex, activeBar.events!.length - 1) === idx ? 'rgba(250,204,21,0.28)' : 'rgba(255,255,255,0.1)',
                  color: '#f5f5f4',
                  border: Math.min(activeEventIndex, activeBar.events!.length - 1) === idx ? '1px solid #facc15' : '1px solid rgba(255,255,255,0.2)',
                  borderRadius: '6px',
                  padding: '0.22rem 0.45rem',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {idx + 1}: {ev.chord || '—'} (b{ev.beat})
              </button>
            ))}
          </div>
        )}
        <div className={styles.mobileKeypadBottomBar}>
          <button
            type="button"
            className={styles.mobileUndoRedoBtn}
            onClick={handleUndo}
            disabled={historyIndex <= 0}
            title="Undo"
          >
            ↶ Undo
          </button>
          <button
            type="button"
            className={styles.mobileUndoRedoBtn}
            onClick={handleRedo}
            disabled={historyIndex >= history.length - 1}
            title="Redo"
          >
            ↷ Redo
          </button>
          <button
            type="button"
            className={styles.mobileDelBarBtn}
            onClick={handleDeleteSelectedBar}
          >
            🗑 Delete Bar
          </button>
          <button
            type="button"
            className={styles.mobileAdd2BarsBtn}
            onClick={handleAdd2BarsToLine}
          >
            + Add 2 Bars
          </button>
          <button
            type="button"
            style={{
              marginLeft: 'auto',
              background: 'rgba(183,239,22,0.18)',
              border: '1px solid rgba(183,239,22,0.5)',
              borderRadius: '6px',
              padding: '0.3rem 0.65rem',
              color: '#d9f99d',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
            onClick={handleNextBarTap}
          >
            Next Bar →
          </button>
        </div>
      </div>
    );
  };

  // =========================================================================
  // RENDER: FULL SCREEN PREVIEW
  // =========================================================================
  if (isFullScreen) {
    return (
      <div className={styles.fullScreenWrapper}>
        <button
          type="button"
          className={styles.fullScreenCloseIconBtn}
          onClick={() => setIsFullScreen(false)}
          aria-label="Exit Full Screen"
          title="Exit Full Screen (Esc)"
        >
          ✕
        </button>
        <div className={styles.fullScreenParchmentWrapper}>
          <ParchmentSheet chart={chart} isEditing={false} zoom={zoom} fullScreen />
        </div>
      </div>
    );
  }

  // =========================================================================
  // RENDER: MOBILE EDITOR (PHONES & SMALL TABLETS)
  // =========================================================================
  if (isMobile) {
    return (
      <div className={styles.mobileEditorLayout}>
        <div className={styles.mobilePrintSheet}>
          <ParchmentSheet chart={chart} isEditing={false} printMode="clean" />
        </div>
        {/* Mobile Header Bar */}
        <header className={styles.mobileHeader}>
          <div className={styles.mobileHeaderLeft}>
            <button
              type="button"
              className={styles.backArrowBtn}
              onClick={handleCloseClick}
              aria-label="Back to Library"
            >
              ←
            </button>
            <span className={styles.brandLogoImg}>
              <StudioBrand />
            </span>
            <span className={styles.mobileSongTitleText} title={chart.title || 'New Song'}>
              {chart.title || 'New Song'}
            </span>
          </div>

          <div className={styles.mobileHeaderRight}>
            <button
              type="button"
              className={styles.topBarToolBtn}
              onClick={handleUndo}
              disabled={historyIndex <= 0 || readOnly}
              title="Undo"
              aria-label="Undo"
            >
              ↶
            </button>
            <button
              type="button"
              className={styles.topBarToolBtn}
              onClick={handleRedo}
              disabled={historyIndex >= history.length - 1 || readOnly}
              title="Redo"
              aria-label="Redo"
            >
              ↷
            </button>

            {!readOnly && (
              <button
                type="button"
                className={styles.mobileKeypadToggleBtn}
                onClick={() => setShowMobileKeypad((v) => !v)}
                title={showMobileKeypad ? 'Hide Keypad' : 'Show Keypad'}
              >
                ⌨ {showMobileKeypad ? 'Hide' : 'Keypad'}
              </button>
            )}

            {isLiveSync ? (
              <>
                <button
                  type="button"
                  className={styles.saveBtnDark}
                  style={{
                    background: liveSessionEnded ? '#4a475a' : '#d4af37',
                    color: liveSessionEnded ? '#888' : '#12101c',
                    fontWeight: 600,
                    padding: '0.35rem 0.6rem',
                    fontSize: '0.8rem',
                  }}
                  onClick={() => onApplyToLiveSync?.(chart)}
                  disabled={liveSessionEnded}
                  title={liveSessionEnded ? 'Live session has ended' : 'Apply to Live Sync'}
                >
                  🚀 Apply
                </button>
                <button
                  type="button"
                  className={styles.topBarToolBtn}
                  onClick={handleCloseClick}
                  title="Close"
                  aria-label="Close"
                >
                  ✕
                </button>
              </>
            ) : (
              !readOnly && (
                <button
                  type="button"
                  className={styles.saveBtnDark}
                  onClick={handleSaveClick}
                  disabled={saveStatus === 'saving'}
                >
                  💾 {saveStatus === 'saving' ? '…' : 'Save'}
                </button>
              )
            )}

            {/* 3-Dot Additional Options Menu for Mobile */}
            <button
              type="button"
              className={styles.mobileHeaderMoreBtn}
              onClick={() => setShowMobileMoreMenu((v) => !v)}
              title="Additional Options"
              aria-label="Additional Options"
            >
              ⋮
            </button>

            {showMobileMoreMenu && (
              <>
                <div
                  style={{ position: 'fixed', inset: 0, zIndex: 998 }}
                  onClick={() => setShowMobileMoreMenu(false)}
                />
                <div className={styles.mobileMoreMenuDropdown} style={{ zIndex: 999, right: 0 }}>
                  <button
                    type="button"
                    className={styles.mobileMoreMenuItem}
                    onClick={() => {
                      setShowMobileMoreMenu(false);
                      window.print();
                    }}
                  >
                    🖨️ Print / PDF
                  </button>
                  <button
                    type="button"
                    className={styles.mobileMoreMenuItem}
                    onClick={() => {
                      setShowMobileMoreMenu(false);
                      setIsFullScreen(true);
                    }}
                  >
                    ⛶ Full Screen
                  </button>
                  <button
                    type="button"
                    className={styles.mobileMoreMenuItem}
                    onClick={() => {
                      setShowMobileMoreMenu(false);
                      setShowMobileSectionControls((v) => !v);
                    }}
                  >
                    ⚙️ {showMobileSectionControls ? 'Hide Controls' : 'Section & Bar Controls'}
                  </button>
                  <button
                    type="button"
                    className={styles.mobileMoreMenuItem}
                    onClick={() => {
                      setShowMobileMoreMenu(false);
                      setShowMobileKeypad((v) => !v);
                    }}
                  >
                    ⌨️ {showMobileKeypad ? 'Hide Chord Keypad' : 'Show Chord Keypad'}
                  </button>
                  <button
                    type="button"
                    className={styles.mobileMoreMenuItem}
                    onClick={() => {
                      setShowMobileMoreMenu(false);
                      handleOpenHistory();
                    }}
                  >
                    📜 Revision History
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        {/* Mobile Scroll Area */}
        <div
          className={styles.mobileScrollArea}
          style={{
            paddingBottom: showMobileKeypad && !readOnly
              ? 'calc(400px + env(safe-area-inset-bottom, 0px))'
              : '3rem',
            scrollPaddingBottom: showMobileKeypad && !readOnly
              ? 'calc(400px + env(safe-area-inset-bottom, 0px))'
              : '1rem',
          }}
        >
          {/* Draft Restored Banner */}
          {restoredBannerVisible && (
            <div className={styles.draftRestoredBanner}>
              <div className={styles.draftRestoredBannerLeft}>
                <span className={styles.draftRestoredIcon}>⚡</span>
                <div>
                  <strong style={{ color: 'var(--nb-accent-text)' }}>Restored Unsaved Draft</strong>
                  <span className={styles.draftRestoredTime}>
                    {restoredSessionTime ? ` (from ${restoredSessionTime})` : ''} - Continued from where you left off.
                  </span>
                </div>
              </div>
              <div className={styles.draftRestoredBannerActions}>
                <button
                  type="button"
                  className={styles.draftKeepBtn}
                  onClick={() => setRestoredBannerVisible(false)}
                >
                  Keep Draft
                </button>
                <button
                  type="button"
                  className={styles.draftHistoryBtn}
                  onClick={handleOpenHistory}
                >
                  📜 History
                </button>
                <button
                  type="button"
                  className={styles.draftRevertBtn}
                  onClick={handleRevertToOriginal}
                >
                  Revert
                </button>
                <button
                  type="button"
                  className={styles.draftCloseBtn}
                  onClick={() => setRestoredBannerVisible(false)}
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* Section & Bar Controls (Image 2) for Mobile and Tablet */}
          {showMobileSectionControls && !readOnly && (
            <div className={`${styles.mobileSectionCard} ${styles.mobileControlsCard}`}>
              {/* Section Editor Card */}
              <div style={{ marginBottom: '0.85rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--nb-ink)' }}>Section Editor</span>
                  <select
                    value={activeSection?.id || ''}
                    onChange={(e) => {
                      const targetSec = chart.sections.find((s) => s.id === e.target.value);
                      const targetLineWithBars = targetSec?.lines.find((l) => !l.isTextLine && l.bars && l.bars.length > 0);
                      const b0 = targetLineWithBars?.bars?.[0];
                      if (targetSec && targetLineWithBars && b0) {
                        setSelectedBar({
                          sectionId: targetSec.id,
                          lineId: targetLineWithBars.id,
                          barId: b0.id,
                        });
                      }
                    }}
                    style={{
                      background: 'var(--nb-soft)',
                      border: '1px solid rgba(255, 255, 255, 0.15)',
                      borderRadius: '5px',
                      color: 'var(--nb-ink)',
                      fontSize: '0.78rem',
                      padding: '0.2rem 0.4rem',
                      outline: 'none',
                    }}
                  >
                    {chart.sections.map((s, idx) => (
                      <option key={s.id} value={s.id}>
                        {idx + 1}. {s.name || 'Untitled Section'}
                      </option>
                    ))}
                  </select>
                </div>

                <label className={styles.fieldLabel}>Section Name</label>
                <div className={styles.sectionNameRow}>
                  <input
                    type="text"
                    className={styles.sectionNameInput}
                    value={activeSection?.name || ''}
                    onChange={(e) => handleSectionNameChange(e.target.value)}
                  />
                  <div
                    data-color-picker-container="true"
                    className={styles.colorPickerTrigger}
                    style={{ backgroundColor: activeSection?.color || '#E8C4F5' }}
                    onClick={() => {
                      setShowSubsectionColorDropdown(false);
                      setShowColorDropdown(!showColorDropdown);
                    }}
                    title="Choose Color"
                  >
                    {showColorDropdown && (
                      <div className={styles.colorPaletteDropdown}>
                        {SECTION_PALETTE.map((c) => (
                          <div
                            key={c}
                            className={styles.colorPaletteOption}
                            style={{ backgroundColor: c }}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSectionColorChange(c);
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {activeLine?.subsectionCue !== undefined && (
                  <div style={{ marginTop: '0.45rem' }}>
                    <label className={styles.fieldLabel}>Subsection Cue</label>
                    <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                      <input
                        type="text"
                        className={styles.sectionNameInput}
                        value={activeLine.subsectionCue || ''}
                        onChange={(e) => handleSubsectionCueChange(e.target.value)}
                        placeholder="e.g. Violin, Piano, Solo"
                        disabled={readOnly}
                      />
                      <div
                        data-color-picker-container="true"
                        className={styles.colorPickerTrigger}
                        style={{ backgroundColor: activeLine.subsectionColor || activeSection?.color || '#E8C4F5', flexShrink: 0 }}
                        onClick={() => {
                          if (readOnly) return;
                          setShowColorDropdown(false);
                          setShowSubsectionColorDropdown(!showSubsectionColorDropdown);
                        }}
                        title="Choose Subsection Color"
                      >
                        {showSubsectionColorDropdown && (
                          <div className={styles.colorPaletteDropdown}>
                            {SECTION_PALETTE.map((c) => (
                              <div
                                key={c}
                                className={styles.colorPaletteOption}
                                style={{ backgroundColor: c }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSubsectionColorChange(c);
                                }}
                              />
                            ))}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSubsectionColorChange(undefined);
                              }}
                              style={{
                                gridColumn: '1 / -1',
                                marginTop: '0.2rem',
                                padding: '0.25rem 0.4rem',
                                fontSize: '0.7rem',
                                fontWeight: 600,
                                borderRadius: '6px',
                                border: '1px solid rgba(255,255,255,0.2)',
                                background: 'rgba(255,255,255,0.1)',
                                color: '#ffffff',
                                cursor: 'pointer',
                              }}
                            >
                              Match Section
                            </button>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className={styles.stepBtn}
                        style={{ border: '1px solid rgba(255, 255, 255, 0.15)', borderRadius: '6px', padding: '0 0.5rem', color: 'var(--nb-danger-text)' }}
                        onClick={() => handleSubsectionCueChange('')}
                        title="Remove subsection cue"
                        disabled={readOnly}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}

                <div style={{ marginTop: '0.5rem', display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className={styles.primaryAddLineBtn}
                    onClick={() => handleAddLineToSection()}
                    disabled={readOnly}
                    title="Add a new line of bars to the active section"
                  >
                    + Add Line
                  </button>
                  <button
                    type="button"
                    className={styles.addSubsectionBtn}
                    onClick={() => activeSection && handleAddSubsection(activeSection.id, undefined, 4)}
                  >
                    + Add Subsection (4 Bars)
                  </button>
                  <button
                    type="button"
                    className={styles.addSubsectionBtn}
                    style={{ background: 'rgba(255, 255, 255, 0.05)', color: 'var(--nb-accent-text)' }}
                    onClick={() => activeSection && handleAddSubsection(activeSection.id, undefined, 8)}
                  >
                    + 8 Bars
                  </button>
                </div>
              </div>

              {/* Bar Editor Card */}
              <div style={{ marginBottom: '0.85rem', paddingTop: '0.65rem', borderTop: '1px solid rgba(255, 255, 255, 0.08)' }}>
                <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--nb-ink)', display: 'block', marginBottom: '0.35rem' }}>Bar Editor</span>
                <label className={styles.fieldLabel}>Bars in Row</label>
                <div className={styles.barPresetRow}>
                  {([4, 8, 2] as const).map((count) => {
                    const isCurrent = (activeLine?.bars.length || 0) === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        className={`${styles.barPresetBtn} ${isCurrent ? styles.activeBarPresetBtn : ''}`}
                        onClick={() => activeSection && handleSetLineBars(activeSection.id, count)}
                        disabled={readOnly}
                        title={`Set current line to ${count} bars`}
                      >
                        {count} Bars
                      </button>
                    );
                  })}
                </div>
                <div className={styles.barEditorRow}>
                  <div className={styles.numberStepper}>
                    <button
                      type="button"
                      className={styles.stepBtn}
                      onClick={handleDeleteSelectedBar}
                    >
                      −
                    </button>
                    <span className={styles.stepValue}>{activeLine?.bars.length || 0}</span>
                    <button
                      type="button"
                      className={styles.stepBtn}
                      onClick={handleAddBarToLine}
                    >
                      +
                    </button>
                  </div>

                  <select
                    className={styles.separatorSelect}
                    value={currentSelectSeparator}
                    onChange={(e) => handleSeparatorChange(e.target.value as BarSeparator)}
                    title="Bar Separator Symbol"
                  >
                    <option value="|">| (Single Bar)</option>
                    <option value="||">|| (Double Bar)</option>
                    <option value="||:">||: (Start Repeat)</option>
                    <option value=":||">:|| (End Repeat)</option>
                    <option value=":||:">:||: (End & Start)</option>
                  </select>
                </div>

                {/* Repeat quick-action buttons */}
                <div className={styles.repeatControlRow}>
                  <button
                    type="button"
                    className={`${styles.repeatToggleBtn} ${isStartRepeatActive ? styles.activeRepeatBtn : ''}`}
                    onClick={handleToggleStartRepeat}
                    title={selectedBarIndex === 0 ? "Start repeat from start of line (||:)" : "Start repeat before this bar (||:)"}
                  >
                    ||: Start Repeat
                  </button>
                  <button
                    type="button"
                    className={`${styles.repeatToggleBtn} ${isEndRepeatActive ? styles.activeRepeatBtn : ''}`}
                    onClick={handleToggleEndRepeat}
                    title="End repeat after this bar (:||)"
                  >
                    :|| End Repeat
                  </button>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.65rem' }}>
                  <button
                    type="button"
                    className={styles.addBarBtn}
                    onClick={handleAddBarToLine}
                    style={{ flex: 1 }}
                    title="Add a single bar to this line"
                  >
                    + Add Bar
                  </button>
                  <button
                    type="button"
                    className={styles.primaryAddLineBtn}
                    onClick={() => handleAddLineToSection()}
                    disabled={readOnly}
                    style={{ flex: 1, padding: '0.4rem 0.5rem' }}
                    title="Add a new line of bars to the active section"
                  >
                    + Add Line
                  </button>
                </div>
              </div>

              {/* Section Operations Card */}
              <div style={{ paddingTop: '0.65rem', borderTop: '1px solid rgba(255, 255, 255, 0.08)' }}>
                <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--nb-ink)', display: 'block', marginBottom: '0.45rem' }}>Section Operations</span>
                <div className={styles.operationsGrid}>
                  <button
                    type="button"
                    className={styles.opBtn}
                    onClick={() => handleAddSection(8)}
                    title="Add standard 8-bar section"
                  >
                    <span style={{ fontSize: '1.1rem' }}>+</span>
                    <span>Add Section (8)</span>
                  </button>
                  <button
                    type="button"
                    className={styles.opBtn}
                    onClick={() => handleAddSection(4)}
                    title="Add 4-bar section (e.g. Intro, Bridge, Outro)"
                  >
                    <span style={{ fontSize: '1.1rem' }}>+</span>
                    <span>Add Section (4)</span>
                  </button>
                  <button
                    type="button"
                    className={styles.opBtn}
                    onClick={() => handleDuplicateSection()}
                  >
                    <span>⧉</span>
                    <span>Duplicate</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.opBtn} ${styles.opBtnDestructive}`}
                    onClick={() => handleDeleteSection()}
                    disabled={chart.sections.length <= 1}
                  >
                    <span>🗑</span>
                    <span>Delete</span>
                  </button>
                  <button
                    type="button"
                    className={styles.opBtn}
                    onClick={() => handleMoveSection('up')}
                  >
                    <span>∧</span>
                    <span>Move Up</span>
                  </button>
                  <button
                    type="button"
                    className={styles.opBtn}
                    onClick={() => handleMoveSection('down')}
                  >
                    <span>∨</span>
                    <span>Move Down</span>
                  </button>
                  <button
                    type="button"
                    className={styles.opBtn}
                    onClick={handleMergeSection}
                  >
                    <span>⇄</span>
                    <span>Merge</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Song Details Card */}
          <div className={styles.mobileSongCard}>
            <div className={styles.mobileTitleInputRow}>
              <span>🎵</span>
              <input
                type="text"
                className={styles.mobileTitleInput}
                placeholder="Song Title"
                value={capitalizeName(chart.title)}
                onChange={(e) => updateChart({ ...chart, title: e.target.value })}
                readOnly={readOnly}
              />
            </div>

            <div className={styles.mobileMetaRow}>
              {/* Key Manual Input */}
              <div className={styles.mobileMetaInputWrapper} title="Type musical key (e.g. G, Am, F#m)">
                <span className={styles.metaPrefix}>Key:</span>
                <input
                  type="text"
                  className={styles.mobileMetaInput}
                  value={chart.key || ''}
                  placeholder="G"
                  onChange={(e) => updateChart({ ...chart, key: e.target.value })}
                  disabled={readOnly}
                  aria-label="Musical Key"
                />
              </div>

              {/* Time Signature Manual Input */}
              <div className={styles.mobileMetaInputWrapper} title="Type time signature (e.g. 4/4, 3/4, 6/8)">
                <input
                  type="text"
                  className={styles.mobileMetaInput}
                  style={{ textAlign: 'center' }}
                  value={chart.timeSignature || ''}
                  placeholder="4/4"
                  onChange={(e) => updateChart({ ...chart, timeSignature: e.target.value })}
                  disabled={readOnly}
                  aria-label="Time Signature"
                />
              </div>

              {/* Tempo Manual Input */}
              <div className={styles.mobileMetaInputWrapper} title="Type tempo in BPM (e.g. 120, 72)">
                <span className={styles.metaPrefix}>♩ =</span>
                <input
                  type="text"
                  className={styles.mobileMetaInput}
                  value={(chart.bpm || '').replace(/[^0-9]/g, '')}
                  placeholder="120"
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^0-9]/g, '');
                    updateChart({ ...chart, bpm: val ? `${val} BPM` : '' });
                  }}
                  disabled={readOnly}
                  aria-label="Tempo BPM"
                />
              </div>
            </div>
          </div>

          {/* Section Cards */}
          {chart.sections.map((section) => (
            <div key={section.id} className={styles.mobileSectionCard}>
              <div className={styles.mobileSectionHeader}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <div
                    className={styles.sectionBadge}
                    style={{
                      backgroundColor: section.color || '#E8C4F5',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                      padding: '3px 8px',
                      borderRadius: '6px',
                    }}
                  >
                    <span style={{ userSelect: 'none', opacity: 0.75, fontSize: '0.82rem' }}>≡</span>
                    <input
                      type="text"
                      value={capitalizeName(section.name)}
                      onChange={(e) => handleSectionNameChangeById(section.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      disabled={readOnly}
                      className={styles.inlineSectionNameInput}
                      placeholder="Section Name"
                      aria-label="Section name"
                      onClick={(e) => e.stopPropagation()}
                    />
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      className={styles.addSubsectionBtn}
                      onClick={() => handleAddSubsection(section.id)}
                      title="Add a Subsection (e.g. Violin, Piano)"
                    >
                      + Subsection
                    </button>
                  )}
                </div>

                {!readOnly && (
                  <div className={styles.mobileSectionActions}>
                    <button
                      type="button"
                      className={styles.mobileIconBtn}
                      onClick={() => handleDuplicateSection(section.id)}
                      title="Duplicate Section"
                    >
                      ⧉
                    </button>
                    <button
                      type="button"
                      className={styles.mobileIconBtn}
                      onClick={() => handleDeleteSection(section.id)}
                      title="Delete Section"
                    >
                      🗑
                    </button>
                  </div>
                )}
              </div>

              {/* Lines inside Section */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                {section.lines.map((line, lineIndex) => {
                  return (
                    <div key={line.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                      {/* Subsection cue badge if set */}
                      {line.subsectionCue && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <div
                            className={styles.sectionBadge}
                            style={{
                              backgroundColor: '#FBD99F',
                              fontSize: '0.72rem',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.25rem',
                              padding: '2px 6px',
                              borderRadius: '5px',
                            }}
                          >
                            <input
                              type="text"
                              value={capitalizeName(line.subsectionCue)}
                              onChange={(e) => handleSubsectionCueChangeById(section.id, line.id, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') e.currentTarget.blur();
                              }}
                              disabled={readOnly}
                              className={styles.inlineSubsectionCueInput}
                              placeholder="Cue"
                              aria-label="Subsection cue"
                              onClick={(e) => e.stopPropagation()}
                            />
                            <span style={{ userSelect: 'none' }}>:</span>
                          </div>
                        </div>
                      )}

                      {line.isTextLine || (!line.bars?.length && (line.text !== undefined || line.lyricText !== undefined)) ? (
                        <>
                          <textarea
                            rows={Math.max(1, (line.text ?? line.lyricText ?? '').split('\n').length)}
                            className={styles.lineTextInput}
                            aria-label="Text line content"
                            placeholder="Enter text / note..."
                            value={line.text ?? line.lyricText ?? ''}
                            readOnly={readOnly}
                            onFocus={(e) => {
                              e.currentTarget.style.height = 'auto';
                              e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`;
                              setSelectedBar({ sectionId: section.id, lineId: line.id, barId: '' });
                            }}
                            onClick={() => setSelectedBar({ sectionId: section.id, lineId: line.id, barId: '' })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.stopPropagation();
                              }
                            }}
                            onChange={(e) => {
                              e.currentTarget.style.height = 'auto';
                              e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`;
                              handleUpdateLineText(section.id, line.id, e.target.value);
                            }}
                          />
                          {!readOnly && (
                            <div className={styles.lineEndActions}>
                              {lineIndex > 0 && (
                                <button type="button" className={styles.convertLineBtn} onClick={() => handleStartSectionAtLine(section.id, line.id)}>
                                  + Section
                                </button>
                              )}
                              {!line.subsectionCue && (
                                <button type="button" className={styles.convertLineBtn} onClick={() => handleSubsectionCueChangeById(section.id, line.id, 'Subsection')}>
                                  + Subsection
                                </button>
                              )}
                              <button type="button" className={styles.convertLineBtn} onClick={() => handleConvertLineToBars(section.id, line.id)}>
                                + Chords
                              </button>
                              <button type="button" className={styles.deleteLineBtn} aria-label="Delete line" onClick={() => handleDeleteLine(section.id, line.id)}>
                                ✕
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.25rem', width: '100%' }}>
                        <div
                          className={styles.mobileBarsScrollRow}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            flexWrap: 'nowrap',
                            overflowX: 'auto',
                            WebkitOverflowScrolling: 'touch',
                            scrollbarWidth: 'none',
                            flex: 1,
                            minWidth: 0,
                            padding: '4px 0',
                          }}
                        >
                          <span
                            className={`${styles.lineStartSeparator} ${
                              line.startSeparator === '||:' || line.startSeparator === '|:' ? styles.repeatLineStart : ''
                            } ${styles.clickableSeparator}`}
                            onClick={() => handleToggleLineStartRepeat(section.id, line.id)}
                            title="Click to toggle start repeat (||: / ||)"
                          >
                            <MusicalRepeatSign separator={line.startSeparator || '||'} />
                          </span>

                          {line.bars.map((bar, bIdx) => {
                            const isSelected =
                              selectedBar?.sectionId === section.id &&
                              selectedBar?.lineId === line.id &&
                              selectedBar?.barId === bar.id;
                            const isLastBarInLine = bIdx === line.bars.length - 1;
                            const isMiddleSep = (bIdx + 1) % 4 === 0;

                            let sepSymbol = bar.separator;
                            if (isLastBarInLine || isMiddleSep) {
                              if (!sepSymbol || sepSymbol === '|') sepSymbol = '||';
                            } else if (!sepSymbol) {
                              sepSymbol = '|';
                            }

                            return (
                              <React.Fragment key={bar.id}>
                                <div
                                  data-bar-id={bar.id}
                                  className={`${styles.barCell} ${styles.editableBar} ${
                                    isSelected ? styles.selectedBarCell : ''
                                  }`}
                                  onClick={(e) => {
                                    setSelectedBar({
                                      sectionId: section.id,
                                      lineId: line.id,
                                      barId: bar.id,
                                    });
                                    if (!readOnly) {
                                      setShowMobileKeypad(true);
                                      const target = e.currentTarget;
                                      setTimeout(() => {
                                        target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
                                      }, 100);
                                    }
                                  }}
                                >
                                  <ChordSymbol chord={bar.chord || '–'} interactive={false} />
                                </div>
                                <span
                                  className={`${styles.barSeparatorSymbol} ${
                                    sepSymbol === ':||' || sepSymbol === '||:' || sepSymbol === ':||:' || sepSymbol === '|:' ? styles.repeatBarSeparator : ''
                                  } ${styles.clickableSeparator}`}
                                  onClick={() => handleCycleBarSeparator(section.id, line.id, bar.id)}
                                  title="Click to change barline (| / || / :|| / ||:)"
                                >
                                  <MusicalRepeatSign separator={sepSymbol} />
                                </span>
                              </React.Fragment>
                            );
                          })}
                        </div>

                        {/* Line cue annotation & + Txt in mobile layout */}
                        {(() => {
                          const lastBar = line.bars[line.bars.length - 1];
                          if (lastBar && lastBar.cue) {
                            return (
                              <span
                                className={`${styles.lineCueAnnotation} ${styles.clickableCue}`}
                                onClick={() => handleOpenLineCueModal(section.id, line.id, lastBar.cue)}
                                title="Click to edit or remove navigation cue"
                                style={{ margin: '0 0.25rem', cursor: 'pointer', whiteSpace: 'nowrap' }}
                              >
                                {capitalizeName(lastBar.cue)}
                              </span>
                            );
                          }
                          if (!readOnly) {
                            return (
                              <button
                                type="button"
                                className={styles.addLineCueBtn}
                                onClick={() => handleOpenLineCueModal(section.id, line.id)}
                                title="Add navigation text to section (e.g. Song...!, to Chorus)"
                                style={{ margin: '0 0.25rem', whiteSpace: 'nowrap' }}
                              >
                                + Txt
                              </button>
                            );
                          }
                          return null;
                        })()}

                        {/* Delete button at the end of each line */}
                        {!readOnly && (
                          <button
                            type="button"
                            className={styles.mobileDeleteLineBtn}
                            onClick={() => handleDeleteLine(section.id, line.id)}
                            title="Delete this line"
                            aria-label="Delete line"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Line Bars Strip / Next Line Strip */}
              {!readOnly && (
                <div className={styles.mobileLineBarsStrip}>
                  {([8, 4, 2] as const).map((count) => {
                    const activeLineForSec =
                      (selectedBar?.sectionId === section.id && section.lines.find((l) => l.id === selectedBar.lineId)) ||
                      section.lines[section.lines.length - 1];
                    const isCurrentCount = activeLineForSec?.bars?.length === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        className={`${styles.mobileBarChoiceBtn} ${
                          isCurrentCount ? styles.mobileBarChoiceActive : ''
                        }`}
                        onClick={() => handleSetLineBars(section.id, count)}
                      >
                        {count} Bars
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    className={styles.mobileNextLineBtn}
                    onClick={() => handleAddLineToSection(section.id)}
                  >
                    + Next Line
                  </button>
                  <button
                    type="button"
                    className={`${styles.mobileNextLineBtn} ${styles.mobileTextLineBtn}`}
                    onClick={() => handleAddTextLineToSection(section.id)}
                    title="Add a text line (e.g. Singing interlude)"
                  >
                    + Text
                  </button>
                </div>
              )}
            </div>
          ))}

          {/* Add Section Button */}
          {!readOnly && (
            <div className={styles.mobileGlobalRow}>
              <button
                type="button"
                className={styles.mobileAddSectionBtn}
                onClick={handleAddSection}
              >
                + Add Section
              </button>
            </div>
          )}
        </div>

        {/* Docked Bottom Keypad */}
        {renderDockedKeypad()}

        {/* Shared Modals */}
        {renderModals()}
      </div>
    );
  }

  // =========================================================================
  // RENDER: DESKTOP 3-COLUMN WORKSPACE (EXACT TO REFERENCE)
  // =========================================================================
  return (
    <div className={styles.editorContainer}>
      {/* Top Breadcrumb & Actions Bar */}
      <header className={styles.desktopTopBar}>
        <div className={styles.breadcrumbGroup}>
          <button
            type="button"
            className={styles.backArrowBtn}
            onClick={handleCloseClick}
            aria-label="Back to Library"
          >
            ←
          </button>
          <span className={styles.breadcrumbCrumb}>Library</span>
          <span>&gt;</span>
          <span className={styles.breadcrumbCrumb}>{capitalizeName(folderName)}</span>
          <span>&gt;</span>
          <span className={styles.breadcrumbCrumb}>{capitalizeName(chart.title || 'Untitled')}</span>
          <span>&gt;</span>
          <span className={styles.breadcrumbActive}>
            {readOnly ? 'View Chart' : 'Edit Chart'}
          </span>
        </div>

        {/* Center Tools: Undo, Redo, Zoom In / Out */}
        <div className={styles.topBarCenterTools}>
          <button
            type="button"
            className={styles.topBarToolBtn}
            onClick={handleUndo}
            disabled={historyIndex <= 0 || readOnly}
            title="Undo (Ctrl+Z)"
          >
            ↶ Undo
          </button>
          <button
            type="button"
            className={styles.topBarToolBtn}
            onClick={handleRedo}
            disabled={historyIndex >= history.length - 1 || readOnly}
            title="Redo (Ctrl+Y)"
          >
            ↷ Redo
          </button>

          <div className={styles.topBarDivider} />

          <div className={`${styles.topBarZoomWrap} ${styles.hideOnMobileTablet}`}>
            <button
              type="button"
              className={styles.topBarZoomBtn}
              onClick={() => setZoom((z) => Math.max(50, z - 10))}
              title="Zoom Out"
            >
              −
            </button>
            <span className={styles.topBarZoomValue}>{zoom}%</span>
            <button
              type="button"
              className={styles.topBarZoomBtn}
              onClick={() => setZoom((z) => Math.min(150, z + 10))}
              title="Zoom In"
            >
              +
            </button>
          </div>
        </div>

        {/* Right Actions: History & Save */}
        <div className={styles.topBarActions}>
          {isLiveSync ? (
            <>
              {hasUnappliedLiveChanges && (
                <span
                  style={{
                    color: '#f59e0b',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.3rem',
                    marginRight: '0.5rem',
                  }}
                >
                  ⚠️ Changes not applied to Live Sync
                </span>
              )}
              <button
                type="button"
                className={styles.saveBtnDark}
                style={{
                  background: liveSessionEnded ? '#4a475a' : '#d4af37',
                  color: liveSessionEnded ? '#888' : '#12101c',
                  fontWeight: 600,
                  cursor: liveSessionEnded ? 'not-allowed' : 'pointer',
                }}
                onClick={() => onApplyToLiveSync?.(chart)}
                disabled={liveSessionEnded}
                title={liveSessionEnded ? 'Live Sync session has ended' : 'Apply changes to Live Sync atomically'}
              >
                🚀 Apply to Live Sync
              </button>
              {canSaveToLibrary && (
                <button
                  type="button"
                  className={styles.fitBtn}
                  onClick={() => onSaveToLibrary?.(chart)}
                  title="Save permanent copy to Library"
                >
                  💾 Save to library
                </button>
              )}
              <button
                type="button"
                className={styles.fitBtn}
                onClick={handleCloseClick}
                title="Close editor and return to live performance"
              >
                ✕ Close
              </button>
            </>
          ) : (
            !readOnly && (
              <>
                <button
                  type="button"
                  className={styles.fitBtn}
                  onClick={handleOpenHistory}
                  title="Revision History & Draft Snapshots"
                  style={{ padding: '0.4rem 0.75rem', fontSize: '0.85rem' }}
                >
                  📜 History
                </button>
                <button
                  type="button"
                  className={styles.saveBtnDark}
                  onClick={handleSaveClick}
                  disabled={saveStatus === 'saving'}
                >
                  💾 {saveStatus === 'saving' ? 'Saving…' : 'Save'}
                </button>
              </>
            )
          )}
        </div>
      </header>

      {/* Song Subheader Strip */}
      <div className={styles.songSubheader}>
        <div className={styles.songInfoLeft}>
          <div className={styles.songIconCard}>📄</div>
          <div>
            <h2 className={styles.songMainTitle}>
              {isLiveSync ? `Editing: ${liveSessionSongTitle || chart.title || 'Untitled Song'}` : (chart.title || 'Untitled Song')}
              {isLiveSync && hostPlayingSongTitle && hostPlayingSongTitle !== (liveSessionSongTitle || chart.title) && (
                <span style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', fontWeight: 'normal', marginLeft: '0.6rem' }}>
                  (Host is now playing: {hostPlayingSongTitle})
                </span>
              )}
            </h2>
            <p className={styles.songSubmeta}>
              Chord • Key: {chart.key} • {chart.timeSignature} • {(chart.bpm || '120').replace(/[^0-9]/g, '')} BPM •{' '}
              {readOnly ? 'Singer (Read-only)' : 'Instrument (Editor)'}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          {isMobile && (
            <button
              type="button"
              className={styles.fitBtn}
              onClick={() => setShowMobileInfo((v) => !v)}
              title="Toggle Details & Settings"
            >
              ⚙ {showMobileInfo ? 'Hide Details' : 'Details'}
            </button>
          )}

          {!readOnly && (
            <button
              type="button"
              className={styles.fitBtn}
              aria-pressed={showMobileKeypad}
              onClick={() => setShowMobileKeypad((v) => !v)}
              title={showMobileKeypad ? 'Hide Chord Keypad' : 'Show Chord Keypad'}
            >
              ⌨ {showMobileKeypad ? 'Hide Keypad' : 'Keypad'}
            </button>
          )}

          <button
            type="button"
            className={styles.fitBtn}
            aria-pressed={hideSidePanels}
            onClick={() => {
              if (!hideSidePanels) setShowMobileKeypad(false);
              setHideSidePanels(!hideSidePanels);
            }}
          >
            {hideSidePanels ? 'Show Side Panels' : 'Hide Side Panels'}
          </button>

          <button
            type="button"
            className={styles.fitBtn}
            onClick={() => window.print()}
            title="Clean Print / Export"
          >
            🖨️ Print
          </button>
          <button
            type="button"
            className={styles.fitBtn}
            onClick={() => setIsFullScreen(true)}
            title="Full Screen View"
          >
            ⛶ Full Screen
          </button>
        </div>
      </div>

      {/* 3-Column Editor Grid */}
      <div className={`${styles.desktopEditorGrid} ${hideSidePanels ? styles.editorSidePanelsHidden : ''}`}>
        {/* ===================================================================
            LEFT COLUMN: CHORD PALETTE
            =================================================================== */}
        <aside
          className={`${styles.leftPalettePanel} ${showMobilePalette ? styles.leftPalettePanelMobileOpen : ''}`}
          aria-label="Chord Palette"
        >
          <h3 className={styles.paletteHeader}>Chord Palette</h3>

          <div className={styles.segmentedControl}>
            <button
              type="button"
              className={`${styles.segmentBtn} ${
                paletteTab === 'chords' ? styles.segmentBtnActive : ''
              }`}
              onClick={() => setPaletteTab('chords')}
            >
              Chords
            </button>
            <button
              type="button"
              className={`${styles.segmentBtn} ${
                paletteTab === 'modifiers' ? styles.segmentBtnActive : ''
              }`}
              onClick={() => setPaletteTab('modifiers')}
            >
              Modifiers
            </button>
          </div>

          {/* Keypad Buttons */}
          <div className={styles.keypadGrid}>
            {paletteTab === 'chords' ? (
              <>
                {/* Root Notes */}
                {['C', 'D', 'E', 'F'].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={styles.keypadBtn}
                    onClick={() => handleChordInput(n)}
                    disabled={readOnly}
                  >
                    {n}
                  </button>
                ))}
                {['G', 'A', 'B'].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={styles.keypadBtn}
                    onClick={() => handleChordInput(n)}
                    disabled={readOnly}
                  >
                    {n}
                  </button>
                ))}

                {/* Primary Modifiers */}
                {['#', 'b', 'm', 'maj7'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`${styles.keypadBtn} ${styles.keypadBtnModifier}`}
                    onClick={() => handleChordInput(m)}
                    disabled={readOnly}
                    title={m === 'maj7' ? 'Major 7th (Δ)' : m}
                  >
                    {m === 'maj7' ? 'Δ' : m}
                  </button>
                ))}

                {['sus4', 'sus2', 'dim', 'aug'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`${styles.keypadBtn} ${styles.keypadBtnModifier}`}
                    onClick={() => handleChordInput(m)}
                    disabled={readOnly}
                    title={m === 'dim' ? 'Diminished (°)' : m === 'aug' ? 'Augmented (+)' : m}
                  >
                    {m === 'dim' ? 'dim °' : m === 'aug' ? 'aug +' : m}
                  </button>
                ))}

                {['add9', '6', '7', '9'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`${styles.keypadBtn} ${styles.keypadBtnModifier}`}
                    onClick={() => handleChordInput(m)}
                    disabled={readOnly}
                  >
                    {m}
                  </button>
                ))}

                {['/', '%', '–', '_'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`${styles.keypadBtn} ${styles.keypadBtnModifier}`}
                    onClick={() => handleChordInput(m)}
                    disabled={readOnly}
                    title={m === '_' ? 'Beat Rest (_)' : m === '/' ? 'Slash / Multi-chord' : m}
                  >
                    {m}
                  </button>
                ))}
                <button
                  type="button"
                  className={`${styles.keypadBtn} ${styles.keypadBtnBackspace}`}
                  onClick={handleBackspace}
                  disabled={readOnly}
                  aria-label="Backspace"
                  title="Backspace (delete last character, or previous bar when empty)"
                >
                  ⌫
                </button>
              </>
            ) : (
              <>
                {/* Advanced Modifiers Tab */}
                {[
                  'maj9',
                  'm7',
                  'm9',
                  'dim7',
                  '11',
                  '13',
                  'sus',
                  '2',
                  '4',
                  '5',
                  '+',
                  '°',
                ].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`${styles.keypadBtn} ${styles.keypadBtnModifier}`}
                    onClick={() => handleChordInput(m)}
                    disabled={readOnly}
                  >
                    {m}
                  </button>
                ))}
              </>
            )}
          </div>

          {/* Two-Chord Bar & Beat Timing Controls */}
          {activeBar && !readOnly && (
            <div
              style={{
                marginTop: '0.65rem',
                padding: '0.55rem',
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(212,175,55,0.28)',
                borderRadius: '8px',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem',
              }}
            >
              <button
                type="button"
                onClick={handleToggleTwoChordBar}
                style={{
                  width: '100%',
                  background: activeBar.events && activeBar.events.length >= 2
                    ? 'var(--nb-lime)'
                    : 'rgba(212,175,55,0.14)',
                  color: activeBar.events && activeBar.events.length >= 2 ? 'var(--nb-on-accent)' : 'var(--nb-accent-text)',
                  border: '1px solid rgba(212,175,55,0.4)',
                  borderRadius: '6px',
                  padding: '0.36rem 0.5rem',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {activeBar.events && activeBar.events.length >= 2
                  ? '2 Chords in Bar (Active)'
                  : '+ Split Bar (2 Chords)'}
              </button>
              {activeBar.events && activeBar.events.length >= 2 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                  {activeBar.events.map((ev, idx) => {
                    const isActiveEv = Math.min(activeEventIndex, activeBar.events!.length - 1) === idx;
                    const beatsCount = getBeatsPerBar(chart.timeSignature);
                    return (
                      <div
                        key={ev.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.35rem',
                          background: isActiveEv ? 'rgba(212,175,55,0.16)' : 'rgba(0,0,0,0.2)',
                          border: isActiveEv ? '1px solid #d4af37' : '1px solid rgba(255,255,255,0.1)',
                          borderRadius: '6px',
                          padding: '0.28rem 0.4rem',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveEventIndex(idx)}
                          style={{
                            flex: 1,
                            textAlign: 'left',
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--nb-ink)',
                            fontSize: '0.76rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            padding: 0,
                          }}
                        >
                          {idx + 1}. {ev.chord || '—'}
                        </button>
                        <select
                          aria-label={`Chord ${idx + 1} start beat`}
                          value={ev.beat}
                          onChange={(e) => handleUpdateEventBeat(idx, Number(e.target.value))}
                          style={{
                            background: 'var(--nb-soft)',
                            color: 'var(--nb-accent-text)',
                            border: '1px solid rgba(212,175,55,0.35)',
                            borderRadius: '4px',
                            fontSize: '0.72rem',
                            fontWeight: 600,
                            padding: '0.12rem 0.25rem',
                          }}
                        >
                          {Array.from({ length: beatsCount }, (_, bIdx) => bIdx + 1).map((b) => (
                            <option key={b} value={b}>
                              Beat {b}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className={styles.paletteBottomActions}>
            <button
              type="button"
              className={styles.paletteTextBtn}
              onClick={handleOpenTextModal}
              disabled={readOnly}
            >
              ⌨ Text
            </button>
            <button
              type="button"
              className={styles.paletteClearBtn}
              onClick={handleClearBar}
              disabled={readOnly}
            >
              ✕ Clear
            </button>
          </div>
        </aside>

        {/* ===================================================================
            CENTER COLUMN: PARCHMENT CHORD SHEET
            =================================================================== */}
        <main
          className={styles.centerPreviewArea}
          style={
            showMobileKeypad && !readOnly
              ? {
                  paddingBottom: 'calc(400px + env(safe-area-inset-bottom, 0px))',
                  scrollPaddingBottom: 'calc(400px + env(safe-area-inset-bottom, 0px))',
                }
              : undefined
          }
        >
          {restoredBannerVisible && (
            <div className={styles.draftRestoredBanner} style={{ maxWidth: '850px', width: '100%', margin: '0 auto 1rem' }}>
              <div className={styles.draftRestoredBannerLeft}>
                <span className={styles.draftRestoredIcon}>⚡</span>
                <div>
                  <strong style={{ color: 'var(--nb-accent-text)' }}>Restored Unsaved Draft</strong>
                  <span className={styles.draftRestoredTime}>
                    {restoredSessionTime ? ` (from ${restoredSessionTime})` : ''} - Continued from where you left off.
                  </span>
                </div>
              </div>
              <div className={styles.draftRestoredBannerActions}>
                <button
                  type="button"
                  className={styles.draftKeepBtn}
                  onClick={() => setRestoredBannerVisible(false)}
                >
                  Keep Draft
                </button>
                <button
                  type="button"
                  className={styles.draftHistoryBtn}
                  onClick={handleOpenHistory}
                >
                  📜 History
                </button>
                <button
                  type="button"
                  className={styles.draftRevertBtn}
                  onClick={handleRevertToOriginal}
                >
                  Revert
                </button>
                <button
                  type="button"
                  className={styles.draftCloseBtn}
                  onClick={() => setRestoredBannerVisible(false)}
                >
                  ✕
                </button>
              </div>
            </div>
          )}
          <div className={styles.editorSheetWidth}>
            <ParchmentSheet
              chart={chart}
              selectedBar={selectedBar}
              onSelectBar={(pos) => {
                setSelectedBar(pos);
                if (!readOnly && isMobile) {
                  setShowMobileKeypad(true);
                }
              }}
              onToggleLineStartRepeat={handleToggleLineStartRepeat}
              onCycleBarSeparator={handleCycleBarSeparator}
              onDeleteLine={handleDeleteLine}
              onAddLine={(secId) => handleAddLineToSection(secId)}
              onAddTextLine={(secId) => handleAddTextLineToSection(secId)}
              onUpdateLineText={handleUpdateLineText}
              onConvertLineToBars={handleConvertLineToBars}
              onStartSectionAtLine={handleStartSectionAtLine}
              onConvertLineToText={handleConvertLineToText}
              onUpdateHeader={(updates) => updateChart({ ...chart, ...updates })}
              onUpdateSectionName={(secId, name) => handleSectionNameChangeById(secId, name)}
              onUpdateSubsectionCue={(secId, lineId, cue) => handleSubsectionCueChangeById(secId, lineId, cue)}
              onEditLineCue={handleOpenLineCueModal}
              isEditing={!readOnly}
              zoom={zoom}
            />
          </div>
        </main>

        {/* ===================================================================
            RIGHT COLUMN: SECTION & BAR EDITORS & OPERATIONS
            =================================================================== */}
        <aside
          className={`${styles.rightControlPanel} ${showMobileInfo ? styles.rightControlPanelMobileOpen : ''}`}
          aria-label="Section & Bar Controls"
        >
          {/* Song Details Card */}
          <div className={styles.controlCard}>
            <div className={styles.controlCardHeader}>
              <span>Song Details</span>
              <span>🎵</span>
            </div>
            <div className={styles.controlCardBody}>
              <label className={styles.fieldLabel}>Song Title</label>
              <input
                type="text"
                className={styles.songTitleInput}
                value={capitalizeName(chart.title)}
                placeholder="Song Title"
                onChange={(e) => updateChart({ ...chart, title: e.target.value })}
                disabled={readOnly}
              />

              <div className={styles.songMetaRow}>
                <div className={styles.songMetaCol}>
                  <label className={styles.fieldLabel}>Key</label>
                  <input
                    type="text"
                    className={styles.metaInput}
                    value={chart.key || ''}
                    placeholder="G"
                    onChange={(e) => updateChart({ ...chart, key: e.target.value })}
                    disabled={readOnly}
                    title="Type key manually (e.g. G, Am, F#m)"
                  />
                </div>

                <div className={styles.songMetaCol}>
                  <label className={styles.fieldLabel}>Time Sig</label>
                  <input
                    type="text"
                    className={styles.metaInput}
                    value={chart.timeSignature || ''}
                    placeholder="4/4"
                    onChange={(e) => updateChart({ ...chart, timeSignature: e.target.value })}
                    disabled={readOnly}
                    title="Type time signature manually (e.g. 4/4, 6/8)"
                  />
                </div>

                <div className={styles.songMetaCol}>
                  <label className={styles.fieldLabel}>Tempo</label>
                  <div className={styles.bpmStepper}>
                    <button
                      type="button"
                      className={styles.stepBtnSmall}
                      onClick={() => {
                        const cur = parseInt((chart.bpm || '120').replace(/[^0-9]/g, ''), 10) || 120;
                        updateChart({ ...chart, bpm: `${Math.max(30, cur - 1)} BPM` });
                      }}
                      disabled={readOnly}
                      title="Decrease BPM"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min="30"
                      max="300"
                      className={styles.bpmSidebarInput}
                      value={(chart.bpm || '120').replace(/[^0-9]/g, '')}
                      onChange={(e) => {
                        const num = e.target.value.replace(/[^0-9]/g, '');
                        updateChart({ ...chart, bpm: num ? `${num} BPM` : '120 BPM' });
                      }}
                      disabled={readOnly}
                    />
                    <button
                      type="button"
                      className={styles.stepBtnSmall}
                      onClick={() => {
                        const cur = parseInt((chart.bpm || '120').replace(/[^0-9]/g, ''), 10) || 120;
                        updateChart({ ...chart, bpm: `${Math.min(300, cur + 1)} BPM` });
                      }}
                      disabled={readOnly}
                      title="Increase BPM"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section Editor Card */}
          <div className={styles.controlCard}>
            <div className={styles.controlCardHeader}>
              <span>Section Editor</span>
              <span>⌵</span>
            </div>
            <div className={styles.controlCardBody}>
              <label className={styles.fieldLabel}>Active Section</label>
              <select
                value={activeSection?.id || ''}
                onChange={(e) => {
                  const targetSec = chart.sections.find((s) => s.id === e.target.value);
                  const targetLineWithBars = targetSec?.lines.find((l) => !l.isTextLine && l.bars && l.bars.length > 0);
                  const b0 = targetLineWithBars?.bars?.[0];
                  if (targetSec && targetLineWithBars && b0) {
                    setSelectedBar({
                      sectionId: targetSec.id,
                      lineId: targetLineWithBars.id,
                      barId: b0.id,
                    });
                  }
                }}
                disabled={readOnly}
                style={{
                  width: '100%',
                  background: 'var(--nb-soft)',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  borderRadius: '6px',
                  padding: '0.4rem 0.5rem',
                  color: 'var(--nb-ink)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  marginBottom: '0.65rem',
                  outline: 'none',
                  cursor: 'pointer',
                }}
              >
                {chart.sections.map((s, idx) => (
                  <option key={s.id} value={s.id}>
                    {idx + 1}. {s.name || 'Untitled Section'}
                  </option>
                ))}
              </select>

              <label className={styles.fieldLabel}>Section Name</label>
              <div className={styles.sectionNameRow}>
                <input
                  type="text"
                  className={styles.sectionNameInput}
                  value={activeSection?.name || ''}
                  onChange={(e) => handleSectionNameChange(e.target.value)}
                  disabled={readOnly}
                />

                <div
                  data-color-picker-container="true"
                  className={styles.colorPickerTrigger}
                  style={{ backgroundColor: activeSection?.color || '#E8C4F5' }}
                  onClick={() => {
                    if (readOnly) return;
                    setShowSubsectionColorDropdown(false);
                    setShowColorDropdown(!showColorDropdown);
                  }}
                  title="Choose Section Badge Color"
                >
                  {showColorDropdown && (
                    <div className={styles.colorPaletteDropdown}>
                      {SECTION_PALETTE.map((c) => (
                        <div
                          key={c}
                          className={styles.colorPaletteOption}
                          style={{ backgroundColor: c }}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSectionColorChange(c);
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {activeLine?.subsectionCue !== undefined && (
                <div style={{ marginTop: '0.45rem' }}>
                  <label className={styles.fieldLabel}>Subsection Cue</label>
                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                    <input
                      type="text"
                      className={styles.sectionNameInput}
                      value={activeLine.subsectionCue || ''}
                      onChange={(e) => handleSubsectionCueChange(e.target.value)}
                      placeholder="e.g. Violin, Piano, Solo"
                      disabled={readOnly}
                    />
                    <div
                      data-color-picker-container="true"
                      className={styles.colorPickerTrigger}
                      style={{ backgroundColor: activeLine.subsectionColor || activeSection?.color || '#E8C4F5', flexShrink: 0 }}
                      onClick={() => {
                        if (readOnly) return;
                        setShowColorDropdown(false);
                        setShowSubsectionColorDropdown(!showSubsectionColorDropdown);
                      }}
                      title="Choose Subsection Color"
                    >
                      {showSubsectionColorDropdown && (
                        <div className={styles.colorPaletteDropdown}>
                          {SECTION_PALETTE.map((c) => (
                            <div
                              key={c}
                              className={styles.colorPaletteOption}
                              style={{ backgroundColor: c }}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSubsectionColorChange(c);
                              }}
                            />
                          ))}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSubsectionColorChange(undefined);
                            }}
                            style={{
                              gridColumn: '1 / -1',
                              marginTop: '0.2rem',
                              padding: '0.25rem 0.4rem',
                              fontSize: '0.7rem',
                              fontWeight: 600,
                              borderRadius: '6px',
                              border: '1px solid rgba(255,255,255,0.2)',
                              background: 'rgba(255,255,255,0.1)',
                              color: '#ffffff',
                              cursor: 'pointer',
                            }}
                          >
                            Match Section
                          </button>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className={styles.stepBtn}
                      style={{ border: '1px solid rgba(255, 255, 255, 0.15)', borderRadius: '6px', padding: '0 0.5rem', color: 'var(--nb-danger-text)' }}
                      onClick={() => handleSubsectionCueChange('')}
                      title="Remove subsection cue"
                      disabled={readOnly}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              )}

              <div style={{ marginTop: '0.65rem', display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={styles.primaryAddLineBtn}
                  onClick={() => handleAddLineToSection()}
                  disabled={readOnly}
                  title="Add a new line of bars to the active section"
                >
                  + Add Line
                </button>
                <button
                  type="button"
                  className={styles.addSubsectionBtn}
                  onClick={() => activeSection && handleAddSubsection(activeSection.id, undefined, 4)}
                  disabled={readOnly}
                  title="Add 4-bar instrumental subsection (e.g. Violin, Piano, Solo)"
                >
                  + Subsection (4 Bars)
                </button>
                <button
                  type="button"
                  className={styles.addSubsectionBtn}
                  style={{ background: 'rgba(255, 255, 255, 0.05)', color: 'var(--nb-accent-text)' }}
                  onClick={() => activeSection && handleAddSubsection(activeSection.id, undefined, 8)}
                  disabled={readOnly}
                  title="Add 8-bar subsection"
                >
                  + Subsection (8 Bars)
                </button>
                <button
                  type="button"
                  className={styles.addSubsectionBtn}
                  style={{ background: 'rgba(217, 119, 6, 0.15)', color: 'var(--nb-accent-text)', borderColor: 'rgba(217, 119, 6, 0.4)' }}
                  onClick={() => activeSection && handleAddTextLineToSection(activeSection.id)}
                  disabled={readOnly}
                  title="Add a text line (e.g. Singing interlude, solo) instead of chords"
                >
                  + Add Text
                </button>
              </div>
            </div>
          </div>

          {/* Bar Editor Card */}
          <div className={styles.controlCard}>
            <div className={styles.controlCardHeader}>
              <span>Bar Editor</span>
              <span>⌵</span>
            </div>
            <div className={styles.controlCardBody}>
              <label className={styles.fieldLabel}>Bars in Row</label>
              <div className={styles.barPresetRow}>
                {([4, 8, 2] as const).map((count) => {
                  const isCurrent = (activeLine?.bars.length || 0) === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      className={`${styles.barPresetBtn} ${isCurrent ? styles.activeBarPresetBtn : ''}`}
                      onClick={() => activeSection && handleSetLineBars(activeSection.id, count)}
                      disabled={readOnly}
                      title={`Set current line to ${count} bars`}
                    >
                      {count} Bars
                    </button>
                  );
                })}
              </div>

              {/* Primary + Add Line button directly under bar row options */}
              <button
                type="button"
                className={styles.barPresetAddLineBtn}
                onClick={() => handleAddLineToSection()}
                disabled={readOnly}
                title="Add a new line of bars to the active section"
              >
                + Add Line ({(activeLine?.bars.length || 8)} Bars)
              </button>
              <div className={styles.barEditorRow}>
                <div className={styles.numberStepper}>
                  <button
                    type="button"
                    className={styles.stepBtn}
                    onClick={handleDeleteSelectedBar}
                    disabled={readOnly}
                  >
                    −
                  </button>
                  <span className={styles.stepValue}>{activeLine?.bars.length || 0}</span>
                  <button
                    type="button"
                    className={styles.stepBtn}
                    onClick={handleAddBarToLine}
                    disabled={readOnly}
                  >
                    +
                  </button>
                </div>

                <select
                  className={styles.separatorSelect}
                  value={currentSelectSeparator}
                  onChange={(e) => handleSeparatorChange(e.target.value as BarSeparator)}
                  disabled={readOnly}
                  title="Bar Separator Symbol"
                >
                  <option value="|">| (Single Bar)</option>
                  <option value="||">|| (Double Bar)</option>
                  <option value="||:">||: (Start Repeat)</option>
                  <option value=":||">:|| (End Repeat)</option>
                  <option value=":||:">:||: (End & Start)</option>
                </select>
              </div>

              {/* Repeat quick-action buttons */}
              <div className={styles.repeatControlRow}>
                <button
                  type="button"
                  className={`${styles.repeatToggleBtn} ${isStartRepeatActive ? styles.activeRepeatBtn : ''}`}
                  onClick={handleToggleStartRepeat}
                  disabled={readOnly}
                  title={selectedBarIndex === 0 ? "Start repeat from start of line (||:)" : "Start repeat before this bar (||:)"}
                >
                  ||: Start Repeat
                </button>
                <button
                  type="button"
                  className={`${styles.repeatToggleBtn} ${isEndRepeatActive ? styles.activeRepeatBtn : ''}`}
                  onClick={handleToggleEndRepeat}
                  disabled={readOnly}
                  title="End repeat after this bar (:||)"
                >
                  :|| End Repeat
                </button>
              </div>

              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.65rem' }}>
                <button
                  type="button"
                  className={styles.addBarBtn}
                  onClick={handleAddBarToLine}
                  disabled={readOnly}
                  style={{ flex: 1 }}
                  title="Add a single bar to this line"
                >
                  + Add Bar
                </button>
                <button
                  type="button"
                  className={styles.primaryAddLineBtn}
                  onClick={() => handleAddLineToSection()}
                  disabled={readOnly}
                  style={{ flex: 1, padding: '0.4rem 0.5rem' }}
                  title="Add a new line of bars to the active section"
                >
                  + Add Line
                </button>
              </div>
            </div>
          </div>

          {/* Section Operations Card */}
          <div className={styles.controlCard}>
            <div className={styles.controlCardHeader}>
              <span>Section Operations</span>
              <span>⌵</span>
            </div>
            <div className={styles.controlCardBody}>
              <div className={styles.operationsGrid}>
                <button
                  type="button"
                  className={styles.opBtn}
                  onClick={() => handleAddLineToSection()}
                  disabled={readOnly}
                  title="Add a new line of bars to the active section"
                >
                  <span style={{ fontSize: '1.1rem' }}>+</span>
                  <span>Add Line</span>
                </button>

                <button
                  type="button"
                  className={styles.opBtn}
                  onClick={() => handleAddSection(8)}
                  disabled={readOnly}
                  title="Add standard 8-bar section"
                >
                  <span style={{ fontSize: '1.1rem' }}>+</span>
                  <span>Add Section (8)</span>
                </button>

                <button
                  type="button"
                  className={styles.opBtn}
                  onClick={() => handleAddSection(4)}
                  disabled={readOnly}
                  title="Add 4-bar section (e.g. Intro, Bridge, Outro, Tag)"
                >
                  <span style={{ fontSize: '1.1rem' }}>+</span>
                  <span>Add Section (4)</span>
                </button>

                <button
                  type="button"
                  className={styles.opBtn}
                  onClick={() => handleDuplicateSection()}
                  disabled={readOnly}
                >
                  <span>⧉</span>
                  <span>Duplicate</span>
                </button>

                <button
                  type="button"
                  className={`${styles.opBtn} ${styles.opBtnDestructive}`}
                  onClick={() => handleDeleteSection()}
                  disabled={readOnly || chart.sections.length <= 1}
                >
                  <span>🗑</span>
                  <span>Delete</span>
                </button>

                <button
                  type="button"
                  className={styles.opBtn}
                  onClick={() => handleMoveSection('up')}
                  disabled={readOnly}
                >
                  <span>∧</span>
                  <span>Move Up</span>
                </button>

                <button
                  type="button"
                  className={styles.opBtn}
                  onClick={() => handleMoveSection('down')}
                  disabled={readOnly}
                >
                  <span>∨</span>
                  <span>Move Down</span>
                </button>

                <button
                  type="button"
                  className={styles.opBtn}
                  onClick={handleMergeSection}
                  disabled={readOnly}
                >
                  <span>⇄</span>
                  <span>Merge</span>
                </button>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Shared Modals */}
      {renderModals()}

      {/* Docked Bottom Keypad */}
      {renderDockedKeypad()}
    </div>
  );
}
