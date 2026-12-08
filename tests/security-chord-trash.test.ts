import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const wsId = '11111111-1111-4111-8111-111111111111';
const chartId = '22222222-2222-4222-8222-222222222222';
const lyricsOnlyUser = { id: '33333333-3333-4333-8333-333333333333', email: 'singer@trash.test' };
const chordsUser = { id: '44444444-4444-4444-8444-444444444444', email: 'guitar@trash.test' };

let currentUser: { id: string; email: string } | null = null;
const rpcSpy = vi.fn(async () => ({ data: [], error: null }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  }),
}));

vi.mock('../src/lib/supabase/server', () => ({
  serverClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: currentUser }, error: null }),
    },
    from: (table: string) => ({
      select: () => ({
        eq: (_col: string, val: string) => {
          if (table === 'workspaces') {
            return {
              maybeSingle: async () => ({
                data: val === wsId ? { id: wsId, kind: 'band', name: 'Trash Band', owner_id: '99999999-9999-4999-8999-999999999999' } : null,
                error: null,
              }),
            };
          }
          if (table === 'workspace_members') {
            return {
              eq: (_col2: string, uid: string) => ({
                maybeSingle: async () => {
                  if (uid === lyricsOnlyUser.id) {
                    return {
                      data: {
                        role: 'viewer',
                        musical_role: 'singer',
                        chords_access: false,
                        lyrics_access: true,
                        chords_admin: false,
                        lyrics_admin: false,
                      },
                      error: null,
                    };
                  }
                  if (uid === chordsUser.id) {
                    return {
                      data: {
                        role: 'editor',
                        musical_role: 'instrument',
                        chords_access: true,
                        lyrics_access: false,
                        chords_admin: false,
                        lyrics_admin: false,
                      },
                      error: null,
                    };
                  }
                  return { data: null, error: null };
                },
              }),
            };
          }
          return { maybeSingle: async () => ({ data: null, error: null }) };
        },
      }),
    }),
    rpc: rpcSpy,
  }),
}));

import { GET, POST } from '../src/app/api/[...path]/route';

function makeRequest(
  method: string,
  pathStr: string,
  body?: object
): [Request, { params: Promise<{ path: string[] }> }] {
  const origin = 'http://localhost:3000';
  const req = new Request(`${origin}/api/${pathStr}`, {
    method,
    headers: {
      origin,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return [req, { params: Promise.resolve({ path: pathStr.split('/') }) }];
}

describe('Issue 7: Chord trash privacy', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  beforeEach(() => {
    rpcSpy.mockClear();
    currentUser = null;
  });

  it('checks canonical Chords read permission inside chart_trash SQL RPC before reading metadata', () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, '../supabase/migrations/202612080003_chord_trash_chords_access.sql'),
      'utf8'
    );
    expect(sql).toMatch(/create\s+or\s+replace\s+function\s+public\.chart_trash/i);
    const hasAccessIdx = sql.search(/private\.has_chords_access\(workspace\)/i);
    const listIdx = sql.search(/if\s+action\s*=\s*'list'/i);
    const usageIdx = sql.search(/if\s+action\s*=\s*'usage'/i);
    expect(hasAccessIdx).toBeGreaterThan(-1);
    expect(listIdx).toBeGreaterThan(hasAccessIdx);
    expect(usageIdx).toBeGreaterThan(hasAccessIdx);
  });

  it('denies Lyrics-only users from listing or inspecting chord trash usage via API without invoking RPC', async () => {
    currentUser = lyricsOnlyUser;
    const listRes = await GET(...makeRequest('GET', `workspaces/${wsId}/chart-trash`));
    expect(listRes.status).toBe(403);

    const usageRes = await GET(...makeRequest('GET', `workspaces/${wsId}/chart-trash/${chartId}`));
    expect(usageRes.status).toBe(403);

    const trashPost = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/chart-trash/${chartId}`, { action: 'trash' })
    );
    expect(trashPost.status).toBe(403);

    expect(rpcSpy).not.toHaveBeenCalled();

    // Chords-access user can access chart-trash list and usage
    currentUser = chordsUser;
    const allowedList = await GET(...makeRequest('GET', `workspaces/${wsId}/chart-trash`));
    expect(allowedList.status).toBe(200);
    expect(rpcSpy).toHaveBeenCalledWith('chart_trash', { workspace: wsId, action: 'list', target: undefined });
  });
});
