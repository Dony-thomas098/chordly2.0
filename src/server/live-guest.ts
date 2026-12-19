/**
 * live-guest.ts — Server-side helpers for Live Sync session codes & guest access.
 *
 * Enforces strict guest isolation:
 *  - Guests authenticate via join code once and are persisted per-session.
 *  - Guests receive ONLY the current song's chart + linked lyric sheet,
 *    never the full queue, join code, band members, or library.
 *  - Ending or expiring a session revokes all guest access immediately.
 */

import { adminClient } from '../lib/supabase/admin';
import { ApiError } from './http';
import {
  archiveLiveSession,
  getActiveGuestSessionForUser,
  getGuestAccess,
  getLiveSession,
  getLiveSessionByJoinCode,
  grantGuestAccess,
  hydrateLiveSessionCache,
  normalizeJoinCode,
  revokeGuestAccess,
  updateGuestPreferredView,
  type LiveGuestAccess,
  type LiveSessionMeta,
} from './live-store';
import { loadWorkspaceData } from './workspace-store';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface GuestChartPayload {
  id: string;
  title: string;
  revision: number;
  key?: string;
  bpm?: string;
  timeSignature?: string;
  mode?: 'chords' | 'lyrics';
  lyrics?: string;
  content: any;
}

export interface GuestSessionSnapshot {
  id: string;
  workspaceId: string;
  name: string;
  index: number;
  count: number;
  revision: number;
  paused: boolean;
  host: false;
  isGuest: true;
  isBackupHost: false;
  canTakeOver: false;
  queuedChartIds: [];
  sectionId: string | null;
  sectionLine: number | null;
  sectionCueRevision: number | null;
  preferredView: 'chords' | 'lyrics';
  chart: GuestChartPayload | null;
}

async function fetchSessionFromDbById(sessionId: string): Promise<LiveSessionMeta | null> {
  const db = adminClient();
  if (!db || !UUID_REGEX.test(sessionId)) return null;
  const { data } = await db
    .from('live_sessions')
    .select('*')
    .eq('id', sessionId)
    .is('deleted_at', null)
    .maybeSingle();
  if (!data || data.deleted_at) return null;
  if (data.expires_at && new Date(data.expires_at).getTime() <= Date.now()) {
    return null;
  }
  const now = new Date().toISOString();
  return hydrateLiveSessionCache({
    sessionId: data.id,
    workspaceId: data.workspace_id,
    hostUserId: data.host_id,
    paused: false,
    createdAt: data.created_at || now,
    lastActivityAt: data.updated_at || now,
    expiresAt: data.expires_at || undefined,
    joinCode: data.join_code || null,
    name: data.setlist_name,
    songs: Array.isArray(data.songs) ? data.songs : [],
    songIndex: data.song_index || 1,
    revision: data.revision || 1,
    backupHostId: data.backup_host_id || null,
    sectionId: data.section_id || null,
    sectionLine: data.section_line || null,
    sectionCueRevision: data.section_cue_revision || null,
    hostLastSeenAt: data.host_last_seen_at || now,
    overrides: data.overrides && typeof data.overrides === 'object' ? data.overrides : undefined,
  });
}

async function fetchSessionFromDbByCode(code: string): Promise<LiveSessionMeta | null> {
  const db = adminClient();
  if (!db) return null;
  const normalized = normalizeJoinCode(code);
  if (!normalized) return null;
  const { data } = await db
    .from('live_sessions')
    .select('*')
    .eq('join_code', normalized)
    .is('deleted_at', null)
    .maybeSingle();
  if (!data || data.deleted_at) return null;
  if (data.expires_at && new Date(data.expires_at).getTime() <= Date.now()) {
    return null;
  }
  const now = new Date().toISOString();
  return hydrateLiveSessionCache({
    sessionId: data.id,
    workspaceId: data.workspace_id,
    hostUserId: data.host_id,
    paused: false,
    createdAt: data.created_at || now,
    lastActivityAt: data.updated_at || now,
    expiresAt: data.expires_at || undefined,
    joinCode: data.join_code,
    name: data.setlist_name,
    songs: Array.isArray(data.songs) ? data.songs : [],
    songIndex: data.song_index || 1,
    revision: data.revision || 1,
    backupHostId: data.backup_host_id || null,
    sectionId: data.section_id || null,
    sectionLine: data.section_line || null,
    sectionCueRevision: data.section_cue_revision || null,
    hostLastSeenAt: data.host_last_seen_at || now,
    overrides: data.overrides && typeof data.overrides === 'object' ? data.overrides : undefined,
  });
}

