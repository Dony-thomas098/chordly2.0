'use client';

import type { ChordChartData } from './chord-types';

export type DraftArea = 'chords' | 'lyrics' | 'lyrics_chords';

export interface DraftScope {
  accountId?: string | null;
  workspaceId?: string | null;
  area?: DraftArea | null;
}

export interface DraftSnapshot {
  id: string;
  timestamp: number;
  formattedTime: string;
  title: string;
  sectionsCount: number;
  chart: ChordChartData;
  accountId?: string;
  workspaceId?: string;
  area?: DraftArea;
}

export interface ActiveEditSession {
  songId: string; // song ID or 'new'
  folderId?: string | null;
  folderName?: string;
  libraryMode?: DraftArea;
  accountId?: string;
  workspaceId?: string;
  chart: ChordChartData;
  lastModified: number;
  isDirty: boolean;
  songData?: any;
}

export interface LyricsEditSession {
  accountId?: string;
  workspaceId: string;
  songId: string | 'new';
  title: string;
  content: string;
  linkedChartId?: string | null;
  linkedChartIds?: string[];
  folderId?: string | null;
  lastModified: number;
}

const SCOPED_DRAFT_PREFIX = 'chordly_draft_v2_';
const LEGACY_ACTIVE_SESSION_KEY = 'chordly_active_edit_session';
const LEGACY_DRAFT_HISTORY_PREFIX = 'chordly_draft_history_';
const LEGACY_NEW_SONG_MODAL_DRAFT_KEY = 'chordly_draft_new_song_modal';
const LEGACY_LYRICS_EDIT_SESSION_KEY = 'chordly_lyrics_edit_session';

function getStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

function normalizeScope(scope?: DraftScope): { accountId: string; workspaceId: string; area: DraftArea } | null {
  if (!scope) {
    return null;
  }
  const accountId = scope.accountId?.trim();
  const workspaceId = scope.workspaceId?.trim();
  if (!accountId || !workspaceId) return null;
  const area: DraftArea = scope.area === 'lyrics' || scope.area === 'lyrics_chords' ? scope.area : 'chords';
  return { accountId, workspaceId, area };
}

function scopePrefix(scope: { accountId: string; workspaceId: string; area: DraftArea }): string {
  return `${SCOPED_DRAFT_PREFIX}u_${scope.accountId}_ws_${scope.workspaceId}_${scope.area}_`;
}

function activeSessionKey(scope?: DraftScope): string | null {
  const s = normalizeScope(scope);
  if (s) return `${scopePrefix(s)}active_session`;
  return scope === undefined ? `${SCOPED_DRAFT_PREFIX}ephemeral_active_session` : null;
}

function draftHistoryKey(songId: string, scope?: DraftScope): string | null {
  const s = normalizeScope(scope);
  if (s) return `${scopePrefix(s)}history_${songId || 'default'}`;
  return scope === undefined ? `${SCOPED_DRAFT_PREFIX}ephemeral_history_${songId || 'default'}` : null;
}

function newSongModalKey(scope?: DraftScope): string | null {
  const s = normalizeScope(scope);
  if (s) return `${scopePrefix(s)}new_song_modal`;
  return scope === undefined ? `${SCOPED_DRAFT_PREFIX}ephemeral_new_song_modal` : null;
}

function lyricsSessionKey(scope?: DraftScope): string | null {
  const s = normalizeScope(scope);
  if (s) return `${scopePrefix(s)}lyrics_session`;
  return scope === undefined ? `${SCOPED_DRAFT_PREFIX}ephemeral_lyrics_session` : null;
}

/**
 * Discards any unverifiable legacy global drafts that lack account/workspace ownership.
 */
export function purgeUnscopedLegacyDrafts(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (!k) continue;
      if (
        k === LEGACY_ACTIVE_SESSION_KEY ||
        k === LEGACY_NEW_SONG_MODAL_DRAFT_KEY ||
        k === LEGACY_LYRICS_EDIT_SESSION_KEY ||
        k.startsWith(LEGACY_DRAFT_HISTORY_PREFIX) ||
        k.startsWith(`${SCOPED_DRAFT_PREFIX}ephemeral_`)
      ) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
  } catch {}
}

