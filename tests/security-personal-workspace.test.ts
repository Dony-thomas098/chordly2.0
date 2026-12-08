import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let currentSupabaseUser: { id: string; email: string; user_metadata?: Record<string, unknown> } | null = null;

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
      getUser: async () => ({ data: { user: currentSupabaseUser }, error: null }),
    },
    from: () => ({
      select: () => ({
        order: async () => ({ data: [], error: null }),
        eq: () => {
          const res = Promise.resolve({ data: [], error: null }) as any;
          res.order = async () => ({ data: [], error: null });
          res.eq = () => ({ maybeSingle: async () => ({ data: null, error: null }) });
          res.maybeSingle = async () => ({ data: null, error: null });
          return res;
        },
      }),
    }),
    rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
  }),
}));

import { DELETE, GET, PATCH, POST } from '../src/app/api/[...path]/route';
import { GET as exportGet } from '../src/app/api/account/export/route';
import {
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
  upsertWorkspaceChart,
} from '../src/server/workspace-store';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function makeRequest(
  method: string,
  path: string,
  body?: object
): [Request, { params: Promise<{ path: string[] }> }] {
  const origin = 'http://localhost:3000';
  const [pathname] = path.split('?');
  const req = new Request(`${origin}/api/${path}`, {
    method,
    headers: {
      origin,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return [req, { params: Promise.resolve({ path: pathname.split('/') }) }];
}

describe('Issue 1: Personal workspace isolation', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  const userA = { id: 'usr-personal-a', email: 'alice@chordly.test' };
  const userB = { id: 'usr-personal-b', email: 'bob@chordly.test' };

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    currentSupabaseUser = null;
  });

  it('assigns unique personal workspace UUIDs and rejects legacy ws-personal alias', async () => {
    currentSupabaseUser = userA;
    const resA = await GET(...makeRequest('GET', 'workspaces'));
    expect(resA.status).toBe(200);
    const listA = (await resA.json()).data as Array<{ id: string; kind: string }>;
    const personalA = listA.find((w) => w.kind === 'personal');
    expect(personalA).toBeDefined();
    expect(personalA!.id).toMatch(UUID_REGEX);
    expect(personalA!.id).not.toBe('ws-personal');

    currentSupabaseUser = userB;
    const resB = await GET(...makeRequest('GET', 'workspaces'));
    expect(resB.status).toBe(200);
    const listB = (await resB.json()).data as Array<{ id: string; kind: string }>;
    const personalB = listB.find((w) => w.kind === 'personal');
    expect(personalB).toBeDefined();
    expect(personalB!.id).toMatch(UUID_REGEX);
    expect(personalB!.id).not.toBe('ws-personal');
    expect(personalB!.id).not.toBe(personalA!.id);

    // Legacy shared ws-personal alias is rejected for all operations
    const legacyRead = await GET(...makeRequest('GET', 'workspaces/ws-personal/library'));
    expect(legacyRead.status).toBe(403);

    const legacyWrite = await POST(
      ...makeRequest('POST', 'workspaces/ws-personal/folders', { name: 'Leak' })
    );
    expect(legacyWrite.status).toBe(403);

    expect(() =>
      saveServerWorkspace({
        id: 'ws-personal',
        name: 'Shared',
        kind: 'personal',
        owner_id: userA.id,
        createdAt: new Date().toISOString(),
      })
    ).toThrow();
  });

  it('prevents Account B from reading, modifying, deleting, syncing, or exporting Account A personal data', async () => {
    currentSupabaseUser = userA;
    const resA = await GET(...makeRequest('GET', 'workspaces'));
    const personalA = ((await resA.json()).data as Array<{ id: string; kind: string }>).find(
      (w) => w.kind === 'personal'
    )!;

    // Account A creates a folder and a chart
    const folderRes = await POST(
      ...makeRequest('POST', `workspaces/${personalA.id}/folders`, {
        name: 'Alice Private Folder',
        mode: 'chords',
      })
    );
    expect(folderRes.status).toBe(201);
    const folderA = (await folderRes.json()).data;

    const chartRes = await POST(
      ...makeRequest('POST', `workspaces/${personalA.id}/charts`, {
        title: 'Alice Secret Song',
        folder_id: folderA.id,
        content: { schemaVersion: 1, sections: [] },
      })
    );
    expect(chartRes.status).toBe(201);
    const chartA = (await chartRes.json()).data;

    // Switch to Account B on the same worker
    currentSupabaseUser = userB;

    // 1. Cannot list Account A's library
    const listB = await GET(...makeRequest('GET', `workspaces/${personalA.id}/library`));
    expect(listB.status).toBe(403);

    // 2. Cannot update Account A's chart or folder
    const patchChart = await PATCH(
      ...makeRequest('PATCH', `workspaces/${personalA.id}/charts/${chartA.id}`, {
        title: 'Tampered',
        revision: 1,
      })
    );
    expect(patchChart.status).toBe(403);

    // 3. Cannot delete Account A's chart or folder
    const delChart = await DELETE(
      ...makeRequest('DELETE', `workspaces/${personalA.id}/charts/${chartA.id}`)
    );
    expect(delChart.status).toBe(403);

    // 4. Cannot sync Account A's workspace
    const syncB = await POST(
      ...makeRequest('POST', `workspaces/${personalA.id}/sync`, {
        mode: 'chords',
        folders: [],
        charts: [],
      })
    );
    expect(syncB.status).toBe(403);

    // 5. Account B's export contains zero Account A data and does not fall back to ws-personal
    // Even if rogue data existed under 'ws-personal' in memory, export must ignore it
    upsertWorkspaceChart('ws-personal', {
      id: 'cht-rogue-legacy',
      title: 'Rogue Legacy Chart',
      folder_id: null,
    });
    const exportResB = await exportGet(new Request('http://localhost:3000/api/account/export'));
    expect(exportResB.status).toBe(200);
    const exportDataB = await exportResB.json();
    expect(exportDataB.account.id).toBe(userB.id);
    expect(exportDataB.charts).toEqual([]);
    expect(exportDataB.folders).toEqual([]);

    // Account A still sees its own chart intact and can export it
    currentSupabaseUser = userA;
    const exportResA = await exportGet(new Request('http://localhost:3000/api/account/export'));
    expect(exportResA.status).toBe(200);
    const exportDataA = await exportResA.json();
    expect(exportDataA.personalWorkspace.id).toBe(personalA.id);
    expect(exportDataA.charts.some((c: { id: string }) => c.id === chartA.id)).toBe(true);
  });
});
