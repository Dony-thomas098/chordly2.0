/**
 * One-time idempotent migration script to import `.data/workspaces/*.json`
 * and `.data/live/live-store.json` into Supabase Postgres.
 *
 * Non-UUID legacy IDs (e.g. `ws-*`, `usr-*`, `f-*`, `s-*`, `inv-*`, `req-*`)
 * are deterministically mapped to stable UUIDs via SHA-256 so all foreign keys
 * remain consistent across re-runs.
 *
 * Usage:
 *   npx tsx scripts/migrate-json-to-db.ts --dry-run
 *   npx tsx scripts/migrate-json-to-db.ts
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Returns `value` as-is if it is already a valid UUID, otherwise generates a
 * deterministic v4-formatted UUID from `chordly-legacy-id:<value>`.
 */
function toUuid(value: string): string {
  if (isUuid(value)) return value.toLowerCase();
  const hash = crypto.createHash('sha256').update(`chordly-legacy-id:${value}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x40; // version 4
  hash[8] = (hash[8] & 0x3f) | 0x80; // variant RFC 4122
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function hashInviteCode(code: string): string {
  const digest = crypto.createHash('sha256').update(code.trim().toLowerCase()).digest('hex');
  return `\\x${digest}`;
}

function readJson<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const dataDir = path.join(process.cwd(), '.data');
  const workspacesDir = path.join(dataDir, 'workspaces');
  const liveFile = path.join(dataDir, 'live', 'live-store.json');

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!dryRun && (!supabaseUrl || !serviceRoleKey)) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Use --dry-run to preview.');
    process.exit(1);
  }

  const db = !dryRun && supabaseUrl && serviceRoleKey
    ? createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

  const summary = {
    dryRun,
    workspaces: 0,
    members: 0,
    invitations: 0,
    requests: 0,
    folders: 0,
    charts: 0,
    lyricFolders: 0,
    lyricSheets: 0,
    liveSessions: 0,
    mappedLegacyIds: 0,
    errors: 0,
  };

  function resolveId(raw: string): string {
    if (!isUuid(raw)) summary.mappedLegacyIds++;
    return toUuid(raw);
  }

  // 1. Workspaces
  const workspaces = readJson<any[]>(path.join(workspacesDir, 'workspaces.json'), []);
  for (const ws of workspaces) {
    if (!ws?.id || !ws?.owner_id) continue;
    summary.workspaces++;
    if (db) {
      const { error } = await db.from('workspaces').upsert(
        {
          id: resolveId(String(ws.id)),
          kind: ws.kind || 'band',
          name: ws.name || 'Band Workspace',
          owner_id: resolveId(String(ws.owner_id)),
        },
        { onConflict: 'id' }
      );
      if (error) {
        summary.errors++;
        console.error(`[migrate] workspace ${ws.id}:`, error.message);
      }
    } else {
      resolveId(String(ws.id));
      resolveId(String(ws.owner_id));
    }
  }

  // 2. Members
  const members = readJson<any[]>(path.join(workspacesDir, 'workspace_members.json'), []);
  for (const m of members) {
    if (!m?.workspaceId || !m?.userId) continue;
    summary.members++;
    const workspaceId = resolveId(String(m.workspaceId));
    const userId = resolveId(String(m.userId));
    if (db) {
      const { error } = await db.from('workspace_members').upsert(
        {
          workspace_id: workspaceId,
          user_id: userId,
          role: m.role || 'viewer',
          musical_role: m.musicalRole || 'instrument',
          instrument: m.musicalRole === 'singer' ? null : m.instrument ?? null,
          chords_access: Boolean(m.chordsAccess),
          lyrics_access: Boolean(m.lyricsAccess),
          chords_admin: Boolean(m.chordsAdmin),
          lyrics_admin: Boolean(m.lyricsAdmin),
        },
        { onConflict: 'workspace_id,user_id' }
      );
      if (error) {
        summary.errors++;
        console.error(`[migrate] member ${m.workspaceId}/${m.userId}:`, error.message);
      }
    }
  }

  // 3. Invitations (hashed code)
  const invitations = readJson<any[]>(path.join(workspacesDir, 'invitations.json'), []);
  for (const inv of invitations) {
    if (!inv?.id || !inv?.workspaceId || !inv?.code) continue;
    summary.invitations++;
    const id = resolveId(String(inv.id));
    const workspaceId = resolveId(String(inv.workspaceId));
    if (db) {
      const { error } = await db.from('band_invitations').upsert(
        {
          id,
          workspace_id: workspaceId,
          code_hash: hashInviteCode(String(inv.code)),
          expires_at: inv.expiresAt,
          revoked_at: inv.revokedAt ?? null,
          max_uses: inv.maxUses ?? 100,
          uses: inv.uses ?? 0,
        },
        { onConflict: 'id' }
      );
      if (error) {
        summary.errors++;
        console.error(`[migrate] invitation ${inv.id}:`, error.message);
      }
    }
  }

  // 4. Membership requests
  const requests = readJson<any[]>(path.join(workspacesDir, 'membership_requests.json'), []);
  for (const req of requests) {
    if (!req?.id || !req?.workspaceId || !req?.userId) continue;
    summary.requests++;
    const id = resolveId(String(req.id));
    const workspaceId = resolveId(String(req.workspaceId));
    const userId = resolveId(String(req.userId));
    if (db) {
      const { error } = await db.from('membership_requests').upsert(
        {
          id,
          workspace_id: workspaceId,
          user_id: userId,
          state: req.state || 'pending',
          requested_musical_role: req.requestedMusicalRole || 'instrument',
        },
        { onConflict: 'id' }
      );
      if (error) {
        summary.errors++;
        console.error(`[migrate] request ${req.id}:`, error.message);
      }
    }
  }

  // 5. Per-workspace folders and charts
  if (fs.existsSync(workspacesDir)) {
    const files = fs.readdirSync(workspacesDir).filter((f) => f.endsWith('.json'));
    const metaFiles = new Set([
      'workspaces.json',
      'workspace_members.json',
      'invitations.json',
      'membership_requests.json',
    ]);
    for (const file of files) {
      if (metaFiles.has(file)) continue;
      const wsData = readJson<{ workspaceId?: string; folders?: any[]; charts?: any[] }>(
        path.join(workspacesDir, file),
        {}
      );
      if (!wsData.workspaceId) continue;
      const workspaceId = resolveId(String(wsData.workspaceId));

      for (const folder of wsData.folders || []) {
        if (!folder?.id) continue;
        const folderId = resolveId(String(folder.id));
        const parentId = folder.parent_id ? resolveId(String(folder.parent_id)) : null;
        const isLyrics = folder.mode === 'lyrics';
        if (isLyrics) summary.lyricFolders++;
        else summary.folders++;
        if (db) {
          const { error } = await db.from(isLyrics ? 'lyric_folders' : 'folders').upsert(
            {
              id: folderId,
              workspace_id: workspaceId,
              parent_id: parentId,
              name: folder.name || 'Folder',
            },
            { onConflict: 'id' }
          );
          if (error) {
            summary.errors++;
            console.error(`[migrate] folder ${folder.id}:`, error.message);
          }
        }
      }

      for (const chart of wsData.charts || []) {
        if (!chart?.id) continue;
        const chartId = resolveId(String(chart.id));
        const folderId = chart.folder_id ? resolveId(String(chart.folder_id)) : null;
        const isLyrics = chart.mode === 'lyrics';
        if (isLyrics) {
          summary.lyricSheets++;
          const linkedChartId = chart.chart_id ? resolveId(String(chart.chart_id)) : null;
          if (db) {
            const { error } = await db.from('lyric_sheets').upsert(
              {
                id: chartId,
                workspace_id: workspaceId,
                folder_id: folderId,
                title: chart.title || 'Untitled Sheet',
                lyrics: chart.lyrics ?? chart.content?.text ?? '',
                chart_id: linkedChartId,
                revision: chart.revision || 1,
                trashed_at: chart.trashed_at ?? null,
              },
              { onConflict: 'id' }
            );
            if (error) {
              summary.errors++;
              console.error(`[migrate] lyric_sheet ${chart.id}:`, error.message);
            }
          }
        } else {
          summary.charts++;
          if (db) {
            const { error } = await db.from('charts').upsert(
              {
                id: chartId,
                workspace_id: workspaceId,
                folder_id: folderId,
                title: chart.title || 'Untitled Chart',
                content: chart.content || { schemaVersion: 1, sections: [] },
                revision: chart.revision || 1,
                trashed_at: chart.trashed_at ?? null,
              },
              { onConflict: 'id' }
            );
            if (error) {
              summary.errors++;
              console.error(`[migrate] chart ${chart.id}:`, error.message);
            }
          }
        }
      }
    }
  }

  // 6. Live sessions
  const liveData = readJson<{ sessions?: Record<string, any> }>(liveFile, {});
  for (const session of Object.values(liveData.sessions || {})) {
    if (session.archived || !session.workspaceId || !session.sessionId || !session.hostUserId) {
      continue;
    }
    const songs = (session.songs || []).filter(Boolean).map((id: unknown) => resolveId(String(id)));
    if (songs.length === 0) continue;
    summary.liveSessions++;
    const workspaceId = resolveId(String(session.workspaceId));
    const sessionId = resolveId(String(session.sessionId));
    const hostId = resolveId(String(session.hostUserId));
    if (db) {
      const { error } = await db.from('live_sessions').upsert(
        {
          workspace_id: workspaceId,
          id: sessionId,
          host_id: hostId,
          setlist_name: session.name || 'Live Session',
          songs,
          song_index: Math.max(1, Math.min(session.songIndex || 1, songs.length)),
          revision: session.revision || 1,
        },
        { onConflict: 'workspace_id' }
      );
      if (error) {
        summary.errors++;
        console.error(`[migrate] live_session ${session.sessionId}:`, error.message);
      }
    }
  }

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
