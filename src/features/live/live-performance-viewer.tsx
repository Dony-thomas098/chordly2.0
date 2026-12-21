'use client';

/**
 * LivePerformanceViewer — Spec §4, §5, §7
 *
 * Full-screen, distraction-free chord viewer for Live Sync performance.
 * - Polls GET /workspaces/{wsId}/live every 2 s for session state
 * - Sends heartbeat (host only) every 10 s
 * - Scrolls / jumps to the host's section by unique section ID or legacy line number
 * - Personal transpose/zoom never affect shared position
 * - Shows compact Sections selector, subtle prev/next song arrows (host only),
 *   small connection indicator, host-only Pause/Resume button, 3-dot menu
 * - Offline: keeps reading cached chart; shows Reconnecting badge
 */

import { capitalizeName } from '../shared/display-name';
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import styles from '../setlists/setlist.module.css';
import chordStyles from '../library/chord-editor/chord-editor.module.css';
import libStyles from '../library/library.module.css';
import { GoldFiligreeCorner, ParchmentSheet, SECTION_JUMP_HIGHLIGHT_MS } from '../library/chord-editor/parchment-sheet';
import { ChartDisplayProvider, isFlatKey, resolveInstrumentDefault, useChartDisplay } from '../library/chord-editor/chart-display-context';
import { chartZoomPresetToPercent, type ChartZoomPreset } from '../settings/user-preferences';
import { transposeChordString } from '../library/chord-editor/chord-symbol';
import { normalizeChartData, type ChordChartData } from '../library/chord-editor/chord-types';
import { useStudioOptional } from '../shared/studio-store';
import { AddBookmarkModal } from '../bookmarks/add-bookmark-modal';
import { resolveLiveBookmarkOpenPolicy } from '../bookmarks/bookmark-utils';
import type { SongBookmark } from '../shared/types';
import { transposeBars, transposeLine, getSemitoneDistance } from '../library/transpose';
import { VisualSheet, visualSections, type Section } from '../library/visual-sheet';
import type { Workspace } from '../shared/types';
import type { LibrarySong } from '../library/library-view';
import { browserClient } from '../../lib/supabase/browser';
import { canManageAreaRule } from '../../lib/area-access-rules';
import { ChordEditor } from '../library/chord-editor/chord-editor';
import {
  saveLiveRecoveryDraft,
  loadLiveRecoveryDraft,
  clearLiveRecoveryDraft,
  findRecoverableLiveDrafts,
  type LiveRecoveryDraft,
} from './live-draft-recovery';
import {
  acceptHostResync,
  applyHostUpdate,
  createInitialLiveOfflineState,
  dismissHostResyncPrompt,
  navigateLocally,
} from './live-offline-sync';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

interface LiveChart {
  id: string;
  title: string;
  revision: number;
  content: {
    sections: unknown[];
    text?: string;
    key?: string;
    bpm?: string;
    timeSignature?: string;
  };
  key?: string;
  bpm?: string;
  timeSignature?: string;
  lyrics?: string;
  mode?: 'chords' | 'lyrics';
}

interface LiveSession {
  id: string;
  name: string;
  index: number;
  count: number;
  revision: number;
  host: boolean;
  isGuest?: boolean;
  ended?: boolean;
  preferredView?: 'chords' | 'lyrics';
  paused?: boolean;
  joinCode?: string | null;
  backupHostId?: string | null;
  isBackupHost?: boolean;
  canTakeOver?: boolean;
  sectionId?: string | null;
  sectionLine?: number | null;
  sectionCueRevision?: number | null;
  handoffPending?: boolean;
  chart: LiveChart | null;
  queuedChartIds?: string[];
}

export interface LivePerformanceViewerProps {
  activeWorkspace: Workspace;
  api: Api;
  initialSession?: LiveSession | null;
  allSongs?: LibrarySong[];
  musicalRole?: 'instrument' | 'singer';
  keepScreenAwake?: boolean;
  focusReminder?: boolean;
  defaultChartZoom?: ChartZoomPreset;
  /** Called when user exits performance mode (not ending session) */
  onExit: () => void;
  /** Called when host confirms "End Session" */
  onSessionEnded: () => void;
  /** Called when host ends the session while a guest is watching */
  onHostEndedForGuest?: () => void;
}

const POLL_INTERVAL_MS = 750;
const HEARTBEAT_INTERVAL_MS = 10000;
const CONNECTION_ID = crypto.randomUUID();

function transposeChart(chart: ChordChartData, steps: number): ChordChartData {
  if (!steps) return chart;
  const targetKey = transposeBars(chart.key, steps);
  const preferFlats = isFlatKey(targetKey);
  return {
    ...chart,
    key: targetKey,
    sections: chart.sections.map((section) => ({
      ...section,
      lines: section.lines.map((line) => ({
        ...line,
        bars: line.bars.map((bar) => ({
          ...bar,
          chord: transposeChordString(bar.chord, steps, preferFlats),
          events: bar.events?.map((ev) => ({
            ...ev,
            chord: transposeChordString(ev.chord, steps, preferFlats),
          })),
        })),
        lyricText: line.lyricText ? transposeLine(line.lyricText, steps) : line.lyricText,
      })),
    })),
  };
}

type ConnectionStatus = 'connected' | 'reconnecting' | 'offline';

const STANDARD_LIVE_SECTIONS = ['Intro', 'Song', 'Chorus', 'Bg', 'Ap', 'Charanm'] as const;

function liveSectionNameKey(name: string) {
  const key = name.trim().toLowerCase().replace(/\s+/g, '');
  return key === 'charanam' ? 'charanm' : key;
}

