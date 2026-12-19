'use client';

import { capitalizeName } from '../../shared/display-name';
import { DraggableZoomPill } from '../../shared/draggable-zoom-pill';
import React, { useState, useEffect, useRef } from 'react';
import styles from './chord-editor.module.css';
import { ParchmentSheet } from './parchment-sheet';
import type { ChordChartData } from './chord-types';
import { ChartDisplayProvider, isFlatKey, useChartDisplay } from './chart-display-context';
import { transposeChordString } from './chord-symbol';
import { chartZoomPresetToPercent } from '../../settings/user-preferences';
import { resolveBookmarkPosition } from '../../bookmarks/bookmark-utils';
import { HeartIcon } from '../../favorites/heart-icon';
import { CapoFinder } from '../capo-finder';
import { KeyChangePreview } from './key-change-preview';
import capoFinderStyles from '../capo-finder.module.css';

function BookmarkRibbonIcon({ filled, size = 16 }: { filled: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? '#fbbf24' : 'none'}
      stroke={filled ? '#fbbf24' : 'currentColor'}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  );
}

interface ChordViewerProps {
  chart: ChordChartData;
  folderName?: string;
  canEdit?: boolean;
  onEdit?: () => void;
  onBack?: () => void;
  isStarred?: boolean;
  onToggleFavorite?: () => void;
  onDownloadOffline?: () => void;
  backToHome?: boolean;
  initialFullScreen?: boolean;
  backToSetlist?: boolean;
  onBackToSetlist?: () => void;
  topTabBar?: React.ReactNode;
  onOpenLiveSync?: () => void;
  canPrint?: boolean;
  onOpenPrintStudio?: () => void;
  initialSectionId?: string | null;
  isBookmarked?: boolean;
  onToggleBookmark?: () => void;
  bookmarkToast?: string;
}

