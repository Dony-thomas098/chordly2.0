/**
 * live-store.ts — Server-side store for Live Sync session state.
 *
 * Uses an in-memory cache (serving as the Vitest test double and low-latency
 * read cache) with write-through persistence to Supabase Postgres (`live_sessions`)
 * when database credentials are configured. No filesystem `.data` JSON files are used.
 */

import { randomInt } from 'node:crypto';
import { adminClient } from '../lib/supabase/admin';

export const LIVE_RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const JOIN_CODE_LENGTH = 8;

export function normalizeJoinCode(raw: string): string {
  return String(raw || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export interface LiveOverride {
  chartId: string;
  title?: string;
  content?: any;
  key?: string;
  bpm?: string;
  timeSignature?: string;
  lyrics?: string;
  revision: number;
  updatedAt: string;
  publishedBy: string;
}

export interface LiveSessionMeta {
  sessionId: string;
  workspaceId: string;
  hostUserId: string;
  /** paused by host – session is live but playback suspended */
  paused: boolean;
  pausedAt?: string | null;
  createdAt: string;
  lastActivityAt: string;
  /** ISO string – session becomes unrecoverable after this */
  expiresAt: string;
  /** archived sessions remain inactive and skip recovery prompts */
  archived: boolean;
  /** Unique, hard-to-guess join code for this specific session */
  joinCode?: string | null;
  /** Optional full session fields */
  name?: string;
  songs?: string[];
  songIndex?: number;
  revision?: number;
  backupHostId?: string | null;
  handoffRequestedBy?: string | null;
  hostLastSeenAt?: string;
  sectionId?: string | null;
  sectionLine?: number | null;
  sectionCueRevision?: number | null;
  /** key: `${userId}:${connectionId}` -> last seen ISO */
  presence?: Record<string, { userId: string; musicalRole?: string; seenAt: string }>;
  /** Session-scoped live overrides (chords and lyrics) */
  overrides?: Record<string, LiveOverride>;
}

export interface LiveMemberRecovery {
  sessionId: string;
  workspaceId: string;
  userId: string;
  /** 'host' | 'backup' | 'member' */
  role: string;
  lastSongId?: string | null;
  lastSectionId?: string | null;
  lastBar?: number | null;
  lastRevision?: number | null;
  lastSeenAt: string;
}

export interface LiveGuestAccess {
  sessionId: string;
  workspaceId: string;
  userId: string;
  preferredView: 'chords' | 'lyrics';
  joinedAt: string;
  lastSeenAt: string;
}

export interface LivePresenceRow {
  sessionId: string;
  workspaceId: string;
  connectionKey: string;
  userId: string;
  musicalRole: 'instrument' | 'singer';
  seenAt: string;
}

interface LiveStoreData {
  sessions: Record<string, LiveSessionMeta>;
  /** key: `${sessionId}:${userId}` */
  memberRecovery: Record<string, LiveMemberRecovery>;
  /** key: `${sessionId}:${userId}` */
  guestAccess: Record<string, LiveGuestAccess>;
  /** Per-session presence rows keyed by `${sessionId}:${connectionKey}` (avoids hot single-record writes) */
  presenceRows: Record<string, LivePresenceRow>;
}

let cache: LiveStoreData | null = null;
const pendingWrites = new Set<Promise<void>>();

function trackWrite(promise: Promise<void>): void {
  pendingWrites.add(promise);
  void promise.finally(() => {
    pendingWrites.delete(promise);
  });
}

/**
 * Awaits all in-flight Postgres writes from live-store mutations.
 */
export async function flushLiveStoreWrites(): Promise<void> {
  if (pendingWrites.size === 0) return;
  await Promise.allSettled([...pendingWrites]);
}

function load(): LiveStoreData {
  if (!cache) {
    cache = { sessions: {}, memberRecovery: {}, guestAccess: {}, presenceRows: {} };
  }
  return cache;
}

function persistSessionToDb(session: LiveSessionMeta): void {
  const db = adminClient();
  if (!db) return;
  if (!UUID_REGEX.test(session.workspaceId) || !UUID_REGEX.test(session.sessionId)) return;

  const isExpired = new Date(session.expiresAt).getTime() <= Date.now();
  if (session.archived || isExpired) {
    trackWrite(
      Promise.resolve(
        db
          .from('live_sessions')
          .update({ deleted_at: new Date().toISOString(), join_code: null, expires_at: session.expiresAt })
          .eq('id', session.sessionId)
      ).then(({ error }) => {
        if (error) console.error('[live-store] Failed to archive in Postgres:', error.message);
      })
    );
    return;
  }

  const songs = (session.songs || []).filter((id) => UUID_REGEX.test(id));
  if (!UUID_REGEX.test(session.hostUserId)) return;

  trackWrite(
    (async () => {
      const updatePayload: Record<string, unknown> = {
        host_id: session.hostUserId,
        setlist_name: session.name || 'Live Session',
        revision: session.revision || 1,
        expires_at: session.expiresAt,
        overrides: session.overrides ?? {},
      };
      if (session.joinCode) {
        updatePayload.join_code = session.joinCode;
      }
      if (songs.length > 0) {
        updatePayload.songs = songs;
        updatePayload.song_index = Math.max(1, Math.min(session.songIndex || 1, songs.length));
      }

      // Never resurrect an already-deleted/archived session: update only if deleted_at is null
      let { data: updated, error: updateErr } = await db
        .from('live_sessions')
        .update(updatePayload)
        .eq('id', session.sessionId)
        .eq('workspace_id', session.workspaceId)
        .is('deleted_at', null)
        .select('id')
        .maybeSingle();

      if (updateErr && updateErr.message?.includes('overrides')) {
        const fallbackPayload = { ...updatePayload };
        delete fallbackPayload.overrides;
        ({ data: updated, error: updateErr } = await db
          .from('live_sessions')
          .update(fallbackPayload)
          .eq('id', session.sessionId)
          .eq('workspace_id', session.workspaceId)
          .is('deleted_at', null)
          .select('id')
          .maybeSingle());
      }

      if (updateErr) {
        console.error('[live-store] Failed to update in Postgres:', updateErr.message);
        return;
      }
      if (!updated) {
        if (songs.length === 0) return;
        // Only insert if no deleted row with this id exists
        const { data: existingRow } = await db
          .from('live_sessions')
          .select('id, deleted_at')
          .eq('id', session.sessionId)
          .maybeSingle();
        if (existingRow?.deleted_at) {
          return;
        }
        const { error: insertErr } = await db
          .from('live_sessions')
          .upsert(
            {
              workspace_id: session.workspaceId,
              id: session.sessionId,
              host_id: session.hostUserId,
              setlist_name: session.name || 'Live Session',
              songs,
              song_index: Math.max(1, Math.min(session.songIndex || 1, songs.length)),
              revision: session.revision || 1,
              join_code: session.joinCode ?? null,
              expires_at: session.expiresAt,
              deleted_at: null,
            },
            { onConflict: 'workspace_id' }
          );
        if (insertErr) {
          console.error('[live-store] Failed to insert in Postgres:', insertErr.message);
        }
      }
    })()
  );
}

function gc() {
  if (!cache) return;
  const now = Date.now();
  for (const [id, session] of Object.entries(cache.sessions)) {
    if (!session.archived && new Date(session.expiresAt).getTime() < now) {
      const archived = { ...session, archived: true };
      cache.sessions[id] = archived;
      persistSessionToDb(archived);
    }
  }
  for (const key of Object.keys(cache.memberRecovery)) {
    const rec = cache.memberRecovery[key];
    const session = cache.sessions[rec.sessionId];
    if (session?.archived) {
      delete cache.memberRecovery[key];
    }
  }
  for (const key of Object.keys(cache.guestAccess)) {
    const guest = cache.guestAccess[key];
    const session = cache.sessions[guest.sessionId];
    if (!session || session.archived) {
      delete cache.guestAccess[key];
    }
  }
  for (const key of Object.keys(cache.presenceRows)) {
    const row = cache.presenceRows[key];
    const session = cache.sessions[row.sessionId];
    if (!session || session.archived) {
      delete cache.presenceRows[key];
    }
  }
}

export function resetLiveStoreForTests(): void {
  cache = { sessions: {}, memberRecovery: {}, guestAccess: {}, presenceRows: {} };
}

/**
 * Upserts a per-session presence row without mutating the hot live_sessions record.
 */
export function upsertLivePresenceRow(row: Omit<LivePresenceRow, 'seenAt'> & { seenAt?: string }): void {
  const data = load();
  const seenAt = row.seenAt ?? new Date().toISOString();
  const key = `${row.sessionId}:${row.connectionKey}`;
  data.presenceRows[key] = { ...row, seenAt };

  const db = adminClient();
  if (db && UUID_REGEX.test(row.sessionId) && UUID_REGEX.test(row.workspaceId) && UUID_REGEX.test(row.userId)) {
    trackWrite(
      Promise.resolve(
        db.from('live_presence').upsert(
          {
            session_id: row.sessionId,
            workspace_id: row.workspaceId,
            user_id: row.userId,
            connection_id: row.connectionKey,
            musical_role: row.musicalRole,
            seen_at: seenAt,
          },
          { onConflict: 'session_id,connection_id' }
        )
      ).then(({ error }) => {
        if (error) console.error('[live-store] Failed to upsert live_presence:', error.message);
      })
    );
  }
}

export function removeLivePresenceRow(sessionId: string, connectionKey: string): void {
  const data = load();
  delete data.presenceRows[`${sessionId}:${connectionKey}`];

  const db = adminClient();
  if (db && UUID_REGEX.test(sessionId)) {
    trackWrite(
      Promise.resolve(
        db.from('live_presence').delete().eq('session_id', sessionId).eq('connection_id', connectionKey)
      ).then(({ error }) => {
        if (error) console.error('[live-store] Failed to delete live_presence:', error.message);
      })
    );
  }
}

export function getLivePresenceCounts(
  sessionId: string,
  windowMs = 20_000
): { singers: number; instrumentalists: number } {
  const data = load();
  const cutoff = Date.now() - windowMs;
  const activeUsers = new Map<string, 'instrument' | 'singer'>();
  for (const row of Object.values(data.presenceRows)) {
    if (row.sessionId !== sessionId) continue;
    if (new Date(row.seenAt).getTime() > cutoff) {
      activeUsers.set(row.userId, row.musicalRole);
    }
  }
  let singers = 0;
  let instrumentalists = 0;
  for (const role of activeUsers.values()) {
    if (role === 'singer') singers++;
    else instrumentalists++;
  }
  return { singers, instrumentalists };
}

// ─── Public API ──────────────────────────────────────────────────────────────

export function generateUniqueJoinCode(): string {
  const data = load();
  gc();
  const activeCodes = new Set(
    Object.values(data.sessions)
      .filter((s) => !s.archived && s.joinCode)
      .map((s) => normalizeJoinCode(s.joinCode!))
  );

  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < JOIN_CODE_LENGTH; i++) {
      code += JOIN_CODE_ALPHABET[randomInt(0, JOIN_CODE_ALPHABET.length)];
    }
    if (!activeCodes.has(code)) return code;
  }
  throw new Error('Failed to generate unique join code');
}