/**
 * Removes all scoped drafts belonging to an account (and any legacy global drafts).
 */
export function clearAllDraftsForAccount(accountId?: string | null): void {
  const storage = getStorage();
  if (!storage) return;
  purgeUnscopedLegacyDrafts();
  if (!accountId) return;
  try {
    const prefix = `${SCOPED_DRAFT_PREFIX}u_${accountId}_`;
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(prefix)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
  } catch {}
}

/**
 * Removes all scoped drafts belonging to a specific workspace for an account.
 */
export function clearAllDraftsForWorkspace(accountId?: string | null, workspaceId?: string | null): void {
  const storage = getStorage();
  if (!storage || !accountId || !workspaceId) return;
  try {
    const prefix = `${SCOPED_DRAFT_PREFIX}u_${accountId}_ws_${workspaceId}_`;
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(prefix)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
  } catch {}
}

/**
 * Saves the current active edit session so a page refresh can pick up right where the user left off.
 */
export function saveActiveSession(session: ActiveEditSession, scope?: DraftScope): void {
  const storage = getStorage();
  const effectiveScope: DraftScope | undefined =
    scope ??
    (session.accountId && session.workspaceId
      ? { accountId: session.accountId, workspaceId: session.workspaceId, area: session.libraryMode }
      : undefined);
  const key = activeSessionKey(effectiveScope);
  if (!storage || !key) return;
  const s = normalizeScope(effectiveScope);
  const payload: ActiveEditSession = {
    ...session,
    accountId: s?.accountId ?? session.accountId,
    workspaceId: s?.workspaceId ?? session.workspaceId,
    libraryMode: s?.area ?? session.libraryMode,
  };
  try {
    storage.setItem(key, JSON.stringify(payload));
    saveDraftSnapshot(session.chart, session.songId, effectiveScope);
  } catch (err) {
    console.warn('Failed to save active edit session to localStorage', err);
  }
}

/**
 * Retrieves the last active edit session (if any) matching the requested scope.
 */
export function getActiveSession(scope?: DraftScope): ActiveEditSession | null {
  const storage = getStorage();
  const key = activeSessionKey(scope);
  if (!storage || !key) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const session = JSON.parse(raw) as ActiveEditSession;
    const s = normalizeScope(scope);
    if (s) {
      if (session.accountId !== s.accountId || session.workspaceId !== s.workspaceId) {
        storage.removeItem(key);
        return null;
      }
      if (session.libraryMode && session.libraryMode !== s.area) {
        return null;
      }
    }
    return session;
  } catch {
    return null;
  }
}

/**
 * Clears the active session after an explicit save or discard.
 */
export function clearActiveSession(scope?: DraftScope): void {
  const storage = getStorage();
  const key = activeSessionKey(scope);
  if (!storage || !key) return;
  try {
    storage.removeItem(key);
  } catch {}
}

/**
 * Saves a timestamped snapshot of the chart into draft history (keeps up to 15 snapshots).
 */
export function saveDraftSnapshot(chart: ChordChartData, songId = 'active', scope?: DraftScope): void {
  const storage = getStorage();
  const key = draftHistoryKey(chart?.id || songId || 'default', scope);
  if (!storage || !chart || !key) return;
  const s = normalizeScope(scope);
  try {
    const raw = storage.getItem(key);
    let list: DraftSnapshot[] = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) list = [];

    const now = new Date();
    const formattedTime = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const last = list[0];
    if (last && JSON.stringify(last.chart) === JSON.stringify(chart)) {
      return;
    }

    const snapshot: DraftSnapshot = {
      id: 'snap_' + Math.random().toString(36).substring(2, 9),
      timestamp: Date.now(),
      formattedTime,
      title: chart.title || 'Untitled',
      sectionsCount: chart.sections?.length || 0,
      chart: JSON.parse(JSON.stringify(chart)),
      ...(s ? { accountId: s.accountId, workspaceId: s.workspaceId, area: s.area } : {}),
    };

    list.unshift(snapshot);
    if (list.length > 15) {
      list = list.slice(0, 15);
    }

    storage.setItem(key, JSON.stringify(list));
  } catch (err) {
    console.warn('Failed to save draft snapshot', err);
  }
}

