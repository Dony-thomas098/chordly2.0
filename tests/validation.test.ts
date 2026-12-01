import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const owner = { id: 'usr-val-owner', email: 'owner@validation.test' };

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
      getUser: async () => ({ data: { user: owner }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
    rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
  }),
}));

import { GET, PATCH, POST } from '../src/app/api/[...path]/route';
import {
  addServerWorkspaceMember,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
} from '../src/server/workspace-store';

function makeRequest(
  method: string,
  path: string,
  body?: unknown
): [Request, { params: Promise<{ path: string[] }> }] {
  const origin = 'http://localhost:3000';
  const [cleanPath] = path.split('?');
  const req = new Request(`${origin}/api/${path}`, {
    method,
    headers: {
      origin,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return [req, { params: Promise.resolve({ path: cleanPath.split('/') }) }];
}

async function expectInvalidInput(res: Response) {
  expect(res.status).toBe(400);
  const json = await res.json();
  expect(json).toHaveProperty('error.code', 'invalid_input');
  expect(typeof json.error.message).toBe('string');
  expect(json.error.message.length).toBeGreaterThan(0);
}

describe('Input validation and error shapes (Step 7)', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  const wsId = 'ws-validation-band';

  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    saveServerWorkspace({
      id: wsId,
      name: 'Validation Band',
      kind: 'band',
      owner_id: owner.id,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: owner.id,
      role: 'owner',
      musicalRole: 'instrument',
      instrument: 'Piano',
      displayName: 'Owner',
      email: owner.email,
      chordsAccess: true,
      lyricsAccess: true,
      chordsAdmin: true,
      lyricsAdmin: true,
      createdAt: new Date().toISOString(),
    });
  });

  it('rejects unknown auth actions and invalid auth payloads', async () => {
    await expectInvalidInput(await POST(...makeRequest('POST', 'auth/unknown-op', {})));
    await expectInvalidInput(
      await POST(...makeRequest('POST', 'auth/login', { email: 'not-an-email', password: 'x', extra: 1 }))
    );
  });

  it('rejects invalid invitation query params and unknown redeem fields', async () => {
    await expectInvalidInput(await GET(...makeRequest('GET', 'invitations/preview?code=short')));
    await expectInvalidInput(await GET(...makeRequest('GET', 'invitations/request-status')));
    await expectInvalidInput(
      await POST(...makeRequest('POST', 'invitations/redeem', { code: 'a'.repeat(32), extraField: true }))
    );
  });

  it('rejects invalid workspace creation and sync payloads', async () => {
    await expectInvalidInput(
      await POST(...makeRequest('POST', 'workspaces', { name: '', unknownField: 'nope' }))
    );
    await expectInvalidInput(
      await POST(
        ...makeRequest('POST', 'workspaces', {
          name: 'Choir',
          musicalRole: 'singer',
          instrument: 'Guitar',
        })
      )
    );
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/sync`, { badKey: [] }))
    );
  });

  it('rejects invalid chart, folder, and search inputs', async () => {
    await expectInvalidInput(await GET(...makeRequest('GET', `workspaces/${wsId}/charts/search?q=`)));
    await expectInvalidInput(await GET(...makeRequest('GET', `workspaces/${wsId}/charts?mode=invalid`)));
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'a'.repeat(201) }))
    );
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Valid', unexpected: true }))
    );
    await expectInvalidInput(
      await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/charts/s-1`, { title: '', extra: 1 }))
    );
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/folders`, { name: '', unknown: 1 }))
    );
    await expectInvalidInput(
      await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/folders/f-1`, { name: 'a'.repeat(121) }))
    );

    // Accepts valid chart save payload from editor with created_by, numeric bpm, folderId
    const validRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/charts`, {
        id: 's-save-test-1',
        title: 'live sync demo',
        folderId: 'f-cat-worship',
        content: {
          schemaVersion: 1,
          key: 'A',
          bpm: '120',
          timeSignature: '4/4',
          sections: [],
        },
        key: 'A',
        bpm: 120,
        mode: 'chords',
        revision: 1,
        created_by: 'dony@chordly.studio',
      })
    );
    expect(validRes.status).toBe(201);
  });

  it('rejects invalid invitation creation and member update payloads', async () => {
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/invitations`, { maxUses: 999 }))
    );
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/invitations`, { unknown: true }))
    );
    await expectInvalidInput(
      await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/usr-2`, { role: 'owner' }))
    );
    await expectInvalidInput(
      await PATCH(
        ...makeRequest('PATCH', `workspaces/${wsId}/members/usr-2`, {
          musicalRole: 'singer',
          instrument: 'Bass',
        })
      )
    );
  });

  it('rejects invalid live session payloads', async () => {
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/live`, { action: 'invalid-action' }))
    );
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/live/pause`, { action: 'stop' }))
    );
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/live/recovery`, { lastBar: -5 }))
    );
    await expectInvalidInput(
      await POST(...makeRequest('POST', `workspaces/${wsId}/live/presence`, { unexpected: 1 }))
    );
  });
});