export function getLiveSessionByJoinCode(rawCode: string): LiveSessionMeta | null {
  const normalized = normalizeJoinCode(rawCode);
  if (!normalized) return null;
  const data = load();
  gc();
  for (const session of Object.values(data.sessions)) {
    if (!session.archived && session.joinCode && normalizeJoinCode(session.joinCode) === normalized) {
      return session;
    }
  }
  return null;
}

/**
 * Hydrates the in-memory live session cache from a trusted DB read WITHOUT triggering
 * any database writes (keeps read paths side-effect-free).
 */
export function hydrateLiveSessionCache(
  meta: Omit<LiveSessionMeta, 'expiresAt' | 'archived'> &
    Partial<Pick<LiveSessionMeta, 'expiresAt' | 'archived'>>
): LiveSessionMeta | null {
  const data = load();
  const expiresAt = meta.expiresAt ?? new Date(Date.now() + LIVE_RECOVERY_WINDOW_MS).toISOString();
  if (meta.archived || new Date(expiresAt).getTime() <= Date.now()) {
    return null;
  }
  const existing = data.sessions[meta.sessionId];
  if (existing?.archived) {
    return null;
  }
  const record: LiveSessionMeta = {
    ...meta,
    joinCode: meta.joinCode ? normalizeJoinCode(meta.joinCode) : meta.joinCode,
    expiresAt,
    archived: false,
  };
  data.sessions[meta.sessionId] = record;
  return record;
}