async function fetchCurrentChartForGuest(
  meta: LiveSessionMeta,
  indexOverride?: number
): Promise<GuestChartPayload | null> {
  const songs = meta.songs || [];
  const targetIndex = indexOverride ?? (meta.songIndex || 1);
  const idx = Math.max(1, Math.min(targetIndex, Math.max(1, songs.length)));
  const currentChartId = songs[idx - 1];
  if (!currentChartId) return null;

  // 1. Check Supabase Postgres if configured and UUID workspace
  const db = adminClient();
  if (db && UUID_REGEX.test(meta.workspaceId) && UUID_REGEX.test(currentChartId)) {
    const [{ data: chartRow }, { data: lyricRow }] = await Promise.all([
      db
        .from('charts')
        .select('id,title,revision,musical_key,bpm,content')
        .eq('workspace_id', meta.workspaceId)
        .eq('id', currentChartId)
        .is('trashed_at', null)
        .maybeSingle(),
      db
        .from('lyric_sheets')
        .select('id,title,lyrics')
        .eq('workspace_id', meta.workspaceId)
        .eq('chart_id', currentChartId)
        .is('trashed_at', null)
        .maybeSingle(),
    ]);

    // Check for session-scoped live override
  const override = meta.overrides?.[currentChartId];
  if (override) {
    return {
      id: currentChartId,
      title: override.title || chartRow?.title || lyricRow?.title || 'Chart',
      revision: override.revision || chartRow?.revision || 1,
      key: override.key || chartRow?.musical_key || undefined,
      bpm: override.bpm || (chartRow?.bpm ? String(chartRow.bpm) : undefined),
      mode: override.lyrics ? 'lyrics' : 'chords',
      lyrics: override.lyrics !== undefined ? override.lyrics : (lyricRow?.lyrics || undefined),
      content: override.content || chartRow?.content || { sections: [] },
    };
  }

  if (chartRow) {
      return {
        id: chartRow.id,
        title: chartRow.title,
        revision: chartRow.revision || 1,
        key: chartRow.musical_key || chartRow.content?.key,
        bpm: chartRow.bpm || chartRow.content?.bpm,
        timeSignature: chartRow.content?.timeSignature,
        mode: 'chords',
        lyrics: lyricRow?.lyrics || undefined,
        content: chartRow.content || { sections: [] },
      };
    }
  }

  // 2. Fallback to in-memory workspace-store (for non-UUID / test / demo workspaces)
  const wsData = loadWorkspaceData(meta.workspaceId);
  const chartDoc = wsData.charts.find((c) => c.id === currentChartId && !c.trashed_at);
  if (!chartDoc) return null;

  const matchingLyric = wsData.charts.find(
    (c) =>
      !c.trashed_at &&
      (c.mode === 'lyrics' || Boolean(c.lyrics)) &&
      (c.chart_id === chartDoc.id ||
        c.id === (chartDoc as any).linkedLyricSheetId ||
        c.title.toLowerCase().trim() === chartDoc.title.toLowerCase().trim())
  );

  const matchingChord = wsData.charts.find(
    (c) =>
      !c.trashed_at &&
      c.mode !== 'lyrics' &&
      (chartDoc.chart_id === c.id ||
        (c as any).linkedLyricSheetId === chartDoc.id ||
        c.title.toLowerCase().trim() === chartDoc.title.toLowerCase().trim())
  );

  const memOverride = meta.overrides?.[currentChartId];
  return {
    id: chartDoc.id,
    title: memOverride?.title || chartDoc.title,
    revision: memOverride?.revision || chartDoc.revision || 1,
    key: memOverride?.key || chartDoc.key || chartDoc.content?.key || matchingChord?.key || matchingChord?.content?.key,
    bpm: memOverride?.bpm || chartDoc.bpm || chartDoc.content?.bpm || matchingChord?.bpm || matchingChord?.content?.bpm,
    timeSignature: memOverride?.timeSignature || chartDoc.timeSignature || chartDoc.content?.timeSignature || matchingChord?.timeSignature,
    mode: chartDoc.mode || (memOverride?.lyrics || chartDoc.lyrics ? 'lyrics' : 'chords'),
    lyrics: memOverride?.lyrics !== undefined ? memOverride.lyrics : (chartDoc.lyrics || matchingLyric?.lyrics || undefined),
    content: memOverride?.content || chartDoc.content || matchingChord?.content || { sections: [] },
  };
}