export function LivePerformanceViewer({
  activeWorkspace,
  api,
  initialSession,
  allSongs = [],
  musicalRole,
  keepScreenAwake = true,
  focusReminder = false,
  defaultChartZoom = 'standard',
  onExit,
  onSessionEnded,
  onHostEndedForGuest,
}: LivePerformanceViewerProps) {
  // ── Live session state ──────────────────────────────────────────────────
  const [session, setSession] = useState<LiveSession | null>(initialSession ?? null);
  const [followerPreviewCharts, setFollowerPreviewCharts] = useState<Record<number, NonNullable<LiveSession['chart']>>>(() =>
    initialSession?.chart && initialSession?.index ? { [initialSession.index]: initialSession.chart } : {}
  );
  const [hostBackLivePrompt, setHostBackLivePrompt] = useState<{ index: number; title: string; reason: 'resumed' | 'turned' } | null>(null);
  const prevPausedRef = useRef<boolean>(Boolean(initialSession?.paused));
  const pendingHostCommandsRef = useRef(0);
  const applyRemoteSessionSnapshot = useCallback((incoming: LiveSession) => {
    if (pendingHostCommandsRef.current > 0) return;
    if (incoming.chart && incoming.index) {
      setFollowerPreviewCharts((prev) => ({ ...prev, [incoming.index]: incoming.chart! }));
    }
    const wasPaused = prevPausedRef.current;
    const nowPaused = Boolean(incoming.paused);
    prevPausedRef.current = nowPaused;

    setOfflineSync((prev) => {
      const next = applyHostUpdate(prev, incoming.index, incoming.chart?.title ?? '');
      if (!incoming.host && prev.navigatedAway) {
        if (wasPaused && !nowPaused) {
          setHostBackLivePrompt({ index: incoming.index, title: incoming.chart?.title ?? '', reason: 'resumed' });
        } else if (next.pendingHostPrompt) {
          setHostBackLivePrompt({ index: incoming.index, title: incoming.chart?.title ?? '', reason: 'turned' });
        }
      }
      return next;
    });

    setSession((prev) => {
      if (!prev || prev.id !== incoming.id) return incoming;
      if ((incoming.revision ?? 0) < (prev.revision ?? 0)) return prev;
      return incoming;
    });
  }, []);
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('connected');
  const [paused, setPaused] = useState(Boolean(initialSession?.paused));
  const [offlineSync, setOfflineSync] = useState(() =>
    createInitialLiveOfflineState(initialSession?.index ?? 1, initialSession?.chart?.title ?? '')
  );
  const isGuestSession = Boolean(session?.isGuest || initialSession?.isGuest);
  const guestSessionId = initialSession?.id || session?.id || '';

  // ── Performer View Mode: Chords vs Lyrics (Singers can follow lyrics, Instrumentalists follow chords) ──
  const [viewMode, setViewMode] = useState<'chords' | 'lyrics'>(() => {
    if (initialSession?.isGuest) {
      if (initialSession.preferredView === 'lyrics' || initialSession.preferredView === 'chords') {
        return initialSession.preferredView;
      }
      if (typeof window !== 'undefined' && initialSession.id) {
        const saved = localStorage.getItem(`chordly_live_guest_view_${initialSession.id}`);
        if (saved === 'lyrics' || saved === 'chords') return saved;
      }
    }
    if (musicalRole === 'singer' || activeWorkspace.musical_role === 'singer') return 'lyrics';
    if (initialSession?.chart?.mode === 'lyrics' || (!initialSession?.chart?.content?.sections?.length && Boolean(initialSession?.chart?.lyrics))) return 'lyrics';
    return 'chords';
  });

  const handleSelectViewMode = useCallback((nextMode: 'chords' | 'lyrics') => {
    setViewMode(nextMode);
    if (isGuestSession && guestSessionId) {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(`chordly_live_guest_view_${guestSessionId}`, nextMode);
        } catch {}
      }
      void api(`live/guest/${guestSessionId}/view`, { viewMode: nextMode }, 'POST').catch(() => {});
    }
  }, [isGuestSession, guestSessionId, api]);

  // ── Personal display preferences (never shared) ─────────────────────────
  const parentDisplay = useChartDisplay();
  const [transposeByChart, setTransposeByChart] = useState<Record<string, number>>({});
  const currentTransposeKey =
    session?.chart?.id ||
    session?.queuedChartIds?.[Math.max(0, (session?.index ?? 1) - 1)] ||
    `idx-${session?.index ?? 0}`;
  const transposeSteps = transposeByChart[currentTransposeKey] ?? 0;
  const setTransposeSteps = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setTransposeByChart((prev) => {
        const current = prev[currentTransposeKey] ?? 0;
        const next = typeof updater === 'function' ? updater(current) : updater;
        return { ...prev, [currentTransposeKey]: next };
      });
    },
    [currentTransposeKey]
  );
  const [chordsZoom, setChordsZoom] = useState(() => chartZoomPresetToPercent(defaultChartZoom));
  const [lyricsZoom, setLyricsZoom] = useState(100);
  const zoomLevel = viewMode === 'lyrics' ? lyricsZoom : chordsZoom;
  const setZoomLevel = viewMode === 'lyrics' ? setLyricsZoom : setChordsZoom;
  const [showFocusReminder, setShowFocusReminder] = useState(() => Boolean(focusReminder));
  const [localCapoBySong, setLocalCapoBySong] = useState<Record<string, number>>({});
  const [keyChangeCue, setKeyChangeCue] = useState<{
    newKey: string;
    suggestedCapo: number | null;
    previousShapeKey: string | null;
  } | null>(null);
  const prevConcertKeyRef = useRef<{ songId: string; key: string } | null>(null);

  // ── UI state ────────────────────────────────────────────────────────────
  const [showMenu, setShowMenu] = useState(false);
  const [showSections, setShowSections] = useState(false);
  const [showSongList, setShowSongList] = useState(false);
  const [screenLocked, setScreenLocked] = useState(false);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [showEmergencyJump, setShowEmergencyJump] = useState(false);
  const [jumpQuery, setJumpQuery] = useState('');
  const [jumpResults, setJumpResults] = useState<{ id: string; title: string; folder_name: string }[]>([]);
  const [jumpSearching, setJumpSearching] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [workspaceLyrics, setWorkspaceLyrics] = useState<{ id: string; title: string; lyrics?: string; chart_id?: string | null }[]>([]);
  const [localSectionCue, setLocalSectionCue] = useState<{ id: string; name: string; line: number | null } | null>(null);

  // ── Phase 2: In-Session Editing & Draft Recovery ────────────────────────
  const studio = useStudioOptional();
  const [showLiveBookmarkModal, setShowLiveBookmarkModal] = useState(false);
  const [localBookmarkSectionId, setLocalBookmarkSectionId] = useState<string | null>(null);
  const [pendingLiveBookmarkConfirm, setPendingLiveBookmarkConfirm] = useState<{
    bookmark: SongBookmark;
    message: string;
    action: 'confirm_independent' | 'confirm_leave_sync';
  } | null>(null);

  const isHost = Boolean(session?.host || initialSession?.host);
  const isBackupHost = Boolean(session?.isBackupHost);
  const isBandAdmin = isHost || isBackupHost || Boolean((activeWorkspace as any).is_owner || (activeWorkspace as any).is_admin);
  const canManageChords = canManageAreaRule(activeWorkspace, 'chords');
  const canManageLyrics = canManageAreaRule(activeWorkspace, 'lyrics');
  const canCueSections = !isGuestSession && (isBandAdmin || canManageChords || canManageLyrics);
  const canEditCharts = !isGuestSession && (isHost || canManageChords);
  const canEditLyrics = !isGuestSession && (isHost || canManageLyrics);

  const [activeEditor, setActiveEditor] = useState<'chart' | 'lyrics' | null>(null);
  const [pinnedSongId, setPinnedSongId] = useState<string | null>(null);
  const [pinnedSongTitle, setPinnedSongTitle] = useState<string>('');
  const [initialChartDataForEditor, setInitialChartDataForEditor] = useState<ChordChartData | null>(null);
  const [initialLyricsForEditor, setInitialLyricsForEditor] = useState<{ title: string; lyrics: string; sheetId?: string | null } | null>(null);
  const [currentDraftChart, setCurrentDraftChart] = useState<ChordChartData | null>(null);
  const [currentDraftLyrics, setCurrentDraftLyrics] = useState<{ title: string; lyrics: string; sheetId?: string | null } | null>(null);
  const [hasUnappliedChanges, setHasUnappliedChanges] = useState(false);
  const [showUnappliedDialog, setShowUnappliedDialog] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [pendingApplyTarget, setPendingApplyTarget] = useState<
    { type: 'chart'; chart: ChordChartData } | { type: 'lyrics' } | null
  >(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [saveLibrarySuccess, setSaveLibrarySuccess] = useState<string | null>(null);
  const [recoverableDrafts, setRecoverableDrafts] = useState<LiveRecoveryDraft[]>([]);
  const currentUserId = (activeWorkspace as any).user_id || 'user';

  const menuRef = useRef<HTMLDivElement>(null);
  const sectionsRef = useRef<HTMLDivElement>(null);
  const [showSectionHighlight, setShowSectionHighlight] = useState(false);
  const sectionTarget = useRef<HTMLElement | null>(null);
  const wakeLockRef = useRef<any>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const missedRef = useRef(0);
  const wsId = activeWorkspace.id;
  const realtimeChannelRef = useRef<any>(null);
  const sessionRef = useRef<LiveSession | null>(session);
  sessionRef.current = session;
  const allSongsRef = useRef(allSongs);
  allSongsRef.current = allSongs;
  const workspaceLyricsRef = useRef(workspaceLyrics);
  workspaceLyricsRef.current = workspaceLyrics;

  const broadcastLiveCue = useCallback((patch: {
    sessionId: string;
    index?: number;
    sectionId?: string | null;
    sectionLine?: number | null;
    concertKey?: string | null;
    paused?: boolean;
    ended?: boolean;
    revision?: number;
    chart?: LiveSession['chart'];
    queuedChartIds?: string[];
  }) => {
    try {
      void realtimeChannelRef.current?.send({
        type: 'broadcast',
        event: 'live-cue',
        payload: patch,
      });
    } catch {}
  }, []);

  // ── Wake lock ────────────────────────────────────────────────────────────
  const acquireWakeLock = useCallback(async () => {
    if (!keepScreenAwake) return;
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        wakeLockRef.current = await (navigator as any).wakeLock?.request('screen');
      } catch {}
    }
  }, [keepScreenAwake]);

  const releaseWakeLock = useCallback(() => {
    wakeLockRef.current?.release().catch(() => {});
    wakeLockRef.current = null;
  }, []);

  useEffect(() => {
    if (keepScreenAwake) {
      void acquireWakeLock();
    } else {
      releaseWakeLock();
    }
  }, [keepScreenAwake, acquireWakeLock, releaseWakeLock]);

  // ── Polling ──────────────────────────────────────────────────────────────
  const fetchSession = useCallback(async () => {
    try {
      if (isGuestSession && guestSessionId) {
        const res = await api<{ session: LiveSession | null; ended?: boolean }>(`live/guest/${guestSessionId}`);
        missedRef.current = 0;
        setConnStatus((prev) => (prev !== 'connected' ? 'connected' : prev));

        if (!res?.session || res?.ended) {
          setSession(null);
          onHostEndedForGuest?.();
          return;
        }
        applyRemoteSessionSnapshot(res.session);
        setPaused(Boolean(res.session.paused));
        return;
      }

      const res = await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`);
      missedRef.current = 0;
      setConnStatus((prev) => (prev !== 'connected' ? 'connected' : prev));

      if (!res.session) {
        if (pendingHostCommandsRef.current > 0) return;
        // Session ended server-side
        setSession(null);
        return;
      }
      applyRemoteSessionSnapshot(res.session);

      // Track pause state from live-store via recovery endpoint
      try {
        const rec = await api<{ session: { paused: boolean } | null }>(
          `workspaces/${wsId}/live/recovery`
        );
        if (rec?.session) setPaused(rec.session.paused);
      } catch {}
    } catch (err: any) {
      if (isGuestSession && (err?.status === 410 || err?.status === 404)) {
        setSession(null);
        onHostEndedForGuest?.();
        return;
      }
      missedRef.current += 1;
      if (missedRef.current >= 2) setConnStatus('offline');
      else setConnStatus('reconnecting');
    }
  }, [wsId, connStatus, api, isGuestSession, guestSessionId, onHostEndedForGuest]);

  // ── Heartbeat (host only) ────────────────────────────────────────────────
  const sendHeartbeat = useCallback(async () => {
    if (isGuestSession || !session?.host || !session?.id) return;
    try {
      await api(`workspaces/${wsId}/live`, { action: 'heartbeat', sessionId: session.id });
    } catch {}
  }, [isGuestSession, session?.host, session?.id, wsId, api]);

  // ── Recovery reporter (persist position server-side) ─────────────────────
  const reportRecovery = useCallback(async () => {
    if (isGuestSession || !session?.id) return;
    try {
      await api(`workspaces/${wsId}/live/recovery`, {
        sessionId: session.id,
        role: session.host ? 'host' : session.isBackupHost ? 'backup' : 'member',
        lastRevision: session.revision,
      }, 'POST');
    } catch {}
  }, [isGuestSession, session, wsId, api]);

  // ── Presence ─────────────────────────────────────────────────────────────
  const sendPresence = useCallback(async (leaving = false) => {
    if (isGuestSession || !session?.id) return;
    try {
      await api(`workspaces/${wsId}/live/presence`, {
        session: session.id,
        connection: CONNECTION_ID,
        leaving,
      }, 'POST');
    } catch {}
  }, [isGuestSession, session?.id, wsId, api]);

  // Mount: start polling + heartbeat, acquire wake lock
  useEffect(() => {
    acquireWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') acquireWakeLock();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    // Initial fetch
    fetchSession();

    // Fetch workspace lyric sheets so linked lyrics (by chart_id or title) resolve even from Chords mode (members only)
    if (!isGuestSession) {
      api<{ sheets?: { id: string; title: string; lyrics?: string; chart_id?: string | null }[] }>(
        `workspaces/${wsId}/lyrics`
      )
        .then((res) => {
          if (res && Array.isArray(res.sheets)) setWorkspaceLyrics(res.sheets);
        })
        .catch(() => {});
    }

    let eventSource: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      const streamUrl = isGuestSession && guestSessionId
        ? `/api/live/guest/${guestSessionId}/stream`
        : `/api/workspaces/${wsId}/live/stream`;
      eventSource = new EventSource(streamUrl);
      eventSource.addEventListener('session', (event) => {
        try {
          const payload = JSON.parse((event as MessageEvent).data) as { session: LiveSession | null };
          missedRef.current = 0;
          setConnStatus('connected');
          if (payload?.session) {
            applyRemoteSessionSnapshot(payload.session);
            setPaused(Boolean(payload.session.paused));
          }
        } catch {}
      });
      eventSource.addEventListener('ended', () => {
        setSession(null);
        if (isGuestSession) onHostEndedForGuest?.();
      });
      eventSource.onerror = () => {
        setConnStatus('reconnecting');
      };
    } else {
      pollRef.current = setInterval(fetchSession, POLL_INTERVAL_MS);
    }

    // Always keep lightweight polling active so cross-instance serverless guests/members
    // stay synced with the host even when SSE hits a different instance or suspends.
    if (!pollRef.current) {
      pollRef.current = setInterval(fetchSession, POLL_INTERVAL_MS);
    }

    // Cross-instance instant fan-out via Supabase Realtime (Broadcast + Postgres changes)
    let realtimeChannel: { unsubscribe: () => void } | null = null;
    if (
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    ) {
      try {
        const sb = browserClient();
        const channel = sb
          .channel(`live-ws-${wsId}`, { config: { broadcast: { self: false } } })
          .on('broadcast', { event: 'live-cue' }, ({ payload }: { payload?: any }) => {
            if (!payload) return;
            const current = sessionRef.current;
            if (!current || (payload.sessionId && payload.sessionId !== current.id)) return;
            if (payload.ended) {
              setSession(null);
              if (isGuestSession) onHostEndedForGuest?.();
              return;
            }
            if (typeof payload.paused === 'boolean') {
              setPaused(payload.paused);
            }
            const incomingRev = typeof payload.revision === 'number' ? payload.revision : (current.revision || 1) + 1;
            if (incomingRev < (current.revision || 0)) return;
            const nextIndex = typeof payload.index === 'number' ? payload.index : current.index;
            let nextChart = payload.chart ?? current.chart;
            if (!payload.chart && nextIndex !== current.index) {
              const qIds = payload.queuedChartIds ?? current.queuedChartIds;
              const targetId = qIds?.[nextIndex - 1];
              const matched = targetId ? allSongsRef.current.find((s) => s.id === targetId) : undefined;
              const matchedLyr = targetId
                ? workspaceLyricsRef.current.find((l) => l.id === targetId || l.chart_id === targetId)
                : undefined;
              if (matched) {
                nextChart = {
                  id: matched.id,
                  title: matched.title,
                  key: matched.key || undefined,
                  bpm: matched.bpm || undefined,
                  timeSignature: matched.timeSignature || matched.content?.timeSignature || undefined,
                  lyrics: matchedLyr?.lyrics || matched.lyrics || matched.content?.text || undefined,
                  content: {
                    sections: matched.content?.sections ?? [],
                    text: matched.content?.text,
                    key: matched.content?.key ?? undefined,
                    bpm: matched.content?.bpm ?? undefined,
                    timeSignature: matched.content?.timeSignature ?? undefined,
                  },
                  revision: matched.revision || 1,
                };
              }
            }
            applyRemoteSessionSnapshot({
              ...current,
              index: nextIndex,
              sectionId: payload.sectionId !== undefined ? payload.sectionId : current.sectionId,
              sectionLine: payload.sectionLine !== undefined ? payload.sectionLine : current.sectionLine,
              paused: typeof payload.paused === 'boolean' ? payload.paused : current.paused,
              queuedChartIds: payload.queuedChartIds ?? current.queuedChartIds,
              chart: nextChart,
              revision: incomingRev,
            });
          });

        if (!isGuestSession) {
          channel.on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'live_sessions', filter: `workspace_id=eq.${wsId}` },
            () => {
              void fetchSession();
            }
          );
        }

        realtimeChannel = channel.subscribe();
        realtimeChannelRef.current = channel;
      } catch {}
    }

    const handleOffline = () => setConnStatus('reconnecting');
    const handleOnline = () => {
      setConnStatus('reconnecting');
      void fetchSession();
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    heartbeatRef.current = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);

    return () => {
      releaseWakeLock();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      if (eventSource) eventSource.close();
      if (realtimeChannel) realtimeChannel.unsubscribe();
      realtimeChannelRef.current = null;
      if (pollRef.current) clearInterval(pollRef.current);
      if (heartbeatRef.current) clearInterval(heartbeatRef.current);
      sendPresence(true);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update heartbeat when session changes
  useEffect(() => {
    if (heartbeatRef.current) clearInterval(heartbeatRef.current);
    heartbeatRef.current = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
    return () => { if (heartbeatRef.current) clearInterval(heartbeatRef.current); };
  }, [sendHeartbeat]);

  // Cache current chart locally for offline protection (Spec §7.3)
  useEffect(() => {
    if (!session?.chart?.id || typeof window === 'undefined') return;
    try {
      localStorage.setItem(
        `chordly_live_chart_cache_${wsId}_${session.chart.id}`,
        JSON.stringify({ chart: session.chart, cachedAt: Date.now() })
      );
    } catch {}
  }, [session?.chart, wsId]);

  // Check for recoverable in-session drafts for this session
  useEffect(() => {
    if (session?.id) {
      setRecoverableDrafts(findRecoverableLiveDrafts(currentUserId, session.id));
    }
  }, [session?.id, currentUserId]);

  // Search charts for Emergency Song Jump (Spec §7.4)
  useEffect(() => {
    if (!showEmergencyJump) return;
    const q = jumpQuery.trim();
    if (!q) {
      setJumpResults([]);
      return;
    }
    let active = true;
    setJumpSearching(true);
    const timer = setTimeout(async () => {
      try {
        const matches = await api<{ id: string; title: string; folder_name: string }[]>(
          `workspaces/${wsId}/charts/search?q=${encodeURIComponent(q)}`
        );
        if (active && Array.isArray(matches)) setJumpResults(matches);
      } catch {
        if (active) setJumpResults([]);
      } finally {
        if (active) setJumpSearching(false);
      }
    }, 220);
    return () => { active = false; clearTimeout(timer); };
  }, [showEmergencyJump, jumpQuery, wsId, api]);

  // Send presence + recovery on each session update
  useEffect(() => {
    sendPresence();
    reportRecovery();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.revision, session?.id]);

  // Reset the host selection when changing songs or handing off control.
  useEffect(() => {
    setLocalSectionCue(null);
  }, [session?.id, session?.chart?.id, session?.host]);

  const cueSectionId = localSectionCue ? null : session?.sectionId;
  const cueSectionLine = localSectionCue ? null : session?.sectionLine;
  const cueRevision = localSectionCue ? null : session?.sectionCueRevision;
  const cueChartId = session?.chart?.id;

  useEffect(() => {
    if (!cueSectionId && !cueSectionLine && !localSectionCue) {
      setShowSectionHighlight(false);
      return;
    }

    setShowSectionHighlight(false);
    const raf = window.requestAnimationFrame(() => setShowSectionHighlight(true));
    const timeout = window.setTimeout(() => setShowSectionHighlight(false), 5000);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timeout);
    };
  }, [cueChartId, cueSectionId, cueSectionLine, cueRevision, localSectionCue]);

  // Auto-scroll to active section whenever sectionId/sectionLine/chart changes
  useEffect(() => {
    const sectionId = localSectionCue?.id ?? cueSectionId;
    const chartEl = sectionId ? document.getElementById('chart-section-' + sectionId) : null;
    const target = viewMode === 'chords' ? (chartEl ?? sectionTarget.current) : (sectionTarget.current ?? chartEl);
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [session?.id, cueChartId, cueSectionId, cueSectionLine, cueRevision, localSectionCue, viewMode]);

  // Close menus on outside click
  useEffect(() => {
    if (!showMenu && !showSections) return;
    const handler = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setShowMenu(false);
      if (sectionsRef.current && !sectionsRef.current.contains(e.target as Node)) setShowSections(false);
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('touchstart', handler);
    return () => { document.removeEventListener('mousedown', handler); document.removeEventListener('touchstart', handler); };
  }, [showMenu, showSections]);

  // Keyboard & hardware pedal / foot-switch shortcuts (works offline; respects screenLock)
  const keydownStateRef = useRef<{
    screenLocked: boolean;
    showMenu: boolean;
    showSections: boolean;
    onExit: () => void;
    session: LiveSession | null;
    goToSong: (index: number) => Promise<void>;
    browseFollowerSong: (delta: -1 | 1) => Promise<void>;
  } | null>(null);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      const current = keydownStateRef.current;
      if (!current) return;
      const {
        screenLocked: locked,
        showMenu: menuOpen,
        showSections: sectionsOpen,
        onExit: exitFn,
        session: currentSession,
        goToSong: moveSong,
        browseFollowerSong: browseFollower,
      } = current;
      if (locked) {
        if (e.key === 'l' || e.key === 'L') { e.preventDefault(); setScreenLocked(false); }
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); if (menuOpen) setShowMenu(false); else if (sectionsOpen) setShowSections(false); else exitFn(); }
      if (e.key === 'l' || e.key === 'L') { e.preventDefault(); setScreenLocked(true); }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        if (currentSession?.host) void moveSong(Math.min(currentSession.count, currentSession.index + 1));
        else void browseFollower(1);
      }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        if (currentSession?.host) void moveSong(Math.max(1, currentSession.index - 1));
        else void browseFollower(-1);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // ── Derived chart data ───────────────────────────────────────────────────
  const chart = useMemo<LiveSession['chart']>(() => {
    if (!session?.host && offlineSync.navigatedAway) {
      const previewed = followerPreviewCharts[offlineSync.localIndex];
      if (previewed) return previewed;
    }
    const serverChart = session?.chart ?? null;
    const hasServerContent = Boolean(
      serverChart &&
        ((Array.isArray(serverChart.content?.sections) && serverChart.content.sections.length > 0) ||
          Boolean(serverChart.content?.text) ||
          Boolean(serverChart.lyrics))
    );
    if (hasServerContent) return serverChart;
    const targetId =
      serverChart?.id ||
      session?.queuedChartIds?.[(session?.index || 1) - 1];
    const localSong = targetId ? allSongs?.find((s) => s.id === targetId) : undefined;
    if (!localSong) return serverChart;
    return {
      id: localSong.id,
      title: serverChart?.title || localSong.title,
      revision: serverChart?.revision || localSong.revision || 1,
      key: serverChart?.key || localSong.key || localSong.content?.key || undefined,
      bpm: serverChart?.bpm || localSong.bpm || localSong.content?.bpm || undefined,
      timeSignature: serverChart?.timeSignature || localSong.timeSignature || localSong.content?.timeSignature || undefined,
      mode: localSong.mode || (localSong.lyrics ? 'lyrics' : 'chords'),
      lyrics: localSong.lyrics,
      content: (localSong.content ?? { sections: [] }) as NonNullable<LiveSession['chart']>['content'],
    };
  }, [session?.chart, session?.host, session?.queuedChartIds, session?.index, allSongs, offlineSync.navigatedAway, offlineSync.localIndex, followerPreviewCharts]);
  const rawSections = useMemo(() => chart?.content?.sections ?? [], [chart]);
  const isVisual = useMemo(() => visualSections(rawSections), [rawSections]);

  const chordChart = useMemo<ChordChartData | null>(() => {
    if (!chart) return null;
    const hasStructured = Array.isArray(chart.content?.sections) && (chart.content.sections as unknown[]).length > 0;
    const hasText = Boolean(chart.content?.text);
    if (!hasStructured && !hasText) return null;
    const base = normalizeChartData(
      chart.title,
      chart.content as any,
      chart.key || chart.content?.key || 'G',
      chart.bpm || chart.content?.bpm || '120',
      '4/4'
    );
    return transposeSteps !== 0 ? transposeChart(base, transposeSteps) : base;
  }, [chart, transposeSteps]);

  const displayedKey = useMemo(() => {
    const base = chart?.key || chart?.content?.key || '';
    return base && transposeSteps !== 0 ? transposeBars(base, transposeSteps) : base;
  }, [chart, transposeSteps]);

  const isPersonalWorkspace = activeWorkspace.kind !== 'band';
  const defaultInstrument = isPersonalWorkspace
    ? parentDisplay.defaultInstrument
    : resolveInstrumentDefault(activeWorkspace.instrument);

  const currentSongId = chart?.id || '';
  const capoFret = useMemo(() => {
    if (!currentSongId) return 0;
    if (parentDisplay.getSongCapo) return parentDisplay.getSongCapo(currentSongId);
    if (typeof localCapoBySong[currentSongId] === 'number') return localCapoBySong[currentSongId];
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(`chordly_capo_guest_${currentSongId}`);
        if (raw !== null) {
          const n = Number(raw);
          if (Number.isInteger(n) && n >= 0 && n <= 11) return n;
        }
      } catch {}
    }
    return 0;
  }, [currentSongId, parentDisplay, localCapoBySong]);

  const handleSetCapoFret = useCallback((fret: number) => {
    if (!currentSongId) return;
    const safeFret = Math.max(0, Math.min(11, Math.round(fret)));
    if (parentDisplay.setSongCapo) {
      parentDisplay.setSongCapo(currentSongId, safeFret);
    } else {
      setLocalCapoBySong((prev) => ({ ...prev, [currentSongId]: safeFret }));
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(`chordly_capo_guest_${currentSongId}`, String(safeFret));
        } catch {}
      }
    }
    setKeyChangeCue(null);
  }, [currentSongId, parentDisplay]);

  // Detect host concert key change on the same song and show key-change cue + capo suggestion
  const concertKey = chart?.key || chart?.content?.key || '';
  const originalSongKeyRef = useRef<{ songId: string; key: string } | null>(null);
  if (currentSongId && concertKey && originalSongKeyRef.current?.songId !== currentSongId) {
    originalSongKeyRef.current = { songId: currentSongId, key: concertKey };
  }
  const originalChartKey =
    (originalSongKeyRef.current?.songId === currentSongId ? originalSongKeyRef.current.key : '') || concertKey;
  const concertKeyOffset = useMemo(() => {
    if (!originalChartKey || !concertKey) return 0;
    const raw = ((getSemitoneDistance(originalChartKey, concertKey) % 12) + 12) % 12;
    return raw > 6 ? raw - 12 : raw;
  }, [originalChartKey, concertKey]);
  useEffect(() => {
    if (!currentSongId || !concertKey) return;
    const prev = prevConcertKeyRef.current;
    if (prev && prev.songId === currentSongId && prev.key !== concertKey) {
      if (defaultInstrument === 'guitar' || capoFret > 0) {
        const prevKeyDist = getSemitoneDistance('C', prev.key);
        const newKeyDist = getSemitoneDistance('C', concertKey);
        const prevShapeDist = ((prevKeyDist - capoFret) % 12 + 12) % 12;
        const suggestedCapo = ((newKeyDist - prevShapeDist) % 12 + 12) % 12;
        const isValidSuggestion = suggestedCapo !== capoFret && suggestedCapo >= 0 && suggestedCapo <= 11;
        const shapeKeyNames = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
        setKeyChangeCue({
          newKey: concertKey,
          suggestedCapo: isValidSuggestion ? suggestedCapo : null,
          previousShapeKey: isValidSuggestion ? shapeKeyNames[prevShapeDist] : null,
        });
      } else {
        setKeyChangeCue({
          newKey: concertKey,
          suggestedCapo: null,
          previousShapeKey: null,
        });
      }
    }
    prevConcertKeyRef.current = { songId: currentSongId, key: concertKey };
  }, [currentSongId, concertKey, defaultInstrument, capoFret]);

  useEffect(() => {
    if (!keyChangeCue) return;
    const timer = window.setTimeout(() => setKeyChangeCue(null), 2000);
    return () => window.clearTimeout(timer);
  }, [keyChangeCue]);

  const handleHostConcertKeyChange = useCallback(async (targetKey: string) => {
    if (!isHost || !session?.id || !chart?.id || !targetKey) return;
    const previousSession = session;
    const steps = getSemitoneDistance(concertKey || 'C', targetKey);
    const optimisticRevision = (session.revision || 1) + 1;

    setSession((prev) => {
      if (!prev) return prev;
      let nextChart = prev.chart;
      if (nextChart) {
        const baseNormalized = normalizeChartData(
          nextChart.title,
          nextChart.content,
          concertKey || nextChart.key || 'C',
          nextChart.bpm || '120',
          (nextChart.content as any)?.timeSignature || '4/4'
        );
        const transposed = steps ? transposeChart(baseNormalized, steps) : { ...baseNormalized, key: targetKey };
        nextChart = {
          ...nextChart,
          key: targetKey,
          content: transposed,
        };
      }
      return {
        ...prev,
        revision: optimisticRevision,
        transposeKey: targetKey,
        chart: nextChart,
      };
    });
    setNotice(`Concert key set to ${targetKey}`);
    setTimeout(() => setNotice(''), 1800);

    try {
      const res = await api<{ session: LiveSession }>(
        `workspaces/${activeWorkspace.id}/live`,
        {
          action: 'concert-key',
          sessionId: session.id,
          chartId: chart.id,
          key: targetKey,
          revision: previousSession.revision,
        },
        'POST'
      );
      if (res?.session) {
        setSession(res.session);
      }
    } catch {
      setSession(previousSession);
      setNotice('Could not update concert key');
      setTimeout(() => setNotice(''), 2000);
    }
  }, [isHost, session, chart?.id, concertKey, activeWorkspace.id, api]);

  const chartId = chart?.id;
  const chartTitle = chart?.title.trim().toLowerCase();
  const matchingWorkspaceSheet = chartId
    ? workspaceLyrics.find((sheet) => sheet.id === chartId || sheet.chart_id === chartId) ??
      workspaceLyrics.find((sheet) => !sheet.chart_id && sheet.title.trim().toLowerCase() === chartTitle)
    : undefined;

  useEffect(() => {
    if (isGuestSession || !matchingWorkspaceSheet || matchingWorkspaceSheet.lyrics !== undefined) return;

    const sheetId = matchingWorkspaceSheet.id;
    let cancelled = false;
    api<{ lyrics?: string } | null>(`workspaces/${wsId}/lyrics/${sheetId}`)
      .then((sheet) => {
        if (cancelled) return;
        setWorkspaceLyrics((sheets) => sheets.map((item) =>
          item.id === sheetId ? { ...item, lyrics: sheet?.lyrics ?? '' } : item,
        ));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [api, isGuestSession, matchingWorkspaceSheet, wsId]);

  // Resolve lyrics for this song (chart.lyrics -> admin chart_id link -> title match)
  const resolvedLyrics = useMemo(() => {
    if (chart?.lyrics?.trim()) return chart.lyrics;
    if (matchingWorkspaceSheet?.lyrics?.trim()) return matchingWorkspaceSheet.lyrics;
    if (chart?.mode === 'lyrics' && chart.content?.text?.trim()) return chart.content.text;
    if (chart?.id) {
      const linkedLocal = allSongs?.find((s) => s.chart_id === chart.id && (s.lyrics || s.content?.text));
      if (linkedLocal) return linkedLocal.lyrics || linkedLocal.content?.text || '';
    }
    if (chart?.title) {
      const norm = chart.title.toLowerCase().trim();
      const match = allSongs?.find(
        (s) => (s.mode === 'lyrics' || Boolean(s.lyrics)) && s.title.toLowerCase().trim() === norm
      );
      if (match) return match.lyrics?.trim() ? match.lyrics : match.content?.text || '';
    }
    return '';
  }, [chart, matchingWorkspaceSheet, allSongs]);

  // Parse structured lyrics sections for vocal presentation & synchronization
  const parsedLyricsSections = useMemo(() => {
    if (!resolvedLyrics) return [];
    const lines = resolvedLyrics.split(/\r?\n/);
    const result: { id: string; name: string; lines: string[] }[] = [];
    let currentSec: { id: string; name: string; lines: string[] } = { id: 'sec-0', name: 'Intro', lines: [] };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = line.match(/^\[([^\]]+)\]$/);
      if (match) {
        if (currentSec.lines.length > 0 || currentSec.name !== 'Intro') {
          result.push(currentSec);
        }
        currentSec = {
          id: `sec-ly-${result.length + 1}`,
          name: match[1].trim(),
          lines: [],
        };
      } else {
        currentSec.lines.push(line);
      }
    }
    if (currentSec.lines.length > 0 || result.length === 0) {
      result.push(currentSec);
    }
    return result;
  }, [resolvedLyrics]);

  const liveLines = useMemo(() => chart?.content?.text?.split(/\r?\n/) ?? [], [chart?.content?.text]);

  // Active section for text-mode charts
  const displayLine = useMemo(() => {
    if (localSectionCue) return localSectionCue.line;
    if (!session?.sectionLine || !liveLines.length) return null;
    return session.sectionLine;
  }, [session?.sectionLine, liveLines, localSectionCue]);

  const nextSection = useMemo(() => {
    if (displayLine == null) return -1;
    return liveLines.findIndex((line, idx) => idx >= displayLine && /^\[[^\[\]]+\]$/.test(line.trim()));
  }, [liveLines, displayLine]);

  const activeSectionId = session?.sectionId ?? null;
  const activeLineSectionName = useMemo(() => {
    if (displayLine == null) return null;
    const rawLine = liveLines[displayLine - 1]?.trim() || '';
    const match = rawLine.match(/^\[([^\]]+)\]$/);
    return match ? match[1].trim() : null;
  }, [displayLine, liveLines]);

  const effectiveActiveSectionId = useMemo(() => {
    if (!localSectionCue && activeSectionId) return activeSectionId;
    const sectionsList = (chordChart?.sections?.length ? chordChart.sections : rawSections) as Array<{ id?: string; name?: string }>;
    const targetName = localSectionCue?.name || activeLineSectionName;
    if (targetName) {
      const match = sectionsList.find((s) => s?.name?.toLowerCase().trim() === targetName.toLowerCase().trim());
      if (match?.id) return match.id;
    }
    return localSectionCue?.id ?? null;
  }, [activeSectionId, activeLineSectionName, localSectionCue, chordChart, rawSections]);

  function isSectionMatched(secId?: string | null, secName?: string | null): boolean {
    const normName = secName?.toLowerCase().trim();
    if (localSectionCue) {
      return Boolean((secId && localSectionCue.id === secId) ||
        (normName && localSectionCue.name.toLowerCase().trim() === normName));
    }
    if (activeSectionId) {
      if (secId && activeSectionId === secId) return true;
      if (normName && activeSectionId.toLowerCase().trim() === normName) return true;
      const sectionsList = (chordChart?.sections?.length ? chordChart.sections : rawSections) as Array<{ id?: string; name?: string }>;
      const byUuid = sectionsList.find((s) => s?.id === activeSectionId);
      if (byUuid?.name && normName && byUuid.name.toLowerCase().trim() === normName) return true;
    }
    if (activeLineSectionName && normName && activeLineSectionName.toLowerCase().trim() === normName) {
      return true;
    }
    return false;
  }

  // ── Commands ─────────────────────────────────────────────────────────────
  async function liveCmd(input: Record<string, any>) {
    if (isBusy || !session) return;
    setIsBusy(true);
    pendingHostCommandsRef.current += 1;
    if (input.action === 'concert-key') {
      broadcastLiveCue({
        sessionId: session.id,
        chart: session.chart ? { ...session.chart, key: input.key ?? session.chart.key } : session.chart,
        revision: (session.revision || 1) + 1,
      });
    } else if (input.action === 'section') {
      broadcastLiveCue({
        sessionId: session.id,
        sectionId: input.sectionId ?? null,
        sectionLine: input.sectionLine ?? null,
        revision: (session.revision || 1) + 1,
      });
    } else if (input.action === 'end') {
      broadcastLiveCue({
        sessionId: session.id,
        ended: true,
        revision: (session.revision || 1) + 1,
      });
    }
    try {
      const res = await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`, input, 'POST');
      if (res?.session) {
        setSession(res.session);
        broadcastLiveCue({
          sessionId: res.session.id,
          index: res.session.index,
          sectionId: res.session.sectionId,
          sectionLine: res.session.sectionLine,
          queuedChartIds: res.session.queuedChartIds,
          chart: res.session.chart,
          revision: res.session.revision,
        });
      }
    } catch (err: any) {
      if (err?.status === 409 && input.action && input.action !== 'start') {
        try {
          const fresh = await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`);
          if (fresh?.session) {
            setSession(fresh.session);
            const retryPayload: Record<string, any> = {
              ...input,
              sessionId: fresh.session.id,
              revision: fresh.session.revision,
            };
            if (input.action === 'section') {
              retryPayload.chartRevision = fresh.session.chart?.revision ?? input.chartRevision;
            }
            const retried = await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`, retryPayload, 'POST');
            if (retried?.session) {
              setSession(retried.session);
              return;
            }
          } else {
            setSession(null);
            return;
          }
        } catch {}
      }
      setNotice(err?.status === 409 ? 'Out of sync – refreshing…' : 'Command failed');
      setTimeout(() => setNotice(''), 2500);
      fetchSession();
    } finally {
      pendingHostCommandsRef.current = Math.max(0, pendingHostCommandsRef.current - 1);
      setIsBusy(false);
    }
  }

  async function handlePauseResume() {
    if (!session?.host) return;
    const nextPaused = !paused;
    setPaused(nextPaused);
    broadcastLiveCue({
      sessionId: session.id,
      paused: nextPaused,
      revision: (session.revision || 1) + 1,
    });
    setIsBusy(true);
    try {
      const res = await api<{ paused: boolean }>(
        `workspaces/${wsId}/live/pause`,
        { sessionId: session.id, action: paused ? 'resume' : 'pause' },
        'POST'
      );
      setPaused(res.paused);
    } catch {
      setNotice('Could not update pause state');
      setTimeout(() => setNotice(''), 2000);
    } finally {
      pendingHostCommandsRef.current = Math.max(0, pendingHostCommandsRef.current - 1);
      setIsBusy(false);
    }
  }

  async function handleEndSession() {
    if (!session) return;
    await liveCmd({ action: 'end', sessionId: session.id });
    onSessionEnded();
  }

  async function handleLeaveSession() {
    if (isGuestSession && guestSessionId) {
      await api(`live/guest/${guestSessionId}/leave`, {}, 'POST').catch(() => {});
    } else {
      sendPresence(true);
    }
    onExit();
  }

  // ── Jump to section (host & section admins: chords / lyrics) ───────────
  async function jumpToSection(sectionId: string, sectionName?: string) {
    if (!canCueSections || !chart || !session) return;

    const isUuid = (val?: string | null) =>
      Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));
    const chartSections = (chordChart?.sections?.length ? chordChart.sections : rawSections) as Array<{ id?: string; name?: string }>;
    const targetName = (sectionName || sectionId).toLowerCase().trim();
    const matchedSection = chartSections.find(
      (s) => s?.id === sectionId || s?.name?.toLowerCase().trim() === targetName
    );
    const resolvedSectionId = matchedSection?.id || sectionId;
    const lineIdx = liveLines.findIndex((line) =>
      line.trim().match(/^\[([^\]]+)\]$/)?.[1].trim().toLowerCase() === targetName,
    );
    setLocalSectionCue({ id: resolvedSectionId, name: sectionName || sectionId, line: lineIdx < 0 ? null : lineIdx + 1 });
    setShowSections(false);
    const isInMemoryWs = wsId.startsWith('ws-') || wsId.startsWith('demo-');

    if (isUuid(resolvedSectionId)) {
      await liveCmd({
        action: 'section',
        sessionId: session.id,
        revision: session.revision,
        chartRevision: chart.revision || 1,
        sectionId: resolvedSectionId,
      });
      setLocalSectionCue(null);
      return;
    }


    if (lineIdx >= 0) {
      await liveCmd({
        action: 'section',
        sessionId: session.id,
        revision: session.revision,
        chartRevision: chart.revision || 1,
        line: lineIdx + 1,
      });
      setLocalSectionCue(null);
      return;
    }

    if (isInMemoryWs) {
      await liveCmd({
        action: 'section',
        sessionId: session.id,
        revision: session.revision,
        chartRevision: chart.revision || 1,
        sectionId: resolvedSectionId,
      });
    }
  }

  const browseFollowerToIndex = useCallback(async (targetIdx: number) => {
    if (!session || session.host || screenLocked) return;
    const clampedIdx = Math.max(1, Math.min(session.count, targetIdx));
    const currentIdx = offlineSync.navigatedAway ? offlineSync.localIndex : session.index;
    const delta = clampedIdx - currentIdx;
    if (delta === 0) return;

    setOfflineSync((prev) => ({
      ...prev,
      localIndex: clampedIdx,
      navigatedAway: clampedIdx !== session.index,
      pendingHostPrompt: clampedIdx === session.index ? null : prev.pendingHostPrompt,
    }));
    if (clampedIdx === session.index) {
      setHostBackLivePrompt(null);
      return;
    }
    if (followerPreviewCharts[clampedIdx]) return;

    try {
      const path = isGuestSession && guestSessionId
        ? `live/guest/${guestSessionId}?previewIndex=${clampedIdx}`
        : `workspaces/${wsId}/live?previewIndex=${clampedIdx}`;
      const res = await api<{ previewChart?: NonNullable<LiveSession['chart']> | null }>(path);
      if (res?.previewChart) {
        setFollowerPreviewCharts((prev) => ({ ...prev, [clampedIdx]: res.previewChart! }));
      }
    } catch {}
  }, [session, screenLocked, offlineSync.navigatedAway, offlineSync.localIndex, followerPreviewCharts, isGuestSession, guestSessionId, wsId, api]);

  const browseFollowerSong = useCallback(async (delta: -1 | 1) => {
    if (!session || session.host || screenLocked || session.count < 2) return;
    const currentIdx = offlineSync.navigatedAway ? offlineSync.localIndex : session.index;
    const targetIdx = Math.max(1, Math.min(session.count, currentIdx + delta));
    if (targetIdx === currentIdx) return;
    await browseFollowerToIndex(targetIdx);
  }, [session, screenLocked, offlineSync.navigatedAway, offlineSync.localIndex, browseFollowerToIndex]);

  const handleSwitchBackToHost = useCallback(() => {
    setLocalBookmarkSectionId(null);
    setHostBackLivePrompt(null);
    setOfflineSync((prev) => acceptHostResync(prev));
    if (session?.sectionId) {
      const el = document.getElementById(`chart-section-${session.sectionId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [session?.sectionId]);

  // ── Prev / Next song (host only) ─────────────────────────────────────────
  const moveInFlightRef = useRef(false);
  const queuedMoveRef = useRef<{ sessionId: string; index: number } | null>(null);
  const latestMoveTokenRef = useRef(0);

  async function goToSong(index: number) {
    if (!session?.host || !session) return;
    const clampedIndex = Math.max(1, Math.min(session.count || 1, index));
    if (clampedIndex === session.index && !moveInFlightRef.current) return;

    const myToken = ++latestMoveTokenRef.current;
    const targetChartId = session.queuedChartIds?.[clampedIndex - 1];
    const matchedSong = targetChartId ? allSongs.find((s) => s.id === targetChartId) : undefined;
    const matchedLyrics = targetChartId
      ? workspaceLyrics.find((l) => l.id === targetChartId || l.chart_id === targetChartId)
      : undefined;

    const nextOptimisticRev = (session.revision || 1) + 1;
    const nextChartPayload: LiveSession['chart'] = matchedSong
      ? {
          id: matchedSong.id,
          title: matchedSong.title,
          key: matchedSong.key || undefined,
          bpm: matchedSong.bpm || undefined,
          timeSignature: matchedSong.timeSignature || matchedSong.content?.timeSignature || undefined,
          lyrics: matchedLyrics?.lyrics || matchedSong.lyrics || matchedSong.content?.text || undefined,
          content: {
            sections: matchedSong.content?.sections ?? [],
            text: matchedSong.content?.text,
            key: matchedSong.content?.key ?? undefined,
            bpm: matchedSong.content?.bpm ?? undefined,
            timeSignature: matchedSong.content?.timeSignature ?? undefined,
          },
          revision: matchedSong.revision || 1,
        }
      : session.chart;

    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        index: clampedIndex,
        sectionId: null,
        sectionLine: null,
        revision: (prev.revision || 1) + 1,
        chart: nextChartPayload ?? prev.chart,
      };
    });

    broadcastLiveCue({
      sessionId: session.id,
      index: clampedIndex,
      sectionId: null,
      sectionLine: null,
      revision: nextOptimisticRev,
      chart: nextChartPayload,
    });

    queuedMoveRef.current = { sessionId: session.id, index: clampedIndex };
    if (moveInFlightRef.current) return;

    moveInFlightRef.current = true;
    pendingHostCommandsRef.current += 1;
    try {
      while (queuedMoveRef.current) {
        const nextMove = queuedMoveRef.current;
        queuedMoveRef.current = null;
        const sentToken = latestMoveTokenRef.current;
        const res = await api<{ session: LiveSession | null }>(
          `workspaces/${wsId}/live`,
          { action: 'move', sessionId: nextMove.sessionId, index: nextMove.index },
          'POST'
        );
        if (res?.session && !queuedMoveRef.current && sentToken === latestMoveTokenRef.current) {
          setSession(res.session);
        }
      }
    } catch {
      queuedMoveRef.current = null;
      setNotice('Command failed');
      setTimeout(() => setNotice(''), 2500);
      fetchSession();
    } finally {
      moveInFlightRef.current = false;
      pendingHostCommandsRef.current = Math.max(0, pendingHostCommandsRef.current - 1);
    }
  }

  keydownStateRef.current = {
    screenLocked,
    showMenu,
    showSections,
    onExit,
    session,
    goToSong,
    browseFollowerSong,
  };

  // ── Emergency Song Jump (host only, Spec §7.4) ───────────────────────────
  async function handleEmergencyJump(chartId: string) {
    if (!session?.host || !session || isBusy) return;
    setIsBusy(true);
    pendingHostCommandsRef.current += 1;
    try {
      const queuedIdx = session.queuedChartIds?.indexOf(chartId) ?? -1;
      if (queuedIdx >= 0) {
        const res = await api<{ session: LiveSession | null }>(
          `workspaces/${wsId}/live`,
          { action: 'move', sessionId: session.id, index: queuedIdx + 1, revision: session.revision },
          'POST'
        );
        if (res?.session) setSession(res.session);
      } else {
        // Append to live queue and move to it
        const appended = await api<{ session: LiveSession | null }>(
          `workspaces/${wsId}/live`,
          { action: 'append-chart', sessionId: session.id, chartId, revision: session.revision },
          'POST'
        );
        const nextSession = appended?.session;
        if (nextSession) {
          const newIdx = nextSession.queuedChartIds?.indexOf(chartId) ?? -1;
          const targetIndex = newIdx >= 0 ? newIdx + 1 : nextSession.count;
          const moved = await api<{ session: LiveSession | null }>(
            `workspaces/${wsId}/live`,
            { action: 'move', sessionId: nextSession.id, index: targetIndex, revision: nextSession.revision },
            'POST'
          );
          if (moved?.session) setSession(moved.session);
          else setSession(nextSession);
        }
      }
      setShowEmergencyJump(false);
      setJumpQuery('');
    } catch {
      setNotice('Could not jump to selected chart');
      setTimeout(() => setNotice(''), 2500);
      fetchSession();
    } finally {
      pendingHostCommandsRef.current = Math.max(0, pendingHostCommandsRef.current - 1);
      setIsBusy(false);
    }
  }

  // ── Phase 2 In-Session Editing Handlers ─────────────────────────────────
  const handleChartDraftChanged = useCallback((nextChart: ChordChartData) => {
    setCurrentDraftChart(nextChart);
    setHasUnappliedChanges(true);
    setPublishError(null);
    setSaveLibrarySuccess(null);
    if (session?.id && pinnedSongId) {
      saveLiveRecoveryDraft({
        userId: currentUserId,
        sessionId: session.id,
        songId: pinnedSongId,
        songTitle: pinnedSongTitle,
        editorType: 'chords',
        chartData: nextChart,
        lastSectionId: nextChart.sections[0]?.id || null,
        updatedAt: Date.now(),
        hasUnappliedChanges: true,
      });
      setRecoverableDrafts(findRecoverableLiveDrafts(currentUserId, session.id));
    }
  }, [session?.id, pinnedSongId, pinnedSongTitle, currentUserId]);

  const handleLyricsDraftTextChanged = useCallback((text: string) => {
    setCurrentDraftLyrics((prev) => {
      const next = { title: prev?.title || pinnedSongTitle, lyrics: text, sheetId: prev?.sheetId };
      if (session?.id && pinnedSongId) {
        saveLiveRecoveryDraft({
          userId: currentUserId,
          sessionId: session.id,
          songId: pinnedSongId,
          songTitle: pinnedSongTitle,
          editorType: 'lyrics',
          lyricsData: next,
          updatedAt: Date.now(),
          hasUnappliedChanges: true,
        });
        setRecoverableDrafts(findRecoverableLiveDrafts(currentUserId, session.id));
      }
      return next;
    });
    setHasUnappliedChanges(true);
    setPublishError(null);
    setSaveLibrarySuccess(null);
  }, [session?.id, pinnedSongId, pinnedSongTitle, currentUserId]);

  const handleLyricsDraftTitleChanged = useCallback((title: string) => {
    setCurrentDraftLyrics((prev) => {
      const next = { title, lyrics: prev?.lyrics || '', sheetId: prev?.sheetId };
      if (session?.id && pinnedSongId) {
        saveLiveRecoveryDraft({
          userId: currentUserId,
          sessionId: session.id,
          songId: pinnedSongId,
          songTitle: pinnedSongTitle,
          editorType: 'lyrics',
          lyricsData: next,
          updatedAt: Date.now(),
          hasUnappliedChanges: true,
        });
        setRecoverableDrafts(findRecoverableLiveDrafts(currentUserId, session.id));
      }
      return next;
    });
    setHasUnappliedChanges(true);
    setPublishError(null);
    setSaveLibrarySuccess(null);
  }, [session?.id, pinnedSongId, pinnedSongTitle, currentUserId]);

  const handleOpenChartEditor = useCallback(() => {
    if (!canEditCharts || !chart) return;
    const songId = chart.id;
    const songTitle = chart.title;
    setPinnedSongId(songId);
    setPinnedSongTitle(songTitle);

    const existingRecovery = session?.id
      ? loadLiveRecoveryDraft(currentUserId, session.id, songId, 'chords')
      : null;

    if (existingRecovery?.chartData) {
      setInitialChartDataForEditor(existingRecovery.chartData);
      setCurrentDraftChart(existingRecovery.chartData);
      setHasUnappliedChanges(existingRecovery.hasUnappliedChanges);
    } else {
      const normalized = normalizeChartData(
        songTitle,
        chart.content as any,
        chart.key || chart.content?.key || 'G',
        chart.bpm || chart.content?.bpm || '120',
        chart.timeSignature || '4/4'
      );
      setInitialChartDataForEditor(normalized);
      setCurrentDraftChart(normalized);
      setHasUnappliedChanges(false);
    }
    setActiveEditor('chart');
    setPublishError(null);
    setSaveLibrarySuccess(null);
  }, [canEditCharts, chart, session?.id, currentUserId]);

  const handleOpenLyricsEditor = useCallback(() => {
    if (!canEditLyrics || !chart) return;
    const songId = chart.id;
    const songTitle = chart.title;
    setPinnedSongId(songId);
    setPinnedSongTitle(songTitle);

    const existingRecovery = session?.id
      ? loadLiveRecoveryDraft(currentUserId, session.id, songId, 'lyrics')
      : null;

    if (existingRecovery?.lyricsData) {
      setInitialLyricsForEditor(existingRecovery.lyricsData);
      setCurrentDraftLyrics(existingRecovery.lyricsData);
      setHasUnappliedChanges(existingRecovery.hasUnappliedChanges);
    } else {
      const linkedSheet = workspaceLyrics.find((s) => s.chart_id === chart.id && s.lyrics);
      const linkedByTitle = !linkedSheet
        ? workspaceLyrics.find((s) => s.title.toLowerCase().trim() === chart.title.toLowerCase().trim() && s.lyrics)
        : null;
      const linkedLocal = !linkedSheet && !linkedByTitle
        ? allSongs?.find((s) => s.chart_id === chart.id && (s.lyrics || s.content?.text))
        : null;

      const foundSheet = linkedSheet || linkedByTitle;
      const lyricsText = foundSheet?.lyrics || linkedLocal?.lyrics || linkedLocal?.content?.text || chart.lyrics || '';

      if (!lyricsText && !foundSheet) {
        setInitialLyricsForEditor(null);
        setCurrentDraftLyrics(null);
        setHasUnappliedChanges(false);
      } else {
        const payload = {
          title: foundSheet?.title || songTitle,
          lyrics: lyricsText,
          sheetId: foundSheet?.id || linkedLocal?.id || null,
        };
        setInitialLyricsForEditor(payload);
        setCurrentDraftLyrics(payload);
        setHasUnappliedChanges(false);
      }
    }
    setActiveEditor('lyrics');
    setPublishError(null);
    setSaveLibrarySuccess(null);
  }, [canEditLyrics, chart, session?.id, currentUserId, workspaceLyrics, allSongs]);

  const handleResumeDraft = useCallback((draft: LiveRecoveryDraft) => {
    setPinnedSongId(draft.songId);
    setPinnedSongTitle(draft.songTitle);
    if (draft.editorType === 'chords' && draft.chartData) {
      setInitialChartDataForEditor(draft.chartData);
      setCurrentDraftChart(draft.chartData);
      setHasUnappliedChanges(true);
      setActiveEditor('chart');
    } else if (draft.editorType === 'lyrics' && draft.lyricsData) {
      setInitialLyricsForEditor(draft.lyricsData);
      setCurrentDraftLyrics(draft.lyricsData);
      setHasUnappliedChanges(true);
      setActiveEditor('lyrics');
    }
    setPublishError(null);
    setSaveLibrarySuccess(null);
  }, []);

  const handleApplyChartToLiveSync = useCallback(async (chartToApply: ChordChartData): Promise<boolean> => {
    if (!session || Boolean(session.ended) || !pinnedSongId) {
      setPublishError('Live Sync session has ended or is unavailable.');
      return false;
    }
    setPublishError(null);
    try {
      const res = await api<{ session: LiveSession | null; override?: any }>(
        `workspaces/${wsId}/live`,
        {
          action: 'publish-chart',
          sessionId: session.id,
          sessionRevision: session.revision || 1,
          chartId: pinnedSongId,
          title: chartToApply.title,
          content: chartToApply,
          key: chartToApply.key,
          bpm: chartToApply.bpm,
          timeSignature: chartToApply.timeSignature,
          chartRevision: session?.chart?.revision || 1,
        },
        'POST'
      );
      if (res?.session) {
        setSession(res.session);
      }
      setHasUnappliedChanges(false);
      clearLiveRecoveryDraft(currentUserId, session.id, pinnedSongId, 'chords');
      setRecoverableDrafts(findRecoverableLiveDrafts(currentUserId, session.id));
      setActiveEditor(null);
      setInitialChartDataForEditor(null);
      setNotice('✓ Changes applied to Live Sync');
      setTimeout(() => setNotice(''), 3000);
      return true;
    } catch (err: any) {
      if (err?.status === 409) {
        setPublishError('Edit conflict: another band member updated this chart draft. Your changes were preserved.');
      } else if (err?.status === 403) {
        setPublishError('You do not have permission to publish chart edits in this band.');
      } else if (err?.status === 404) {
        setPublishError('This song is no longer in the live set or session has ended.');
      } else {
        setPublishError('Could not apply changes to Live Sync. Please try again.');
      }
      return false;
    }
  }, [session, pinnedSongId, wsId, api, currentUserId]);

  const handleApplyLyricsToLiveSync = useCallback(async (): Promise<boolean> => {
    if (!session || Boolean(session.ended) || !pinnedSongId || !currentDraftLyrics) {
      setPublishError('Live Sync session has ended or is unavailable.');
      return false;
    }
    setPublishError(null);
    try {
      const res = await api<{ session: LiveSession | null; override?: any }>(
        `workspaces/${wsId}/live`,
        {
          action: 'publish-lyrics',
          sessionId: session.id,
          sessionRevision: session.revision || 1,
          chartId: pinnedSongId,
          title: currentDraftLyrics.title,
          lyrics: currentDraftLyrics.lyrics,
          lyricSheetId: currentDraftLyrics.sheetId || undefined,
          lyricsRevision: 1,
        },
        'POST'
      );
      if (res?.session) {
        setSession(res.session);
      }
      setHasUnappliedChanges(false);
      clearLiveRecoveryDraft(currentUserId, session.id, pinnedSongId, 'lyrics');
      setRecoverableDrafts(findRecoverableLiveDrafts(currentUserId, session.id));
      setActiveEditor(null);
      setInitialChartDataForEditor(null);
      setNotice('✓ Lyrics applied to Live Sync');
      setTimeout(() => setNotice(''), 3000);
      return true;
    } catch (err: any) {
      if (err?.status === 409) {
        setPublishError('Edit conflict: another band member updated lyrics for this song. Your changes were preserved.');
      } else if (err?.status === 403) {
        setPublishError('You do not have permission to publish lyrics edits in this band.');
      } else if (err?.status === 404) {
        setPublishError('This song is no longer in the live set or session has ended.');
      } else {
        setPublishError('Could not apply lyrics to Live Sync. Please try again.');
      }
      return false;
    }
  }, [session, pinnedSongId, currentDraftLyrics, wsId, api, currentUserId]);

  const handleSaveChartToLibrary = useCallback(async (chartToSave: ChordChartData) => {
    if (!pinnedSongId) return;
    try {
      await api(
        `workspaces/${wsId}/charts/${pinnedSongId}`,
        {
          title: chartToSave.title,
          content: chartToSave,
          key: chartToSave.key,
          bpm: chartToSave.bpm,
          timeSignature: chartToSave.timeSignature,
        },
        'PATCH'
      );
      setSaveLibrarySuccess('Saved to library. Live Sync still has unapplied changes until you Apply.');
      setTimeout(() => setSaveLibrarySuccess(null), 4000);
    } catch {
      setPublishError('Could not save to library. Check your permissions.');
    }
  }, [pinnedSongId, wsId, api]);

  const handleSaveLyricsToLibrary = useCallback(async () => {
    if (!pinnedSongId || !currentDraftLyrics) return;
    try {
      if (currentDraftLyrics.sheetId) {
        await api(
          `workspaces/${wsId}/lyrics/${currentDraftLyrics.sheetId}`,
          {
            title: currentDraftLyrics.title,
            lyrics: currentDraftLyrics.lyrics,
          },
          'PATCH'
        );
      } else {
        await api(
          `workspaces/${wsId}/charts/${pinnedSongId}`,
          {
            lyrics: currentDraftLyrics.lyrics,
          },
          'PATCH'
        );
      }
      setSaveLibrarySuccess('Saved to library. Live Sync still has unapplied changes until you Apply.');
      setTimeout(() => setSaveLibrarySuccess(null), 4000);
    } catch {
      setPublishError('Could not save to library. Check your permissions.');
    }
  }, [pinnedSongId, currentDraftLyrics, wsId, api]);

  const handleRequestCloseEditor = useCallback(() => {
    if (hasUnappliedChanges) {
      setShowUnappliedDialog(true);
      return;
    }
    setActiveEditor(null);
    setInitialChartDataForEditor(null);
    setInitialLyricsForEditor(null);
    setCurrentDraftChart(null);
    setCurrentDraftLyrics(null);
    setPublishError(null);
    setSaveLibrarySuccess(null);
  }, [hasUnappliedChanges]);

  const closeEditorClean = useCallback(() => {
    if (session?.id && pinnedSongId && activeEditor) {
      clearLiveRecoveryDraft(currentUserId, session.id, pinnedSongId, activeEditor === 'lyrics' ? 'lyrics' : 'chords');
    }
    setHasUnappliedChanges(false);
    setActiveEditor(null);
    setInitialChartDataForEditor(null);
    setInitialLyricsForEditor(null);
    setCurrentDraftChart(null);
    setCurrentDraftLyrics(null);
    setPublishError(null);
    setSaveLibrarySuccess(null);
    if (session?.id) {
      setRecoverableDrafts(findRecoverableLiveDrafts(currentUserId, session.id));
    }
  }, [session?.id, pinnedSongId, activeEditor, currentUserId]);

  const closeEditorKeepDraft = useCallback(() => {
    setActiveEditor(null);
    setInitialChartDataForEditor(null);
    setInitialLyricsForEditor(null);
    setCurrentDraftChart(null);
    setCurrentDraftLyrics(null);
    setPublishError(null);
    setSaveLibrarySuccess(null);
    if (session?.id) {
      setRecoverableDrafts(findRecoverableLiveDrafts(currentUserId, session.id));
    }
  }, [session?.id, currentUserId]);

  const discardDraftAndClose = useCallback(() => {
    if (session?.id && pinnedSongId && activeEditor) {
      clearLiveRecoveryDraft(currentUserId, session.id, pinnedSongId, activeEditor === 'lyrics' ? 'lyrics' : 'chords');
    }
    setHasUnappliedChanges(false);
    setActiveEditor(null);
    setInitialChartDataForEditor(null);
    setInitialLyricsForEditor(null);
    setCurrentDraftChart(null);
    setCurrentDraftLyrics(null);
    setPublishError(null);
    setSaveLibrarySuccess(null);
    if (session?.id) {
      setRecoverableDrafts(findRecoverableLiveDrafts(currentUserId, session.id));
    }
  }, [session?.id, pinnedSongId, activeEditor, currentUserId]);

  // ── Connection indicator ─────────────────────────────────────────────────
  const connColor = connStatus === 'connected' ? '#22c55e' : connStatus === 'reconnecting' ? '#f59e0b' : '#ef4444';
  const connLabel = connStatus === 'connected' ? 'Connected' : connStatus === 'reconnecting' ? 'Reconnecting…' : 'Offline';

  // ── Master sections for Live Sync (anchored on master Chord Chart arrangement) ──
  const sections = useMemo(() => {
    // 1. Primary source: Song Chord Chart structure (contains full musical arrangement: Intro, Song, Chorus, Bg1, Ap, Bg2, etc.)
    const chartSecs: { id: string; name: string }[] = [];
    if (chordChart?.sections?.length) {
      for (const s of chordChart.sections) {
        if (s?.id && s?.name) chartSecs.push({ id: s.id, name: s.name });
      }
    } else if (isVisual && Array.isArray(rawSections) && rawSections.length > 0) {
      for (const s of (rawSections as any[])) {
        if (s?.id && s?.name) chartSecs.push({ id: s.id, name: s.name });
      }
    }

    // 2. Secondary source: Lyrics sections from resolved lyrics text
    const lyricSecs: { id: string; name: string }[] = [];
    for (const ls of parsedLyricsSections) {
      if (ls?.id && ls?.name) lyricSecs.push({ id: ls.id, name: ls.name });
    }

    // If we have chord chart sections, start with the master chord chart
    if (chartSecs.length > 0) {
      const merged = [...chartSecs];
      // Append any unique lyric sections that aren't already represented by name
      for (const ls of lyricSecs) {
        const norm = ls.name.toLowerCase().trim();
        const exists = merged.some((cs) => cs.name.toLowerCase().trim() === norm);
        if (!exists) {
          merged.push(ls);
        }
      }
      return merged.map((s) => ({ id: s.id, name: s.name, bars: [] })) as Section[];
    }

    // Fallback: If no chord chart sections (pure lyrics sheet), use parsed lyrics sections
    if (lyricSecs.length > 0) {
      return lyricSecs.map((s) => ({ id: s.id, name: s.name, bars: [] })) as Section[];
    }

    return [];
  }, [chordChart, isVisual, rawSections, parsedLyricsSections]);

  const orderedSections = useMemo(() => {
    // Preserve natural song progression order from master chart / lyrics
    const available = sections;
    const missing = STANDARD_LIVE_SECTIONS.filter((name) =>
      !available.some((section) => liveSectionNameKey(section.name ?? '') === liveSectionNameKey(name)),
    );
    return { available, missing };
  }, [sections]);

  if (!session) {
    return (
      <div className={styles.presentView} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', color: '#8a85a0', padding: '2rem' }}>
          <p style={{ fontSize: '1.1rem', marginBottom: '0.5rem' }}>Live session has ended.</p>
          <button className={styles.btnSecondary} onClick={onExit} style={{ marginTop: '1rem' }}>
            Return to Setlists
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={styles.presentView}
      tabIndex={0}
      role="region"
      aria-label="Live Sync Performance"
    >
      {/* ── TOP HEADER BAR ───────────────────────────────────────────────── */}
      <header className={styles.presentTopBar}>
        {/* Left: Sections selector + connection indicator */}
        <div className={styles.presentNavLeft} style={{ gap: '0.5rem' }}>
          {/* Sections selector (collapsed by default on phone landscape) */}
          {chart && (
            <div ref={sectionsRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className={`${styles.presentToolBtn} ${showSections ? styles.presentToolBtnActive : ''}`}
                onClick={() => { if (!screenLocked) { setShowSongList(false); setShowSections((v) => !v); } }}
                disabled={screenLocked}
                aria-label="Sections"
                aria-expanded={showSections}
                title="Jump to section"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="15" y2="12" /><line x1="3" y1="18" x2="18" y2="18" />
                </svg>
                <span>Sections</span>
              </button>
              {showSections && (
                <div
                  role="listbox"
                  aria-label="Chart sections"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 0.4rem)',
                    left: 0,
                    background: '#1a1727',
                    border: '1px solid rgba(212,175,55,0.3)',
                    borderRadius: '0.5rem',
                    minWidth: '12rem',
                    maxWidth: '20rem',
                    maxHeight: '60vh',
                    overflowY: 'auto',
                    zIndex: 200,
                    boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
                    padding: '0.3rem 0',
                  }}
                >
                  {orderedSections.available.map((sec) => {
                    const isSecSelected = isSectionMatched(sec.id, sec.name);
                    return (
                    <button
                      key={sec.id}
                      type="button"
                      role="option"
                      aria-selected={isSecSelected}
                      onClick={() => canCueSections ? jumpToSection(sec.id, sec.name) : setShowSections(false)}
                      style={{
                        display: 'block',
                        width: '100%',
                        textAlign: 'left',
                        padding: '0.5rem 0.9rem',
                        background: isSecSelected ? 'rgba(212,175,55,0.15)' : 'none',
                        border: 'none',
                        color: isSecSelected ? '#d4af37' : '#c8c3dc',
                        fontSize: '0.85rem',
                        cursor: canCueSections ? 'pointer' : 'default',
                        fontWeight: isSecSelected ? 700 : 400,
                      }}
                    >
                      {sec.name}
                    </button>
                    );
                  })}
                  {orderedSections.missing.map((name) => (
                    <button
                      key={`missing-${name}`}
                      type="button"
                      role="option"
                      aria-selected={false}
                      disabled
                      style={{
                        display: 'block',
                        width: '100%',
                        textAlign: 'left',
                        padding: '0.5rem 0.9rem',
                        background: 'none',
                        border: 'none',
                        color: '#948da7',
                        fontSize: '0.85rem',
                        cursor: 'not-allowed',
                      }}
                    >
                      {name} · Unavailable
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Live Songs List button */}
          {session.count > 0 && (
            <button
              type="button"
              className={`${styles.presentToolBtn} ${showSongList ? styles.presentToolBtnActive : ''}`}
              onClick={() => { if (!screenLocked) { setShowSections(false); setShowSongList((v) => !v); } }}
              disabled={screenLocked}
              aria-label="Songs list"
              aria-expanded={showSongList}
              title="See all songs in live queue & jump immediately"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
              </svg>
              <span>Songs</span>
            </button>
          )}

          {/* Connection indicator (only shown when reconnecting or offline) */}
          {connStatus !== 'connected' && (
            <div
              title={connLabel}
              aria-label={`Connection status: ${connLabel}`}
              style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.72rem', color: connColor }}
            >
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: connColor, display: 'inline-block', flexShrink: 0 }} aria-hidden="true" />
              <span className={styles.presentDrawerBadge} style={{ background: 'transparent', color: connColor, padding: 0 }}>
                {connStatus === 'offline' ? 'Offline' : 'Reconnecting…'}
              </span>
            </div>
          )}
          {(hostBackLivePrompt || offlineSync.pendingHostPrompt) && (() => {
            const promptData = hostBackLivePrompt ?? {
              index: offlineSync.pendingHostPrompt!.index,
              title: offlineSync.pendingHostPrompt!.title,
              reason: 'turned' as const,
            };
            return (
              <div
                role="status"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  background: 'var(--nb-surface)',
                  border: '2px solid var(--nb-line)',
                  boxShadow: '2px 2px 0 var(--nb-line)',
                  borderRadius: 'var(--nb-control-radius)',
                  padding: '0.28rem 0.55rem',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: 'var(--nb-ink)',
                }}
              >
                <span>
                  {promptData.reason === 'resumed'
                    ? `Host is back live · Song ${promptData.index}`
                    : `Host turned to Song ${promptData.index}`}
                  {promptData.title ? ` (${promptData.title})` : ''}
                </span>
                <button
                  type="button"
                  onClick={handleSwitchBackToHost}
                  style={{
                    background: 'var(--nb-lime)',
                    color: 'var(--nb-on-accent)',
                    border: '1.5px solid var(--nb-line)',
                    borderRadius: '5px',
                    padding: '0.16rem 0.48rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Switch to Host
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHostBackLivePrompt(null);
                    setOfflineSync((prev) => dismissHostResyncPrompt(prev));
                  }}
                  style={{
                    background: 'transparent',
                    color: 'var(--nb-muted)',
                    border: 'none',
                    cursor: 'pointer',
                    padding: '0 0.2rem',
                    fontWeight: 700,
                  }}
                  aria-label="Stay here"
                >
                  ✕
                </button>
              </div>
            );
          })()}
        </div>

        {/* Centre: Song title + position (hidden on phone) + Chords/Lyrics Toggle */}
        <div className={styles.liveHeaderCenter}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', justifyContent: 'center' }}>
            <p className={styles.liveHeaderText} style={{ margin: 0, fontSize: '0.88rem', color: '#e8e3f8', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {chart?.title ?? '—'}{' '}
              <span style={{ fontWeight: 400, color: '#8a85a0', fontSize: '0.78rem' }}>
                ({session.index}/{session.count})
              </span>
            </p>

            {/* Performer View Mode Toggle (Chords vs Lyrics) */}
            <div style={{ display: 'inline-flex', alignItems: 'center', background: 'rgba(255,255,255,0.08)', borderRadius: '0.4rem', padding: '0.12rem', flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => handleSelectViewMode('chords')}
                style={{
                  background: viewMode === 'chords' ? '#d4af37' : 'transparent',
                  color: viewMode === 'chords' ? '#1a1200' : '#c8c3dc',
                  border: 'none',
                  borderRadius: '0.3rem',
                  padding: '0.18rem 0.45rem',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  transition: 'all 0.12s ease',
                  whiteSpace: 'nowrap',
                }}
                title="View chords chart"
              >
                🎸 Chords
              </button>
              <button
                type="button"
                onClick={() => handleSelectViewMode('lyrics')}
                style={{
                  background: viewMode === 'lyrics' ? '#d4af37' : 'transparent',
                  color: viewMode === 'lyrics' ? '#1a1200' : '#c8c3dc',
                  border: 'none',
                  borderRadius: '0.3rem',
                  padding: '0.18rem 0.45rem',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  transition: 'all 0.12s ease',
                  whiteSpace: 'nowrap',
                }}
                title="View vocal lyrics sheet"
              >
                🎤 Lyrics
              </button>
            </div>
          </div>
          <p className={styles.liveHeaderText} style={{ margin: 0, fontSize: '0.72rem', color: '#8a85a0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {session.name}
          </p>
        </div>

        {/* Right: Host Key, Pause (host), 3-dot menu */}
        <div className={styles.presentNavRight} style={{ gap: '0.4rem', alignItems: 'center' }}>
          {/* Host Shared Concert Key Selector */}
          {isHost && viewMode === 'chords' && chart?.id && (
            <label
              className={styles.desktopOnlyNavAction}
              style={{
                alignItems: 'center',
                gap: '0.3rem',
                background: 'rgba(212, 175, 55, 0.14)',
                border: '1px solid rgba(212, 175, 55, 0.45)',
                borderRadius: '6px',
                padding: '0.18rem 0.45rem',
                fontSize: '0.74rem',
                color: '#fde68a',
                fontWeight: 700,
              }}
              title="Change shared concert key for everyone in Live Sync"
            >
              <span>Key</span>
              <select
                aria-label="Concert Key (Shared)"
                value={concertKey || 'C'}
                disabled={isBusy || screenLocked}
                onChange={(e) => void handleHostConcertKeyChange(e.target.value)}
                style={{
                  background: '#17120e',
                  color: '#fbbf24',
                  border: '1px solid rgba(212, 175, 55, 0.35)',
                  borderRadius: '4px',
                  padding: '0.1rem 0.25rem',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'].map((k) => (
                  <option key={k} value={k}>
                    {k.replace('b', '♭')}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* Local Capo Control for Guitarists */}
          {viewMode === 'chords' && (defaultInstrument === 'guitar' || capoFret > 0) && (
            <label
              className={styles.desktopOnlyNavAction}
              style={{
                alignItems: 'center',
                gap: '0.3rem',
                background: capoFret > 0 ? 'rgba(212, 175, 55, 0.2)' : 'rgba(255, 255, 255, 0.06)',
                border: capoFret > 0 ? '1px solid rgba(212, 175, 55, 0.55)' : '1px solid rgba(255, 255, 255, 0.16)',
                borderRadius: '6px',
                padding: '0.18rem 0.45rem',
                fontSize: '0.74rem',
                color: '#fef3c7',
                fontWeight: 700,
              }}
              title="Local capo fret (changes your guitar shapes only)"
            >
              <span>Capo</span>
              <select
                aria-label="Capo fret"
                value={capoFret}
                disabled={screenLocked}
                onChange={(e) => handleSetCapoFret(Number(e.target.value))}
                style={{
                  background: '#17120e',
                  color: '#fbbf24',
                  border: '1px solid rgba(212, 175, 55, 0.35)',
                  borderRadius: '4px',
                  padding: '0.1rem 0.25rem',
                  fontSize: '0.74rem',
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
          {/* Resume draft button */}
          {recoverableDrafts.length > 0 && !activeEditor && (
            <button
              type="button"
              className={`${styles.presentModeBtn} ${styles.desktopOnlyNavAction}`}
              style={{
                background: 'rgba(212, 175, 55, 0.2)',
                border: '1px solid #d4af37',
                color: '#fde68a',
                fontWeight: 600,
                padding: '0.22rem 0.55rem',
                fontSize: '0.78rem',
              }}
              onClick={() => handleResumeDraft(recoverableDrafts[0])}
              title={`Resume unsaved draft for "${recoverableDrafts[0].songTitle}"`}
            >
              📝 Resume draft
            </button>
          )}

          {!isHost && (localBookmarkSectionId !== null || offlineSync.navigatedAway) && (
            <button
              type="button"
              className={styles.presentModeBtn}
              onClick={() => {
                setLocalBookmarkSectionId(null);
                setOfflineSync((prev) => acceptHostResync(prev));
                if (session?.sectionId) {
                  const el = document.getElementById(`chart-section-${session.sectionId}`);
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              }}
              style={{
                padding: '0.22rem 0.55rem',
                fontSize: '0.78rem',
                background: 'rgba(251, 191, 36, 0.2)',
                borderColor: 'rgba(251, 191, 36, 0.55)',
                color: '#fde68a',
              }}
            >
              Follow Host
            </button>
          )}
          {/* 3-dot options menu */}
          <div ref={menuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className={`${styles.presentToolBtn} ${showMenu ? styles.presentToolBtnActive : ''}`}
              onClick={() => { if (!screenLocked) setShowMenu((v) => !v); }}
              disabled={screenLocked}
              title="Options"
              aria-label="Options Menu"
              aria-expanded={showMenu}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="5" r="1.5" fill="currentColor" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /><circle cx="12" cy="19" r="1.5" fill="currentColor" />
              </svg>
            </button>

            {showMenu && (
              <>
                <div
                  style={{ position: 'fixed', inset: 0, zIndex: 55 }}
                  onClick={() => setShowMenu(false)}
                />
                <div
                  className={styles.presentOptionsMenu}
                  role="menu"
                  aria-label="Performance Options"
                  style={{ right: 0, left: 'auto', minWidth: '16rem', zIndex: 60 }}
                >
                  {/* Shared Concert Key (Host only) */}
                  {isHost && chart?.id && (
                    <div className={styles.presentMenuRow}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span className={styles.presentMenuLabel}>Concert Key (Shared)</span>
                        {concertKeyOffset !== 0 && originalChartKey && (
                          <button
                            type="button"
                            className={styles.presentMenuResetBtn}
                            disabled={isBusy}
                            onClick={() => void handleHostConcertKeyChange(originalChartKey)}
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <div className={styles.presentTransposeControls}>
                        <button
                          type="button"
                          className={styles.presentMenuSmallBtn}
                          disabled={isBusy}
                          onClick={() => {
                            const raw = (concertKey || 'C').trim();
                            const isMinor = /m$/i.test(raw) && !/maj$/i.test(raw);
                            const keys = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
                            const idx = getSemitoneDistance('C', raw || 'C');
                            const nextRoot = keys[(idx + 11) % 12];
                            void handleHostConcertKeyChange(isMinor ? `${nextRoot}m` : nextRoot);
                          }}
                        >
                          ♭ −1
                        </button>
                        <div className={styles.presentKeyBadge}>
                          <span>{(concertKey || 'C').replace('b', '♭')}</span>
                          <span className={styles.presentShiftIndicator}>
                            {concertKeyOffset === 0
                              ? '(Original)'
                              : `(${concertKeyOffset > 0 ? `+${concertKeyOffset}` : concertKeyOffset})`}
                          </span>
                        </div>
                        <button
                          type="button"
                          className={styles.presentMenuSmallBtn}
                          disabled={isBusy}
                          onClick={() => {
                            const raw = (concertKey || 'C').trim();
                            const isMinor = /m$/i.test(raw) && !/maj$/i.test(raw);
                            const keys = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
                            const idx = getSemitoneDistance('C', raw || 'C');
                            const nextRoot = keys[(idx + 1) % 12];
                            void handleHostConcertKeyChange(isMinor ? `${nextRoot}m` : nextRoot);
                          }}
                        >
                          ♯ +1
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Transpose (Chords mode only) */}
                  {viewMode === 'chords' && (
                    <div className={styles.presentMenuRow}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span className={styles.presentMenuLabel}>Transpose (personal)</span>
                        {transposeSteps !== 0 && (
                          <button type="button" className={styles.presentMenuResetBtn} onClick={() => setTransposeSteps(0)}>Reset</button>
                        )}
                      </div>
                      <div className={styles.presentTransposeControls}>
                        <button type="button" className={styles.presentMenuSmallBtn} onClick={() => setTransposeSteps((s) => Math.max(-12, s - 1))}>♭ −1</button>
                        <div className={styles.presentKeyBadge}>
                          <span>{displayedKey || 'Key'}</span>
                          <span className={styles.presentShiftIndicator}>
                            {transposeSteps === 0
                              ? '(Original)'
                              : `(${transposeSteps > 0 ? `+${transposeSteps}` : transposeSteps})`}
                          </span>
                        </div>
                        <button type="button" className={styles.presentMenuSmallBtn} onClick={() => setTransposeSteps((s) => Math.min(12, s + 1))}>♯ +1</button>
                      </div>
                    </div>
                  )}

                  {/* Zoom */}
                  <div className={styles.presentMenuRow}>
                    <span className={styles.presentMenuLabel}>Zoom</span>
                    <div className={styles.presentZoomControls}>
                      <button type="button" className={styles.presentMenuSmallBtn} onClick={() => setZoomLevel((z) => Math.max(70, z - 10))} disabled={zoomLevel <= 70}>−</button>
                      <button type="button" className={styles.presentZoomValueBtn} onClick={() => setZoomLevel(100)}>{zoomLevel}%</button>
                      <button type="button" className={styles.presentMenuSmallBtn} onClick={() => setZoomLevel((z) => Math.min(250, z + 10))} disabled={zoomLevel >= 250}>+</button>
                    </div>
                  </div>

                  {/* Guitar Capo (Chords mode) */}
                  {viewMode === 'chords' && (
                    <div className={styles.presentMenuRow}>
                      <span className={styles.presentMenuLabel}>Guitar Capo</span>
                      <select
                        aria-label="Capo fret (menu)"
                        className={styles.presentCapoSelect}
                        value={capoFret}
                        disabled={screenLocked}
                        onChange={(e) => handleSetCapoFret(Number(e.target.value))}
                      >
                        <option value={0}>No capo</option>
                        {Array.from({ length: 11 }, (_, i) => i + 1).map((fret) => (
                          <option key={fret} value={fret}>
                            Capo {fret}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Session Join Code (Host / Backup) */}
                  {(isHost || session.isBackupHost) && session.joinCode && (
                    <div className={styles.presentMenuRow}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span className={styles.presentMenuLabel}>Join Code</span>
                        <code className={styles.presentJoinCodeBadge}>
                          {session.joinCode}
                        </code>
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem' }}>
                        <button
                          type="button"
                          className={styles.presentMenuSmallBtn}
                          onClick={() => {
                            navigator.clipboard?.writeText(session.joinCode!).catch(() => {});
                            setNotice('Copied code');
                            setTimeout(() => setNotice(''), 1500);
                          }}
                          style={{ flex: 1 }}
                        >
                          Copy code
                        </button>
                        <button
                          type="button"
                          className={styles.presentMenuSmallBtn}
                          onClick={() => {
                            const url = `${window.location.origin}/?liveCode=${encodeURIComponent(session.joinCode!)}`;
                            navigator.clipboard?.writeText(url).catch(() => {});
                            setNotice('Copied join link');
                            setTimeout(() => setNotice(''), 1500);
                          }}
                          style={{ flex: 1 }}
                        >
                          Copy link
                        </button>
                      </div>
                    </div>
                  )}

                  <div className={styles.presentMenuDivider} />

                  {/* Personal Bookmark */}
                  {!isGuestSession && studio && chart && (() => {
                    const currentLiveTargetSec = localBookmarkSectionId ?? session?.sectionId ?? null;
                    const isLiveTargetBookmarked = studio.bookmarks.some(
                      (b) => b.chartId === chart.id && (b.sectionId ?? null) === currentLiveTargetSec
                    );
                    return (
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.presentActionItem}
                        onClick={() => {
                          setShowMenu(false);
                          setShowLiveBookmarkModal(true);
                        }}
                      >
                        <svg
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill={isLiveTargetBookmarked ? 'var(--nb-lime)' : 'none'}
                          stroke={isLiveTargetBookmarked ? 'var(--nb-line)' : 'currentColor'}
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                        </svg>
                        <span>{isLiveTargetBookmarked ? 'Bookmark Saved' : 'Add Bookmark (Personal)'}</span>
                      </button>
                    );
                  })()}

                  {/* Resume draft if any exists */}
                  {recoverableDrafts.length > 0 && !activeEditor && (
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.presentActionItem}
                      onClick={() => {
                        setShowMenu(false);
                        handleResumeDraft(recoverableDrafts[0]);
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 9.5-9.5z" />
                      </svg>
                      <span>Resume draft ({recoverableDrafts[0].songTitle})</span>
                    </button>
                  )}

                  {/* Screen Lock */}
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.presentActionItem}
                    onClick={() => { setScreenLocked(true); setShowMenu(false); }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                    <span>Lock Screen</span>
                  </button>

                  {/* Phase 2: In-session Editing */}
                  {canEditCharts && (
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.presentActionItem}
                      onClick={() => { setShowMenu(false); handleOpenChartEditor(); }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 20h9" />
                        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                      </svg>
                      <span>Edit chart</span>
                    </button>
                  )}

                  {canEditLyrics && (
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.presentActionItem}
                      onClick={() => { setShowMenu(false); handleOpenLyricsEditor(); }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                        <line x1="16" y1="13" x2="8" y2="13" />
                        <line x1="16" y1="17" x2="8" y2="17" />
                        <polyline points="10 9 9 9 8 9" />
                      </svg>
                      <span>Edit lyrics</span>
                    </button>
                  )}

                  {/* Exit Performance (not ending) */}
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.presentActionItem}
                    onClick={() => { setShowMenu(false); onExit(); }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                      <polyline points="16 17 21 12 16 7" />
                      <line x1="21" y1="12" x2="9" y2="12" />
                    </svg>
                    <span>Exit Performance</span>
                  </button>

                  {/* Host-only actions */}
                  {isHost && (
                    <>
                      <div className={styles.presentMenuDivider} />
                      <button
                        type="button"
                        role="menuitem"
                        className={`${styles.presentActionItem} ${styles.presentActionItemGold}`}
                        onClick={() => { setShowMenu(false); setShowEmergencyJump(true); }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                        </svg>
                        <span>Emergency Song Jump…</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={`${styles.presentActionItem} ${styles.presentActionItemDanger}`}
                        onClick={() => { setShowMenu(false); setShowEndConfirm(true); }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="12" cy="12" r="10" />
                          <rect x="9" y="9" width="6" height="6" />
                        </svg>
                        <span>End Session…</span>
                      </button>
                    </>
                  )}

                  {/* Member: leave session */}
                  {!isHost && (
                    <>
                      <div className={styles.presentMenuDivider} />
                      <button
                        type="button"
                        role="menuitem"
                        className={`${styles.presentActionItem} ${styles.presentActionItemDanger}`}
                        onClick={() => { setShowMenu(false); handleLeaveSession(); }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                          <polyline points="16 17 21 12 16 7" />
                          <line x1="21" y1="12" x2="9" y2="12" />
                        </svg>
                        <span>Leave Session</span>
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Exit ✕ */}
          <button
            type="button"
            className={styles.presentExitIconBtn}
            onClick={onExit}
            disabled={screenLocked}
            title="Exit Performance (Esc)"
            aria-label="Exit Performance"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </header>

      {/* ── DEVICE FOCUS REMINDER (optional, once per session) ──────────── */}
      {showFocusReminder && (
        <div
          role="status"
          style={{
            background: '#1a1b26',
            borderBottom: '1px solid rgba(245, 158, 11, 0.35)',
            padding: '0.45rem 1rem',
            fontSize: '0.8rem',
            color: '#f5e7c4',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
          }}
        >
          <span>Tip: Turn on Do Not Disturb / Focus in your device settings to silence notifications during performance.</span>
          <button
            type="button"
            onClick={() => setShowFocusReminder(false)}
            style={{
              background: 'rgba(245, 158, 11, 0.2)',
              border: '1px solid rgba(245, 158, 11, 0.45)',
              color: '#fbbf24',
              borderRadius: '0.35rem',
              padding: '0.2rem 0.55rem',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ── MAIN CONTENT AREA ───────────────────────────────────────────── */}
      <main
        className={styles.presentSheetContainer}
        style={viewMode === 'lyrics' ? { display: 'block', padding: '1.5rem 1rem 3rem' } : undefined}
      >
        {!chart ? (
          <div className={styles.emptyQueueState}>
            <p style={{ color: '#8a85a0' }}>No chart loaded for this song.</p>
          </div>
        ) : viewMode === 'lyrics' ? (
          <div style={{ maxWidth: '840px', margin: '0 auto', width: '100%', height: 'auto' }}>
            <div
              style={{
                background: '#fcfaf6',
                color: '#1a1815',
                borderRadius: '0.75rem',
                padding: '2.5rem 2rem',
                boxShadow: '0 12px 36px rgba(0,0,0,0.4)',
                border: '1px solid #dcd7ce',
                position: 'relative',
                minHeight: '60vh',
                height: 'auto',
                overflow: 'visible',
                boxSizing: 'border-box',
              }}
            >
              <GoldFiligreeCorner position="topLeft" />
              <GoldFiligreeCorner position="topRight" />
              <GoldFiligreeCorner position="bottomLeft" />
              <GoldFiligreeCorner position="bottomRight" />

              {/* Song Header */}
              <div style={{ textAlign: 'center', marginBottom: '2rem', borderBottom: '1px solid #e5dfd5', paddingBottom: '1.25rem' }}>
                <span style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.12em', color: '#8c7e6d', textTransform: 'uppercase' }}>
                  VOCAL LYRICS SHEET
                </span>
                <h1 style={{ fontFamily: 'Georgia, serif', fontSize: '1.9rem', margin: '0.35rem 0', color: '#1a1815', fontWeight: 700 }}>
                  {capitalizeName(chart.title)}
                </h1>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '1.2rem', fontSize: '0.82rem', color: '#736b5e' }}>
                  {displayedKey && <span>Key: <strong>{displayedKey}</strong></span>}
                  {chart.bpm && <span>Tempo: <strong>{chart.bpm} BPM</strong></span>}
                </div>
              </div>

              {/* Active Instrumental Banner if band is on a section not in lyrics text (e.g. Bg1, Bg2 from chord chart) */}
              {(() => {
                const activeSecInLyrics = parsedLyricsSections.some((sec) => isSectionMatched(sec.id, sec.name));
                const activeChordSec = ((chordChart?.sections || rawSections || []) as any[]).find((s: any) => isSectionMatched(s.id, s.name));
                if (showSectionHighlight && !activeSecInLyrics && activeChordSec) {
                  return (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.5rem',
                        padding: '0.45rem 1rem',
                        margin: '0 auto 1.5rem',
                        borderRadius: '9999px',
                        background: 'rgba(212, 175, 55, 0.18)',
                        border: '1.5px solid #d4af37',
                        boxShadow: '0 0 12px rgba(212, 175, 55, 0.3)',
                        maxWidth: 'fit-content',
                      }}
                    >
                      <span style={{ fontSize: '0.9rem' }}>🎸</span>
                      <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        Band playing: {activeChordSec.name} (Instrumental Break)
                      </span>
                      <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#1a1200', background: '#d4af37', padding: '0.1rem 0.45rem', borderRadius: '4px' }}>
                        NOW
                      </span>
                    </div>
                  );
                }
                return null;
              })()}

              {/* Parsed Lyrics Sections */}
              {parsedLyricsSections.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
                  {parsedLyricsSections.map((sec) => {
                    const isSecTarget = isSectionMatched(sec.id, sec.name);
                    const isSecActive = showSectionHighlight && isSecTarget;
                    const hasVocalLines = sec.lines.some((l) => l.trim().length > 0);

                    // Space-saving compact badge for instrumental sections (e.g. Bg, Bg1, Bg2 without lyrics)
                    if (!hasVocalLines) {
                      return (
                        <div
                          key={sec.id}
                          ref={isSecTarget ? (sectionTarget as any) : undefined}
                          onClick={() => { if (canCueSections) jumpToSection(sec.id, sec.name); }}
                          style={{
                            margin: '0.15rem auto',
                            padding: '0.35rem 0.95rem',
                            borderRadius: '9999px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.45rem',
                            background: isSecActive ? 'rgba(212, 175, 55, 0.22)' : '#f3ede2',
                            border: isSecActive ? '1.5px solid #d4af37' : '1px dashed #dcd7ce',
                            boxShadow: isSecActive ? '0 0 10px rgba(212, 175, 55, 0.35)' : 'none',
                            cursor: canCueSections ? 'pointer' : 'default',
                            transition: 'all 0.2s ease',
                          }}
                          title={canCueSections ? `Click to cue ${sec.name} for the band` : undefined}
                        >
                          <span style={{ fontSize: '0.82rem' }}>🎸</span>
                          <span
                            style={{
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              color: isSecActive ? '#92400e' : '#6b5e4c',
                              textTransform: 'uppercase',
                              letterSpacing: '0.06em',
                            }}
                          >
                            {sec.name} · Instrumental
                          </span>
                          {isSecActive && (
                            <span
                              style={{
                                fontSize: '0.65rem',
                                fontWeight: 700,
                                color: '#1a1200',
                                background: '#d4af37',
                                padding: '0.1rem 0.4rem',
                                borderRadius: '4px',
                                letterSpacing: '0.05em',
                              }}
                            >
                              PLAYING
                            </span>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div
                        key={sec.id}
                        ref={isSecTarget ? (sectionTarget as any) : undefined}
                        className={isSecActive ? chordStyles.sectionHighlighted : undefined}
                        onClick={() => { if (canCueSections) jumpToSection(sec.id, sec.name); }}
                        style={{
                          padding: '0.9rem 1.25rem',
                          borderRadius: '0.6rem',
                          cursor: canCueSections ? 'pointer' : 'default',
                          transition: 'all 0.2s ease',
                          textAlign: 'center',
                        }}
                      >
                        <div style={{ marginBottom: '0.6rem', display: 'flex', justifyContent: 'center' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '0.2rem 0.65rem',
                              borderRadius: '0.35rem',
                              background: '#ece6dc',
                              color: '#4a443a',
                              fontWeight: 700,
                              fontSize: '0.78rem',
                              textTransform: 'uppercase',
                              letterSpacing: '0.05em',
                            }}
                          >
                            {sec.name}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: `${Math.round(1.15 * (zoomLevel / 100) * 10) / 10}rem`,
                            lineHeight: 1.65,
                            fontFamily: 'system-ui, -apple-system, sans-serif',
                            whiteSpace: 'pre-wrap',
                            color: '#2d2822',
                            fontWeight: 400,
                          }}
                        >
                          {sec.lines.join('\n')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ textAlign: 'center', padding: '2.5rem', color: '#736b5e' }}>
                  <p style={{ margin: '0 0 1rem' }}>No dedicated lyrics text available for this song.</p>
                  <button
                    type="button"
                    onClick={() => setViewMode('chords')}
                    style={{
                      background: '#d4af37',
                      color: '#1a1200',
                      border: 'none',
                      borderRadius: '0.4rem',
                      padding: '0.5rem 1rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Switch to Chords View
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : chordChart ? (
          <ChartDisplayProvider
            value={{
              defaultInstrument,
              isPersonalWorkspace,
              onChangePersonalInstrument: parentDisplay.onChangePersonalInstrument,
              capoFret,
              preferFlats: isFlatKey(displayedKey),
              getSongCapo: parentDisplay.getSongCapo,
              setSongCapo: parentDisplay.setSongCapo,
            }}
          >
          <div className={`${styles.presentChordsWrapper} ${chordStyles.viewerParchmentWrapper}`}>
            {keyChangeCue && (
              <div
                role="status"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  background: '#251e18',
                  border: '1px solid rgba(212, 175, 55, 0.55)',
                  borderRadius: '8px',
                  padding: '0.55rem 0.85rem',
                  marginBottom: '0.65rem',
                  color: '#fef3c7',
                  fontSize: '0.82rem',
                }}
              >
                <span>
                  Concert key changed to <strong>{keyChangeCue.newKey.replace('b', '♭')}</strong>
                  {capoFret > 0 ? ` · Capo ${capoFret}` : ''}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  {keyChangeCue.suggestedCapo !== null && (
                    <button
                      type="button"
                      onClick={() => handleSetCapoFret(keyChangeCue.suggestedCapo!)}
                      style={{
                        background: 'linear-gradient(135deg, #d4af37, #b45309)',
                        color: '#17120e',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '0.3rem 0.65rem',
                        fontWeight: 700,
                        fontSize: '0.76rem',
                        cursor: 'pointer',
                      }}
                    >
                      {keyChangeCue.suggestedCapo === 0
                        ? `Remove capo to keep ${keyChangeCue.previousShapeKey?.replace('b', '♭')} shapes`
                        : `Use Capo ${keyChangeCue.suggestedCapo} to keep ${keyChangeCue.previousShapeKey?.replace('b', '♭')} shapes`}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setKeyChangeCue(null)}
                    aria-label="Dismiss key change notice"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: '#bfb5a6',
                      cursor: 'pointer',
                      fontSize: '0.85rem',
                    }}
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}
            <ParchmentSheet
              chart={chordChart}
              isEditing={false}
              zoom={zoomLevel}
              fullScreen={true}
              activeSectionId={showSectionHighlight ? effectiveActiveSectionId : null}
              onSelectSection={canCueSections ? (id, name) => jumpToSection(id, name) : undefined}
              className={styles.presentChordsParchment}
            />
          </div>
          </ChartDisplayProvider>
        ) : chart.content?.text ? (
          <div
            className={`${chordStyles.parchmentContainer} ${styles.presentChordsParchment}`}
            style={{ fontSize: `${zoomLevel}%` }}
          >
            <GoldFiligreeCorner position="topLeft" />
            <GoldFiligreeCorner position="topRight" />
            <GoldFiligreeCorner position="bottomLeft" />
            <GoldFiligreeCorner position="bottomRight" />
            <div className={chordStyles.decorativeFrame} />
            <pre style={{ margin: 0, padding: '1rem', fontFamily: 'inherit', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {liveLines.map((line, idx) => (
                <span
                  key={idx}
                  ref={displayLine != null && idx + 1 === displayLine ? (node) => { sectionTarget.current = node; } : undefined}
                  className={
                    showSectionHighlight && displayLine != null && idx + 1 >= displayLine && (nextSection === -1 || idx < nextSection)
                      ? chordStyles.sectionHighlighted
                      : undefined
                  }
                >
                  {transposeLine(line, transposeSteps)}{idx + 1 < liveLines.length ? '\n' : ''}
                </span>
              ))}
            </pre>
          </div>
        ) : (
          <div className={styles.presentUnavailableState}>
            <p style={{ color: '#8a85a0' }}>This chart is empty.</p>
          </div>
        )}
      </main>

      {/* ── BOTTOM NAV (host: shared prev/next; followers: manual browse arrows) ─ */}
      {(isHost || session.count > 1) && (() => {
        const displayIdx = isHost ? session.index : (offlineSync.navigatedAway ? offlineSync.localIndex : session.index);
        return (
          <footer className={styles.presentBottomBar} role="toolbar" aria-label="Song navigation">
            <div className={styles.presentBottomNavCentered}>
              <button
                type="button"
                className={styles.presentBottomBtn}
                onClick={() => (isHost ? goToSong(session.index - 1) : void browseFollowerSong(-1))}
                disabled={screenLocked || displayIdx <= 1}
                aria-label="Previous song"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M15 18l-6-6 6-6" /></svg>
                <span>Prev</span>
              </button>

              <button
                type="button"
                className={styles.presentBottomPositionPill}
                onClick={() => { if (!screenLocked) { setShowSections(false); setShowSongList((v) => !v); } }}
                disabled={screenLocked}
                title="Open songs list to jump immediately"
                aria-label={`Song ${displayIdx} of ${session.count} — open songs list`}
                style={{ cursor: 'pointer', border: 'none' }}
              >
                <span>{displayIdx} / {session.count}</span>
                {displayedKey && <span className={styles.presentBottomKeyPill}>{displayedKey}</span>}
              </button>

              <button
                type="button"
                className={`${styles.presentBottomBtn} ${styles.presentBottomBtnNext}`}
                onClick={() => (isHost ? goToSong(session.index + 1) : void browseFollowerSong(1))}
                disabled={screenLocked || displayIdx >= session.count}
                aria-label="Next song"
              >
                <span>Next</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M9 18l6-6-6-6" /></svg>
              </button>

              {!isHost && offlineSync.navigatedAway && (
                <button
                  type="button"
                  onClick={handleSwitchBackToHost}
                  style={{
                    background: 'var(--nb-lime)',
                    color: 'var(--nb-on-accent)',
                    border: '2px solid var(--nb-line)',
                    borderRadius: 'var(--nb-control-radius)',
                    padding: '0.36rem 0.65rem',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Switch to Host
                </button>
              )}
            </div>
          </footer>
        );
      })()}

      {/* ── BACK TO LIVE POPUP (followers browsing another song) ─────────── */}
      {!isHost && offlineSync.navigatedAway && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            bottom: '4.5rem',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 180,
            display: 'flex',
            alignItems: 'center',
            gap: '0.65rem',
            background: '#1a1727',
            border: '1.5px solid #d4af37',
            borderRadius: '999px',
            padding: '0.45rem 0.6rem 0.45rem 0.9rem',
            boxShadow: '0 8px 28px rgba(0,0,0,0.65)',
            color: '#f5f3ff',
            fontSize: '0.82rem',
            fontWeight: 600,
            maxWidth: 'calc(100vw - 1.5rem)',
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: '#ef4444',
              flexShrink: 0,
            }}
            aria-hidden="true"
          />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Live is on <strong>#{session.index}</strong>
            {session.chart?.title ? ` · ${session.chart.title}` : ''}
          </span>
          <button
            type="button"
            onClick={handleSwitchBackToHost}
            style={{
              background: 'var(--nb-lime, #b7ef16)',
              color: '#171717',
              border: 'none',
              borderRadius: '999px',
              padding: '0.28rem 0.7rem',
              fontSize: '0.78rem',
              fontWeight: 800,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            Back to Live
          </button>
        </div>
      )}

      {/* ── LIVE SONGS LIST MODAL (quick jump + see live position) ───────── */}
      {showSongList && (() => {
        const displayIdx = isHost ? session.index : (offlineSync.navigatedAway ? offlineSync.localIndex : session.index);
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Live songs list"
            onClick={() => setShowSongList(false)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.65)',
              backdropFilter: 'blur(3px)',
              zIndex: 260,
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
                maxWidth: '28rem',
                maxHeight: '78vh',
                display: 'flex',
                flexDirection: 'column',
                background: '#171423',
                border: '1.5px solid rgba(212,175,55,0.45)',
                borderRadius: '0.85rem',
                boxShadow: '0 20px 50px rgba(0,0,0,0.7)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0.8rem 1rem',
                  borderBottom: '1px solid rgba(255,255,255,0.1)',
                }}
              >
                <div>
                  <h3 style={{ margin: 0, fontSize: '0.98rem', color: '#f5f3ff', fontWeight: 700 }}>
                    {session.name || 'Live Setlist'}
                  </h3>
                  <p style={{ margin: '0.12rem 0 0', fontSize: '0.74rem', color: '#9ca3af' }}>
                    {session.count} song{session.count === 1 ? '' : 's'} ·{' '}
                    {isHost ? 'Tap any song to jump everyone live' : 'Tap any song to preview'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSongList(false)}
                  aria-label="Close songs list"
                  style={{
                    background: 'rgba(255,255,255,0.08)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#e5e7eb',
                    borderRadius: '0.45rem',
                    width: '30px',
                    height: '30px',
                    cursor: 'pointer',
                    fontSize: '0.95rem',
                    fontWeight: 700,
                  }}
                >
                  ✕
                </button>
              </div>

              <div style={{ overflowY: 'auto', padding: '0.45rem' }}>
                {Array.from({ length: session.count }, (_, idx) => {
                  const songNumber = idx + 1;
                  const qId = session.queuedChartIds?.[idx];
                  const matched = qId ? allSongs.find((s) => s.id === qId) : undefined;
                  const preview = followerPreviewCharts[songNumber];
                  const isLiveNow = songNumber === session.index;
                  const isViewingNow = songNumber === displayIdx;
                  const songTitle =
                    (isLiveNow ? session.chart?.title : undefined) ||
                    preview?.title ||
                    matched?.title ||
                    `Song ${songNumber}`;
                  const songKey =
                    (isLiveNow ? session.chart?.key : undefined) ||
                    preview?.key ||
                    matched?.key ||
                    '';

                  return (
                    <button
                      key={`${qId ?? 'idx'}-${songNumber}`}
                      type="button"
                      onClick={() => {
                        setShowSongList(false);
                        if (isHost) {
                          void goToSong(songNumber);
                        } else if (songNumber === session.index) {
                          handleSwitchBackToHost();
                        } else {
                          void browseFollowerToIndex(songNumber);
                        }
                      }}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.65rem',
                        padding: '0.6rem 0.7rem',
                        marginBottom: '0.2rem',
                        borderRadius: '0.55rem',
                        textAlign: 'left',
                        cursor: 'pointer',
                        background: isViewingNow
                          ? 'rgba(212,175,55,0.2)'
                          : isLiveNow
                            ? 'rgba(183,239,22,0.1)'
                            : 'transparent',
                        border: isViewingNow
                          ? '1px solid rgba(212,175,55,0.65)'
                          : isLiveNow
                            ? '1px solid rgba(183,239,22,0.35)'
                            : '1px solid transparent',
                        color: '#f5f3ff',
                      }}
                    >
                      <span
                        style={{
                          minWidth: '1.5rem',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          color: isLiveNow ? '#b7ef16' : '#9ca3af',
                        }}
                      >
                        {songNumber}
                      </span>
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          fontSize: '0.88rem',
                          fontWeight: isViewingNow || isLiveNow ? 700 : 500,
                        }}
                      >
                        {songTitle}
                      </span>
                      {songKey && (
                        <span
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            color: '#fde68a',
                            background: 'rgba(212,175,55,0.16)',
                            border: '1px solid rgba(212,175,55,0.35)',
                            borderRadius: '0.35rem',
                            padding: '0.1rem 0.35rem',
                            flexShrink: 0,
                          }}
                        >
                          {songKey.replace('b', '♭')}
                        </span>
                      )}
                      {isLiveNow && (
                        <span
                          style={{
                            fontSize: '0.66rem',
                            fontWeight: 800,
                            textTransform: 'uppercase',
                            letterSpacing: '0.04em',
                            color: '#171717',
                            background: '#b7ef16',
                            borderRadius: '999px',
                            padding: '0.12rem 0.42rem',
                            flexShrink: 0,
                          }}
                        >
                          Live
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {!isHost && offlineSync.navigatedAway && (
                <div
                  style={{
                    padding: '0.65rem 0.85rem',
                    borderTop: '1px solid rgba(255,255,255,0.1)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    background: 'rgba(183,239,22,0.08)',
                  }}
                >
                  <span style={{ fontSize: '0.76rem', color: '#d9f99d' }}>
                    Live is on <strong>#{session.index}</strong>
                    {session.chart?.title ? ` · ${session.chart.title}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowSongList(false);
                      handleSwitchBackToHost();
                    }}
                    style={{
                      background: '#b7ef16',
                      color: '#171717',
                      border: 'none',
                      borderRadius: '0.45rem',
                      padding: '0.3rem 0.65rem',
                      fontSize: '0.76rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    Back to Live
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── NOTICE TOAST ────────────────────────────────────────────────── */}
      {notice && (
        <div
          role="status"
          className={styles.screenLockBanner}
          style={
            notice.includes('applied') || notice.startsWith('✓')
              ? { background: '#b7ef16', color: '#171717', border: '2px solid #171717', fontWeight: 700, zIndex: 10050 }
              : { background: '#3b1818', zIndex: 10050 }
          }
        >
          <span>{notice}</span>
        </div>
      )}

      {/* ── SCREEN LOCK OVERLAY ─────────────────────────────────────────── */}
      {screenLocked && (
        <div
          onClick={() => setScreenLocked(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 8000,
            background: 'transparent',
            cursor: 'pointer',
          }}
          role="presentation"
          aria-label="Tap to unlock"
        />
      )}
      {screenLocked && (
        <div className={styles.screenLockBanner} role="status">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span>Screen Locked</span>
          <button type="button" className={styles.screenUnlockBtn} onClick={() => setScreenLocked(false)}>Unlock (L)</button>
        </div>
      )}

      {/* ── EMERGENCY SONG JUMP MODAL (Spec §7.4) ───────────────────────── */}
      {showEmergencyJump && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Emergency Song Jump"
          style={{
            position: 'fixed', inset: 0, zIndex: 9500, background: 'rgba(0,0,0,0.75)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem',
          }}
        >
          <div style={{
            background: '#1a1727', border: '1.5px solid rgba(212,175,55,0.35)',
            borderRadius: '0.75rem', padding: '1.25rem', maxWidth: '24rem', width: '100%',
            maxHeight: '80vh', display: 'flex', flexDirection: 'column',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
              <h3 style={{ margin: 0, color: '#e8e3f8', fontSize: '1rem' }}>Emergency Song Jump</h3>
              <button type="button" onClick={() => { setShowEmergencyJump(false); setJumpQuery(''); }}
                aria-label="Close Emergency Song Jump"
                style={{ background: 'none', border: 'none', color: '#6b6880', cursor: 'pointer', padding: '0.25rem' }}>
                ✕
              </button>
            </div>
            <input
              type="search"
              autoFocus
              value={jumpQuery}
              onChange={(e) => setJumpQuery(e.target.value)}
              placeholder="Search Library charts…"
              style={{
                width: '100%', background: '#2a2638', color: '#e8e3f8',
                border: '1px solid rgba(255,255,255,0.14)', borderRadius: 'var(--nb-search-radius)',
                padding: '0.55rem 0.75rem', fontSize: '0.88rem', marginBottom: '0.75rem', boxSizing: 'border-box',
              }}
            />
            <div style={{ overflowY: 'auto', flex: 1 }}>
              {jumpSearching && <p style={{ color: '#8a85a0', fontSize: '0.82rem', margin: '0.5rem 0' }}>Searching…</p>}
              {!jumpSearching && jumpQuery.trim() && jumpResults.length === 0 && (
                <p style={{ color: '#8a85a0', fontSize: '0.82rem', margin: '0.5rem 0' }}>No matching charts found.</p>
              )}
              {jumpResults.map((item) => {
                const inQueue = session.queuedChartIds?.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleEmergencyJump(item.id)}
                    style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      width: '100%', textAlign: 'left', padding: '0.55rem 0.7rem',
                      background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)',
                      borderRadius: '0.4rem', marginBottom: '0.4rem', color: '#e8e3f8', cursor: 'pointer',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '0.86rem', fontWeight: 600 }}>{item.title}</div>
                      <div style={{ fontSize: '0.74rem', color: '#8a85a0' }}>{item.folder_name}</div>
                    </div>
                    <span style={{ fontSize: '0.72rem', color: inQueue ? '#22c55e' : '#d4af37', fontWeight: 600 }}>
                      {inQueue ? 'In Queue' : 'Add & Jump'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ── END SESSION CONFIRM ─────────────────────────────────────────── */}
      {showEndConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="End Session Confirmation"
          style={{
            position: 'fixed', inset: 0, zIndex: 9500, background: 'rgba(0,0,0,0.75)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <div style={{
            background: '#1a1727', border: '1.5px solid rgba(212,175,55,0.3)',
            borderRadius: '0.75rem', padding: '1.5rem', maxWidth: '20rem', width: '90vw',
            textAlign: 'center',
          }}>
            <h3 style={{ margin: '0 0 0.5rem', color: '#e8e3f8', fontSize: '1.1rem' }}>End Session?</h3>
            <p style={{ margin: '0 0 1.25rem', color: '#8a85a0', fontSize: '0.85rem', lineHeight: 1.5 }}>
              This will end the Live Sync session for all members. The queue and chart data will be preserved in the library.
            </p>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={() => setShowEndConfirm(false)}
                style={{ background: '#2a2638', color: '#c8c3dc', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '0.4rem', padding: '0.55rem 1.1rem', fontSize: '0.85rem', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { setShowEndConfirm(false); handleEndSession(); }}
                disabled={isBusy}
                style={{ background: '#dc2626', color: '#fff', border: 'none', borderRadius: '0.4rem', padding: '0.55rem 1.1rem', fontSize: '0.85rem', fontWeight: 700, cursor: 'pointer' }}
              >
                End Session
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ── PHASE 2: IN-SESSION CHART EDITOR DRAWER / OVERLAY ── */}
      {activeEditor === 'chart' && initialChartDataForEditor && (
        <div
          role="dialog"
          aria-label="Edit live chart"
          style={{
            position: 'fixed',
            ...(typeof window !== 'undefined' && window.innerWidth <= 768
              ? { inset: 0 }
              : { top: 0, right: 0, bottom: 0, width: 'min(950px, 92vw)', borderLeft: '2px solid rgba(212, 175, 55, 0.35)', boxShadow: '-12px 0 40px rgba(0,0,0,0.85)' }
            ),
            background: '#12101c',
            zIndex: 9000,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <ChordEditor
            initialChart={initialChartDataForEditor}
            isLiveSync={true}
            liveSessionSongTitle={pinnedSongTitle}
            hostPlayingSongTitle={session?.chart?.title}
            hasUnappliedLiveChanges={hasUnappliedChanges}
            onApplyToLiveSync={(chartToApply) => {
              if (hasUnappliedChanges && pinnedSongId && session?.chart?.id && pinnedSongId !== session.chart.id) {
                setPendingApplyTarget({ type: 'chart', chart: chartToApply });
                return false;
              }
              return handleApplyChartToLiveSync(chartToApply);
            }}
            onSaveToLibrary={handleSaveChartToLibrary}
            onChartChange={handleChartDraftChanged}
            liveSessionEnded={!session || Boolean(session.ended)}
            canSaveToLibrary={canEditCharts}
            onClose={handleRequestCloseEditor}
          />
        </div>
      )}

      {/* ── PHASE 2: IN-SESSION LYRICS EDITOR DRAWER / OVERLAY ── */}
      {activeEditor === 'lyrics' && (
        <div
          role="dialog"
          aria-label="Edit live lyrics"
          style={{
            position: 'fixed',
            ...(typeof window !== 'undefined' && window.innerWidth <= 768
              ? { inset: 0 }
              : { top: 0, right: 0, bottom: 0, width: 'min(800px, 92vw)', borderLeft: '2px solid rgba(212, 175, 55, 0.35)', boxShadow: '-12px 0 40px rgba(0,0,0,0.85)' }
            ),
            background: '#12101c',
            zIndex: 9000,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '1rem 1.5rem', background: '#1a1727', borderBottom: '1px solid rgba(255,255,255,0.1)'
          }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.1rem', color: '#e8e3f8' }}>
                Editing Lyrics: {pinnedSongTitle}
                {session?.chart?.title && session.chart.title !== pinnedSongTitle && (
                  <span style={{ fontSize: '0.85rem', color: '#a7a3b8', fontWeight: 'normal', marginLeft: '0.6rem' }}>
                    (Host is now playing: {session.chart.title})
                  </span>
                )}
              </h2>
            </div>
            <button
              type="button"
              className={styles.presentToolBtn}
              onClick={handleRequestCloseEditor}
              title="Close"
              aria-label="Close"
            >
              ✕
            </button>
          </div>

          {!initialLyricsForEditor ? (
            <div style={{ padding: '4rem 2rem', textAlign: 'center', color: '#a7a3b8', flex: 1 }}>
              <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📄</div>
              <h3 style={{ color: '#e8e3f8', marginBottom: '0.5rem' }}>No lyrics linked.</h3>
              <p style={{ maxWidth: '24rem', margin: '0 auto 1.5rem auto', fontSize: '0.9rem' }}>
                This song chart does not have a linked lyric sheet in the band library.
              </p>
              <button
                type="button"
                className={styles.presentModeBtn}
                onClick={handleRequestCloseEditor}
              >
                Return to Live Performance
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, padding: '1.25rem', overflowY: 'auto' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
                <div>
                  {hasUnappliedChanges && (
                    <span style={{ color: '#f59e0b', fontSize: '0.85rem', fontWeight: 600 }}>
                      ⚠️ Changes not applied to Live Sync
                    </span>
                  )}
                  {saveLibrarySuccess && (
                    <span style={{ color: '#10b981', fontSize: '0.85rem', marginLeft: '0.5rem' }}>
                      ✓ {saveLibrarySuccess}
                    </span>
                  )}
                  {(!session || Boolean(session.ended)) && (
                    <span style={{ color: '#ef4444', fontSize: '0.85rem', marginLeft: '0.5rem' }}>
                      Live session ended. You can still save to library.
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className={styles.presentModeBtn}
                    style={{
                      background: (!session || session.ended) ? '#4a475a' : '#d4af37',
                      color: (!session || session.ended) ? '#888' : '#12101c',
                      fontWeight: 600,
                      cursor: (!session || session.ended) ? 'not-allowed' : 'pointer',
                    }}
                    onClick={() => {
                      if (hasUnappliedChanges) {
                        setPendingApplyTarget({ type: 'lyrics' });
                      } else {
                        void handleApplyLyricsToLiveSync();
                      }
                    }}
                    disabled={!session || Boolean(session.ended)}
                    title={(!session || session.ended) ? 'Live Sync session has ended' : 'Apply to Live Sync atomically'}
                  >
                    🚀 Apply to Live Sync
                  </button>
                  {canEditLyrics && (
                    <button
                      type="button"
                      className={styles.presentToolBtn}
                      onClick={handleSaveLyricsToLibrary}
                      title="Save permanent changes to Library"
                    >
                      💾 Save to library
                    </button>
                  )}
                </div>
              </div>

              {publishError && (
                <div style={{ background: 'rgba(239,68,68,0.2)', border: '1px solid #ef4444', color: '#fca5a5', padding: '0.6rem 0.8rem', borderRadius: '0.5rem', marginBottom: '1rem', fontSize: '0.85rem' }}>
                  {publishError}
                </div>
              )}

              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', marginBottom: '1rem', color: '#d1cde0', fontSize: '0.9rem' }}>
                Title
                <input
                  type="text"
                  value={currentDraftLyrics?.title || ''}
                  onChange={(e) => handleLyricsDraftTitleChanged(e.target.value)}
                  style={{
                    background: '#1a1727', border: '1px solid rgba(255,255,255,0.18)', borderRadius: '0.4rem',
                    color: '#fff', padding: '0.6rem 0.8rem', fontSize: '0.95rem'
                  }}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', flex: 1, gap: '0.35rem', color: '#d1cde0', fontSize: '0.9rem' }}>
                Lyrics
                <textarea
                  value={currentDraftLyrics?.lyrics || ''}
                  onChange={(e) => handleLyricsDraftTextChanged(e.target.value)}
                  rows={18}
                  style={{
                    flex: 1, minHeight: '300px', background: '#1a1727', border: '1px solid rgba(255,255,255,0.18)',
                    borderRadius: '0.4rem', color: '#fff', padding: '0.8rem', fontSize: '0.95rem',
                    fontFamily: 'monospace', lineHeight: 1.5, resize: 'vertical'
                  }}
                  placeholder="Enter lyrics with section headers like [Verse 1], [Chorus]..."
                />
              </label>
            </div>
          )}
        </div>
      )}

      {/* ── UNAPPLIED CHANGES MODAL ── */}
      {showUnappliedDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Unapplied changes warning"
          style={{
            position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(0,0,0,0.75)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem'
          }}
        >
          <div style={{
            background: '#1a1727', border: '1.5px solid rgba(212,175,55,0.4)',
            borderRadius: '0.75rem', padding: '1.5rem', maxWidth: '28rem', width: '100%',
            color: '#e8e3f8', display: 'flex', flexDirection: 'column', gap: '1rem'
          }}>
            <h3 style={{ margin: 0, fontSize: '1.15rem' }}>Changes not applied to Live Sync</h3>
            <p style={{ margin: 0, fontSize: '0.9rem', color: '#a7a3b8', lineHeight: 1.4 }}>
              You have in-session edits that haven't been applied to Live Sync. What would you like to do?
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginTop: '0.5rem' }}>
              <button
                type="button"
                className={styles.presentModeBtn}
                style={{ background: '#d4af37', color: '#12101c', fontWeight: 600, padding: '0.6rem' }}
                onClick={async () => {
                  const ok = activeEditor === 'chart'
                    ? await handleApplyChartToLiveSync(currentDraftChart!)
                    : await handleApplyLyricsToLiveSync();
                  if (ok) {
                    setShowUnappliedDialog(false);
                    closeEditorClean();
                  }
                }}
              >
                Apply and close
              </button>

              <button
                type="button"
                className={styles.presentModeBtn}
                style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', padding: '0.6rem' }}
                onClick={() => {
                  setShowUnappliedDialog(false);
                  closeEditorKeepDraft();
                }}
              >
                Close and keep draft
              </button>

              <button
                type="button"
                className={styles.presentModeBtn}
                style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.2)', color: '#a7a3b8', padding: '0.6rem' }}
                onClick={() => setShowUnappliedDialog(false)}
              >
                Keep editing
              </button>

              <button
                type="button"
                style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: '0.85rem', marginTop: '0.5rem' }}
                onClick={() => setShowDiscardConfirm(true)}
              >
                Discard unsaved changes…
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── APPLY TO LIVE SYNC CONFIRM ── */}
      {pendingApplyTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm apply changes to Live Sync"
          style={{
            position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.85)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem'
          }}
        >
          <div style={{
            background: '#1a1727', border: '1.5px solid #d4af37',
            borderRadius: '0.75rem', padding: '1.5rem', maxWidth: '25rem', width: '100%',
            color: '#e8e3f8', display: 'flex', flexDirection: 'column', gap: '1rem'
          }}>
            <h3 style={{ margin: 0, color: '#fde68a' }}>Apply Changes to Live Sync?</h3>
            <p style={{ margin: 0, fontSize: '0.9rem', color: '#a7a3b8' }}>
              Publish your changes for <strong>{pinnedSongTitle || 'this song'}</strong> to everyone in the Live Sync session?
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', marginTop: '0.5rem' }}>
              <button
                type="button"
                className={styles.presentToolBtn}
                onClick={() => setPendingApplyTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                style={{ background: '#d4af37', color: '#1a1200', border: 'none', borderRadius: '0.4rem', padding: '0.5rem 1rem', cursor: 'pointer', fontWeight: 700 }}
                onClick={async () => {
                  const target = pendingApplyTarget;
                  setPendingApplyTarget(null);
                  if (target.type === 'chart') {
                    await handleApplyChartToLiveSync(target.chart);
                  } else {
                    await handleApplyLyricsToLiveSync();
                  }
                }}
              >
                Confirm Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DISCARD DRAFT CONFIRM ── */}
      {showDiscardConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm discard draft"
          style={{
            position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.85)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem'
          }}
        >
          <div style={{
            background: '#1a1727', border: '1.5px solid #ef4444',
            borderRadius: '0.75rem', padding: '1.5rem', maxWidth: '24rem', width: '100%',
            color: '#e8e3f8', display: 'flex', flexDirection: 'column', gap: '1rem'
          }}>
            <h3 style={{ margin: 0, color: '#fca5a5' }}>Discard Draft?</h3>
            <p style={{ margin: 0, fontSize: '0.9rem', color: '#a7a3b8' }}>
              Are you sure you want to discard your unsaved draft? This cannot be undone.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', marginTop: '0.5rem' }}>
              <button
                type="button"
                className={styles.presentToolBtn}
                onClick={() => setShowDiscardConfirm(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                style={{ background: '#ef4444', color: '#fff', border: 'none', borderRadius: '0.4rem', padding: '0.5rem 1rem', cursor: 'pointer', fontWeight: 600 }}
                onClick={() => {
                  setShowDiscardConfirm(false);
                  setShowUnappliedDialog(false);
                  discardDraftAndClose();
                }}
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}

      {!isGuestSession && studio && chart && showLiveBookmarkModal && (
        <AddBookmarkModal
          isOpen={showLiveBookmarkModal}
          chart={{ ...normalizeChartData(chart.title, chart.content, chart.key || 'C', chart.bpm || '120', chart.timeSignature || '4/4'), id: chart.id }}
          workspaceId={activeWorkspace.id}
          existingBookmarks={studio.bookmarks}
          isOnline={studio.isOnline}
          initialSectionId={localBookmarkSectionId ?? session?.sectionId ?? null}
          onClose={() => setShowLiveBookmarkModal(false)}
          onSave={async (input) => studio.handleCreateBookmark(input)}
          onOpenExisting={(bm) => {
            const policy = resolveLiveBookmarkOpenPolicy({
              isHost,
              allowIndependentNavigation: !isGuestSession,
            });
            if (policy.action === 'open_locally') {
              setLocalBookmarkSectionId(bm.sectionId ?? null);
              if (bm.sectionId) {
                const el = document.getElementById(`chart-section-${bm.sectionId}`);
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }
            } else if (policy.message) {
              setPendingLiveBookmarkConfirm({
                bookmark: bm,
                message: policy.message,
                action: policy.action,
              });
            }
          }}
        />
      )}

      {pendingLiveBookmarkConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 2500,
            background: 'rgba(6, 7, 10, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
          onClick={() => setPendingLiveBookmarkConfirm(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: '400px',
              width: '100%',
              background: '#14161f',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              borderRadius: '14px',
              padding: '1.2rem',
              color: '#f9fafb',
            }}
          >
            <h3 style={{ margin: '0 0 0.5rem', fontSize: '1rem' }}>Open Personal Bookmark</h3>
            <p style={{ margin: '0 0 1rem', fontSize: '0.86rem', color: '#cbd5e1', lineHeight: 1.5 }}>
              {pendingLiveBookmarkConfirm.message}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                className={styles.presentModeBtn}
                onClick={() => setPendingLiveBookmarkConfirm(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.presentModeBtn}
                style={{ background: '#f59e0b', color: '#111218', fontWeight: 700 }}
                onClick={() => {
                  const bm = pendingLiveBookmarkConfirm.bookmark;
                  const act = pendingLiveBookmarkConfirm.action;
                  setPendingLiveBookmarkConfirm(null);
                  if (act === 'confirm_leave_sync') {
                    onExit();
                    return;
                  }
                  setLocalBookmarkSectionId(bm.sectionId ?? null);
                  if (bm.sectionId) {
                    const el = document.getElementById(`chart-section-${bm.sectionId}`);
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }
                }}
              >
                {pendingLiveBookmarkConfirm.action === 'confirm_leave_sync'
                  ? 'Leave Sync & Open'
                  : 'Open Locally'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
