'use client';

import React, { useEffect, useState, useRef } from 'react';
import type { Workspace } from '../shared/types';
import { hasChordsAccess, hasLyricsAccess } from '../band/area-access';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

export interface LiveNotificationSession {
  id: string;
  name?: string;
  index?: number;
  count?: number;
  revision?: number;
  host?: boolean;
  isBackupHost?: boolean;
  paused?: boolean;
  chart?: { id: string; title: string; content?: any; key?: string } | null;
}

interface LiveRecoveryBannerProps {
  activeWorkspace: Workspace | null;
  api: Api;
  /** Hide notification while manager modal is already open */
  suppress?: boolean;
  /** Whether the user has enabled Live Sync recovery prompts in Settings */
  showRecoveryPrompt?: boolean;
  /** Called when user taps Join / Continue / Resume */
  onRecover: (sessionId: string, isHost: boolean, fullSession?: LiveNotificationSession) => void;
  /** Called whenever active live session status changes */
  onSessionStatusChange?: (activeSession: LiveNotificationSession | null) => void;
}

const POLL_MS = 3500;

/**
 * LiveRecoveryBanner — Live Sync Notification & Recovery (Spec §6)
 *
 * Polls the active band workspace for an active Live Sync session so that
 * all band members (owners, admins, editors, viewers, and singers) receive
 * an immediate in-app notification when a host starts Live Sync, as well as
 * a recovery prompt on app reopen.
 */