export function upsertLiveSession(
  meta: Omit<LiveSessionMeta, 'expiresAt' | 'archived'> &
    Partial<Pick<LiveSessionMeta, 'expiresAt' | 'archived'>>
): LiveSessionMeta {
  const data = load();
  const existing = data.sessions[meta.sessionId];
  if (existing?.archived && !meta.archived) {
    return existing;
  }
  const expiresAt = meta.expiresAt ?? existing?.expiresAt ?? new Date(Date.now() + LIVE_RECOVERY_WINDOW_MS).toISOString();
  const resolvedJoinCode = meta.joinCode
    ? normalizeJoinCode(meta.joinCode)
    : (existing?.joinCode ?? meta.joinCode);
  const record: LiveSessionMeta = {
    ...meta,
    joinCode: resolvedJoinCode,
    expiresAt,
    archived: meta.archived ?? false,
  };
  data.sessions[meta.sessionId] = record;
  persistSessionToDb(record);
  return record;
}

export function getLiveSession(sessionId: string): LiveSessionMeta | null {
  const data = load();
  gc();
  return data.sessions[sessionId] ?? null;
}

export function getLiveSessionForWorkspace(workspaceId: string): LiveSessionMeta | null {
  const data = load();
  gc();
  for (const session of Object.values(data.sessions)) {
    if (session.workspaceId === workspaceId && !session.archived) {
      return session;
    }
  }
  return null;
}