/**
 * Retrieves the draft history snapshots for a song within the requested scope.
 */
export function getDraftSnapshots(songId = 'active', scope?: DraftScope): DraftSnapshot[] {
  const storage = getStorage();
  const key = draftHistoryKey(songId || 'default', scope);
  if (!storage || !key) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const s = normalizeScope(scope);
    if (s) {
      return list.filter(
        (item) => item && item.accountId === s.accountId && item.workspaceId === s.workspaceId
      );
    }
    return list;
  } catch {
    return [];
  }
}

/**
 * Clears the draft history snapshots for a song within the requested scope.
 */
export function clearDraftHistory(songId = 'active', scope?: DraftScope): void {
  const storage = getStorage();
  const key = draftHistoryKey(songId || 'default', scope);
  if (!storage || !key) return;
  try {
    storage.removeItem(key);
  } catch {}
}

/**
 * Saves draft content for the New Song modal (lyrics / quick chord input).
 */
export function saveNewSongModalDraft(
  draft: {
    title: string;
    content: string;
    key?: string;
    bpm?: string;
    folderId?: string;
    accountId?: string;
    workspaceId?: string;
    area?: DraftArea;
  },
  scope?: DraftScope
): void {
  const storage = getStorage();
  const effectiveScope: DraftScope | undefined =
    scope ??
    (draft.accountId && draft.workspaceId
      ? { accountId: draft.accountId, workspaceId: draft.workspaceId, area: draft.area }
      : undefined);
  const key = newSongModalKey(effectiveScope);
  if (!storage || !key) return;
  const s = normalizeScope(effectiveScope);
  try {
    storage.setItem(
      key,
      JSON.stringify({
        ...draft,
        ...(s ? { accountId: s.accountId, workspaceId: s.workspaceId, area: s.area } : {}),
      })
    );
  } catch {}
}

/**
 * Retrieves draft content for the New Song modal within the requested scope.
 */
export function getNewSongModalDraft(scope?: DraftScope): {
  title: string;
  content: string;
  key?: string;
  bpm?: string;
  folderId?: string;
} | null {
  const storage = getStorage();
  const key = newSongModalKey(scope);
  if (!storage || !key) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const s = normalizeScope(scope);
    if (s && (parsed.accountId !== s.accountId || parsed.workspaceId !== s.workspaceId)) {
      storage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Clears draft content for the New Song modal within the requested scope.
 */
export function clearNewSongModalDraft(scope?: DraftScope): void {
  const storage = getStorage();
  const key = newSongModalKey(scope);
  if (!storage || !key) return;
  try {
    storage.removeItem(key);
  } catch {}
}

export function saveLyricsEditSession(session: LyricsEditSession, scope?: DraftScope): void {
  const storage = getStorage();
  const effectiveScope: DraftScope | undefined =
    scope ??
    (session.accountId && session.workspaceId
      ? { accountId: session.accountId, workspaceId: session.workspaceId, area: 'lyrics' }
      : undefined);
  const key = lyricsSessionKey(effectiveScope);
  if (!storage || !key) return;
  const s = normalizeScope(effectiveScope);
  try {
    storage.setItem(
      key,
      JSON.stringify({
        ...session,
        accountId: s?.accountId ?? session.accountId,
        workspaceId: s?.workspaceId ?? session.workspaceId,
      })
    );
  } catch {}
}

export function getLyricsEditSession(scope?: DraftScope): LyricsEditSession | null {
  const storage = getStorage();
  const key = lyricsSessionKey(scope);
  if (!storage || !key) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const session = JSON.parse(raw) as LyricsEditSession;
    if (!session.workspaceId || !session.songId || typeof session.content !== 'string') return null;
    const s = normalizeScope(scope);
    if (s && (session.accountId !== s.accountId || session.workspaceId !== s.workspaceId)) {
      storage.removeItem(key);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function clearLyricsEditSession(scope?: DraftScope): void {
  const storage = getStorage();
  const key = lyricsSessionKey(scope);
  if (!storage || !key) return;
  try {
    storage.removeItem(key);
  } catch {}
}