export async function buildGuestSnapshot(
  meta: LiveSessionMeta,
  guest: LiveGuestAccess
): Promise<GuestSessionSnapshot> {
  const songs = meta.songs || [];
  const idx = Math.max(1, Math.min(meta.songIndex || 1, Math.max(1, songs.length)));
  const chart = await fetchCurrentChartForGuest(meta);

  return {
    id: meta.sessionId,
    workspaceId: meta.workspaceId,
    name: meta.name || 'Live Session',
    index: idx,
    count: songs.length,
    revision: meta.revision || 1,
    paused: Boolean(meta.paused),
    host: false,
    isGuest: true,
    isBackupHost: false,
    canTakeOver: false,
    queuedChartIds: [],
    sectionId: meta.sectionId ?? null,
    sectionLine: meta.sectionLine ?? null,
    sectionCueRevision: meta.sectionCueRevision ?? null,
    preferredView: guest.preferredView,
    chart,
  };
}

export async function joinLiveSessionByCode(
  userId: string,
  rawCode: string
): Promise<{ session: GuestSessionSnapshot }> {
  const normalized = normalizeJoinCode(rawCode);
  if (normalized.length < 4) {
    throw new ApiError(400, 'invalid_input');
  }

  let meta = getLiveSessionByJoinCode(normalized);
  if (adminClient()) {
    const fresh = await fetchSessionFromDbByCode(normalized);
    if (fresh) {
      meta = fresh;
    } else if (meta && UUID_REGEX.test(meta.workspaceId)) {
      archiveLiveSession(meta.sessionId);
      meta = null;
    }
  } else if (!meta) {
    meta = await fetchSessionFromDbByCode(normalized);
  }
  if (!meta || meta.archived) {
    throw new ApiError(410, 'live_session_ended');
  }

  const guest = grantGuestAccess({
    sessionId: meta.sessionId,
    workspaceId: meta.workspaceId,
    userId,
  });

  return { session: await buildGuestSnapshot(meta, guest) };
}

export async function getGuestRejoinSession(
  userId: string
): Promise<{ session: GuestSessionSnapshot | null }> {
  const db = adminClient();
  let active = getActiveGuestSessionForUser(userId);

  if (db && UUID_REGEX.test(userId)) {
    const { data: guestRows } = await db
      .from('live_session_guests')
      .select('session_id, workspace_id, user_id, preferred_view, joined_at, last_seen_at')
      .eq('user_id', userId)
      .order('last_seen_at', { ascending: false })
      .limit(1);

    const row = guestRows?.[0];
    if (!row) {
      if (active) {
        revokeGuestAccess(active.session.sessionId, userId);
      }
      return { session: null };
    }

    const meta = await fetchSessionFromDbById(row.session_id);
    if (!meta || meta.archived || row.workspace_id !== meta.workspaceId) {
      if (active) {
        revokeGuestAccess(active.session.sessionId, userId);
      }
      return { session: null };
    }

    const guest = grantGuestAccess({
      sessionId: meta.sessionId,
      workspaceId: meta.workspaceId,
      userId,
      preferredView: row.preferred_view === 'lyrics' ? 'lyrics' : 'chords',
    });
    active = { session: meta, guest };
  }

  if (!active || active.guest.workspaceId !== active.session.workspaceId) {
    return { session: null };
  }
  return { session: await buildGuestSnapshot(active.session, active.guest) };
}