export function ChordViewer({
  chart,
  folderName = 'Worship',
  canEdit = true,
  onEdit,
  onBack,
  isStarred = false,
  onToggleFavorite,
  onDownloadOffline,
  backToHome = false,
  initialFullScreen = false,
  backToSetlist = false,
  onBackToSetlist,
  topTabBar,
  onOpenLiveSync,
  canPrint = true,
  onOpenPrintStudio,
  initialSectionId = null,
  isBookmarked = false,
  onToggleBookmark,
  bookmarkToast,
}: ChordViewerProps) {
  const [activeTab, setActiveTab] = useState<'chart' | 'notes'>('chart');
  const [transposeSteps, setTransposeSteps] = useState(0);
  const [previewKey, setPreviewKey] = useState<{ original: string; target: string } | null>(null);
  const [isFullScreen, setIsFullScreen] = useState(Boolean(initialFullScreen));
  const [printMode, setPrintMode] = useState<'clean' | 'styled' | null>(null);
  const parentDisplay = useChartDisplay();
  const [zoom, setZoom] = useState(() => chartZoomPresetToPercent(parentDisplay.defaultChartZoom));
  const [fullScreenToast, setFullScreenToast] = useState('');
  const [showViewerMoreMenu, setShowViewerMoreMenu] = useState(false);
  const [jumpSectionId, setJumpSectionId] = useState<string | null>(initialSectionId ?? null);
  const [highlightRepeats, setHighlightRepeats] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return localStorage.getItem('chordly_highlight_repeats') !== '0';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    setJumpSectionId(initialSectionId ?? null);
  }, [initialSectionId, chart.id]);

  const resolvedPosition = React.useMemo(
    () => resolveBookmarkPosition(chart, jumpSectionId),
    [chart, jumpSectionId]
  );

  const lastBackPressRef = useRef<number>(0);
  const [localCapo, setLocalCapo] = useState(0);
  const capoFinderDialog = useRef<HTMLDialogElement>(null);
  const capoFret = chart.id && parentDisplay.getSongCapo ? parentDisplay.getSongCapo(chart.id) : localCapo;
  const handleChangeCapo = (fret: number) => {
    if (chart.id && parentDisplay.setSongCapo) {
      parentDisplay.setSongCapo(chart.id, fret);
    } else {
      setLocalCapo(fret);
    }
  };
  const displayedConcertKey = previewKey?.original === chart.key
    ? previewKey.target
    : transposeSteps !== 0 ? transposeChordString(chart.key, transposeSteps, isFlatKey(chart.key)) : chart.key;
  const displayContextValue = {
    ...parentDisplay,
    capoFret,
    preferFlats: isFlatKey(displayedConcertKey),
  };
  const defaultInstrument = parentDisplay.defaultInstrument;

  useEffect(() => {
    if (initialFullScreen) {
      setIsFullScreen(true);
    }
  }, [initialFullScreen]);

  const handleExitFullScreen = () => {
    setIsFullScreen(false);
    if (backToSetlist && onBackToSetlist) {
      onBackToSetlist();
    }
  };

  const handleBack = () => {
    if (backToSetlist && onBackToSetlist) {
      onBackToSetlist();
    } else if (onBack) {
      onBack();
    }
  };

  function handlePrint(mode: 'clean' | 'styled') {
    setPrintMode(mode);
    setTimeout(() => {
      window.print();
      setPrintMode(null);
    }, 150);
  }

  // Handle Full Screen lock, wakeLock, and double-back press on phones/tablets
  useEffect(() => {
    if (!isFullScreen) return;

    const isMobileOrTablet =
      typeof window !== 'undefined' &&
      (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
        (window.matchMedia('(max-width: 1024px)').matches && 'ontouchstart' in window));

    let wakeLockObj: any = null;
    if (isMobileOrTablet && typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        (navigator as any).wakeLock?.request('screen').then((wl: any) => {
          wakeLockObj = wl;
        }).catch(() => {});
      } catch {
        // WakeLock unsupported or permission denied
      }
    }

    if (isMobileOrTablet) {
      // Lock screen in history: push a state so hardware/browser back triggers popstate
      window.history.pushState({ chordlyFullscreen: true }, '');

      const handlePopState = () => {
        const now = Date.now();
        if (now - lastBackPressRef.current < 2000) {
          // Double press within 2s exits full screen
          handleExitFullScreen();
        } else {
          // Single press: keep locked, notify user
          lastBackPressRef.current = now;
          window.history.pushState({ chordlyFullscreen: true }, '');
          setFullScreenToast('Press back button again to exit full screen');
          setTimeout(() => setFullScreenToast(''), 2000);
        }
      };

      window.addEventListener('popstate', handlePopState);
      return () => {
        window.removeEventListener('popstate', handlePopState);
        if (wakeLockObj) {
          wakeLockObj.release().catch(() => {});
        }
      };
    } else {
      // Desktop: normal Escape key handling
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          handleExitFullScreen();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    }
  }, [isFullScreen, backToSetlist, onBackToSetlist]);

  function handleDownloadJson() {
    const filename = (chart.title || 'chart')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
      .slice(0, 100) || 'chart';
    const payload = {
      schemaVersion: 1,
      title: chart.title,
      key: displayedConcertKey || chart.key || '',
      bpm: chart.bpm || '',
      timeSignature: chart.timeSignature || '4/4',
      chartType: 'chords' as const,
      sections: chart.sections,
    };
    const json = JSON.stringify(payload, null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.chart.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Full screen view
  if (isFullScreen) {
    return (
      <ChartDisplayProvider value={displayContextValue}>
      <div className={styles.fullScreenWrapper}>
        {topTabBar ? (
          <div className={styles.fullScreenTabHeader}>
            <div className={styles.fullScreenTabHeaderBar}>
              {topTabBar}
            </div>
            <button
              type="button"
              className={`${styles.fullScreenCloseIconBtn} ${styles.fullScreenCloseIconBtnInline}`}
              onClick={handleExitFullScreen}
              aria-label="Close full screen"
              title="Close (Esc)"
            >
              ✕
            </button>
          </div>
        ) : (
          /* Minimalist Floating '✕' Close Button: floats top-right so chart uses 100% of top space */
          <button
            type="button"
            className={styles.fullScreenCloseIconBtn}
            onClick={handleExitFullScreen}
            aria-label="Close full screen"
            title="Close (Esc)"
          >
            ✕
          </button>
        )}

        {fullScreenToast && (
          <div className={styles.fullScreenNoticeToast} role="status">
            {fullScreenToast}
          </div>
        )}
        <div className={styles.fullScreenParchmentWrapper}>
          <ParchmentSheet
            chart={chart}
            isEditing={false}
            transposeSteps={transposeSteps}
            zoom={zoom}
            fullScreen={true}
            highlightRepeats={highlightRepeats}
          />
        </div>
        {/* Floating Draggable Zoom Controls */}
        <DraggableZoomPill
          zoom={zoom}
          min={50}
          max={180}
          onZoomOut={() => setZoom((z) => Math.max(50, z - 10))}
          onZoomIn={() => setZoom((z) => Math.min(180, z + 10))}
          onReset={() => setZoom(100)}
          className={styles.fullScreenBottomZoom}
          buttonClassName={styles.fullScreenToolBtn}
          valueClassName={styles.fullScreenZoomVal}
          storageKey="chordly_fullscreen_zoom_pos"
          title="Drag anywhere to move · Zoom Chords"
        />
      </div>
      </ChartDisplayProvider>
    );
  }

  return (
    <ChartDisplayProvider value={displayContextValue}>
    <div className={styles.editorContainer}>
      {topTabBar}
      {/* Top Breadcrumb & Actions Bar */}
      <header className={styles.desktopTopBar}>
        <div className={styles.breadcrumbGroup}>
          <button
            type="button"
            className={styles.backArrowBtn}
            onClick={handleBack}
            aria-label={backToSetlist ? 'Back to Setlists' : backToHome ? 'Back to Home' : 'Back to Library'}
            title={backToSetlist ? 'Back to Setlists' : backToHome ? 'Back to Home' : 'Back to Library'}
          >
            ←
          </button>
          <span
            className={styles.breadcrumbCrumb}
            onClick={backToSetlist || backToHome ? handleBack : undefined}
            style={{ cursor: backToSetlist || backToHome ? 'pointer' : 'default' }}
          >
            {backToSetlist ? 'Setlists' : backToHome ? 'Home' : 'Library'}
          </span>
          <span>&gt;</span>
          <span className={styles.breadcrumbCrumb}>{capitalizeName(folderName)}</span>
          <span>&gt;</span>
          <span className={styles.breadcrumbActive}>{capitalizeName(chart.title)}</span>
        </div>

        <div className={styles.topBarActions}>
          {/* Bookmark Ribbon — visible on all screen sizes */}
          {onToggleBookmark && (
            <button
              type="button"
              className={styles.iconBtn}
              onClick={onToggleBookmark}
              title={isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}
              aria-label={isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}
              aria-pressed={isBookmarked}
            >
              <BookmarkRibbonIcon filled={isBookmarked} size={18} />
            </button>
          )}

          {/* Favorite Heart — hidden on mobile (moved to 3-dot menu) */}
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.desktopOnlyAction}`}
            onClick={onToggleFavorite}
            title={isStarred ? 'Remove from Favorites' : 'Add to Favorites'}
            aria-label={isStarred ? 'Remove from Favorites' : 'Add to Favorites'}
            aria-pressed={isStarred}
          >
            <HeartIcon filled={isStarred} size={18} />
          </button>

          {/* Live Sync Quick Action */}
          {onOpenLiveSync && (
            <button
              type="button"
              className={styles.liveSyncAction}
              onClick={onOpenLiveSync}
              title="Start Live Sync Session with this song"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <circle cx="12" cy="12" r="2" />
                <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49" />
              </svg>
              <span>Live Sync</span>
            </button>
          )}

          {/* Edit Button — hidden on mobile (moved to 3-dot menu) */}
          {canEdit && (
            <button
              type="button"
              className={`${styles.saveBtnDark} ${styles.desktopOnlyAction}`}
              onClick={onEdit}
              title="Edit Chord Chart"
            >
              ✏️ Edit Chart
            </button>
          )}
        </div>
      </header>

      {/* Song Subheader Strip with Transpose & View Controls */}
      <div className={styles.songSubheader}>
        <div className={styles.songInfoLeft}>
          <div className={styles.songIconCard}>📄</div>
          <div>
            <h2 className={styles.songMainTitle}>{capitalizeName(chart.title)}</h2>
            <p className={styles.songSubmeta}>
              Key: <strong style={{ color: '#171717' }}>{displayedConcertKey}</strong> • {chart.timeSignature} • {chart.bpm} BPM • {capitalizeName(folderName)}
            </p>
          </div>
        </div>

        {/* Transpose & Mode Controls */}
        <div className={styles.viewerControlsRow}>
          {/* Transposition Stepper */}
          <div className={styles.numberStepper} title="Transpose Key">
            <button
              type="button"
              className={styles.stepBtn}
              onClick={() => {
                setPreviewKey(null);
                setTransposeSteps((s) => Math.max(-12, s - 1));
              }}
              disabled={transposeSteps <= -12}
            >
              −
            </button>
            <span className={styles.stepValue}>
              {transposeSteps > 0 ? `+${transposeSteps}` : transposeSteps === 0 ? 'Original' : transposeSteps}
            </span>
            <button
              type="button"
              className={styles.stepBtn}
              onClick={() => {
                setPreviewKey(null);
                setTransposeSteps((s) => Math.min(12, s + 1));
              }}
              disabled={transposeSteps >= 12}
            >
              +
            </button>
            {(transposeSteps !== 0 || previewKey) && (
              <button
                type="button"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#a89e90',
                  fontSize: '0.7rem',
                  cursor: 'pointer',
                  padding: '0 0.4rem',
                }}
                onClick={() => {
                  setPreviewKey(null);
                  setTransposeSteps(0);
                }}
              >
                Reset
              </button>
            )}
          </div>

          <KeyChangePreview
            chart={chart}
            currentKey={displayedConcertKey}
            currentSteps={transposeSteps}
            onApply={(steps, key) => {
              setTransposeSteps(steps);
              setPreviewKey({ original: chart.key, target: key });
            }}
          />

          {/* Guitar Capo Control */}
          {(defaultInstrument === 'guitar' || capoFret > 0) && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                background: capoFret > 0 ? 'rgba(212, 175, 55, 0.16)' : 'rgba(255, 255, 255, 0.05)',
                border: capoFret > 0 ? '1px solid rgba(212, 175, 55, 0.5)' : '1px solid rgba(255, 255, 255, 0.12)',
                borderRadius: '8px',
                padding: '0.32rem 0.6rem',
                fontSize: '0.78rem',
                color: '#fef3c7',
                fontWeight: 600,
              }}
              title="Local capo fret (changes your guitar shapes only)"
            >
              <span>Capo</span>
              <select
                aria-label="Capo fret"
                value={capoFret}
                onChange={(e) => handleChangeCapo(Number(e.target.value))}
                style={{
                  background: '#17120e',
                  color: '#fbbf24',
                  border: '1px solid rgba(212, 175, 55, 0.35)',
                  borderRadius: '5px',
                  padding: '0.15rem 0.35rem',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <option value={0}>No capo</option>
                {Array.from({ length: 11 }, (_, i) => i + 1).map((fret) => (
                  <option key={fret} value={fret}>
                    Capo {fret}
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            className={styles.fitBtn}
            onClick={() => capoFinderDialog.current?.showModal()}
          >
            Capo Finder
          </button>
          <dialog
            ref={capoFinderDialog}
            className={capoFinderStyles.dialog}
            aria-label="Capo Finder"
            onClick={(e) => {
              if (e.target === capoFinderDialog.current) {
                capoFinderDialog.current?.close();
              }
            }}
          >
            <div className={capoFinderStyles.dialogHeader}>
              <h2>Capo Finder</h2>
              <form method="dialog">
                <button type="submit" className={styles.fitBtn}>Close</button>
              </form>
            </div>
            <CapoFinder
              chartKey={displayedConcertKey || ''}
              onApply={(fret) => {
                handleChangeCapo(fret);
                capoFinderDialog.current?.close();
              }}
            />
          </dialog>

          {/* Desktop Print, PDF, Offline & Full Screen Actions */}
          <div className={styles.desktopViewerActions}>
            {canPrint && (
              <button
                type="button"
                className={styles.fitBtn}
                onClick={() => (onOpenPrintStudio ? onOpenPrintStudio() : handlePrint('clean'))}
                title="Open in Print Studio (Clean Print)"
              >
                🖨️ Clean Print
              </button>
            )}

            <button
              type="button"
              className={styles.fitBtn}
              aria-pressed={highlightRepeats}
              onClick={() =>
                setHighlightRepeats((prev) => {
                  const next = !prev;
                  try {
                    localStorage.setItem('chordly_highlight_repeats', next ? '1' : '0');
                  } catch {}
                  return next;
                })
              }
              title={highlightRepeats ? 'Turn off repeat section highlight' : 'Highlight repeated sections'}
            >
              ✨ {highlightRepeats ? 'Highlight: On' : 'Highlight: Off'}
            </button>

            {onDownloadOffline && (
              <button
                type="button"
                className={styles.fitBtn}
                onClick={onDownloadOffline}
                title="Download offline chord sheet"
              >
                ⬇ Offline
              </button>
            )}

            <button
              type="button"
              className={styles.fitBtn}
              onClick={handleDownloadJson}
              title="Download chart as JSON file"
            >
              ⬇ JSON
            </button>

            <button
              type="button"
              className={styles.fitBtn}
              onClick={() => setIsFullScreen(true)}
              title="Full Screen Viewer"
            >
              ⛶ Full Screen
            </button>
          </div>

          {/* Phone Mode: Full Screen + 3-Dot More Options Menu */}
          <div className={styles.mobileViewerMoreContainer}>
            <button
              type="button"
              className={styles.mobileFullScreenBtn}
              onClick={() => setIsFullScreen(true)}
              title="Full Screen Viewer"
              aria-label="Full Screen"
            >
              ⛶ Full Screen
            </button>
            <button
              type="button"
              className={styles.viewerThreeDotBtn}
              onClick={() => setShowViewerMoreMenu((v) => !v)}
              title="More Actions"
              aria-label="More Actions"
            >
              ⋮
            </button>

            {showViewerMoreMenu && (
              <>
                <div
                  className={styles.dropdownBackdrop}
                  onClick={() => setShowViewerMoreMenu(false)}
                />
                <div
                  className={styles.mobileMoreMenuDropdown}
                  style={{ zIndex: 999, right: 0, top: '100%', marginTop: '6px' }}
                >
                  {/* Edit Chart — mobile only */}
                  {canEdit && (
                    <button
                      type="button"
                      className={styles.mobileMoreMenuItem}
                      onClick={() => {
                        setShowViewerMoreMenu(false);
                        onEdit?.();
                      }}
                    >
                      <span>✏️</span>
                      <span>Edit Chart</span>
                    </button>
                  )}

                  {/* Live Sync — mobile menu */}
                  {onOpenLiveSync && (
                    <button
                      type="button"
                      className={styles.mobileMoreMenuItem}
                      style={{ color: '#fbbf24' }}
                      onClick={() => {
                        setShowViewerMoreMenu(false);
                        onOpenLiveSync();
                      }}
                    >
                      <span>📡</span>
                      <span>Start Live Sync</span>
                    </button>
                  )}

                  {/* Add Bookmark — mobile 3-dot menu */}
                  {onToggleBookmark && (
                    <button
                      type="button"
                      className={styles.mobileMoreMenuItem}
                      onClick={() => {
                        setShowViewerMoreMenu(false);
                        onToggleBookmark();
                      }}
                    >
                      <BookmarkRibbonIcon filled={isBookmarked} size={16} />
                      <span>{isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}</span>
                    </button>
                  )}

                  {/* Favorite — mobile only */}
                  <button
                    type="button"
                    className={styles.mobileMoreMenuItem}
                    onClick={() => {
                      setShowViewerMoreMenu(false);
                      onToggleFavorite?.();
                    }}
                  >
                    <HeartIcon filled={isStarred} size={16} />
                    <span>{isStarred ? 'Remove from Favorites' : 'Add to Favorites'}</span>
                  </button>

                  {canPrint && (
                    <button
                      type="button"
                      className={styles.mobileMoreMenuItem}
                      onClick={() => {
                        setShowViewerMoreMenu(false);
                        if (onOpenPrintStudio) onOpenPrintStudio();
                        else handlePrint('clean');
                      }}
                    >
                      <span>🖨️</span>
                      <span>Clean Print</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className={styles.mobileMoreMenuItem}
                    onClick={() => {
                      setShowViewerMoreMenu(false);
                      setHighlightRepeats((prev) => {
                        const next = !prev;
                        try {
                          localStorage.setItem('chordly_highlight_repeats', next ? '1' : '0');
                        } catch {}
                        return next;
                      });
                    }}
                  >
                    <span>✨</span>
                    <span>{highlightRepeats ? 'Highlight: On' : 'Highlight: Off'}</span>
                  </button>

                  {onDownloadOffline && (
                    <button
                      type="button"
                      className={styles.mobileMoreMenuItem}
                      onClick={() => {
                        setShowViewerMoreMenu(false);
                        onDownloadOffline();
                      }}
                    >
                      <span>⬇</span>
                      <span>Offline</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className={styles.mobileMoreMenuItem}
                    onClick={() => {
                      setShowViewerMoreMenu(false);
                      handleDownloadJson();
                    }}
                  >
                    <span>⬇</span>
                    <span>Download JSON</span>
                  </button>

                  <button
                    type="button"
                    className={styles.mobileMoreMenuItem}
                    onClick={() => {
                      setShowViewerMoreMenu(false);
                      setIsFullScreen(true);
                    }}
                  >
                    <span>⛶</span>
                    <span>Full Screen</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Bookmarked Location Unavailable Notice */}
      {resolvedPosition.locationUnavailable && resolvedPosition.message && (
        <div
          role="status"
          style={{
            margin: '0.6rem 1.25rem 0',
            padding: '0.6rem 0.9rem',
            borderRadius: '10px',
            background: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.38)',
            color: '#fde68a',
            fontSize: '0.84rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
          }}
        >
          <span>{resolvedPosition.message}</span>
          <button
            type="button"
            onClick={() => setJumpSectionId(null)}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#fbbf24',
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: '0.8rem',
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Parchment Presentation */}
      <main className={styles.centerPreviewArea}>
        <div className={styles.viewerParchmentWrapper}>
          <ParchmentSheet
            chart={chart}
            isEditing={false}
            transposeSteps={transposeSteps}
            printMode={printMode}
            zoom={zoom}
            activeSectionId={resolvedPosition.sectionId}
            highlightRepeats={highlightRepeats}
          />
        </div>
      </main>

      {bookmarkToast && (
        <div
          role="status"
          style={{
            position: 'fixed',
            bottom: '1.25rem',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1500,
            padding: '0.6rem 1rem',
            borderRadius: '10px',
            background: '#1d202b',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: '#f9fafb',
            fontSize: '0.84rem',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.45)',
          }}
        >
          {bookmarkToast}
        </div>
      )}


      {/* Floating Draggable Zoom Controls */}
      <DraggableZoomPill
        zoom={zoom}
        min={50}
        max={150}
        onZoomOut={() => setZoom((z) => Math.max(50, z - 10))}
        onZoomIn={() => setZoom((z) => Math.min(150, z + 10))}
        onReset={() => setZoom(100)}
        className={styles.floatingZoomControls}
        buttonClassName={styles.zoomBtn}
        valueClassName={styles.zoomValue}
        storageKey="chordly_viewer_zoom_pos"
        title="Drag anywhere to move · Zoom Chart"
      />
    </div>
    </ChartDisplayProvider>
  );
}
