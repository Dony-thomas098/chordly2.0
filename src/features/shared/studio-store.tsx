'use client';

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import type { LibraryFolder, LibrarySong, LibrarySetlist, RecentlyOpenedRecord } from '../library/library-view';
import type { Workspace, Account, SongBookmark, SongFavorite } from './types';
import { isTestWorkspace } from './types';
import { getSavedNavState, isPopStateNavigating, saveNavState, setPopStateNavigating } from './nav-state';
import { buildHierarchicalUrl, resolveHierarchicalBack } from './hierarchical-nav';
import { parseStudioRoute, type StudioRouteState } from './studio-routes';
import {
  clearActiveSession,
  clearDraftHistory,
  getActiveSession,
  purgeUnscopedLegacyDrafts,
} from '../library/chord-editor/draft-history';
import { ChartDisplayProvider, resolveInstrumentDefault } from '../library/chord-editor/chart-display-context';
import {
  DEFAULT_USER_PREFERENCES,
  loadLocalUserPreferences,
  saveLocalUserPreferences,
  type SettingsCategory,
  type UserSettingsPreferences,
} from '../settings/user-preferences';
import { loadDeletedFolderIds } from './deleted-folder-tombstones';
import {
  loadWorkspaceSongs,
  saveWorkspaceSongs,
  loadWorkspaceFolders,
  saveWorkspaceFolders,
  loadWorkspaceSetlists,
  saveWorkspaceSetlists,
  loadWorkspaceRecentlyOpened,
  saveWorkspaceRecentlyOpened,
  getLastWorkspaceId,
  setLastWorkspaceId,
  migrateLegacyStorageIfNeeded,
  inspectLegacyOwnerlessData,
  discardLegacyOwnerlessData,
  hydrateAndMigrateUserCache,
  clearUserCaches,
  loadUserBookmarks,
  saveUserBookmarks,
  loadUserFavorites,
  saveUserFavorites,
  BULK_FOLDER_IDS,
  BULK_CHART_IDS,
} from './workspace-storage';
import {
  canManageArea,
  hasBothAreasAccess,
  hasChordsAccess,
  hasLyricsAccess,
  resolveLandingArea,
  VERIFICATION_PERSONAS,
} from '../band/area-access';

export class RequestError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super('Request failed');
  }
}

function emitNetworkStatus(degraded: boolean) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('chordly:network-status', { detail: { degraded } }));
  } catch {}
}

const AUTH_SYNC_CHANNEL = 'chordly_auth_sync';
const SIGNOUT_EVENT_STORAGE_KEY = 'chordly_signout_event';

export async function performConfirmedSignOut(params: {
  userId?: string | null;
  logoutFn?: () => Promise<unknown>;
  clearCachesFn?: (userId?: string | null) => Promise<void>;
  onConfirmed?: () => void;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const {
    userId,
    logoutFn = () => api('auth/logout', {}),
    clearCachesFn = clearUserCaches,
    onConfirmed,
  } = params;

  try {
    await logoutFn();
  } catch (err) {
    const message =
      err instanceof Error && err.message === 'Offline'
        ? 'You are offline. Sign-out requires a connection to revoke your server session.'
        : 'Sign-out failed because the server could not revoke your session. Please try again.';
    return { ok: false, error: message };
  }

  try {
    localStorage.removeItem('chordly_cached_session');
    localStorage.removeItem('chordly_returning_user');
  } catch {}

  await clearCachesFn(userId);

  if (typeof window !== 'undefined') {
    const payload = { type: 'signed_out', userId: userId ?? null, at: Date.now() };
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel(AUTH_SYNC_CHANNEL);
        ch.postMessage(payload);
        ch.close();
      }
    } catch {}
    try {
      localStorage.setItem(SIGNOUT_EVENT_STORAGE_KEY, JSON.stringify(payload));
      localStorage.removeItem(SIGNOUT_EVENT_STORAGE_KEY);
    } catch {}
  }

  if (onConfirmed) onConfirmed();
  return { ok: true };
}

export async function api<T>(path: string, input?: object, method: 'POST' | 'PATCH' | 'DELETE' = 'POST'): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emitNetworkStatus(true);
    throw new Error('Offline');
  }
  const isGet = method !== 'DELETE' && input === undefined;
  const maxAttempts = isGet ? 2 : 1;
  const timeoutMs = isGet ? 8000 : 15000;

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs) : null;
    try {
      const cleanPath = path.replace(/^\/+/, '');
      const response = await fetch('/api/' + cleanPath, {
        ...(method === 'DELETE'
          ? { method }
          : input === undefined
            ? { cache: 'no-store' as RequestCache }
            : {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(input),
              }),
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (timer) clearTimeout(timer);
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        if (isGet && response.status >= 500 && attempt < maxAttempts - 1) {
          emitNetworkStatus(true);
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
        throw new RequestError(response.status, result?.error?.code);
      }
      emitNetworkStatus(false);
      return (await response.json()).data;
    } catch (err) {
      if (timer) clearTimeout(timer);
      lastError = err;
      if (err instanceof RequestError) {
        throw err;
      }
      emitNetworkStatus(true);
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Network request failed');
}

export const DEMO_ACCOUNT: Account = {
  userId: 'usr-dony-worship',
  email: 'dony@chordly.studio',
  workspaces: [
    {
      id: 'ws-personal',
      name: 'Personal Workspace',
      kind: 'personal',
      owner_id: 'usr-dony-worship',
      member_role: 'owner',
      musical_role: 'instrument',
      chords_access: true,
      lyrics_access: true,
      chords_admin: true,
      lyrics_admin: true,
    },
  ],
};

export async function loadAccount(): Promise<{ account: Account | null; mockAuthEnabled: boolean; networkError?: boolean }> {
  purgeUnscopedLegacyDrafts();
  // Never auto-clear cached session hints — only explicit user sign-out should log the user out.
  const clearStaleSessionHints = () => {};
  try {
    type MeResponse = {
      email: string | null;
      profile: {
        id: string;
        display_name?: string | null;
        music_profile?: Account['musicProfile'];
        preferred_instrument?: 'piano' | 'guitar';
        capo_preferences?: Record<string, number>;
        capo_display_mode?: 'shapes_only' | 'shapes_and_concert';
        default_chart_zoom?: 'compact' | 'standard' | 'large';
        show_recovery_prompt?: boolean;
        keep_screen_awake?: boolean;
        focus_reminder?: boolean;
      } | null;
      guest?: boolean;
      mockAuthEnabled?: boolean;
    };

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      return { account: null, mockAuthEnabled: false, networkError: true };
    }

    const [res, fetchedWorkspaces] = await Promise.all([
      api<MeResponse>('me'),
      api<Workspace[]>('workspaces').catch(() => [] as Workspace[]),
    ]);
    const mockAuthEnabled = Boolean(res?.mockAuthEnabled);
    if (!res || !res.profile || !res.email) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { account: null, mockAuthEnabled, networkError: true };
      }
      clearStaleSessionHints();
      return { account: null, mockAuthEnabled };
    }
    const workspaces: Workspace[] = Array.isArray(fetchedWorkspaces) ? fetchedWorkspaces : [];

    let dismissed = new Set<string>();
    if (typeof window !== 'undefined') {
      try {
        const rawDismissed = localStorage.getItem('chordly_dismissed_workspaces');
        if (rawDismissed) dismissed = new Set(JSON.parse(rawDismissed));
      } catch {}
    }

    let localWorkspaces: Workspace[] = [];
    if (typeof window !== 'undefined' && res.profile.id) {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && k.includes('ws-infant-jesus')) {
            keysToRemove.push(k);
          }
        }
        for (const k of keysToRemove) {
          localStorage.removeItem(k);
        }
        const lastWsKey = `chordly_last_workspace_usr_${res.profile.id}`;
        if (localStorage.getItem(lastWsKey) === 'ws-infant-jesus') {
          localStorage.removeItem(lastWsKey);
        }
        const raw = localStorage.getItem('chordly_user_workspaces_' + res.profile.id);
        if (raw) {
          const parsed = (JSON.parse(raw) as Workspace[]).filter(
            (w) => w.id !== 'ws-infant-jesus'
          );
          localWorkspaces = parsed;
          localStorage.setItem('chordly_user_workspaces_' + res.profile.id, JSON.stringify(parsed));
        }
      } catch {}
    }

    const merged = [...(workspaces || [])];
    const seen = new Set(merged.map((w) => w.id));
    let migratedLocalCache = false;
    const cleanedLocal: Workspace[] = [];
    for (const lw of localWorkspaces) {
      if (lw.id === 'ws-infant-jesus' || isTestWorkspace(lw.name, lw.id) || dismissed.has(lw.id)) {
        migratedLocalCache = true;
        continue;
      }
      if (!res.mockAuthEnabled && lw.kind === 'band' && lw.id.startsWith('ws-band-')) {
        migratedLocalCache = true;
        if (lw.owner_id === res.profile.id || lw.member_role === 'owner') {
          const alreadyExists = merged.some((w) => w.kind === 'band' && w.name.toLowerCase() === lw.name.toLowerCase());
          if (!alreadyExists) {
            try {
              const created = await api<Workspace>('workspaces', {
                name: lw.name,
                musicalRole: lw.musical_role || 'instrument',
                organization: lw.organization,
                description: lw.description,
              }, 'POST');
              if (created?.id && !seen.has(created.id)) {
                merged.push(created);
                seen.add(created.id);
                cleanedLocal.push(created);
              }
            } catch {}
          }
        }
        continue;
      }
      cleanedLocal.push(lw);
      if (!seen.has(lw.id)) {
        merged.push(lw);
        seen.add(lw.id);
      }
    }
    if (migratedLocalCache && typeof window !== 'undefined') {
      try {
        localStorage.setItem('chordly_user_workspaces_' + res.profile.id, JSON.stringify(cleanedLocal));
      } catch {}
    }

    const validWorkspaces = merged.filter(
      (w) =>
        w.id !== 'ws-infant-jesus' &&
        !isTestWorkspace(w.name, w.id) &&
        !dismissed.has(w.id)
    );
    let preferredInstrument: 'piano' | 'guitar' =
      res.profile.preferred_instrument === 'guitar' ? 'guitar' : 'piano';
    if (typeof window !== 'undefined' && !res.profile.preferred_instrument) {
      const savedInst = localStorage.getItem(`chordly_personal_instrument_${res.profile.id}`);
      if (savedInst === 'guitar' || savedInst === 'piano') {
        preferredInstrument = savedInst;
      }
    }
    return {
      account: {
        email: res.email,
        userId: res.profile.id,
        displayName: res.profile.display_name || undefined,
        musicProfile: res.profile.music_profile,
        workspaces: validWorkspaces.length ? validWorkspaces : DEMO_ACCOUNT.workspaces,
        preferredInstrument,
        capoBySong: res.profile.capo_preferences ?? {},
        capoDisplayMode: res.profile.capo_display_mode,
        defaultChartZoom: res.profile.default_chart_zoom,
        showRecoveryPrompt: res.profile.show_recovery_prompt,
        keepScreenAwake: res.profile.keep_screen_awake,
        focusReminder: res.profile.focus_reminder,
      },
      mockAuthEnabled,
    };
  } catch (error) {
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (!isOffline && error instanceof RequestError && (error.status === 401 || error.status === 403 || error.status === 404)) {
      clearStaleSessionHints();
      return { account: null, mockAuthEnabled: false, networkError: false };
    }
    return { account: null, mockAuthEnabled: false, networkError: true };
  }
}

