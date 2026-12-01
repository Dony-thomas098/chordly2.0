'use client';

import type { ChordChartData } from './chord-types';

export interface DraftSnapshot {
  id: string;
  timestamp: number;
  formattedTime: string;
  title: string;
  sectionsCount: number;
  chart: ChordChartData;
}

export interface ActiveEditSession {
  songId: string; // song ID or 'new'
  folderId?: string | null;
  folderName?: string;
  libraryMode?: 'chords' | 'lyrics' | 'lyrics_chords';
  chart: ChordChartData;
  lastModified: number;
  isDirty: boolean;
  songData?: any;
}

const ACTIVE_SESSION_KEY = 'chordly_active_edit_session';
const DRAFT_HISTORY_PREFIX = 'chordly_draft_history_';
const NEW_SONG_MODAL_DRAFT_KEY = 'chordly_draft_new_song_modal';
const LYRICS_EDIT_SESSION_KEY = 'chordly_lyrics_edit_session';

export interface LyricsEditSession {
  workspaceId: string;
  songId: string | 'new';
  title: string;
  content: string;
  linkedChartId?: string | null;
  linkedChartIds?: string[];
  folderId?: string | null;
  lastModified: number;
}

function getStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

/**
 * Saves the current active edit session so a page refresh can pick up right where the user left off.
 */
export function saveActiveSession(session: ActiveEditSession): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(session));
    saveDraftSnapshot(session.chart, session.songId);
  } catch (err) {
    console.warn('Failed to save active edit session to localStorage', err);
  }
}

/**
 * Retrieves the last active edit session (if any).
 */
export function getActiveSession(): ActiveEditSession | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as ActiveEditSession;
    return session;
  } catch {
    return null;
  }
}

/**
 * Clears the active session after an explicit save or discard.
 */
export function clearActiveSession(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(ACTIVE_SESSION_KEY);
  } catch {}
}

/**
 * Saves a timestamped snapshot of the chart into draft history (keeps up to 15 snapshots).
 */
export function saveDraftSnapshot(chart: ChordChartData, songId = 'active'): void {
  const storage = getStorage();
  if (!storage || !chart) return;
  try {
    const key = `${DRAFT_HISTORY_PREFIX}${chart.id || songId || 'default'}`;
    const raw = storage.getItem(key);
    let list: DraftSnapshot[] = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) list = [];

    const now = new Date();
    const formattedTime = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Don't save identical duplicate if last snapshot is less than 3 seconds ago and content identical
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
 * Retrieves the draft history snapshots for a song.
 */
export function getDraftSnapshots(songId = 'active'): DraftSnapshot[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const key = `${DRAFT_HISTORY_PREFIX}${songId || 'default'}`;
    const raw = storage.getItem(key);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Clears the draft history snapshots for a song.
 */
export function clearDraftHistory(songId = 'active'): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const key = `${DRAFT_HISTORY_PREFIX}${songId || 'default'}`;
    storage.removeItem(key);
  } catch {}
}

/**
 * Saves draft content for the New Song modal (lyrics / quick chord input).
 */
export function saveNewSongModalDraft(draft: {
  title: string;
  content: string;
  key?: string;
  bpm?: string;
  folderId?: string;
}): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(NEW_SONG_MODAL_DRAFT_KEY, JSON.stringify(draft));
  } catch {}
}

/**
 * Retrieves draft content for the New Song modal.
 */
export function getNewSongModalDraft(): {
  title: string;
  content: string;
  key?: string;
  bpm?: string;
  folderId?: string;
} | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(NEW_SONG_MODAL_DRAFT_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Clears draft content for the New Song modal.
 */
export function clearNewSongModalDraft(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(NEW_SONG_MODAL_DRAFT_KEY);
  } catch {}
}

export function saveLyricsEditSession(session: LyricsEditSession): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(LYRICS_EDIT_SESSION_KEY, JSON.stringify(session));
  } catch {}
}

export function getLyricsEditSession(): LyricsEditSession | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(LYRICS_EDIT_SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as LyricsEditSession;
    if (!session.workspaceId || !session.songId || typeof session.content !== 'string') return null;
    return session;
  } catch {
    return null;
  }
}

export function clearLyricsEditSession(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(LYRICS_EDIT_SESSION_KEY);
  } catch {}
}