export async function hydrateLiveSessionFromDb(workspaceId: string): Promise<LiveSessionMeta | null> {
  const cached = getLiveSessionForWorkspace(workspaceId);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspaceId)) {
    return cached;
  }
  const db = adminClient();
  if (!db) return cached;
  try {
    const { data, error } = await db
      .from('live_sessions')
      .select('*')
      .eq('workspace_id', workspaceId)
      .is('deleted_at', null)
      .maybeSingle();
    if (error) return cached;
    if (!data || data.deleted_at) {
      if (cached) {
        archiveLiveSession(cached.sessionId);
      }
      return null;
    }
    if (data.expires_at && new Date(data.expires_at).getTime() <= Date.now()) {
      if (cached) {
        archiveLiveSession(cached.sessionId);
      }
      return null;
    }
    if (cached && cached.sessionId === data.id && (cached.revision || 1) >= (data.revision || 1)) {
      return cached;
    }
    const now = new Date().toISOString();
    return hydrateLiveSessionCache({
      sessionId: data.id,
      workspaceId: data.workspace_id,
      hostUserId: data.host_id,
      paused: cached?.paused ?? false,
      createdAt: data.created_at || now,
      lastActivityAt: data.updated_at || now,
      expiresAt: data.expires_at || undefined,
      joinCode: data.join_code || cached?.joinCode || null,
      name: data.setlist_name,
      songs: Array.isArray(data.songs) ? data.songs : [],
      songIndex: data.song_index || 1,
      revision: data.revision || 1,
      backupHostId: data.backup_host_id || null,
      sectionId: data.section_id || null,
      sectionLine: data.section_line || null,
      sectionCueRevision: data.section_cue_revision || null,
      hostLastSeenAt: data.host_last_seen_at || now,
      overrides:
        data.overrides && typeof data.overrides === 'object'
          ? (data.overrides as Record<string, LiveOverride>)
          : cached?.overrides,
    });
  } catch (err) {
    console.error('[live-store] Failed to hydrate live session from DB:', err);
    return cached;
  }
}

export function pauseLiveSession(sessionId: string): LiveSessionMeta | null {
  const data = load();
  const session = data.sessions[sessionId];
  if (!session || session.archived) return null;
  const updated: LiveSessionMeta = {
    ...session,
    paused: true,
    pausedAt: new Date().toISOString(),
    lastActivityAt: new Date().toISOString(),
  };
  data.sessions[sessionId] = updated;
  persistSessionToDb(updated);
  return updated;
}



export function resumeLiveSession(sessionId: string): LiveSessionMeta | null {
  const data = load();
  const session = data.sessions[sessionId];
  if (!session || session.archived) return null;
  const updated: LiveSessionMeta = {
    ...session,
    paused: false,
    pausedAt: null,
    lastActivityAt: new Date().toISOString(),
  };
  data.sessions[sessionId] = updated;
  persistSessionToDb(updated);
  return updated;
}