function useStudioState(initialRoute?: Partial<StudioRouteState>) {
  const [account, setAccount] = useState<Account | null>(null);
  const [sessionVerified, setSessionVerified] = useState(false);
  const [mockAuthEnabled, setMockAuthEnabled] = useState(false);
  const [dismissedWorkspaceIds, setDismissedWorkspaceIds] = useState<Set<string>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('chordly_dismissed_workspaces');
        if (raw) return new Set(JSON.parse(raw));
      } catch {}
    }
    return new Set();
  });
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [personalInstrument, setPersonalInstrumentState] = useState<'piano' | 'guitar'>('piano');
  const [capoBySong, setCapoBySongState] = useState<Record<string, number>>({});
  const [userPrefs, setUserPrefs] = useState<UserSettingsPreferences>(() => ({ ...DEFAULT_USER_PREFERENCES }));
  const [prefsSaveStatus, setPrefsSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [prefsSaveError, setPrefsSaveError] = useState('');
  const lastFailedPrefsPatchRef = useRef<Partial<UserSettingsPreferences> | null>(null);

  useEffect(() => {
    if (!account) {
      setUserPrefs({ ...DEFAULT_USER_PREFERENCES });
      setPrefsSaveStatus('idle');
      setPrefsSaveError('');
      return;
    }
    const localPrefs = loadLocalUserPreferences(account.userId);
    const nextInst: 'piano' | 'guitar' =
      account.preferredInstrument === 'guitar' || account.preferredInstrument === 'piano'
        ? account.preferredInstrument
        : localPrefs.preferredInstrument;
    const merged: UserSettingsPreferences = {
      ...localPrefs,
      displayName: account.displayName ?? localPrefs.displayName,
      musicProfile: account.musicProfile ?? localPrefs.musicProfile,
      preferredInstrument: nextInst,
      capoDisplayMode: account.capoDisplayMode ?? localPrefs.capoDisplayMode,
      defaultChartZoom: account.defaultChartZoom ?? localPrefs.defaultChartZoom,
      showRecoveryPrompt: account.showRecoveryPrompt ?? localPrefs.showRecoveryPrompt,
      keepScreenAwake: account.keepScreenAwake ?? localPrefs.keepScreenAwake,
      focusReminder: account.focusReminder ?? localPrefs.focusReminder,
    };
    setPersonalInstrumentState(nextInst);
    setCapoBySongState(account.capoBySong ?? {});
    setUserPrefs(merged);
    saveLocalUserPreferences(account.userId, merged);
  }, [
    account?.userId,
    account?.displayName,
    account?.musicProfile,
    account?.preferredInstrument,
    account?.capoBySong,
    account?.capoDisplayMode,
    account?.defaultChartZoom,
    account?.showRecoveryPrompt,
    account?.keepScreenAwake,
    account?.focusReminder,
  ]);

  const updateUserPrefs = useCallback(async (patch: Partial<UserSettingsPreferences>): Promise<boolean> => {
    const uid = account?.userId;
    let nextPrefs: UserSettingsPreferences = { ...DEFAULT_USER_PREFERENCES };
    setUserPrefs((prev) => {
      nextPrefs = { ...prev, ...patch };
      if (uid) saveLocalUserPreferences(uid, nextPrefs);
      return nextPrefs;
    });
    if (patch.preferredInstrument) {
      setPersonalInstrumentState(patch.preferredInstrument);
    }
    if (patch.displayName !== undefined) {
      setAccount((prev) => (prev ? { ...prev, displayName: patch.displayName } : prev));
    }
    if (!uid) return true;

    const apiPayload: Record<string, unknown> = {};
    if (patch.displayName !== undefined && patch.displayName.trim()) apiPayload.display_name = patch.displayName.trim();
    if (patch.musicProfile) apiPayload.music_profile = patch.musicProfile;
    if (patch.preferredInstrument !== undefined) apiPayload.preferred_instrument = patch.preferredInstrument;
    if (patch.capoDisplayMode !== undefined) apiPayload.capo_display_mode = patch.capoDisplayMode;
    if (patch.defaultChartZoom !== undefined) apiPayload.default_chart_zoom = patch.defaultChartZoom;
    if (patch.showRecoveryPrompt !== undefined) apiPayload.show_recovery_prompt = patch.showRecoveryPrompt;
    if (patch.keepScreenAwake !== undefined) apiPayload.keep_screen_awake = patch.keepScreenAwake;
    if (patch.focusReminder !== undefined) apiPayload.focus_reminder = patch.focusReminder;

    if (Object.keys(apiPayload).length === 0) return true;
    setPrefsSaveStatus('saving');
    setPrefsSaveError('');
    try {
      await api('me', apiPayload, 'PATCH');
      if (patch.musicProfile) {
        setAccount((prev) => prev?.userId === uid ? { ...prev, musicProfile: patch.musicProfile } : prev);
      }
      lastFailedPrefsPatchRef.current = null;
      setPrefsSaveStatus('saved');
      return true;
    } catch {
      lastFailedPrefsPatchRef.current = patch;
      setPrefsSaveStatus('error');
      setPrefsSaveError('Could not save preference to server. Changes are kept locally — tap Retry.');
      return false;
    }
  }, [account?.userId]);

  const retrySavePrefs = useCallback(async () => {
    const failed = lastFailedPrefsPatchRef.current;
    if (!failed) return true;
    return updateUserPrefs(failed);
  }, [updateUserPrefs]);

  const setPersonalInstrument = useCallback((inst: 'piano' | 'guitar') => {
    void updateUserPrefs({ preferredInstrument: inst });
  }, [updateUserPrefs]);

  const getSongCapo = useCallback((songId?: string | null): number => {
    if (!songId) return 0;
    const fromState = capoBySong[songId];
    if (typeof fromState === 'number' && fromState >= 0 && fromState <= 11) {
      return fromState;
    }
    const uid = account?.userId || 'guest';
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(`chordly_capo_${uid}_${songId}`);
        if (raw !== null) {
          const parsed = Number(raw);
          if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 11) return parsed;
        }
      } catch {}
    }
    return 0;
  }, [capoBySong, account?.userId]);

  const setSongCapo = useCallback((songId: string, fret: number) => {
    const safeFret = Math.max(0, Math.min(11, Math.round(fret)));
    setCapoBySongState((prev) => ({ ...prev, [songId]: safeFret }));
    const uid = account?.userId || 'guest';
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(`chordly_capo_${uid}_${songId}`, String(safeFret));
      } catch {}
    }
    if (account?.userId) {
      void api('me', { capo: { songId, fret: safeFret } }, 'PATCH').catch(() => {});
    }
  }, [account?.userId]);

  // Synchronously restore navigation state from URL route/query (or localStorage only when an explicit route/view is present)
  // Opening the root URL ("/") without an explicit view/target always starts on the Home screen.
  const hasExplicitTarget = (() => {
    if (initialRoute?.screen && initialRoute.screen !== 'home') return true;
    if (initialRoute?.folderId || initialRoute?.songId || initialRoute?.setlistId) return true;
    if (typeof window === 'undefined') return false;
    if (window.location.pathname !== '/') return true;
    const params = new URLSearchParams(window.location.search);
    return Boolean(
      params.get('view') ||
      params.get('song') ||
      params.get('edit') ||
      params.get('action') ||
      params.get('setlist') ||
      params.get('present') ||
      params.get('folder')
    );
  })();

  const [currentScreen, setCurrentScreen] = useState<'home' | 'library' | 'setlists' | 'favorites' | 'bookmarks' | 'settings' | 'print' | 'tools'>(() => {
    if (initialRoute?.screen) return initialRoute.screen;
    if (!hasExplicitTarget) return 'home';
    if (typeof window !== 'undefined') {
      const parsedRoute = parseStudioRoute(window.location.pathname, window.location.search);
      if (window.location.pathname !== '/' && parsedRoute.screen !== 'home') return parsedRoute.screen;
      const params = new URLSearchParams(window.location.search);
      const view = params.get('view');
      if (view === 'tools') return 'tools';
      if (view === 'print') return 'print';
      if (view === 'settings') return 'settings';
      if (view === 'favorites') return 'favorites';
      if (view === 'bookmarks') return 'bookmarks';
      if (view === 'setlists') return 'setlists';
      if (view === 'library') return 'library';
      if (view === 'home') return 'home';
      const saved = getSavedNavState();
      if (saved?.screen === 'tools') return 'tools';
      if (saved?.screen === 'favorites') return 'favorites';
      if (saved?.screen === 'bookmarks') return 'bookmarks';
      if (saved?.screen === 'setlists') return 'setlists';
      if (saved?.screen === 'library') return 'library';
      if (saved?.screen === 'home') return 'home';
    }
    return 'home';
  });

  const [currentToolId, setCurrentToolId] = useState<string | null>(() => {
    if (initialRoute?.screen === 'tools' && initialRoute.toolId) return initialRoute.toolId;
    if (typeof window !== 'undefined') {
      const parsedRoute = parseStudioRoute(window.location.pathname, window.location.search);
      if (parsedRoute.screen === 'tools') return parsedRoute.toolId ?? null;
    }
    return null;
  });

  const [currentToolOpId, setCurrentToolOpId] = useState<string | null>(() => {
    if (initialRoute?.screen === 'tools' && initialRoute.toolOp) return initialRoute.toolOp;
    if (typeof window !== 'undefined') {
      const parsedRoute = parseStudioRoute(window.location.pathname, window.location.search);
      if (parsedRoute.screen === 'tools') return parsedRoute.toolOp ?? null;
    }
    return null;
  });

  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory | null>(() => {
    if (initialRoute?.settingsCategory) return initialRoute.settingsCategory;
    if (typeof window !== 'undefined') {
      const parsedRoute = parseStudioRoute(window.location.pathname, window.location.search);
      return parsedRoute.settingsCategory ?? null;
    }
    return null;
  });

  const [printInitialSongIds, setPrintInitialSongIds] = useState<string[] | null>(() => {
    if (initialRoute?.screen === 'print' && initialRoute.songId) return [initialRoute.songId];
    return null;
  });
  const [printInitialSetlistId, setPrintInitialSetlistId] = useState<string | null>(() => {
    if (initialRoute?.screen === 'print' && initialRoute.setlistId) return initialRoute.setlistId;
    return null;
  });
  const [printStudioType, setPrintStudioType] = useState<'chords' | 'lyrics' | null>(null);

  const [initialSetlistId, setInitialSetlistId] = useState<string | null>(() => {
    if (initialRoute?.setlistId) return initialRoute.setlistId;
    if (!hasExplicitTarget) return null;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const stl = params.get('setlist');
      if (stl) return stl;
      const saved = getSavedNavState();
      return saved?.setlistId || null;
    }
    return null;
  });

  const [initialPresentId, setInitialPresentId] = useState<string | null>(() => {
    if (!hasExplicitTarget) return null;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const prs = params.get('present');
      if (prs) return prs;
      const saved = getSavedNavState();
      return saved?.setlistPresentId || null;
    }
    return null;
  });

  // Selected workspace and musical mode
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace>(DEMO_ACCOUNT.workspaces[0]);
  const [libraryMode, setLibraryMode] = useState<'chords' | 'lyrics'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const mode = params.get('mode');
      if (mode === 'lyrics' || mode === 'chords') return mode;
      const saved = getSavedNavState();
      if (saved?.mode) return saved.mode;
    }
    return 'chords';
  });

  const [initialFolderId, setInitialFolderId] = useState<string | null>(() => {
    if (initialRoute?.folderId !== undefined) return initialRoute.folderId;
    if (!hasExplicitTarget) return null;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const view = params.get('view');
      const folder = params.get('folder');
      if (view === 'home') return null;
      const saved = getSavedNavState();
      if (saved?.screen === 'home' || saved?.mobileScreen === 'gallery') return null;
      if (folder) return folder;
      return saved?.folderId || null;
    }
    return null;
  });

  const [initialAction, setInitialAction] = useState<'newSong' | 'newFolder' | 'editSong' | null>(() => {
    if (!hasExplicitTarget) return null;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const a = params.get('action');
      if (a === 'newSong' || a === 'newFolder') return a;
      const edit = params.get('edit');
      if (edit) return edit === 'new' ? 'newSong' : 'editSong';
      const saved = getSavedNavState();
      if (saved?.viewingSongTitle && !saved?.editingSongTitle && saved?.editingSongId !== 'new') return null;
      if (saved?.editingSongTitle) return 'editSong';
      if (saved?.editingSongId === 'new') return 'newSong';
      if (saved?.action) return saved.action;
    }
    return null;
  });

  const [initialSongTitle, setInitialSongTitle] = useState<string | null>(() => {
    if (initialRoute?.songId) return initialRoute.songId;
    if (!hasExplicitTarget) return null;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const song = params.get('song');
      if (song) return song;
      const edit = params.get('edit');
      if (edit && edit !== 'new') return edit;
      const saved = getSavedNavState();
      return saved?.editingSongTitle || saved?.viewingSongTitle || saved?.songTitle || null;
    }
    return null;
  });

  const [openedFromRecent, setOpenedFromRecent] = useState<boolean>(() => {
    if (!hasExplicitTarget) return false;
    if (typeof window !== 'undefined') {
      const saved = getSavedNavState();
      return !!saved?.openedFromRecent;
    }
    return false;
  });

  const [openedFromSetlist, setOpenedFromSetlist] = useState<boolean>(() => {
    if (!hasExplicitTarget) return false;
    if (typeof window !== 'undefined') {
      const saved = getSavedNavState();
      return !!saved?.openedFromSetlist;
    }
    return false;
  });

  const [returnSetlistId, setReturnSetlistId] = useState<string | null>(() => {
    if (!hasExplicitTarget) return null;
    if (typeof window !== 'undefined') {
      const saved = getSavedNavState();
      return saved?.setlistId || null;
    }
    return null;
  });

  const [openedFromHomeCreate, setOpenedFromHomeCreate] = useState<'newSong' | 'newFolder' | null>(() => {
    if (!hasExplicitTarget) return null;
    if (typeof window !== 'undefined') {
      const saved = getSavedNavState();
      return (saved?.openedFromHomeCreate as 'newSong' | 'newFolder' | null) || null;
    }
    return null;
  });

  const [openedFromBookmarks, setOpenedFromBookmarks] = useState(false);
  const [initialSectionId, setInitialSectionId] = useState<string | null>(null);
  const [bookmarks, setBookmarks] = useState<SongBookmark[]>([]);
  const [bookmarksLoading, setBookmarksLoading] = useState(false);
  const [bookmarksSearchQuery, setBookmarksSearchQuery] = useState('');
  const [bookmarksScrollTop, setBookmarksScrollTop] = useState(0);
  const [favorites, setFavorites] = useState<SongFavorite[]>([]);
  const [favoritesLoading, setFavoritesLoading] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  // Band Workspace Isolation Modal States
  const [isCreateJoinOpen, setIsCreateJoinOpen] = useState(false);
  const [createJoinTab, setCreateJoinTab] = useState<'create' | 'join'>('create');
  const [inviteCodeParam, setInviteCodeParam] = useState<string | null>(null);
  const [isManageBandOpen, setIsManageBandOpen] = useState(false);
  const [managingWorkspace, setManagingWorkspace] = useState<Workspace | null>(null);

  // â”€â”€ Live Sync state â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const [showLiveManager, setShowLiveManager] = useState(false);
  /** Active session passed to the full-screen viewer */
  const [liveViewerSession, setLiveViewerSession] = useState<any | null>(null);
  /** Whether the full-screen viewer is showing (hides all other screens) */
  const [liveViewerOpen, setLiveViewerOpen] = useState(false);
  const [liveInitialSetlist, setLiveInitialSetlist] = useState<LibrarySetlist | null>(null);
  const [liveInitialSongIds, setLiveInitialSongIds] = useState<string[] | null>(null);
  const [showJoinLiveModal, setShowJoinLiveModal] = useState(false);
  const [pendingLiveCode, setPendingLiveCode] = useState<string | null>(null);
  const [rejoinGuestSession, setRejoinGuestSession] = useState<any | null>(null);
  const [liveNotice, setLiveNotice] = useState('');

  // Scoped persistent state for Songs, Folders, Setlists, and Recently Opened (isolated per workspace)
  const [songs, setSongs] = useState<LibrarySong[]>(() => {
    return loadWorkspaceSongs(null, DEMO_ACCOUNT.workspaces[0]);
  });

  const [folders, setFolders] = useState<LibraryFolder[]>(() => {
    return loadWorkspaceFolders(null, DEMO_ACCOUNT.workspaces[0]);
  });

  const [setlists, setSetlists] = useState<LibrarySetlist[]>(() => {
    return loadWorkspaceSetlists(null, DEMO_ACCOUNT.workspaces[0]);
  });

  const [recentlyOpenedChords, setRecentlyOpenedChords] = useState<RecentlyOpenedRecord[]>(() => {
    return loadWorkspaceRecentlyOpened(null, DEMO_ACCOUNT.workspaces[0], 'chords');
  });

  const [recentlyOpenedLyrics, setRecentlyOpenedLyrics] = useState<RecentlyOpenedRecord[]>(() => {
    return loadWorkspaceRecentlyOpened(null, DEMO_ACCOUNT.workspaces[0], 'lyrics');
  });

  function handleUpdateSongs(updater: LibrarySong[] | ((prev: LibrarySong[]) => LibrarySong[])) {
    setSongs((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      saveWorkspaceSongs(account, activeWorkspace.id, next, libraryMode);
      return next;
    });
  }

  function handleUpdateFolders(updater: LibraryFolder[] | ((prev: LibraryFolder[]) => LibraryFolder[])) {
    setFolders((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      saveWorkspaceFolders(account, activeWorkspace.id, next, libraryMode);
      return next;
    });
  }

  const syncSetlistsFromServer = useCallback((
    acc: Account | null,
    ws: Workspace,
    area: 'chords' | 'lyrics',
    shouldApply: () => boolean = () => true,
  ) => {
    const endpoint = area === 'lyrics'
      ? `workspaces/${ws.id}/lyric-setlists`
      : `workspaces/${ws.id}/setlists`;
    api<Array<{ id: string; name: string; revision?: number; songs?: string[] }>>(endpoint)
      .then((serverRows) => {
        if (!shouldApply() || !Array.isArray(serverRows)) return;
        const normalized: LibrarySetlist[] = serverRows.map((row) => {
          const songIds = Array.isArray(row.songs) ? row.songs : [];
          return {
            id: row.id,
            name: row.name,
            songs: songIds,
            songsCount: songIds.length,
            mode: area,
            revision: row.revision ?? 1,
            workspaceId: ws.id,
            updatedAt: 'Synced',
            updatedTimestamp: Date.now(),
          };
        });
        setSetlists((prev) => {
          const isUuid = (val: string) =>
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
          const serverById = new Map(normalized.map((s) => [s.id, s]));
          const prevById = new Map(prev.map((p) => [p.id, p]));
          const merged: LibrarySetlist[] = [];
          for (const srv of normalized) {
            const loc = prevById.get(srv.id);
            if (loc && (loc.revision || 0) > (srv.revision || 0)) {
              merged.push(loc);
            } else {
              merged.push({
                ...srv,
                description: loc?.description,
                isFavorite: loc?.isFavorite,
                songOverrides: loc?.songOverrides,
              });
            }
          }
          for (const loc of prev) {
            if (serverById.has(loc.id)) continue;
            if (loc.mode && loc.mode !== area) continue;
            // In band workspaces, server is authoritative for synced UUID setlists (so deletions propagate);
            // keep only unsynced in-flight temp setlists (`stl-*`) or non-UUID local items.
            const isInFlightTemp = !isUuid(loc.id);
            if (ws.kind !== 'band' || isInFlightTemp) {
              merged.push(loc);
            }
          }
          const isDifferent =
            merged.length !== prev.length ||
            merged.some((m, i) => {
              const p = prev[i];
              return (
                !p ||
                p.id !== m.id ||
                p.name !== m.name ||
                (p.revision || 1) !== (m.revision || 1) ||
                JSON.stringify(p.songs || []) !== JSON.stringify(m.songs || [])
              );
            });
          if (!isDifferent) return prev;
          saveWorkspaceSetlists(acc, ws.id, merged, area);
          return merged;
        });
      })
      .catch(() => {});
  }, []);

  function handleUpdateSetlists(updater: LibrarySetlist[] | ((prev: LibrarySetlist[]) => LibrarySetlist[])) {
    setSetlists((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      saveWorkspaceSetlists(account, activeWorkspace.id, next, libraryMode);
      return next;
    });
  }

  // Keep band setlists synchronized across all devices in the band workspace
  useEffect(() => {
    if (!account?.userId || !sessionVerified || !activeWorkspace?.id || activeWorkspace.kind !== 'band') {
      return;
    }
    let active = true;
    const targetAccount = account;
    const targetWorkspace = activeWorkspace;
    const targetMode = libraryMode;

    const syncLibraryFromServer = () => {
      if (!active) return;
      if (targetMode === 'lyrics') {
        void api<{ folders?: LibraryFolder[]; charts?: LibrarySong[]; sheets?: LibrarySong[] }>(
          `workspaces/${targetWorkspace.id}/lyrics`
        )
          .then((res) => {
            if (!active || !res) return;
            const serverSongs = (Array.isArray(res.charts) ? res.charts : Array.isArray(res.sheets) ? res.sheets : []).map(
              (s) => ({ ...s, mode: 'lyrics' as const })
            );
            setSongs((prev) => {
              const sMap = new Map(serverSongs.map((s) => [s.id, s]));
              const localOnly = prev.filter((p) => !sMap.has(p.id) && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(p.id));
              const merged = [...serverSongs, ...localOnly];
              const changed =
                merged.length !== prev.length ||
                merged.some((m, i) => {
                  const p = prev[i];
                  return !p || p.id !== m.id || (p.revision || 1) !== (m.revision || 1) || p.title !== m.title || p.lyrics !== m.lyrics;
                });
              if (!changed) return prev;
              saveWorkspaceSongs(targetAccount, targetWorkspace.id, merged, 'lyrics');
              return merged;
            });
          })
          .catch(() => {});
      } else {
        void api<LibrarySong[]>(`workspaces/${targetWorkspace.id}/charts`)
          .then((serverCharts) => {
            if (!active || !Array.isArray(serverCharts)) return;
            setSongs((prev) => {
              const sMap = new Map(serverCharts.map((s) => [s.id, s]));
              const localOnly = prev.filter((p) => !sMap.has(p.id) && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(p.id));
              const merged = [...serverCharts, ...localOnly];
              const changed =
                merged.length !== prev.length ||
                merged.some((m, i) => {
                  const p = prev[i];
                  return (
                    !p ||
                    p.id !== m.id ||
                    (p.revision || 1) !== (m.revision || 1) ||
                    p.title !== m.title ||
                    p.key !== m.key ||
                    p.bpm !== m.bpm ||
                    p.folder_id !== m.folder_id ||
                    JSON.stringify(p.content || null) !== JSON.stringify(m.content || null)
                  );
                });
              if (!changed) return prev;
              saveWorkspaceSongs(targetAccount, targetWorkspace.id, merged, 'chords');
              return merged;
            });
          })
          .catch(() => {});
      }
    };

    const triggerSync = () => {
      if (!active) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      syncSetlistsFromServer(targetAccount, targetWorkspace, targetMode, () => active);
      syncLibraryFromServer();
    };

    const interval = window.setInterval(triggerSync, 6000);
    window.addEventListener('focus', triggerSync);
    window.addEventListener('online', triggerSync);
    document.addEventListener('visibilitychange', triggerSync);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', triggerSync);
      window.removeEventListener('online', triggerSync);
      document.removeEventListener('visibilitychange', triggerSync);
    };
  }, [account, sessionVerified, activeWorkspace, libraryMode, syncSetlistsFromServer]);

  const handleDeleteSong = useCallback((songIdOrTitle: string) => {
    const target = songIdOrTitle.toLowerCase().trim();
    if (activeWorkspace?.id) {
      void api(`workspaces/${activeWorkspace.id}/charts/${songIdOrTitle}`, undefined, 'DELETE').catch(() => {});
    }
    setSongs((prev) => {
      const next = prev.filter((s) => s.id !== songIdOrTitle && s.title.toLowerCase().trim() !== target);
      saveWorkspaceSongs(account, activeWorkspace.id, next, libraryMode);
      return next;
    });
    setRecentlyOpenedChords((prev) => {
      const next = prev.filter((r) => r.songId !== songIdOrTitle && r.title.toLowerCase().trim() !== target);
      saveWorkspaceRecentlyOpened(account, activeWorkspace.id, 'chords', next);
      return next;
    });
    setRecentlyOpenedLyrics((prev) => {
      const next = prev.filter((r) => r.songId !== songIdOrTitle && r.title.toLowerCase().trim() !== target);
      saveWorkspaceRecentlyOpened(account, activeWorkspace.id, 'lyrics', next);
      return next;
    });
    setSetlists((prev) => {
      const next = prev.map((stl) => ({
        ...stl,
        songs: (stl.songs || []).filter((id) => id !== songIdOrTitle),
        songsCount: (stl.songs || []).filter((id) => id !== songIdOrTitle).length,
      }));
      saveWorkspaceSetlists(account, activeWorkspace.id, next, libraryMode);
      return next;
    });
    if (typeof window !== 'undefined') {
      try {
        const draftScope = {
          accountId: account?.userId,
          workspaceId: activeWorkspace.id,
          area: libraryMode,
        };
        const activeSession = getActiveSession(draftScope);
        if (activeSession?.songId === songIdOrTitle) {
          clearActiveSession(draftScope);
        }
        clearDraftHistory(songIdOrTitle, draftScope);
        purgeUnscopedLegacyDrafts();
      } catch {}
    }
  }, [account, activeWorkspace.id, libraryMode]);

  function handleCreateSetlist(name: string) {
    const tempId = 'stl-' + Date.now();
    const area = libraryMode;
    const newSetlist: LibrarySetlist = {
      id: tempId,
      name,
      songsCount: 0,
      songs: [],
      mode: area,
      workspaceId: activeWorkspace.id,
      revision: 1,
      updatedAt: 'Just now',
      updatedTimestamp: Date.now(),
    };
    setSetlists((prev) => {
      const next = [newSetlist, ...prev];
      saveWorkspaceSetlists(account, activeWorkspace.id, next, area);
      return next;
    });
    const endpoint = area === 'lyrics'
      ? `workspaces/${activeWorkspace.id}/lyric-setlists`
      : `workspaces/${activeWorkspace.id}/setlists`;
    const isBand = activeWorkspace.kind === 'band';
    api<{ id?: string; revision?: number }>(endpoint, { name, songs: [] }, 'POST')
      .then((created) => {
        if (!created?.id) {
          throw new Error('Missing server setlist ID');
        }
        setSetlists((prev) => {
          const next = prev.map((stl) =>
            stl.id === tempId
              ? { ...stl, id: created.id!, revision: created.revision ?? stl.revision ?? 1 }
              : stl
          );
          saveWorkspaceSetlists(account, activeWorkspace.id, next, area);
          return next;
        });
      })
      .catch((err) => {
        console.error('Failed to create setlist on backend:', err);
        if (isBand) {
          setSetlists((prev) => {
            const next = prev.filter((stl) => stl.id !== tempId);
            saveWorkspaceSetlists(account, activeWorkspace.id, next, area);
            return next;
          });
        }
      });
  }

  const handleSaveQuickSetAsSetlist = useCallback((name: string, songIds: string[], serverId?: string) => {
    const trimmed = name.trim() || `Live Set (${songIds.length} Songs)`;
    const newSetlist: LibrarySetlist = {
      id: serverId || 'stl-' + Date.now(),
      name: trimmed,
      songsCount: songIds.length,
      songs: [...songIds],
      updatedAt: 'Just now',
      updatedTimestamp: Date.now(),
      mode: libraryMode,
    };
    setSetlists((prev) => {
      const next = [newSetlist, ...prev.filter((s) => s.id !== newSetlist.id)];
      saveWorkspaceSetlists(account, activeWorkspace.id, next, libraryMode);
      return next;
    });
  }, [account, activeWorkspace.id, libraryMode]);

  const handleTrackRecentlyOpened = useCallback((songOrTitle: LibrarySong | string, trackMode?: 'chords' | 'lyrics') => {
    let songId: string;
    let title: string;
    let key: string | undefined;
    let bpm: string | undefined;
    let songMode: 'chords' | 'lyrics';

    if (typeof songOrTitle === 'string') {
      title = songOrTitle;
      const match = songs.find(
        (s) => s.title.toLowerCase().trim() === title.toLowerCase().trim()
      );
      songId = match ? match.id : 'song-' + title.toLowerCase().replace(/\s+/g, '-');
      key = match?.key || match?.content?.key || '';
      bpm = match?.bpm || match?.content?.bpm || '';
      songMode = trackMode || (match?.mode === 'lyrics' ? 'lyrics' : match?.mode === 'chords' ? 'chords' : libraryMode);
    } else {
      songId = songOrTitle.id;
      title = songOrTitle.title;
      key = songOrTitle.key || songOrTitle.content?.key || '';
      bpm = songOrTitle.bpm || songOrTitle.content?.bpm || '';
      songMode = trackMode || (songOrTitle.mode === 'lyrics' ? 'lyrics' : songOrTitle.mode === 'chords' ? 'chords' : libraryMode);
    }

    const record: RecentlyOpenedRecord = {
      songId,
      title,
      key: songMode === 'lyrics' ? '' : (key || ''),
      bpm: songMode === 'lyrics' ? '' : (bpm || ''),
      openedAt: Date.now(),
      mode: songMode,
    };

    setInitialSongTitle(title);
    setInitialAction(null);

    if (songMode === 'lyrics') {
      setRecentlyOpenedLyrics((prev) => {
        if (prev.length > 0 && (prev[0].songId === songId || prev[0].title.toLowerCase().trim() === title.toLowerCase().trim())) {
          return prev;
        }
        const filtered = prev.filter(
          (item) => item.songId !== songId && item.title.toLowerCase().trim() !== title.toLowerCase().trim()
        );
        const nextList = [record, ...filtered].slice(0, 15);
        saveWorkspaceRecentlyOpened(account, activeWorkspace.id, 'lyrics', nextList);
        return nextList;
      });
    } else {
      setRecentlyOpenedChords((prev) => {
        if (prev.length > 0 && (prev[0].songId === songId || prev[0].title.toLowerCase().trim() === title.toLowerCase().trim())) {
          return prev;
        }
        const filtered = prev.filter(
          (item) => item.songId !== songId && item.title.toLowerCase().trim() !== title.toLowerCase().trim()
        );
        const nextList = [record, ...filtered].slice(0, 15);
        saveWorkspaceRecentlyOpened(account, activeWorkspace.id, 'chords', nextList);
        return nextList;
      });
    }
  }, [songs, libraryMode, account, activeWorkspace.id]);

  // Initialize session and parse URL params / saved nav state
  useEffect(() => {
    let active = true;

    // Check saved nav state and URL parameters
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get('view');
    const folderParam = params.get('folder');
    const modeParam = params.get('mode');
    const songParam = params.get('song');
    const editParam = params.get('edit');
    const actionParam = params.get('action');
    const setlistParam = params.get('setlist');
    const presentParam = params.get('present');
    const inviteParam = params.get('invite');
    const liveCodeParam = params.get('liveCode');

    if (liveCodeParam) {
      const cleanedCode = liveCodeParam.trim().toUpperCase();
      if (cleanedCode) {
        setPendingLiveCode(cleanedCode);
        try { sessionStorage.setItem('chordly_pending_live_code', cleanedCode); } catch {}
      }
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('liveCode');
      window.history.replaceState({}, '', cleanUrl.toString());
    } else if (typeof window !== 'undefined') {
      try {
        const storedCode = sessionStorage.getItem('chordly_pending_live_code');
        if (storedCode) setPendingLiveCode(storedCode);
      } catch {}
    }

    if (inviteParam) {
      setInviteCodeParam(inviteParam);
      setCreateJoinTab('join');
      setIsCreateJoinOpen(true);
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('invite');
      window.history.replaceState({}, '', cleanUrl.toString());
    }

    const savedNav = getSavedNavState();
    const parsedPathRoute = parseStudioRoute(window.location.pathname, window.location.search);

    const effectiveView =
      viewParam ||
      (parsedPathRoute.screen !== 'home' ? parsedPathRoute.screen : initialRoute?.screen) ||
      (hasExplicitTarget ? savedNav?.screen : 'home');
    if (effectiveView === 'print') {
      setCurrentScreen('print');
      if (songParam) setPrintInitialSongIds([songParam]);
      if (setlistParam) setPrintInitialSetlistId(setlistParam);
    } else if (effectiveView === 'settings') {
      setCurrentScreen('settings');
      setSettingsCategory(parsedPathRoute.settingsCategory ?? initialRoute?.settingsCategory ?? null);
    } else if (effectiveView === 'setlists') {
      setCurrentScreen('setlists');
      setInitialSetlistId(setlistParam || savedNav?.setlistId || null);
      setInitialPresentId(presentParam || savedNav?.setlistPresentId || null);
    } else if (effectiveView === 'tools') {
      setCurrentScreen('tools');
      setCurrentToolId(parsedPathRoute.toolId ?? initialRoute?.toolId ?? null);
      setCurrentToolOpId(parsedPathRoute.toolOp ?? initialRoute?.toolOp ?? null);
    } else if (effectiveView === 'library') {
      setCurrentScreen('library');
      if (savedNav?.mobileScreen === 'gallery' || (!folderParam && !savedNav?.folderId)) {
        setInitialFolderId(null);
      } else {
        const effectiveFolder = folderParam || savedNav?.folderId;
        if (effectiveFolder) setInitialFolderId(effectiveFolder);
      }
    } else {
      setCurrentScreen('home');
      setInitialFolderId(null);
    }

    const effectiveMode = modeParam || savedNav?.mode;
    if (effectiveMode === 'lyrics' || effectiveMode === 'chords') {
      setLibraryMode(effectiveMode);
    }

    if (songParam) {
      setInitialSongTitle(songParam);
      setInitialAction(null);
    } else if (editParam) {
      setInitialSongTitle(editParam === 'new' ? null : editParam);
      setInitialAction(editParam === 'new' ? 'newSong' : 'editSong');
    } else if (actionParam === 'newSong' || actionParam === 'newFolder') {
      setInitialAction(actionParam);
    } else if (hasExplicitTarget && savedNav?.editingSongTitle) {
      setInitialSongTitle(savedNav.editingSongTitle);
      setInitialAction('editSong');
    } else if (hasExplicitTarget && savedNav?.editingSongId === 'new') {
      setInitialAction('newSong');
    } else if (hasExplicitTarget && savedNav?.viewingSongTitle) {
      setInitialSongTitle(savedNav.viewingSongTitle);
      setInitialAction(null);
    }

    if (hasExplicitTarget && savedNav?.openedFromRecent) {
      setOpenedFromRecent(true);
    }

    if (hasExplicitTarget && (savedNav?.openedFromHomeCreate === 'newSong' || savedNav?.openedFromHomeCreate === 'newFolder')) {
      setOpenedFromHomeCreate(savedNav.openedFromHomeCreate);
    }

    // Instant-boot from cached session so folders, file counts, and setlists appear immediately on refresh
    try {
      const cachedRaw = localStorage.getItem('chordly_cached_session');
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as { account?: Account; workspaceId?: string };
        if (cached?.account?.userId && Array.isArray(cached.account.workspaces) && cached.account.workspaces.length > 0) {
          const cachedWs =
            cached.account.workspaces.find((w) => w.id === cached.workspaceId) ||
            cached.account.workspaces.find((w) => w.kind === 'personal') ||
            cached.account.workspaces[0];
          const cachedLanding = resolveLandingArea(cachedWs, effectiveMode);
          setAccount(cached.account);
          setActiveWorkspace(cachedWs);
          setLibraryMode(cachedLanding.area);
          setSongs(loadWorkspaceSongs(cached.account, cachedWs, cachedLanding.area));
          setFolders(loadWorkspaceFolders(cached.account, cachedWs, cachedLanding.area));
          setSetlists(loadWorkspaceSetlists(cached.account, cachedWs, cachedLanding.area));
          setRecentlyOpenedChords(loadWorkspaceRecentlyOpened(cached.account, cachedWs, 'chords'));
          setRecentlyOpenedLyrics(loadWorkspaceRecentlyOpened(cached.account, cachedWs, 'lyrics'));
          setLoading(false);

          // Hydrate IndexedDB cache immediately so offline refreshes load all cached charts & setlists
          if (cached.account.userId) {
            const cachedAcc = cached.account;
            void hydrateAndMigrateUserCache(cachedAcc.userId).then(() => {
              if (!active) return;
              const hydratedSongs = loadWorkspaceSongs(cachedAcc, cachedWs, cachedLanding.area);
              const hydratedSetlists = loadWorkspaceSetlists(cachedAcc, cachedWs, cachedLanding.area);
              if (hydratedSongs.length > 0) {
                setSongs((prev) => (prev.length >= hydratedSongs.length ? prev : hydratedSongs));
              }
              if (hydratedSetlists.length > 0) {
                setSetlists((prev) => (prev.length >= hydratedSetlists.length ? prev : hydratedSetlists));
              }
              setRecentlyOpenedChords((prev) =>
                prev.length > 0 ? prev : loadWorkspaceRecentlyOpened(cachedAcc, cachedWs, 'chords')
              );
              setRecentlyOpenedLyrics((prev) =>
                prev.length > 0 ? prev : loadWorkspaceRecentlyOpened(cachedAcc, cachedWs, 'lyrics')
              );
            });
          }

          // Prefetch server setlists/folders/charts in parallel with loadAccount()
          syncSetlistsFromServer(cached.account, cachedWs, cachedLanding.area, () => active);
          if (cachedLanding.area === 'lyrics') {
            void api<{ folders?: LibraryFolder[]; charts?: LibrarySong[] }>(`workspaces/${cachedWs.id}/lyrics`)
              .then((res) => {
                if (!active || !res) return;
                const serverFolders: LibraryFolder[] = (Array.isArray(res.folders) ? res.folders : []).map((f) => ({ ...f, mode: f.mode || 'lyrics' }));
                const serverSongs: LibrarySong[] = (Array.isArray(res.charts) ? res.charts : (Array.isArray((res as any).sheets) ? (res as any).sheets : [])).map((s: LibrarySong) => ({ ...s, mode: 'lyrics' as const }));
                const deletedFolderIds = loadDeletedFolderIds(cached.account!, cachedWs.id, 'lyrics');
                const cleanFolders = serverFolders.filter((f) => !deletedFolderIds.has(f.id));
                setFolders((prev) => {
                  const sMap = new Map(cleanFolders.map((f) => [f.id, f]));
                  const merged = [...cleanFolders, ...prev.filter((p) => !sMap.has(p.id))];
                  saveWorkspaceFolders(cached.account!, cachedWs.id, merged, 'lyrics');
                  return merged;
                });
                setSongs((prev) => {
                  const sMap = new Map(serverSongs.map((s) => [s.id, s]));
                  const merged = [...serverSongs, ...prev.filter((p) => !sMap.has(p.id))];
                  saveWorkspaceSongs(cached.account!, cachedWs.id, merged, 'lyrics');
                  return merged;
                });
              })
              .catch(() => {});
          } else {
            void api<LibraryFolder[]>(`workspaces/${cachedWs.id}/folders`)
              .then((serverFolders) => {
                if (!active || !Array.isArray(serverFolders)) return;
                const deletedFolderIds = loadDeletedFolderIds(cached.account!, cachedWs.id, 'chords');
                const clean = serverFolders.filter((f) => !deletedFolderIds.has(f.id));
                setFolders((prev) => {
                  const prevMap = new Map(prev.map((p) => [p.id, p]));
                  const sMap = new Map(clean.map((f) => [f.id, f]));
                  const merged = clean.map((f) => {
                    const local = prevMap.get(f.id);
                    const themeId = local?.themeId && local.themeId !== 'worship' && (!f.themeId || f.themeId === 'worship')
                      ? local.themeId
                      : f.themeId;
                    const manualOrder = typeof f.manualOrder === 'number' && f.manualOrder > 0
                      ? f.manualOrder
                      : typeof local?.manualOrder === 'number' && local.manualOrder > 0
                        ? local.manualOrder
                        : undefined;
                    return {
                      ...f,
                      ...(themeId ? { themeId } : {}),
                      ...(manualOrder !== undefined ? { manualOrder } : {}),
                    };
                  });
                  for (const p of prev) {
                    if (!sMap.has(p.id)) merged.push(p);
                  }
                  saveWorkspaceFolders(cached.account!, cachedWs.id, merged, 'chords');
                  return merged;
                });
              })
              .catch(() => {});
            void api<LibrarySong[]>(`workspaces/${cachedWs.id}/charts`)
              .then((serverCharts) => {
                if (!active || !Array.isArray(serverCharts)) return;
                setSongs((prev) => {
                  const sMap = new Map(serverCharts.map((s) => [s.id, s]));
                  const merged = [...serverCharts, ...prev.filter((p) => !sMap.has(p.id))];
                  saveWorkspaceSongs(cached.account!, cachedWs.id, merged, 'chords');
                  return merged;
                });
              })
              .catch(() => {});
          }
        }
      }
    } catch {}

    loadAccount()
      .then(({ account: result, mockAuthEnabled: allowMock, networkError }) => {
        if (!active) return;
        setMockAuthEnabled(allowMock);
        let currentAcc = result;
        if (!currentAcc && allowMock) {
          currentAcc = DEMO_ACCOUNT;
          void api('auth/login', { email: 'dony@chordly.studio', password: 'Password12345!' }).catch(() => {});
        }
        if (allowMock && typeof window !== 'undefined') {
          const asParam = new URLSearchParams(window.location.search).get('as') as 'owner' | 'chords_admin' | 'lyrics_admin' | 'dual_member' | null;
          if (asParam && VERIFICATION_PERSONAS[asParam]) {
            currentAcc = VERIFICATION_PERSONAS[asParam];
            void api('auth/login', { email: currentAcc.email, password: 'Password12345!' }).catch(() => {});
          }
        }
        if (!currentAcc) {
          // Never auto-logout a user with a cached session — only explicit Sign Out clears it.
          try {
            const cachedRaw = localStorage.getItem('chordly_cached_session');
            const cached = cachedRaw ? (JSON.parse(cachedRaw) as { account?: Account }) : null;
            if (cached?.account?.userId) {
              setSessionVerified(false);
              return;
            }
          } catch {}
          setSessionVerified(false);
          setAccount(null);
          return;
        }
        const filteredWorkspaces = (currentAcc.workspaces || []).filter((w) => !isTestWorkspace(w.name, w.id));
        currentAcc = {
          ...currentAcc,
          workspaces: filteredWorkspaces.length ? filteredWorkspaces : DEMO_ACCOUNT.workspaces,
        };
        setSessionVerified(true);
        setAccount(currentAcc);
        if (currentAcc.userId) {
          try {
            localStorage.setItem('chordly_returning_user', '1');
          } catch {}
          void hydrateAndMigrateUserCache(currentAcc.userId);
        }

        const personalWs = currentAcc.workspaces.find((w) => w.kind === 'personal') || currentAcc.workspaces[0];
        const migrationRes = migrateLegacyStorageIfNeeded(result, personalWs.id);
        if (migrationRes.skippedAmbiguousCount > 0) {
          const summary = inspectLegacyOwnerlessData();
          if (summary.hasAmbiguousData) {
            setPendingLegacyImport({
              songsCount: summary.songsCount,
              foldersCount: summary.foldersCount,
              setlistsCount: summary.setlistsCount,
            });
          }
        }

        const savedWsId = getLastWorkspaceId(result);
        let pendingApprovedWs: Workspace | undefined;
        try {
          const pendingRaw = localStorage.getItem('chordly_pending_join_request');
          if (pendingRaw) {
            const parsed = JSON.parse(pendingRaw) as { workspaceId?: string };
            if (parsed?.workspaceId) {
              pendingApprovedWs = currentAcc.workspaces.find((w) => w.id === parsed.workspaceId);
              if (pendingApprovedWs) {
                localStorage.removeItem('chordly_pending_join_request');
                setLastWorkspaceId(currentAcc, pendingApprovedWs.id);
              }
            }
          }
        } catch {}
        const resolvedWs =
          pendingApprovedWs ||
          (savedWsId && !isTestWorkspace('', savedWsId) && currentAcc.workspaces.find((w) => w.id === savedWsId)) ||
          personalWs;

        setActiveWorkspace(resolvedWs);
        const landing = resolveLandingArea(resolvedWs, effectiveMode);
        setLibraryMode(landing.area);
        try {
          localStorage.setItem(
            'chordly_cached_session',
            JSON.stringify({ account: currentAcc, workspaceId: resolvedWs.id })
          );
        } catch {}

        // Clean out test bands and legacy bulk items from localStorage if present
        try {
          const keysToRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k) continue;
            if (
              k.includes('test1') ||
              k.includes('tes3') ||
              k.includes('ws-test-') ||
              k.includes('ws-worship-team') ||
              k.includes('chordly_personal_copied_to_')
            ) {
              keysToRemove.push(k);
            } else if (k.startsWith('chordly_ws_')) {
              const val = localStorage.getItem(k);
              if (val && (val.includes('f-worship') || val.includes('s-karthave-kaniyaname') || val.includes('s-ij-copy-') || val.includes('f-ij-'))) {
                try {
                  const parsed = JSON.parse(val);
                  if (Array.isArray(parsed)) {
                    const cleaned = parsed.filter((item: any) =>
                      !BULK_FOLDER_IDS.has(item.id) &&
                      !BULK_CHART_IDS.has(item.id) &&
                      !String(item.id).startsWith('f-ij-') &&
                      !String(item.id).startsWith('s-ij-copy-')
                    );
                    localStorage.setItem(k, JSON.stringify(cleaned));
                  }
                } catch {}
              }
            }
          }
          keysToRemove.forEach((k) => localStorage.removeItem(k));
          const lastWs = localStorage.getItem('chordly_last_workspace_id');
          if (lastWs && isTestWorkspace('', lastWs)) {
            localStorage.removeItem('chordly_last_workspace_id');
          }
        } catch {}

        // Load isolated workspace data for the landing area
        setSongs(loadWorkspaceSongs(result, resolvedWs, landing.area));
        setFolders(loadWorkspaceFolders(result, resolvedWs, landing.area));
        setSetlists(loadWorkspaceSetlists(result, resolvedWs, landing.area));
        setRecentlyOpenedChords(loadWorkspaceRecentlyOpened(result, resolvedWs, 'chords'));
        setRecentlyOpenedLyrics(loadWorkspaceRecentlyOpened(result, resolvedWs, 'lyrics'));
        syncSetlistsFromServer(result, resolvedWs, landing.area, () => active);

        // Fetch server-stored real folders and charts for the landing area
        if (landing.area === 'lyrics') {
          api<{ folders?: LibraryFolder[]; charts?: LibrarySong[] }>(`workspaces/${resolvedWs.id}/lyrics`)
            .then((res) => {
              if (active && res) {
                const serverFolders: LibraryFolder[] = (Array.isArray(res.folders) ? res.folders : []).map((f) => ({ ...f, mode: f.mode || 'lyrics' }));
                const serverSongs: LibrarySong[] = (Array.isArray(res.charts) ? res.charts : (Array.isArray((res as any).sheets) ? (res as any).sheets : [])).map((s: LibrarySong) => ({ ...s, mode: 'lyrics' as const }));
                const deletedFolderIds = loadDeletedFolderIds(result, resolvedWs.id, 'lyrics');
                const cleanFolders = serverFolders.filter((f) => !deletedFolderIds.has(f.id));
                const cleanSongs = serverSongs;

                setFolders((prev) => {
                  const sMap = new Map(cleanFolders.map((f) => [f.id, f]));
                  const merged = [...cleanFolders];
                  for (const p of prev) {
                    if (!sMap.has(p.id)) {
                      merged.push(p);
                    }
                  }
                  saveWorkspaceFolders(result, resolvedWs.id, merged, 'lyrics');
                  return merged;
                });

                setSongs((prev) => {
                  const sMap = new Map(cleanSongs.map((s) => [s.id, s]));
                  const prevMap = new Map(prev.map((p) => [p.id, p]));
                  const merged: LibrarySong[] = [];
                  const isBand = resolvedWs.kind === 'band';
                  for (const serverSong of cleanSongs) {
                    const localSong = prevMap.get(serverSong.id);
                    if (!isBand && localSong && (localSong.revision || 0) > (serverSong.revision || 0)) {
                      merged.push(localSong);
                    } else {
                      merged.push({
                        ...serverSong,
                        key: serverSong.key || (serverSong as any).musical_key || serverSong.content?.key || localSong?.key,
                        bpm: serverSong.bpm || serverSong.content?.bpm || localSong?.bpm,
                        content: serverSong.content || localSong?.content,
                      });
                    }
                  }
                  for (const p of prev) {
                    if (!sMap.has(p.id) && (!isBand || !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(p.id))) {
                      merged.push(p);
                    }
                  }
                  saveWorkspaceSongs(result, resolvedWs.id, merged, 'lyrics');
                  return merged;
                });
              }
            })
            .catch(() => {});
        } else {
          api<LibraryFolder[]>(`workspaces/${resolvedWs.id}/folders`)
            .then((serverFolders) => {
              if (active && Array.isArray(serverFolders)) {
                const deletedFolderIds = loadDeletedFolderIds(result, resolvedWs.id, 'chords');
                const clean = serverFolders.filter((f) => !deletedFolderIds.has(f.id));
                setFolders((prev) => {
                  const prevMap = new Map(prev.map((p) => [p.id, p]));
                  const sMap = new Map(clean.map((f) => [f.id, f]));
                  const merged = clean.map((f) => {
                    const local = prevMap.get(f.id);
                    const themeId = local?.themeId && local.themeId !== 'worship' && (!f.themeId || f.themeId === 'worship')
                      ? local.themeId
                      : f.themeId;
                    const manualOrder = typeof f.manualOrder === 'number' && f.manualOrder > 0
                      ? f.manualOrder
                      : typeof local?.manualOrder === 'number' && local.manualOrder > 0
                        ? local.manualOrder
                        : undefined;
                    return {
                      ...f,
                      ...(themeId ? { themeId } : {}),
                      ...(manualOrder !== undefined ? { manualOrder } : {}),
                    };
                  });
                  for (const p of prev) {
                    if (!sMap.has(p.id)) {
                      merged.push(p);
                    }
                  }
                  saveWorkspaceFolders(result, resolvedWs.id, merged, 'chords');
                  return merged;
                });
              }
            })
            .catch(() => {});

          api<LibrarySong[]>(`workspaces/${resolvedWs.id}/charts`)
            .then((serverCharts) => {
              if (active && Array.isArray(serverCharts)) {
                const clean = serverCharts;
                setSongs((prev) => {
                  const sMap = new Map(clean.map((s) => [s.id, s]));
                  const prevMap = new Map(prev.map((p) => [p.id, p]));
                  const merged: LibrarySong[] = [];
                  const isBand = resolvedWs.kind === 'band';
                  for (const serverSong of clean) {
                    const localSong = prevMap.get(serverSong.id);
                    if (!isBand && localSong && (localSong.revision || 0) > (serverSong.revision || 0)) {
                      merged.push(localSong);
                    } else {
                      merged.push({
                        ...serverSong,
                        key: serverSong.key || (serverSong as any).musical_key || serverSong.content?.key || localSong?.key,
                        bpm: serverSong.bpm || serverSong.content?.bpm || localSong?.bpm,
                        content: serverSong.content || localSong?.content,
                      });
                    }
                  }
                  for (const p of prev) {
                    if (!sMap.has(p.id) && (!isBand || !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(p.id))) {
                      merged.push(p);
                    }
                  }
                  saveWorkspaceSongs(result, resolvedWs.id, merged, 'chords');
                  return merged;
                });
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        // Fallback to demo account on network error
        if (active) {
          setAccount(DEMO_ACCOUNT);
          const first = DEMO_ACCOUNT.workspaces[0];
          setActiveWorkspace(first);
          const landing = resolveLandingArea(first, effectiveMode);
          setLibraryMode(landing.area);
          setSongs(loadWorkspaceSongs(null, first, landing.area));
          setFolders(loadWorkspaceFolders(null, first, landing.area));
          setSetlists(loadWorkspaceSetlists(null, first, landing.area));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // When on home screen, keep navigation state synchronized so browser refreshes stay on home and do not retain stale folders
  useEffect(() => {
    if (currentScreen === 'home') {
      saveNavState({
        screen: 'home',
        mode: libraryMode,
        folderId: null,
        songTitle: null,
        viewingSongTitle: null,
        editingSongTitle: null,
        action: null,
        mobileScreen: 'gallery',
      });
    }
  }, [currentScreen, libraryMode]);

  function handleSelectWorkspace(workspace: Workspace) {
    if (workspace.id === activeWorkspace.id) return;

    if (typeof window !== 'undefined') {
      try {
        const activeSession = localStorage.getItem('chordly_active_edit_session');
        if (activeSession) {
          const proceed = window.confirm('Switch workspace? Any unsaved edits in your current workspace draft will be discarded.');
          if (!proceed) return;
        }
      } catch {}
    }

    clearActiveSession();
    setLastWorkspaceId(account, workspace.id);

    // Clear outgoing workspace state from UI first to avoid flashing stale content
    setSongs([]);
    setFolders([]);
    setSetlists([]);
    setRecentlyOpenedChords([]);
    setRecentlyOpenedLyrics([]);

    setActiveWorkspace(workspace);
    const landing = resolveLandingArea(workspace);
    setLibraryMode(landing.area);

    // Load incoming isolated data for the area
    setSongs(loadWorkspaceSongs(account, workspace, landing.area));
    setFolders(loadWorkspaceFolders(account, workspace, landing.area));
    setSetlists(loadWorkspaceSetlists(account, workspace, landing.area));
    setRecentlyOpenedChords(loadWorkspaceRecentlyOpened(account, workspace, 'chords'));
    setRecentlyOpenedLyrics(loadWorkspaceRecentlyOpened(account, workspace, 'lyrics'));
    syncSetlistsFromServer(account, workspace, landing.area);

    // Fetch server-stored real folders and charts for the landing area
    if (landing.area === 'lyrics') {
      api<{ folders?: LibraryFolder[]; charts?: LibrarySong[] }>(`workspaces/${workspace.id}/lyrics`)
        .then((res) => {
          if (res) {
            const serverFolders: LibraryFolder[] = Array.isArray(res.folders) ? res.folders : [];
            const serverSongs: LibrarySong[] = Array.isArray(res.charts) ? res.charts : (Array.isArray((res as any).sheets) ? (res as any).sheets : []);
            const deletedFolderIds = loadDeletedFolderIds(account, workspace.id, 'lyrics');
            const cleanFolders = serverFolders.filter((f) => !deletedFolderIds.has(f.id));
            const cleanSongs = serverSongs;
            setFolders((prev) => {
              const sMap = new Map(cleanFolders.map((f) => [f.id, f]));
              const merged = [...cleanFolders];
              for (const p of prev) {
                if (!sMap.has(p.id)) {
                  merged.push(p);
                }
              }
              saveWorkspaceFolders(account, workspace.id, merged, 'lyrics');
              return merged;
            });
            setSongs((prev) => {
              const sMap = new Map(cleanSongs.map((s) => [s.id, s]));
              const prevMap = new Map(prev.map((p) => [p.id, p]));
              const merged: LibrarySong[] = [];
              for (const serverSong of cleanSongs) {
                const localSong = prevMap.get(serverSong.id);
                if (localSong && (localSong.revision || 0) > (serverSong.revision || 0)) {
                  merged.push(localSong);
                } else {
                  merged.push(serverSong);
                }
              }
              for (const p of prev) {
                if (!sMap.has(p.id)) {
                  merged.push(p);
                }
              }
              saveWorkspaceSongs(account, workspace.id, merged, 'lyrics');
              return merged;
            });
          }
        })
        .catch(() => {});
    } else {
      api<LibraryFolder[]>(`workspaces/${workspace.id}/folders`)
        .then((serverFolders) => {
          if (Array.isArray(serverFolders)) {
            const deletedFolderIds = loadDeletedFolderIds(account, workspace.id, 'chords');
            const clean = serverFolders.filter((f) => !deletedFolderIds.has(f.id));
            setFolders((prev) => {
              const prevMap = new Map(prev.map((p) => [p.id, p]));
              const sMap = new Map(clean.map((f) => [f.id, f]));
              const merged = clean.map((f) => {
                const local = prevMap.get(f.id);
                const themeId = local?.themeId && local.themeId !== 'worship' && (!f.themeId || f.themeId === 'worship')
                  ? local.themeId
                  : f.themeId;
                const manualOrder = typeof f.manualOrder === 'number' && f.manualOrder > 0
                  ? f.manualOrder
                  : typeof local?.manualOrder === 'number' && local.manualOrder > 0
                    ? local.manualOrder
                    : undefined;
                return {
                  ...f,
                  ...(themeId ? { themeId } : {}),
                  ...(manualOrder !== undefined ? { manualOrder } : {}),
                };
              });
              for (const p of prev) {
                if (!sMap.has(p.id)) {
                  merged.push(p);
                }
              }
              saveWorkspaceFolders(account, workspace.id, merged, 'chords');
              return merged;
            });
          }
        })
        .catch(() => {});

      api<LibrarySong[]>(`workspaces/${workspace.id}/charts`)
        .then((serverCharts) => {
          if (Array.isArray(serverCharts)) {
            const clean = serverCharts;
            setSongs((prev) => {
              const sMap = new Map(clean.map((s) => [s.id, s]));
              const prevMap = new Map(prev.map((p) => [p.id, p]));
              const merged: LibrarySong[] = [];
              for (const serverSong of clean) {
                const localSong = prevMap.get(serverSong.id);
                if (localSong && (localSong.revision || 0) > (serverSong.revision || 0)) {
                  merged.push(localSong);
                } else {
                  merged.push(serverSong);
                }
              }
              for (const p of prev) {
                if (!sMap.has(p.id)) {
                  merged.push(p);
                }
              }
              saveWorkspaceSongs(account, workspace.id, merged, 'chords');
              return merged;
            });
          }
        })
        .catch(() => {});
    }

    setOpenedFromRecent(false);
    setOpenedFromSetlist(false);
    setInitialFolderId(null);
    setInitialAction(null);
    setInitialSongTitle(null);
    setCurrentScreen('home');
    saveNavState({
      screen: 'home',
      mode: landing.area,
      folderId: null,
      action: null,
      songTitle: null,
      viewingSongTitle: null,
      viewingSongId: null,
      editingSongTitle: null,
      editingSongId: null,
      openedFromRecent: false,
    });
  }

  function handleBandCreated(newBand: Workspace) {
    if (isTestWorkspace(newBand.name, newBand.id)) return;
    setDismissedWorkspaceIds((prev) => {
      const next = new Set([...prev]);
      next.delete(newBand.id);
      if (typeof window !== 'undefined') {
        localStorage.setItem('chordly_dismissed_workspaces', JSON.stringify([...next]));
      }
      return next;
    });
    if (account) {
      const updated = [...account.workspaces.filter((w) => !isTestWorkspace(w.name, w.id) && w.id !== newBand.id), newBand];
      setAccount({
        ...account,
        workspaces: updated,
      });
      if (typeof window !== 'undefined' && account.userId) {
        localStorage.setItem(`chordly_user_workspaces_${account.userId}`, JSON.stringify(updated));
      }
    }
    handleSelectWorkspace(newBand);
  }

  function handleBandJoined(joinedBand: Workspace) {
    if (isTestWorkspace(joinedBand.name, joinedBand.id)) return;
    setDismissedWorkspaceIds((prev) => {
      const next = new Set([...prev]);
      next.delete(joinedBand.id);
      if (typeof window !== 'undefined') {
        localStorage.setItem('chordly_dismissed_workspaces', JSON.stringify([...next]));
      }
      return next;
    });
    if (account) {
      const exists = account.workspaces.some((w) => w.id === joinedBand.id);
      const updated = exists
        ? account.workspaces.map((w) => (w.id === joinedBand.id ? { ...w, ...joinedBand } : w))
        : [...account.workspaces.filter((w) => !isTestWorkspace(w.name, w.id)), joinedBand];
      setAccount({
        ...account,
        workspaces: updated,
      });
      if (typeof window !== 'undefined' && account.userId) {
        localStorage.setItem(`chordly_user_workspaces_${account.userId}`, JSON.stringify(updated));
      }
    }
    handleSelectWorkspace(joinedBand);
  }

  // Open Join Live Sync modal automatically after sign-in when a liveCode link was used
  useEffect(() => {
    if (!account) return;
    if (pendingLiveCode) {
      setShowJoinLiveModal(true);
      try { sessionStorage.removeItem('chordly_pending_live_code'); } catch {}
    }
  }, [account?.userId, pendingLiveCode]);

  // Check if the signed-in user has an active guest session to Rejoin on Home
  useEffect(() => {
    if (!account || !sessionVerified || liveViewerOpen) return;
    let cancelled = false;
    api<{ session: any | null }>('live/rejoin')
      .then((res) => {
        if (!cancelled) setRejoinGuestSession(res?.session ?? null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [account?.userId, sessionVerified, liveViewerOpen, currentScreen]);

  // Auto-detect newly approved band workspaces and add them to workspace switcher
  useEffect(() => {
    if (!account || !sessionVerified) return;

    let isSubscribed = true;

    async function checkForApprovedBands() {
      try {
        const pendingRaw = typeof window !== 'undefined' ? localStorage.getItem('chordly_pending_join_request') : null;
        let pendingReqId: string | null = null;
        let pendingWsId: string | null = null;
        if (pendingRaw) {
          try {
            const parsed = JSON.parse(pendingRaw);
            pendingReqId = parsed?.requestId || null;
            pendingWsId = parsed?.workspaceId || null;
          } catch {}
        }

        if (pendingReqId) {
          try {
            const status = await api<{ state: 'pending' | 'approved' | 'rejected'; workspace?: Workspace }>(
              `invitations/request-status?id=${encodeURIComponent(pendingReqId)}`
            );
            if (status.state === 'approved' && status.workspace && isSubscribed) {
              if (typeof window !== 'undefined') {
                localStorage.removeItem('chordly_pending_join_request');
              }
              handleBandJoined(status.workspace);
              return;
            }
          } catch {}
        }

        const freshWorkspaces = await api<Workspace[]>('workspaces');
        if (!isSubscribed) return;

        if (Array.isArray(freshWorkspaces) && account) {
          let hasExistingChanges = false;
          const updatedWorkspaces = account.workspaces.map((existing) => {
            const fresh = freshWorkspaces.find((f) => f.id === existing.id);
            if (fresh) {
              if (
                fresh.member_role !== existing.member_role ||
                fresh.owner_id !== existing.owner_id ||
                fresh.chords_access !== existing.chords_access ||
                fresh.lyrics_access !== existing.lyrics_access ||
                fresh.chords_admin !== existing.chords_admin ||
                fresh.lyrics_admin !== existing.lyrics_admin
              ) {
                hasExistingChanges = true;
                return { ...existing, ...fresh };
              }
            }
            return existing;
          });

          const currentIds = new Set(updatedWorkspaces.map((w) => w.id));
          const newlyApproved = freshWorkspaces.filter(
            (w) => !currentIds.has(w.id) && !isTestWorkspace(w.name, w.id) && !dismissedWorkspaceIds.has(w.id)
          );

          if (newlyApproved.length > 0 || hasExistingChanges) {
            const updatedList = [...updatedWorkspaces, ...newlyApproved];
            setAccount((prev) => (prev ? { ...prev, workspaces: updatedList } : prev));
            if (typeof window !== 'undefined' && account.userId) {
              localStorage.setItem(`chordly_user_workspaces_${account.userId}`, JSON.stringify(updatedList));
            }

            // Sync activeWorkspace if its role or permissions updated
            const activeFresh = freshWorkspaces.find((f) => f.id === activeWorkspace.id);
            if (activeFresh && (
              activeFresh.member_role !== activeWorkspace.member_role ||
              activeFresh.owner_id !== activeWorkspace.owner_id ||
              activeFresh.chords_access !== activeWorkspace.chords_access ||
              activeFresh.lyrics_access !== activeWorkspace.lyrics_access ||
              activeFresh.chords_admin !== activeWorkspace.chords_admin ||
              activeFresh.lyrics_admin !== activeWorkspace.lyrics_admin
            )) {
              setActiveWorkspace((prev) => ({ ...prev, ...activeFresh }));
            }

            if (newlyApproved.length > 0) {
              const targetBand = (pendingWsId && newlyApproved.find((w) => w.id === pendingWsId)) || newlyApproved[0];
              handleSelectWorkspace(targetBand);
              if (typeof window !== 'undefined') {
                localStorage.removeItem('chordly_pending_join_request');
              }
            } else if (pendingWsId) {
              const approvedInList = updatedWorkspaces.find((w) => w.id === pendingWsId);
              if (approvedInList) {
                if (typeof window !== 'undefined') {
                  localStorage.removeItem('chordly_pending_join_request');
                }
                if (activeWorkspace.id !== approvedInList.id) {
                  handleSelectWorkspace(approvedInList);
                }
              }
            }
          }
        }
      } catch {}
    }

    void checkForApprovedBands();
    const interval = setInterval(checkForApprovedBands, 2500);
    checkForApprovedBands();
    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, [account?.userId, account?.workspaces.length, dismissedWorkspaceIds, sessionVerified]);

  function handleWorkspaceUpdated(updated: Workspace) {
    if (account) {
      const updatedList = account.workspaces.map((w) => (w.id === updated.id ? { ...w, ...updated } : w));
      setAccount({
        ...account,
        workspaces: updatedList,
      });
      if (typeof window !== 'undefined' && account.userId) {
        localStorage.setItem(`chordly_user_workspaces_${account.userId}`, JSON.stringify(updatedList));
      }
    }
    if (activeWorkspace.id === updated.id) {
      setActiveWorkspace((prev) => ({ ...prev, ...updated }));
    }
    setManagingWorkspace((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
  }

  function handleWorkspaceDeleted(workspaceId: string) {
    setDismissedWorkspaceIds((prev) => {
      const next = new Set([...prev, workspaceId]);
      if (typeof window !== 'undefined') {
        localStorage.setItem('chordly_dismissed_workspaces', JSON.stringify([...next]));
      }
      return next;
    });
    if (account) {
      const remaining = account.workspaces.filter((w) => w.id !== workspaceId);
      setAccount({
        ...account,
        workspaces: remaining,
      });
      if (typeof window !== 'undefined' && account.userId) {
        localStorage.setItem(`chordly_user_workspaces_${account.userId}`, JSON.stringify(remaining));
      }
      const fallback = remaining.find((w) => w.kind === 'personal') || remaining[0];
      if (fallback) {
        setLastWorkspaceId(account, fallback.id);
        setActiveWorkspace(fallback);
        setSongs(loadWorkspaceSongs(account, fallback, libraryMode));
        setFolders(loadWorkspaceFolders(account, fallback, libraryMode));
        setSetlists(loadWorkspaceSetlists(account, fallback, libraryMode));
        setRecentlyOpenedChords(loadWorkspaceRecentlyOpened(account, fallback, 'chords'));
        setRecentlyOpenedLyrics(loadWorkspaceRecentlyOpened(account, fallback, 'lyrics'));
      }
    }
  }

  function handleLeaveWorkspace(workspaceId: string) {
    handleWorkspaceDeleted(workspaceId);
  }

  async function handleDeleteBand(workspace: Workspace) {
    try {
      await api(`workspaces/${workspace.id}`, undefined, 'DELETE');
    } catch (err: any) {
      console.warn('Backend delete band failed:', err);
    }
    handleWorkspaceDeleted(workspace.id);
  }

  async function handleLeaveBand(workspace: Workspace) {
    try {
      await api(`workspaces/${workspace.id}/leave`, {}, 'POST');
    } catch (err: any) {
      console.warn('Backend leave band failed:', err);
    }
    handleLeaveWorkspace(workspace.id);
  }

  const handleModeChange = useCallback((mode: 'chords' | 'lyrics', targetScreen?: 'home' | 'library' | 'setlists') => {
    if (mode === 'chords' && !hasChordsAccess(activeWorkspace)) return;
    if (mode === 'lyrics' && !hasLyricsAccess(activeWorkspace)) return;

    setLibraryMode(mode);
    setSongs(loadWorkspaceSongs(account, activeWorkspace, mode));
    setFolders(loadWorkspaceFolders(account, activeWorkspace, mode));
    setSetlists(loadWorkspaceSetlists(account, activeWorkspace, mode));
    syncSetlistsFromServer(account, activeWorkspace, mode);
    setOpenedFromRecent(false);
    setInitialFolderId(null);
    setInitialAction(null);
    setInitialSongTitle(null);
    clearActiveSession();
    const activeScreen = targetScreen ?? (currentScreen === 'setlists' ? 'setlists' : 'home');
    setCurrentScreen(activeScreen);
    saveNavState({
      screen: activeScreen,
      mode,
      folderId: null,
      action: null,
      songTitle: null,
      viewingSongTitle: null,
      viewingSongId: null,
      editingSongTitle: null,
      editingSongId: null,
      openedFromRecent: false,
      setlistId: activeScreen === 'setlists' ? initialSetlistId : null,
    });
  }, [currentScreen, initialSetlistId, activeWorkspace, account]);

  const handleSetlistModeChange = useCallback(
    (newMode: 'chords' | 'lyrics', currentSelectedSetlistId?: string | null) => {
      if (newMode === 'chords' && !hasChordsAccess(activeWorkspace)) return;
      if (newMode === 'lyrics' && !hasLyricsAccess(activeWorkspace)) return;

      setLibraryMode(newMode);
      setSongs(loadWorkspaceSongs(account, activeWorkspace, newMode));
      setFolders(loadWorkspaceFolders(account, activeWorkspace, newMode));
      setSetlists(loadWorkspaceSetlists(account, activeWorkspace, newMode));
      syncSetlistsFromServer(account, activeWorkspace, newMode);
      setCurrentScreen('setlists');

      // Find the best matching setlist in the new mode according to the selected setlist
      let targetSetlistId: string | null = null;
      const currentSetlist = currentSelectedSetlistId
        ? setlists.find((s) => s.id === currentSelectedSetlistId)
        : null;

      if (currentSetlist) {
        // 1. Is the current setlist itself in the new mode (or mode-agnostic)?
        if (!currentSetlist.mode || currentSetlist.mode === newMode) {
          targetSetlistId = currentSetlist.id;
        } else {
          // 2. Look for another setlist with the same name in the new mode
          const sameNameInNewMode = setlists.find(
            (s) =>
              s.name.trim().toLowerCase() === currentSetlist.name.trim().toLowerCase() &&
              (!s.mode || s.mode === newMode)
          );
          if (sameNameInNewMode) {
            targetSetlistId = sameNameInNewMode.id;
          }
        }
      }

      // 3. Fallback: if no matching setlist in the new mode, pick the first setlist in the new mode
      if (!targetSetlistId) {
        const firstInNewMode = setlists.find((s) => !s.mode || s.mode === newMode);
        if (firstInNewMode) {
          targetSetlistId = firstInNewMode.id;
        } else if (currentSelectedSetlistId) {
          targetSetlistId = currentSelectedSetlistId;
        }
      }

      setInitialSetlistId(targetSetlistId);
      saveNavState({
        screen: 'setlists',
        mode: newMode,
        folderId: null,
        action: null,
        viewingSongTitle: null,
        viewingSongId: null,
        editingSongTitle: null,
        editingSongId: null,
        openedFromRecent: false,
        setlistId: targetSetlistId || null,
        setlistPresentId: null,
      });

      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.set('view', 'setlists');
        url.searchParams.set('mode', newMode);
        if (targetSetlistId) {
          url.searchParams.set('setlist', targetSetlistId);
        } else {
          url.searchParams.delete('setlist');
        }
        url.searchParams.delete('folder');
        url.searchParams.delete('song');
        window.history.replaceState({}, '', url.toString());
      }
    },
    [setlists]
  );

  function handleOpenLibrary(folderId?: string | null, action?: 'newSong' | 'newFolder' | null) {
    setOpenedFromRecent(false);
    setOpenedFromSetlist(false);
    setOpenedFromHomeCreate(action ?? null);
    setReturnSetlistId(null);
    setInitialFolderId(folderId ?? null);
    setInitialAction(action ?? null);
    setInitialSongTitle(null);
    setCurrentScreen('library');
    saveNavState({
      screen: 'library',
      folderId: folderId ?? null,
      action: action ?? null,
      mobileScreen: folderId ? 'contents' : 'gallery',
      viewingSongTitle: null,
      editingSongTitle: null,
      editingSongId: null,
      openedFromRecent: false,
      openedFromSetlist: false,
      openedFromHomeCreate: action ?? null,
    }, { push: true });
  }

  function handleCreateSong() {
    setOpenedFromRecent(false);
    setOpenedFromSetlist(false);
    setReturnSetlistId(null);
    setInitialFolderId(null);
    setInitialAction('newSong');
    setInitialSongTitle(null);
    setOpenedFromHomeCreate('newSong');
    setCurrentScreen('library');
    saveNavState({
      screen: 'library',
      action: 'newSong',
      editingSongId: 'new',
      viewingSongTitle: null,
      editingSongTitle: null,
      openedFromRecent: false,
      openedFromSetlist: false,
      openedFromHomeCreate: 'newSong',
    }, { push: true });
  }

  function handleCreateFolder() {
    setOpenedFromRecent(false);
    setOpenedFromSetlist(false);
    setReturnSetlistId(null);
    setInitialFolderId(null);
    setInitialAction('newFolder');
    setInitialSongTitle(null);
    setOpenedFromHomeCreate('newFolder');
    setCurrentScreen('library');
    saveNavState({
      screen: 'library',
      action: 'newFolder',
      openedFromRecent: false,
      openedFromSetlist: false,
      openedFromHomeCreate: 'newFolder',
    }, { push: true });
  }

  function handleOpenSetlists(targetSetlistId?: string, targetPresentId?: string) {
    setOpenedFromRecent(false);
    setInitialFolderId(null);
    setInitialAction(null);
    setInitialSongTitle(null);
    setInitialSetlistId(targetSetlistId ?? null);
    setInitialPresentId(targetPresentId ?? null);
    setCurrentScreen('setlists');
    saveNavState({
      screen: 'setlists',
      mode: libraryMode,
      folderId: null,
      action: null,
      viewingSongTitle: null,
      editingSongTitle: null,
      editingSongId: null,
      openedFromRecent: false,
      setlistId: targetSetlistId || null,
      setlistPresentId: targetPresentId || null,
    }, { push: true });
  }

  function handleOpenSong(
    title: string,
    fromRecent: boolean = false,
    targetMode?: 'chords' | 'lyrics',
    fromSetlist: boolean = false,
    fromSetlistId?: string | null,
    targetSongId?: string | null,
    fromHomeCreate?: 'newSong' | null
  ) {
    const effectiveMode = targetMode || (fromRecent ? libraryMode : libraryMode);

    // Auto-detect mode from the target song or current role
    // Match priority:
    // 1. Exact ID match (targetSongId)
    // 2. Exact title AND matching mode (chords vs lyrics)
    // 3. Exact title / ID fallback
    const isSongLyrics = (s: LibrarySong) =>
      s.mode === 'lyrics' ||
      (Boolean(s.lyrics) && (!s.content?.sections || (s.content?.sections as any[]).length === 0) && !s.key);

    const foundSong =
      (targetSongId ? songs.find((s) => s.id === targetSongId) : null) ||
      songs.find(
        (s) =>
          (s.title.toLowerCase().trim() === title.toLowerCase().trim() || s.id === title) &&
          (effectiveMode === 'lyrics' ? isSongLyrics(s) : !isSongLyrics(s))
      ) ||
      songs.find(
        (s) => s.title.toLowerCase().trim() === title.toLowerCase().trim() || s.id === title
      );

    const songMode = targetMode || (foundSong ? (isSongLyrics(foundSong) ? 'lyrics' : 'chords') : effectiveMode);

    const resolvedTitle = foundSong ? foundSong.title : title;
    handleTrackRecentlyOpened(resolvedTitle, songMode);
    setOpenedFromRecent(fromRecent);
    setOpenedFromSetlist(fromSetlist);
    setOpenedFromHomeCreate(fromHomeCreate ?? null);
    if (fromSetlist && fromSetlistId) {
      setReturnSetlistId(fromSetlistId);
    } else if (!fromSetlist) {
      setReturnSetlistId(null);
    }

    setLibraryMode(songMode);
    setInitialFolderId(foundSong?.folder_id || null);
    setInitialAction(fromHomeCreate === 'newSong' ? 'newSong' : null);
    setInitialSongTitle(resolvedTitle);
    setCurrentScreen('library');
    saveNavState({
      screen: 'library',
      mode: songMode,
      viewingSongTitle: fromHomeCreate === 'newSong' ? null : resolvedTitle,
      editingSongTitle: fromHomeCreate === 'newSong' ? resolvedTitle : null,
      editingSongId: fromHomeCreate === 'newSong' ? 'new' : null,
      action: fromHomeCreate === 'newSong' ? 'newSong' : null,
      openedFromRecent: fromRecent,
      openedFromSetlist: fromSetlist,
      openedFromHomeCreate: fromHomeCreate ?? null,
      setlistId: fromSetlistId || (fromSetlist ? returnSetlistId : null),
    }, { push: true });
  }

  function handleBackToSetlist() {
    const targetSetlistId = returnSetlistId || initialSetlistId;
    setOpenedFromSetlist(false);
    setOpenedFromRecent(false);
    setInitialFolderId(null);
    setInitialAction(null);
    setInitialSongTitle(null);
    setCurrentScreen('setlists');
    if (targetSetlistId) {
      setInitialSetlistId(targetSetlistId);
    }
    saveNavState({
      screen: 'setlists',
      setlistId: targetSetlistId || null,
      setlistPresentId: null,
      openedFromRecent: false,
      openedFromSetlist: false,
    });
  }

  function handleClearOpenedFromSetlist() {
    setOpenedFromSetlist(false);
    setReturnSetlistId(null);
  }

  function handleClearOpenedFromHomeCreate() {
    setOpenedFromHomeCreate(null);
  }

  function syncHistoryUrl(url: string) {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const currentUrl = (window.location.pathname || '') + (window.location.search || '');
    const hasUserActivation =
      typeof navigator !== 'undefined' && Boolean((navigator as { userActivation?: { isActive?: boolean } }).userActivation?.isActive);
    const isHomeUrl = url === '/' || url.startsWith('/?view=home');
    if (!isPopStateNavigating() && hasUserActivation && !isHomeUrl && currentUrl !== url && typeof window.history.pushState === 'function') {
      window.history.pushState({ chordlyNavGuard: true }, '', url);
    } else {
      window.history.replaceState({ chordlyNavGuard: !isHomeUrl }, '', url);
    }
  }

  function handleOpenPrintStudio(opts?: {
    studioType?: 'chords' | 'lyrics';
    songIds?: string[];
    setlistId?: string;
  }) {
    setPrintStudioType(opts?.studioType ?? null);
    setPrintInitialSongIds(opts?.songIds && opts.songIds.length > 0 ? opts.songIds : null);
    setPrintInitialSetlistId(opts?.setlistId ?? null);
    setCurrentScreen('print');
    const params = new URLSearchParams();
    if (opts?.studioType) params.set('studio', opts.studioType);
    if (opts?.setlistId) params.set('setlist', opts.setlistId);
    if (opts?.songIds && opts.songIds.length === 1) params.set('song', opts.songIds[0]);
    const qs = params.toString();
    syncHistoryUrl(qs ? `/print?${qs}` : '/print');
  }

  function handleOpenTools(toolId?: string | null, opId?: string | null) {
    setCurrentScreen('tools');
    setCurrentToolId(toolId ?? null);
    setCurrentToolOpId(opId ?? null);
    syncHistoryUrl(
      buildHierarchicalUrl({
        screen: 'tools',
        toolId: toolId ?? null,
        toolOpId: opId ?? null,
      })
    );
    saveNavState({
      screen: 'tools',
      mode: libraryMode,
      folderId: null,
      action: null,
      songTitle: null,
      viewingSongTitle: null,
      viewingSongId: null,
      editingSongTitle: null,
      editingSongId: null,
      openedFromRecent: false,
    });
  }

  function handleOpenSettings(category?: SettingsCategory | null) {
    const nextCat = category ?? null;
    setCurrentScreen('settings');
    setSettingsCategory(nextCat);
    syncHistoryUrl(buildHierarchicalUrl({ screen: 'settings', settingsCategory: nextCat }));
  }

  function handleOpenFavorites() {
    setOpenedFromRecent(false);
    setOpenedFromSetlist(false);
    setOpenedFromBookmarks(false);
    setInitialSectionId(null);
    setCurrentScreen('favorites');
    syncHistoryUrl('/favorites');
    saveNavState({
      screen: 'favorites',
      openedFromRecent: false,
      openedFromSetlist: false,
    });
  }

  const refreshFavorites = useCallback(async () => {
    if (!account?.userId) {
      setFavorites([]);
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setFavorites(loadUserFavorites(account));
      return;
    }
    setFavoritesLoading(true);
    try {
      const res = await api<{ favorites: SongFavorite[] }>('favorites');
      const next = Array.isArray(res?.favorites) ? res.favorites : [];
      setFavorites(next);
      saveUserFavorites(account, next);
    } catch {
      setFavorites(loadUserFavorites(account));
    } finally {
      setFavoritesLoading(false);
    }
  }, [account]);

  useEffect(() => {
    if (!account?.userId) {
      setFavorites([]);
      return;
    }
    setFavorites(loadUserFavorites(account));
    if (!sessionVerified) return;
    void refreshFavorites();
  }, [account?.userId, sessionVerified, refreshFavorites]);

  async function handleToggleFavorite(
    song: LibrarySong,
    version: 'chords' | 'lyrics',
    workspaceId?: string
  ): Promise<{ favorited: boolean; favorite?: SongFavorite }> {
    const targetWsId = workspaceId || activeWorkspace.id;
    const existing = favorites.find(
      (f) =>
        f.workspaceId === targetWsId &&
        f.itemId === song.id &&
        f.version === version,
    );
    if (existing) {
      setFavorites((prev) => {
        const next = prev.filter((f) => f.id !== existing.id);
        saveUserFavorites(account, next);
        return next;
      });
      try {
        await api<{ deleted: boolean }>(`favorites/${encodeURIComponent(existing.id)}`, undefined, 'DELETE');
      } catch {
        // Revert if server delete failed
        setFavorites((prev) => {
          const next = [existing, ...prev];
          saveUserFavorites(account, next);
          return next;
        });
        throw new Error('Could not remove favorite.');
      }
      return { favorited: false };
    }

    const stableSongId = song.chart_id || song.id;
    const optimistic: SongFavorite = {
      id: `local-${song.id}-${version}`,
      userId: account?.userId || '',
      workspaceId: targetWsId,
      itemId: song.id,
      songId: stableSongId,
      version,
      titleSnapshot: song.title,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      accessible: true,
      unavailableReason: null,
    };
    setFavorites((prev) => {
      const next = [optimistic, ...prev.filter((f) => !(f.itemId === song.id && f.version === version))];
      saveUserFavorites(account, next);
      return next;
    });
    try {
      const res = await api<{ favorite: SongFavorite }>('favorites', {
        workspaceId: targetWsId,
        itemId: song.id,
        songId: stableSongId,
        version,
        titleSnapshot: song.title,
      }, 'POST');
      setFavorites((prev) => {
        const next = [
          res.favorite,
          ...prev.filter(
            (f) =>
              f.id !== optimistic.id &&
              !(
                f.workspaceId === targetWsId &&
                f.itemId === song.id &&
                f.version === version
              ),
          ),
        ];
        saveUserFavorites(account, next);
        return next;
      });
      return { favorited: true, favorite: res.favorite };
    } catch {
      setFavorites((prev) => {
        const next = prev.filter((f) => f.id !== optimistic.id);
        saveUserFavorites(account, next);
        return next;
      });
      throw new Error('Could not add favorite.');
    }
  }

  async function handleRemoveFavorite(favoriteId: string): Promise<SongFavorite | null> {
    const existing = favorites.find((f) => f.id === favoriteId) ?? null;
    if (!existing) return null;
    setFavorites((prev) => {
      const next = prev.filter((f) => f.id !== favoriteId);
      saveUserFavorites(account, next);
      return next;
    });
    try {
      await api<{ deleted: boolean }>(`favorites/${encodeURIComponent(favoriteId)}`, undefined, 'DELETE');
    } catch {
      setFavorites((prev) => {
        const next = [existing, ...prev];
        saveUserFavorites(account, next);
        return next;
      });
      throw new Error('Could not remove favorite.');
    }
    return existing;
  }

  async function handleRestoreFavorite(favorite: SongFavorite): Promise<SongFavorite> {
    const res = await api<{ favorite: SongFavorite }>('favorites', {
      workspaceId: favorite.workspaceId,
      itemId: favorite.itemId,
      songId: favorite.songId,
      version: favorite.version,
      titleSnapshot: favorite.titleSnapshot ?? null,
    }, 'POST');
    setFavorites((prev) => {
      const next = [
        res.favorite,
        ...prev.filter(
          (f) =>
            !(
              f.workspaceId === favorite.workspaceId &&
              f.itemId === favorite.itemId &&
              f.version === favorite.version
            ),
        ),
      ];
      saveUserFavorites(account, next);
      return next;
    });
    return res.favorite;
  }

  function handleOpenFavoriteVersion(favorite: SongFavorite, song: LibrarySong) {
    if (favorite.workspaceId !== activeWorkspace.id && account?.workspaces) {
      const targetWs = account.workspaces.find((w) => w.id === favorite.workspaceId);
      if (targetWs) {
        handleSelectWorkspace(targetWs);
      }
    }
    setOpenedFromBookmarks(false);
    setInitialSectionId(null);
    setLiveViewerOpen(false);
    handleOpenSong(song.title, false, favorite.version, false, null, song.id);
  }

  function handleOpenBookmarks() {
    setOpenedFromRecent(false);
    setOpenedFromSetlist(false);
    setOpenedFromBookmarks(false);
    setInitialSectionId(null);
    setCurrentScreen('bookmarks');
    syncHistoryUrl('/bookmarks');
    saveNavState({
      screen: 'bookmarks',
      openedFromRecent: false,
      openedFromSetlist: false,
    });
  }

  function handleBackToBookmarks() {
    setOpenedFromBookmarks(false);
    setInitialSectionId(null);
    setInitialSongTitle(null);
    setCurrentScreen('bookmarks');
    syncHistoryUrl('/bookmarks');
    saveNavState({
      screen: 'bookmarks',
    });
  }

  const refreshBookmarks = useCallback(async () => {
    if (!account?.userId) {
      setBookmarks([]);
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setBookmarks(loadUserBookmarks(account));
      return;
    }
    setBookmarksLoading(true);
    try {
      const res = await api<{ bookmarks: SongBookmark[] }>('bookmarks');
      const next = Array.isArray(res?.bookmarks) ? res.bookmarks : [];
      setBookmarks(next);
      saveUserBookmarks(account, next);
    } catch {
      setBookmarks(loadUserBookmarks(account));
    } finally {
      setBookmarksLoading(false);
    }
  }, [account]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => {
      setIsOnline(true);
      if (sessionVerified && account?.userId) {
        void refreshBookmarks();
      }
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [account?.userId, sessionVerified, refreshBookmarks]);

  useEffect(() => {
    if (!account?.userId) {
      setBookmarks([]);
      setBookmarksSearchQuery('');
      setBookmarksScrollTop(0);
      return;
    }
    setBookmarks(loadUserBookmarks(account));
    if (!sessionVerified) return;
    void refreshBookmarks();
  }, [account?.userId, sessionVerified, refreshBookmarks]);

  async function handleCreateBookmark(input: {
    workspaceId: string;
    chartId: string;
    sectionId?: string | null;
    barId?: string | null;
    title?: string | null;
    note?: string | null;
    targetLabel?: string | null;
    updateIfExists?: boolean;
  }): Promise<{ bookmark: SongBookmark; created: boolean; updated: boolean }> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('You are offline. Connect to the internet to save bookmarks.');
    }
    const previousBookmarks = bookmarks;
    const targetSection = input.sectionId ?? null;
    const targetBar = input.barId ?? null;
    const existingMatch = bookmarks.find(
      (b) =>
        b.workspaceId === input.workspaceId &&
        b.chartId === input.chartId &&
        (b.sectionId ?? null) === targetSection &&
        (b.barId ?? null) === targetBar
    );
    const tempId = existingMatch?.id || `temp-bm-${Date.now()}`;
    const nowIso = new Date().toISOString();
    const optimisticBookmark: SongBookmark = existingMatch
      ? {
          ...existingMatch,
          title: input.title !== undefined ? input.title : existingMatch.title,
          note: input.note !== undefined ? input.note : existingMatch.note,
          targetLabel: input.targetLabel !== undefined ? input.targetLabel : existingMatch.targetLabel,
          updatedAt: nowIso,
        }
      : {
          id: tempId,
          userId: account?.userId || '',
          workspaceId: input.workspaceId,
          chartId: input.chartId,
          sectionId: targetSection,
          barId: targetBar,
          title: input.title ?? null,
          note: input.note ?? null,
          targetLabel: input.targetLabel ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
    setBookmarks((prev) => {
      const filtered = prev.filter((b) => b.id !== tempId);
      const next = [optimisticBookmark, ...filtered];
      saveUserBookmarks(account, next);
      return next;
    });
    try {
      const res = await api<{ bookmark: SongBookmark; created: boolean; updated: boolean }>('bookmarks', input, 'POST');
      setBookmarks((prev) => {
        const filtered = prev.filter((b) => b.id !== tempId && b.id !== res.bookmark.id);
        const next = [res.bookmark, ...filtered];
        saveUserBookmarks(account, next);
        return next;
      });
      return res;
    } catch (err) {
      setBookmarks(previousBookmarks);
      saveUserBookmarks(account, previousBookmarks);
      throw err;
    }
  }

  async function handleUpdateBookmark(
    bookmarkId: string,
    patch: { title?: string | null; note?: string | null }
  ): Promise<SongBookmark> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('You are offline. Connect to the internet to edit bookmarks.');
    }
    const previousBookmarks = bookmarks;
    const nowIso = new Date().toISOString();
    setBookmarks((prev) => {
      const next = prev.map((b) =>
        b.id === bookmarkId
          ? {
              ...b,
              title: patch.title !== undefined ? patch.title : b.title,
              note: patch.note !== undefined ? patch.note : b.note,
              updatedAt: nowIso,
            }
          : b
      );
      saveUserBookmarks(account, next);
      return next;
    });
    try {
      const res = await api<{ bookmark: SongBookmark }>(`bookmarks/${encodeURIComponent(bookmarkId)}`, patch, 'PATCH');
      setBookmarks((prev) => {
        const next = prev.map((b) => (b.id === bookmarkId ? res.bookmark : b));
        saveUserBookmarks(account, next);
        return next;
      });
      return res.bookmark;
    } catch (err) {
      setBookmarks(previousBookmarks);
      saveUserBookmarks(account, previousBookmarks);
      throw err;
    }
  }

  async function handleDeleteBookmark(bookmarkId: string): Promise<SongBookmark | null> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('You are offline. Connect to the internet to remove bookmarks.');
    }
    const previousBookmarks = bookmarks;
    const existing = bookmarks.find((b) => b.id === bookmarkId) ?? null;
    setBookmarks((prev) => {
      const next = prev.filter((b) => b.id !== bookmarkId);
      saveUserBookmarks(account, next);
      return next;
    });
    try {
      await api<{ deleted: boolean }>(`bookmarks/${encodeURIComponent(bookmarkId)}`, undefined, 'DELETE');
    } catch (err) {
      setBookmarks(previousBookmarks);
      saveUserBookmarks(account, previousBookmarks);
      throw err;
    }
    return existing;
  }

  async function handleRestoreBookmark(bookmark: SongBookmark): Promise<SongBookmark> {
    const res = await handleCreateBookmark({
      workspaceId: bookmark.workspaceId,
      chartId: bookmark.chartId,
      sectionId: bookmark.sectionId,
      barId: bookmark.barId ?? null,
      title: bookmark.title ?? null,
      note: bookmark.note ?? null,
      targetLabel: bookmark.targetLabel ?? null,
      updateIfExists: true,
    });
    return res.bookmark;
  }

  function handleOpenBookmark(
    bookmark: SongBookmark,
    song: LibrarySong,
    options?: { fromBookmarks?: boolean }
  ) {
    if (bookmark.workspaceId !== activeWorkspace.id && account?.workspaces) {
      const targetWs = account.workspaces.find((w) => w.id === bookmark.workspaceId);
      if (targetWs) {
        handleSelectWorkspace(targetWs);
      }
    }
    setOpenedFromBookmarks(Boolean(options?.fromBookmarks));
    setInitialSectionId(bookmark.sectionId ?? null);
    setLiveViewerOpen(false);
    handleOpenSong(song.title, false, song.mode === 'lyrics' ? 'lyrics' : 'chords', false, null, song.id);
  }

  function handleBackHome() {
    setOpenedFromRecent(false);
    setOpenedFromSetlist(false);
    setOpenedFromHomeCreate(null);
    setReturnSetlistId(null);
    setInitialFolderId(null);
    setInitialAction(null);
    setInitialSongTitle(null);
    setSettingsCategory(null);
    setCurrentToolId(null);
    setCurrentToolOpId(null);
    setCurrentScreen('home');
    syncHistoryUrl('/?view=home');
    saveNavState({
      screen: 'home',
      folderId: null,
      action: null,
      songTitle: null,
      viewingSongTitle: null,
      editingSongTitle: null,
      editingSongId: null,
      openedFromRecent: false,
      openedFromSetlist: false,
      openedFromHomeCreate: null,
    });
  }

  const [pendingLegacyImport, setPendingLegacyImport] = useState<{
    songsCount: number;
    foldersCount: number;
    setlistsCount: number;
  } | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const hydrateAccountSession = useCallback((
    rawAcc: Account | null,
    allowMock: boolean,
    isActive: () => boolean = () => true,
    preferredMode?: 'chords' | 'lyrics'
  ) => {
    setMockAuthEnabled(allowMock);
    if (!rawAcc) {
      try {
        localStorage.removeItem('chordly_cached_session');
        localStorage.removeItem('chordly_returning_user');
      } catch {}
      setSessionVerified(false);
      setAccount(null);
      return;
    }

    const filteredWorkspaces = (rawAcc.workspaces || []).filter((w) => !isTestWorkspace(w.name, w.id));
    const currentAcc: Account = {
      ...rawAcc,
      workspaces: filteredWorkspaces.length ? filteredWorkspaces : DEMO_ACCOUNT.workspaces,
    };
    setSessionVerified(true);
    setAccount(currentAcc);
    if (currentAcc.userId) {
      try {
        localStorage.setItem('chordly_returning_user', '1');
      } catch {}
      void hydrateAndMigrateUserCache(currentAcc.userId);
    }

    const personalWs = currentAcc.workspaces.find((w) => w.kind === 'personal') || currentAcc.workspaces[0];
    const migrationRes = migrateLegacyStorageIfNeeded(currentAcc, personalWs.id);
    if (migrationRes.skippedAmbiguousCount > 0) {
      const summary = inspectLegacyOwnerlessData();
      if (summary.hasAmbiguousData) {
        setPendingLegacyImport({
          songsCount: summary.songsCount,
          foldersCount: summary.foldersCount,
          setlistsCount: summary.setlistsCount,
        });
      }
    }

    const savedWsId = getLastWorkspaceId(currentAcc);
    let pendingApprovedWs: Workspace | undefined;
    try {
      const pendingRaw = localStorage.getItem('chordly_pending_join_request');
      if (pendingRaw) {
        const parsed = JSON.parse(pendingRaw) as { workspaceId?: string };
        if (parsed?.workspaceId) {
          pendingApprovedWs = currentAcc.workspaces.find((w) => w.id === parsed.workspaceId);
          if (pendingApprovedWs) {
            localStorage.removeItem('chordly_pending_join_request');
            setLastWorkspaceId(currentAcc, pendingApprovedWs.id);
          }
        }
      }
    } catch {}
    const resolvedWs =
      pendingApprovedWs ||
      (savedWsId && !isTestWorkspace('', savedWsId) && currentAcc.workspaces.find((w) => w.id === savedWsId)) ||
      personalWs;
    const modeToUse = preferredMode ?? libraryMode;

    setActiveWorkspace(resolvedWs);
    const landing = resolveLandingArea(resolvedWs, modeToUse);
    setLibraryMode(landing.area);
    try {
      localStorage.setItem(
        'chordly_cached_session',
        JSON.stringify({ account: currentAcc, workspaceId: resolvedWs.id })
      );
    } catch {}

    setSongs(loadWorkspaceSongs(currentAcc, resolvedWs, landing.area));
    setFolders(loadWorkspaceFolders(currentAcc, resolvedWs, landing.area));
    setSetlists(loadWorkspaceSetlists(currentAcc, resolvedWs, landing.area));
    setRecentlyOpenedChords(loadWorkspaceRecentlyOpened(currentAcc, resolvedWs, 'chords'));
    setRecentlyOpenedLyrics(loadWorkspaceRecentlyOpened(currentAcc, resolvedWs, 'lyrics'));
    syncSetlistsFromServer(currentAcc, resolvedWs, landing.area, isActive);

    if (landing.area === 'lyrics') {
      api<{ folders?: LibraryFolder[]; charts?: LibrarySong[] }>(`workspaces/${resolvedWs.id}/lyrics`)
        .then((res) => {
          if (isActive() && res) {
            const serverFolders: LibraryFolder[] = (Array.isArray(res.folders) ? res.folders : []).map((f) => ({ ...f, mode: f.mode || 'lyrics' }));
            const serverSongs: LibrarySong[] = (Array.isArray(res.charts) ? res.charts : (Array.isArray((res as any).sheets) ? (res as any).sheets : [])).map((s: LibrarySong) => ({ ...s, mode: 'lyrics' as const }));
            const deletedFolderIds = loadDeletedFolderIds(currentAcc, resolvedWs.id, 'lyrics');
            const cleanFolders = serverFolders.filter((f) => !deletedFolderIds.has(f.id));

            setFolders((prev) => {
              const sMap = new Map(cleanFolders.map((f) => [f.id, f]));
              const merged = [...cleanFolders];
              for (const p of prev) {
                if (!sMap.has(p.id)) merged.push(p);
              }
              saveWorkspaceFolders(currentAcc, resolvedWs.id, merged, 'lyrics');
              return merged;
            });

            setSongs((prev) => {
              const sMap = new Map(serverSongs.map((s) => [s.id, s]));
              const prevMap = new Map(prev.map((p) => [p.id, p]));
              const merged: LibrarySong[] = [];
              for (const serverSong of serverSongs) {
                const localSong = prevMap.get(serverSong.id);
                if (localSong && (localSong.revision || 0) > (serverSong.revision || 0)) {
                  merged.push(localSong);
                } else {
                  merged.push({
                    ...serverSong,
                    key: serverSong.key || (serverSong as any).musical_key || serverSong.content?.key || localSong?.key,
                    bpm: serverSong.bpm || serverSong.content?.bpm || localSong?.bpm,
                    content: serverSong.content || localSong?.content,
                  });
                }
              }
              for (const p of prev) {
                if (!sMap.has(p.id)) merged.push(p);
              }
              saveWorkspaceSongs(currentAcc, resolvedWs.id, merged, 'lyrics');
              return merged;
            });
          }
        })
        .catch(() => {});
    } else {
      api<LibraryFolder[]>(`workspaces/${resolvedWs.id}/folders`)
        .then((serverFolders) => {
          if (isActive() && Array.isArray(serverFolders)) {
            const deletedFolderIds = loadDeletedFolderIds(currentAcc, resolvedWs.id, 'chords');
            const clean = serverFolders.filter((f) => !deletedFolderIds.has(f.id));
            setFolders((prev) => {
              const prevMap = new Map(prev.map((p) => [p.id, p]));
              const sMap = new Map(clean.map((f) => [f.id, f]));
              const merged = clean.map((f) => {
                const local = prevMap.get(f.id);
                const themeId = local?.themeId && local.themeId !== 'worship' && (!f.themeId || f.themeId === 'worship')
                  ? local.themeId
                  : f.themeId;
                const manualOrder = typeof f.manualOrder === 'number' && f.manualOrder > 0
                  ? f.manualOrder
                  : typeof local?.manualOrder === 'number' && local.manualOrder > 0
                    ? local.manualOrder
                    : undefined;
                return {
                  ...f,
                  ...(themeId ? { themeId } : {}),
                  ...(manualOrder !== undefined ? { manualOrder } : {}),
                };
              });
              for (const p of prev) {
                if (!sMap.has(p.id)) merged.push(p);
              }
              saveWorkspaceFolders(currentAcc, resolvedWs.id, merged, 'chords');
              return merged;
            });
          }
        })
        .catch(() => {});

      api<LibrarySong[]>(`workspaces/${resolvedWs.id}/charts`)
        .then((serverCharts) => {
          if (isActive() && Array.isArray(serverCharts)) {
            setSongs((prev) => {
              const sMap = new Map(serverCharts.map((s) => [s.id, s]));
              const prevMap = new Map(prev.map((p) => [p.id, p]));
              const merged: LibrarySong[] = [];
              for (const serverSong of serverCharts) {
                const localSong = prevMap.get(serverSong.id);
                if (localSong && (localSong.revision || 0) > (serverSong.revision || 0)) {
                  merged.push(localSong);
                } else {
                  merged.push({
                    ...serverSong,
                    key: serverSong.key || (serverSong as any).musical_key || serverSong.content?.key || localSong?.key,
                    bpm: serverSong.bpm || serverSong.content?.bpm || localSong?.bpm,
                    content: serverSong.content || localSong?.content,
                  });
                }
              }
              for (const p of prev) {
                if (!sMap.has(p.id)) merged.push(p);
              }
              saveWorkspaceSongs(currentAcc, resolvedWs.id, merged, 'chords');
              return merged;
            });
          }
        })
        .catch(() => {});
    }
  }, [libraryMode, syncSetlistsFromServer]);

  const resetSignedOutState = useCallback(() => {
    setSessionVerified(false);
    setAccount(null);
    setActiveWorkspace(DEMO_ACCOUNT.workspaces[0]);
    setSongs([]);
    setFolders([]);
    setSetlists([]);
    setRecentlyOpenedChords([]);
    setRecentlyOpenedLyrics([]);
    setLiveViewerOpen(false);
    setLiveViewerSession(null);
    setRejoinGuestSession(null);
    setShowLiveManager(false);
    setShowJoinLiveModal(false);
    setCurrentScreen('home');
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleRemoteSignOut = (targetUserId?: string | null) => {
      if (targetUserId && account?.userId && targetUserId !== account.userId) return;
      void clearUserCaches(account?.userId).finally(() => {
        resetSignedOutState();
      });
    };

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
        channel.onmessage = (event) => {
          if (event?.data?.type === 'signed_out') {
            handleRemoteSignOut(event.data.userId);
          }
        };
      }
    } catch {}

    const onStorage = (event: StorageEvent) => {
      if (event.key === SIGNOUT_EVENT_STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue);
          if (parsed?.type === 'signed_out') {
            handleRemoteSignOut(parsed.userId);
          }
        } catch {}
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      try {
        channel?.close();
      } catch {}
    };
  }, [account?.userId]);

  async function handleSignOut(): Promise<boolean> {
    if (isSigningOut) return false;
    setIsSigningOut(true);
    setSignOutError(null);
    const result = await performConfirmedSignOut({
      userId: account?.userId,
      onConfirmed: () => {
        resetSignedOutState();
      },
    });
    setIsSigningOut(false);
    if (!result.ok) {
      setSignOutError(result.error);
      return false;
    }
    return true;
  }
  const showAreaSwitcher = hasBothAreasAccess(activeWorkspace);
  const canManageCurrentArea = canManageArea(activeWorkspace, libraryMode);

  const libraryBackHandlerRef = useRef<(() => boolean) | null>(null);
  const setlistBackHandlerRef = useRef<(() => boolean) | null>(null);

  const registerLibraryBackHandler = useCallback((fn: (() => boolean) | null) => {
    libraryBackHandlerRef.current = fn;
  }, []);

  const registerSetlistBackHandler = useCallback((fn: (() => boolean) | null) => {
    setlistBackHandlerRef.current = fn;
  }, []);

  // Returns true if this back action landed on the Home root, false if still inside a module/subpage/modal
  const handleHierarchicalBack = useCallback((): boolean => {
    if (liveViewerOpen) {
      setLiveViewerOpen(false);
      return currentScreen === 'home' && !showJoinLiveModal && !showLiveManager;
    }
    if (showJoinLiveModal) {
      setShowJoinLiveModal(false);
      return currentScreen === 'home' && !showLiveManager;
    }
    if (showLiveManager) {
      setShowLiveManager(false);
      return currentScreen === 'home';
    }
    if (currentScreen === 'library' && libraryBackHandlerRef.current?.()) {
      return false;
    }
    if (currentScreen === 'setlists' && setlistBackHandlerRef.current?.()) {
      return false;
    }
    const action = resolveHierarchicalBack({
      screen: currentScreen,
      settingsCategory,
      toolId: currentToolId,
      toolOpId: currentToolOpId,
    });
    switch (action.type) {
      case 'close_tool_op':
        handleOpenTools(currentToolId, null);
        return false;
      case 'go_tools_main':
        handleOpenTools(null, null);
        return false;
      case 'go_settings_main':
        handleOpenSettings(null);
        return false;
      case 'go_home':
        handleBackHome();
        return true;
      case 'stay_home':
      default:
        return true;
    }
  }, [liveViewerOpen, showJoinLiveModal, showLiveManager, currentScreen, settingsCategory, currentToolId, currentToolOpId]);

  const hierarchicalBackRef = useRef(handleHierarchicalBack);
  useEffect(() => {
    hierarchicalBackRef.current = handleHierarchicalBack;
  }, [handleHierarchicalBack]);

  const isAtHomeRoot = Boolean(
    account &&
      currentScreen === 'home' &&
      !liveViewerOpen &&
      !showLiveManager &&
      !showJoinLiveModal
  );
  const isAtHomeRootRef = useRef(isAtHomeRoot);
  useEffect(() => {
    isAtHomeRootRef.current = isAtHomeRoot;
  }, [isAtHomeRoot]);

  // Parent-based hierarchical Back handler: keep a guard entry whenever the user is
  // inside any sub-screen/folder/viewer/modal, and allow Back to exit naturally only on Home.
  // Push a trusted (user-activated) history entry when opening overlays/sub-screens
  useEffect(() => {
    if (typeof window === 'undefined' || !account) return;
    const hasUserActivation =
      typeof navigator !== 'undefined' && Boolean((navigator as { userActivation?: { isActive?: boolean } }).userActivation?.isActive);
    if (!isAtHomeRoot && hasUserActivation && (liveViewerOpen || showLiveManager || showJoinLiveModal)) {
      const targetUrl = window.location.pathname + window.location.search + window.location.hash;
      window.history.pushState({ ...(window.history.state || {}), chordlyNavGuard: true }, '', targetUrl || '/?view=home');
    }
  }, [account, isAtHomeRoot, liveViewerOpen, showLiveManager, showJoinLiveModal]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onPopState = () => {
      if (window.history.state?.chordlyEditorGuard || window.history.state?.chordlyFullscreen) return;
      if (isAtHomeRootRef.current) return;
      setPopStateNavigating(true);
      hierarchicalBackRef.current();
      window.setTimeout(() => {
        setPopStateNavigating(false);
      }, 50);
    };

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void loadAccount().then(({ account: loadedAcc, mockAuthEnabled: allowMock }) => {
          hydrateAccountSession(loadedAcc, allowMock);
        });
      }
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [account, currentScreen]);

  // Auto-open live session when navigating directly to `/live/[sessionId]`
  useEffect(() => {
    if (!initialRoute?.liveSessionId || !account || !sessionVerified || !activeWorkspace?.id) return;
    let active = true;
    api<{ session: any }>(`workspaces/${activeWorkspace.id}/live`)
      .then((res) => {
        if (!active) return;
        if (res?.session && res.session.id === initialRoute.liveSessionId) {
          setLiveViewerSession(res.session);
          setLiveViewerOpen(true);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [initialRoute?.liveSessionId, account, sessionVerified, activeWorkspace?.id]);

  function handleOpenLiveSync(targetSetlistOrSongId?: LibrarySetlist | string, targetSongIds?: string[]) {
    if (typeof targetSetlistOrSongId === 'string') {
      setLiveInitialSetlist(null);
      setLiveInitialSongIds([targetSetlistOrSongId]);
    } else {
      setLiveInitialSetlist(targetSetlistOrSongId || null);
      setLiveInitialSongIds(targetSongIds || null);
    }
    setShowLiveManager(true);
  }

  return {
    account,
    setAccount,
    mockAuthEnabled,
    setMockAuthEnabled,
    loading,
    failure,
    notice,
    currentScreen,
    setCurrentScreen,
    initialSetlistId,
    initialPresentId,
    activeWorkspace,
    libraryMode,
    initialFolderId,
    initialAction,
    initialSongTitle,
    openedFromRecent,
    openedFromSetlist,
    openedFromHomeCreate,
    songs,
    folders,
    setlists,
    recentlyOpenedChords,
    recentlyOpenedLyrics,
    isCreateJoinOpen,
    setIsCreateJoinOpen,
    createJoinTab,
    setCreateJoinTab,
    inviteCodeParam,
    isManageBandOpen,
    setIsManageBandOpen,
    managingWorkspace,
    setManagingWorkspace,
    showLiveManager,
    setShowLiveManager,
    liveInitialSetlist,
    setLiveInitialSetlist,
    liveInitialSongIds,
    setLiveInitialSongIds,
    liveViewerSession,
    setLiveViewerSession,
    liveViewerOpen,
    setLiveViewerOpen,
    showJoinLiveModal,
    setShowJoinLiveModal,
    pendingLiveCode,
    setPendingLiveCode,
    rejoinGuestSession,
    setRejoinGuestSession,
    liveNotice,
    setLiveNotice,
    showAreaSwitcher,
    canManageCurrentArea,
    handleSelectWorkspace,
    handleModeChange,
    handleSetlistModeChange,
    handleUpdateSongs,
    handleUpdateFolders,
    handleUpdateSetlists,
    handleDeleteSong,
    handleTrackRecentlyOpened,
    handleBandCreated,
    handleBandJoined,
    handleWorkspaceUpdated,
    handleWorkspaceDeleted,
    handleLeaveWorkspace,
    handleDeleteBand,
    handleLeaveBand,
    handleCreateSetlist,
    handleSaveQuickSetAsSetlist,
    handleOpenLibrary,
    handleCreateSong,
    handleCreateFolder,
    handleOpenSetlists,
    handleOpenSong,
    handleBackToSetlist,
    handleClearOpenedFromSetlist,
    handleClearOpenedFromHomeCreate,
    handleBackHome,
    handleOpenBookmarks,
    handleBackToBookmarks,
    handleOpenBookmark,
    handleCreateBookmark,
    handleUpdateBookmark,
    handleDeleteBookmark,
    handleRestoreBookmark,
    refreshBookmarks,
    bookmarks,
    bookmarksLoading,
    handleOpenFavorites,
    handleToggleFavorite,
    handleRemoveFavorite,
    handleRestoreFavorite,
    handleOpenFavoriteVersion,
    refreshFavorites,
    favorites,
    favoritesLoading,
    bookmarksSearchQuery,
    setBookmarksSearchQuery,
    bookmarksScrollTop,
    setBookmarksScrollTop,
    isOnline,
    openedFromBookmarks,
    setOpenedFromBookmarks,
    initialSectionId,
    setInitialSectionId,
    handleOpenPrintStudio,
    printInitialSongIds,
    setPrintInitialSongIds,
    printInitialSetlistId,
    setPrintInitialSetlistId,
    printStudioType,
    handleOpenTools,
    currentToolId,
    setCurrentToolId,
    currentToolOpId,
    setCurrentToolOpId,
    handleOpenSettings,
    settingsCategory,
    setSettingsCategory,
    handleSignOut,
    completeSignIn: hydrateAccountSession,
    isSigningOut,
    signOutError,
    clearSignOutError: () => setSignOutError(null),
    pendingLegacyImport,
    confirmLegacyImport: () => {
      if (!account) return;
      const personalWs = account.workspaces.find((w) => w.kind === 'personal') || account.workspaces[0];
      if (!personalWs) return;
      migrateLegacyStorageIfNeeded(account, personalWs.id, { allowAmbiguousImport: true });
      setPendingLegacyImport(null);
      setSongs(loadWorkspaceSongs(account, activeWorkspace, libraryMode));
      setFolders(loadWorkspaceFolders(account, activeWorkspace, libraryMode));
    },
    discardLegacyImport: () => {
      discardLegacyOwnerlessData();
      setPendingLegacyImport(null);
    },
    handleOpenLiveSync,
    personalInstrument,
    setPersonalInstrument,
    userPrefs,
    prefsSaveStatus,
    prefsSaveError,
    updateUserPrefs,
    retrySavePrefs,
    capoBySong,
    getSongCapo,
    setSongCapo,
    sessionVerified,
    setSessionVerified,
    registerLibraryBackHandler,
    registerSetlistBackHandler,
    handleHierarchicalBack,
  };
}

type StudioContextValue = ReturnType<typeof useStudioState>;
const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudioOptional() {
  return useContext(StudioContext);
}

export function StudioProvider({
  children,
  initialRoute,
}: {
  children: React.ReactNode;
  initialRoute?: Partial<StudioRouteState>;
}) {
  const value = useStudioState(initialRoute);
  const isBand = value.activeWorkspace.kind === 'band';
  const defaultInstrument = isBand
    ? resolveInstrumentDefault(value.activeWorkspace.instrument)
    : value.personalInstrument;
  return (
    <StudioContext.Provider value={value}>
      <ChartDisplayProvider
        value={{
          defaultInstrument,
          isPersonalWorkspace: !isBand,
          onChangePersonalInstrument: value.setPersonalInstrument,
          capoFret: 0,
          getSongCapo: value.getSongCapo,
          setSongCapo: value.setSongCapo,
          capoDisplayMode: value.userPrefs.capoDisplayMode,
          defaultChartZoom: value.userPrefs.defaultChartZoom,
        }}
      >
        {children}
      </ChartDisplayProvider>
    </StudioContext.Provider>
  );
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error('useStudio must be used inside StudioProvider');
  return ctx;
}