export function LiveRecoveryBanner({ activeWorkspace, api, suppress = false, showRecoveryPrompt = true, onRecover, onSessionStatusChange }: LiveRecoveryBannerProps) {
  const [session, setSession] = useState<LiveNotificationSession | null>(null);
  const [isRecovery, setIsRecovery] = useState(false);
  const [dismissedSessionId, setDismissedSessionId] = useState<string | null>(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const onSessionStatusChangeRef = useRef(onSessionStatusChange);
  onSessionStatusChangeRef.current = onSessionStatusChange;

  const wsId = activeWorkspace?.id;
  const isBand = activeWorkspace?.kind === 'band';
  const canChords = activeWorkspace ? hasChordsAccess(activeWorkspace) : false;
  const canLyrics = activeWorkspace ? hasLyricsAccess(activeWorkspace) : false;

  useEffect(() => {
    setSession(null);
    setIsRecovery(false);
    setDismissedSessionId(null);

    if (!wsId || !isBand) return;
    if (!canChords && !canLyrics) return;

    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let checkedRecovery = false;

    function stopPolling() {
      cancelled = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    }

    async function checkLive() {
      if (cancelled || !wsId) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const endpoint = canChords
          ? `workspaces/${wsId}/live`
          : `workspaces/${wsId}/live/lyrics`;

        let forbiddenOrMissing = false;
        const handleErr = (err: any) => {
          if (err?.status === 401 || err?.status === 403 || err?.status === 404) {
            forbiddenOrMissing = true;
          }
          return null;
        };

        const livePromise = api<{ session: LiveNotificationSession | null }>(endpoint).catch(handleErr);
        const recPromise =
          canChords && !checkedRecovery
            ? api<{ session: { id: string; paused: boolean; isHost: boolean; isBackupHost: boolean } | null }>(
                `workspaces/${wsId}/live/recovery`
              ).catch(handleErr)
            : Promise.resolve(null);

        checkedRecovery = true;
        const [liveRes, recRes] = await Promise.all([livePromise, recPromise]);

        if (cancelled) return;
        if (forbiddenOrMissing) {
          stopPolling();
          return;
        }

        const live = liveRes?.session ?? null;
        const rec = recRes?.session ?? null;

        if (!live && !rec) {
          setSession(null);
          onSessionStatusChangeRef.current?.(null);
          return;
        }

        const resolvedId = live?.id ?? rec!.id;
        const merged: LiveNotificationSession = {
          ...(live || { id: resolvedId }),
          paused: rec?.paused ?? false,
          host: live?.host ?? rec?.isHost ?? false,
          isBackupHost: live?.isBackupHost ?? rec?.isBackupHost ?? false,
        };

        if (typeof window !== 'undefined') {
          const dimKey = `chordly_live_dismissed_${wsId}_${resolvedId}`;
          if (sessionStorage.getItem(dimKey) === '1') {
            setDismissedSessionId(resolvedId);
          }
        }

        setIsRecovery(Boolean(rec));
        setSession(merged);
        onSessionStatusChangeRef.current?.(merged);

        if (!notifiedIdsRef.current.has(resolvedId)) {
          notifiedIdsRef.current.add(resolvedId);
          if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification(`Live Sync Started — ${activeWorkspace?.name || 'Band'}`, {
                body: merged.name
                  ? `${merged.name}${merged.chart?.title ? ` · ${merged.chart.title}` : ''}`
                  : 'A Live Sync session is now active. Tap to join.',
              });
            } catch {}
          }
        }
      } catch {
        // Offline or unreachable — silent
      }
    }

    checkLive();
    timer = setInterval(checkLive, POLL_MS);
    const onVisible = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void checkLive();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisible);
    }
    return () => {
      stopPolling();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible);
      }
    };
  }, [wsId, isBand, canChords, canLyrics, api, activeWorkspace?.name]);

  if (suppress || !showRecoveryPrompt || !session || dismissedSessionId === session.id) return null;

  const isHostOrBackup = Boolean(session.host || session.isBackupHost);
  const label = session.paused
    ? 'View Paused Session'
    : isHostOrBackup
    ? 'Resume Hosting'
    : isRecovery
    ? 'Rejoin Live Sync'
    : 'Join Live Sync';

  function handleJoin() {
    onRecover(session!.id, isHostOrBackup, session!);
  }

  function handleDismiss() {
    if (wsId && typeof window !== 'undefined') {
      sessionStorage.setItem(`chordly_live_dismissed_${wsId}_${session!.id}`, '1');
    }
    setDismissedSessionId(session!.id);
  }

  const headline = session.paused
    ? 'Live session is paused'
    : isRecovery
    ? 'Live session in progress'
    : 'Live Sync started';

  const subtitle = session.name
    ? `${session.name}${session.chart?.title ? ` · ${session.chart.title}` : ''}`
    : 'Tap to join the band performance';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Live Sync Notification"
      style={{
        position: 'fixed',
        bottom: '1.25rem',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9000,
        background: '#1e1b2e',
        border: '1.5px solid rgba(212,175,55,0.45)',
        borderRadius: '0.75rem',
        padding: '0.9rem 1.1rem',
        display: 'flex',
        alignItems: 'center',
        gap: '0.9rem',
        boxShadow: '0 8px 32px rgba(0,0,0,0.65)',
        maxWidth: 'calc(100vw - 2rem)',
        minWidth: '20rem',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 11,
          height: 11,
          borderRadius: '50%',
          background: session.paused ? '#f59e0b' : '#22c55e',
          flexShrink: 0,
          boxShadow: session.paused
            ? '0 0 0 3px rgba(245,158,11,0.28), 0 0 12px #f59e0b'
            : '0 0 0 3px rgba(34,197,94,0.28), 0 0 12px #22c55e',
        }}
      />

      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: '0.84rem', color: '#f3efe6', fontWeight: 700 }}>
          {headline}
        </p>
        <p style={{ margin: '0.15rem 0 0', fontSize: '0.76rem', color: '#a89f91', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {subtitle}
        </p>
      </div>

      <button
        type="button"
        onClick={handleJoin}
        style={{
          background: '#d4af37',
          color: '#1a1200',
          border: 'none',
          borderRadius: '0.4rem',
          padding: '0.48rem 0.9rem',
          fontSize: '0.8rem',
          fontWeight: 700,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          flexShrink: 0,
        }}
      >
        {label}
      </button>

      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss notification"
        style={{
          background: 'none',
          border: 'none',
          color: '#6b6880',
          cursor: 'pointer',
          padding: '0.3rem',
          lineHeight: 1,
          flexShrink: 0,
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}