export async function getGuestSessionState(
  userId: string,
  sessionId: string,
  previewIndex?: number
): Promise<{ session: GuestSessionSnapshot | null; ended: boolean; previewChart?: GuestChartPayload | null }> {
  const db = adminClient();
  let meta = getLiveSession(sessionId);
  if (!meta) {
    meta = await fetchSessionFromDbById(sessionId);
  } else if (db && UUID_REGEX.test(sessionId)) {
    // Refresh latest song/section state from Postgres if configured
    const fresh = await fetchSessionFromDbById(sessionId);
    if (fresh) {
      meta = { ...fresh, paused: meta.paused, joinCode: meta.joinCode ?? fresh.joinCode };
    } else {
      const { data: rowCheck } = await db
        .from('live_sessions')
        .select('deleted_at, expires_at')
        .eq('id', sessionId)
        .maybeSingle();
      if (rowCheck?.deleted_at || (rowCheck?.expires_at && new Date(rowCheck.expires_at).getTime() <= Date.now())) {
        archiveLiveSession(sessionId);
        return { session: null, ended: true };
      }
      if (!rowCheck && UUID_REGEX.test(meta.workspaceId)) {
        archiveLiveSession(sessionId);
        return { session: null, ended: true };
      }
    }
  }

  if (!meta || meta.archived) {
    return { session: null, ended: true };
  }

  let guest = getGuestAccess(sessionId, userId);
  if (db && UUID_REGEX.test(sessionId) && UUID_REGEX.test(userId)) {
    const { data: row } = await db
      .from('live_session_guests')
      .select('session_id, workspace_id, user_id, preferred_view')
      .eq('session_id', sessionId)
      .eq('user_id', userId)
      .maybeSingle();
    if (!row || row.workspace_id !== meta.workspaceId) {
      revokeGuestAccess(sessionId, userId);
      throw new ApiError(403, 'forbidden');
    }
    guest = grantGuestAccess({
      sessionId,
      workspaceId: row.workspace_id,
      userId,
      preferredView: row.preferred_view === 'lyrics' ? 'lyrics' : 'chords',
    });
  }

  if (!guest || guest.workspaceId !== meta.workspaceId) {
    throw new ApiError(403, 'forbidden');
  }

  const snapshot = await buildGuestSnapshot(meta, guest);
  if (previewIndex && previewIndex >= 1 && previewIndex <= (meta.songs?.length || 1)) {
    const previewChart = await fetchCurrentChartForGuest(meta, previewIndex);
    return { session: snapshot, ended: false, previewChart };
  }
  return { session: snapshot, ended: false };
}

export async function setGuestPreferredView(
  userId: string,
  sessionId: string,
  viewMode: 'chords' | 'lyrics'
): Promise<{ preferredView: 'chords' | 'lyrics' }> {
  const state = await getGuestSessionState(userId, sessionId);
  if (state.ended || !state.session) {
    throw new ApiError(410, 'live_session_ended');
  }
  const updated = updateGuestPreferredView(sessionId, userId, viewMode);
  if (!updated) {
    throw new ApiError(403, 'forbidden');
  }
  return { preferredView: updated.preferredView };
}

export function leaveGuestSession(userId: string, sessionId: string): void {
  revokeGuestAccess(sessionId, userId);
}