export function archiveLiveSession(sessionId: string): void {
  const data = load();
  if (data.sessions[sessionId]) {
    const archived = { ...data.sessions[sessionId], archived: true, joinCode: null };
    data.sessions[sessionId] = archived;
    persistSessionToDb(archived);
  }
  for (const key of Object.keys(data.memberRecovery)) {
    if (data.memberRecovery[key].sessionId === sessionId) {
      delete data.memberRecovery[key];
    }
  }
  for (const key of Object.keys(data.guestAccess)) {
    if (data.guestAccess[key].sessionId === sessionId) {
      delete data.guestAccess[key];
    }
  }
}

export function upsertMemberRecovery(rec: LiveMemberRecovery): void {
  const data = load();
  const key = `${rec.sessionId}:${rec.userId}`;
  data.memberRecovery[key] = { ...rec, lastSeenAt: new Date().toISOString() };
  if (data.sessions[rec.sessionId]) {
    data.sessions[rec.sessionId].lastActivityAt = new Date().toISOString();
  }
}

export function getMemberRecovery(sessionId: string, userId: string): LiveMemberRecovery | null {
  const data = load();
  gc();
  return data.memberRecovery[`${sessionId}:${userId}`] ?? null;
}

/** Returns the most recent recoverable session for a given user, if any. */
export function getRecoverableSessionForUser(
  workspaceId: string,
  userId: string
): { session: LiveSessionMeta; recovery: LiveMemberRecovery | null } | null {
  const data = load();
  gc();

  let best: { session: LiveSessionMeta; recovery: LiveMemberRecovery | null } | null = null;
  let bestAt = 0;

  for (const session of Object.values(data.sessions)) {
    if (session.workspaceId !== workspaceId) continue;
    if (session.archived) continue;
    if (new Date(session.expiresAt).getTime() < Date.now()) continue;

    const key = `${session.sessionId}:${userId}`;
    const recovery = data.memberRecovery[key] ?? null;
    const at = recovery ? new Date(recovery.lastSeenAt).getTime() : new Date(session.createdAt).getTime();

    if (at > bestAt) {
      bestAt = at;
      best = { session, recovery };
    }
  }

  return best;
}

export function updateLiveSessionState(
  sessionId: string,
  updater: (session: LiveSessionMeta) => LiveSessionMeta
): LiveSessionMeta | null {
  const data = load();
  gc();
  const existing = data.sessions[sessionId];
  if (!existing || existing.archived) return null;
  const updated = updater({
    ...existing,
    lastActivityAt: new Date().toISOString(),
  });
  data.sessions[sessionId] = updated;
  persistSessionToDb(updated);
  return updated;
}

// ─── Guest Access Management ─────────────────────────────────────────────────

function persistGuestToDb(record: LiveGuestAccess): void {
  const db = adminClient();
  if (!db) return;
  if (!UUID_REGEX.test(record.sessionId) || !UUID_REGEX.test(record.workspaceId) || !UUID_REGEX.test(record.userId)) return;
  trackWrite(
    Promise.resolve(
      db
        .from('live_session_guests')
        .upsert(
          {
            session_id: record.sessionId,
            workspace_id: record.workspaceId,
            user_id: record.userId,
            preferred_view: record.preferredView,
            joined_at: record.joinedAt,
            last_seen_at: record.lastSeenAt,
          },
          { onConflict: 'session_id,user_id' }
        )
    ).then(({ error }) => {
      if (error) console.error('[live-store] Failed to persist guest in Postgres:', error.message);
    })
  );
}

function deleteGuestFromDb(sessionId: string, userId: string): void {
  const db = adminClient();
  if (!db) return;
  if (!UUID_REGEX.test(sessionId) || !UUID_REGEX.test(userId)) return;
  trackWrite(
    Promise.resolve(
      db
        .from('live_session_guests')
        .delete()
        .eq('session_id', sessionId)
        .eq('user_id', userId)
    ).then(({ error }) => {
      if (error) console.error('[live-store] Failed to delete guest in Postgres:', error.message);
    })
  );
}

export function grantGuestAccess(input: {
  sessionId: string;
  workspaceId: string;
  userId: string;
  preferredView?: 'chords' | 'lyrics';
}): LiveGuestAccess {
  const data = load();
  const key = `${input.sessionId}:${input.userId}`;
  const now = new Date().toISOString();
  const existing = data.guestAccess[key];
  const record: LiveGuestAccess = {
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    userId: input.userId,
    preferredView: input.preferredView ?? existing?.preferredView ?? 'chords',
    joinedAt: existing?.joinedAt ?? now,
    lastSeenAt: now,
  };
  data.guestAccess[key] = record;
  persistGuestToDb(record);
  return record;
}

export function getGuestAccess(sessionId: string, userId: string): LiveGuestAccess | null {
  const data = load();
  gc();
  const session = data.sessions[sessionId];
  if (!session || session.archived) return null;
  const guest = data.guestAccess[`${sessionId}:${userId}`] ?? null;
  if (!guest || guest.workspaceId !== session.workspaceId) return null;
  return guest;
}

export function updateGuestPreferredView(
  sessionId: string,
  userId: string,
  preferredView: 'chords' | 'lyrics'
): LiveGuestAccess | null {
  const data = load();
  gc();
  const session = data.sessions[sessionId];
  if (!session || session.archived) return null;
  const key = `${sessionId}:${userId}`;
  const existing = data.guestAccess[key];
  if (!existing || existing.workspaceId !== session.workspaceId) return null;
  const now = new Date().toISOString();
  const updated: LiveGuestAccess = {
    ...existing,
    preferredView,
    lastSeenAt: now,
  };
  data.guestAccess[key] = updated;
  const db = adminClient();
  if (db && UUID_REGEX.test(sessionId) && UUID_REGEX.test(userId) && UUID_REGEX.test(existing.workspaceId)) {
    trackWrite(
      Promise.resolve(
        db
          .from('live_session_guests')
          .update({ preferred_view: preferredView, last_seen_at: now })
          .eq('session_id', sessionId)
          .eq('workspace_id', existing.workspaceId)
          .eq('user_id', userId)
      ).then(({ error }) => {
        if (error) console.error('[live-store] Failed to update guest preferred_view in Postgres:', error.message);
      })
    );
  }
  return updated;
}

export function revokeGuestAccess(sessionId: string, userId: string): void {
  const data = load();
  delete data.guestAccess[`${sessionId}:${userId}`];
  deleteGuestFromDb(sessionId, userId);
}

export function getActiveGuestSessionForUser(
  userId: string
): { session: LiveSessionMeta; guest: LiveGuestAccess } | null {
  const data = load();
  gc();
  let best: { session: LiveSessionMeta; guest: LiveGuestAccess } | null = null;
  let bestAt = 0;

  for (const guest of Object.values(data.guestAccess)) {
    if (guest.userId !== userId) continue;
    const session = data.sessions[guest.sessionId];
    if (!session || session.archived) continue;
    if (guest.workspaceId !== session.workspaceId) continue;
    if (new Date(session.expiresAt).getTime() < Date.now()) continue;
    const at = new Date(guest.lastSeenAt).getTime();
    if (at > bestAt) {
      bestAt = at;
      best = { session, guest };
    }
  }
  return best;
}

export function deleteLiveSessionsForWorkspace(workspaceId: string): number {
  const data = load();
  const sessionIds = new Set<string>();
  for (const [id, session] of Object.entries(data.sessions)) {
    if (session.workspaceId === workspaceId) {
      sessionIds.add(id);
      delete data.sessions[id];
    }
  }
  for (const [key, rec] of Object.entries(data.memberRecovery)) {
    if (rec.workspaceId === workspaceId || sessionIds.has(rec.sessionId)) {
      delete data.memberRecovery[key];
    }
  }
  for (const [key, guest] of Object.entries(data.guestAccess)) {
    if (guest.workspaceId === workspaceId || sessionIds.has(guest.sessionId)) {
      delete data.guestAccess[key];
    }
  }
  for (const [key, presence] of Object.entries(data.presenceRows)) {
    if (presence.workspaceId === workspaceId || sessionIds.has(presence.sessionId)) {
      delete data.presenceRows[key];
    }
  }
  return sessionIds.size;
}
