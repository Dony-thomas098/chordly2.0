import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let currentUser = { id: 'usr-inv-owner', email: 'owner@invite.test' };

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

import { GET, POST } from '../src/app/api/[...path]/route';
import { resetInviteRateLimitForTests } from '../src/server/rate-limit';
import {
  addServerWorkspaceMember,
  listServerInvitations,
  listServerWorkspaceMembers,
  resetWorkspaceStoreForTests,
  saveServerInvitation,
  saveServerWorkspace,
} from '../src/server/workspace-store';

function makeRequest(
  method: string,
  path: string,
  body?: unknown,
  ip = '203.0.113.10'
): [Request, { params: Promise<{ path: string[] }> }] {
  const origin = 'http://localhost:3000';
  const [cleanPath] = path.split('?');
  const req = new Request(`${origin}/api/${path}`, {
    method,
    headers: {
      origin,
      'x-forwarded-for': ip,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return [req, { params: Promise.resolve({ path: cleanPath.split('/') }) }];
}

describe('Invitation hardening (Step 8)', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  const wsId = 'ws-invite-hardening';
  const owner = { id: 'usr-inv-owner', email: 'owner@invite.test' };
  const joiner = { id: 'usr-inv-joiner', email: 'joiner@invite.test' };

  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    resetInviteRateLimitForTests();
    currentUser = owner;

    saveServerWorkspace({
      id: wsId,
      name: 'Hardened Band',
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

  it('generates 10-char CSPRNG codes and stores only the SHA-256 hash', async () => {
    const res = await POST(...makeRequest('POST', `workspaces/${wsId}/invitations`, { maxUses: 5 }));
    expect(res.status).toBe(201);
    const { data } = await res.json();
    expect(data.code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/);

    // Stored record has codeHash and no plaintext code
    const stored = listServerInvitations(wsId);
    expect(stored[0].code).toBeUndefined();
    expect(stored[0].codeHash).toMatch(/^[a-f0-9]{64}$/);

    // GET /invitations never exposes plaintext code
    const listRes = await GET(...makeRequest('GET', `workspaces/${wsId}/invitations`));
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.data[0].code).toBeUndefined();
  });

  it('rejects expired, exhausted, and wrong invitation codes', async () => {
    const expiredCode = '11111111111111111111111111111111';
    saveServerInvitation({
      id: 'inv-expired',
      workspaceId: wsId,
      code: expiredCode,
      maxUses: 10,
      uses: 0,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString(),
    });

    const exhaustedCode = '22222222222222222222222222222222';
    saveServerInvitation({
      id: 'inv-exhausted',
      workspaceId: wsId,
      code: exhaustedCode,
      maxUses: 1,
      uses: 1,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString(),
    });

    currentUser = joiner;

    const expRes = await POST(...makeRequest('POST', 'invitations/redeem', { code: expiredCode }, '198.51.100.1'));
    expect(expRes.status).toBe(410);

    const exhRes = await POST(...makeRequest('POST', 'invitations/redeem', { code: exhaustedCode }, '198.51.100.2'));
    expect(exhRes.status).toBe(410);

    const wrongRes = await POST(
      ...makeRequest('POST', 'invitations/redeem', { code: 'deadbeefdeadbeefdeadbeefdeadbeef' }, '198.51.100.3')
    );
    expect(wrongRes.status).toBe(404);
  });

  it('enforces approval vs auto_join membership policies on the server', async () => {
    const approvalRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/invitations`, { membershipPolicy: 'approval', maxUses: 5 })
    );
    const approvalCode = (await approvalRes.json()).data.code;

    currentUser = joiner;
    const pendingRes = await POST(
      ...makeRequest('POST', 'invitations/redeem', { code: approvalCode, musicalRole: 'singer' }, '198.51.100.10')
    );
    expect(pendingRes.status).toBe(200);
    expect((await pendingRes.json()).data.outcome).toBe('pending');
    expect(listServerWorkspaceMembers(wsId).some((m) => m.userId === joiner.id)).toBe(false);

    currentUser = owner;
    const autoRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/invitations`, { membershipPolicy: 'auto_join', maxUses: 5 })
    );
    const autoCode = (await autoRes.json()).data.code;

    currentUser = joiner;
    // Generating a new invite code automatically revokes the previous active code
    const revokedOldRes = await POST(
      ...makeRequest('POST', 'invitations/redeem', { code: approvalCode, musicalRole: 'singer' }, '198.51.100.12')
    );
    expect([404, 410]).toContain(revokedOldRes.status);

    const approvedRes = await POST(
      ...makeRequest('POST', 'invitations/redeem', { code: autoCode, musicalRole: 'singer' }, '198.51.100.11')
    );
    expect(approvedRes.status).toBe(200);
    expect((await approvedRes.json()).data.outcome).toBe('approved');
    const added = listServerWorkspaceMembers(wsId).find((m) => m.userId === joiner.id);
    expect(added).toBeDefined();
    expect(added?.musicalRole).toBe('singer');
    expect(added?.lyricsAccess).toBe(true);
    expect(added?.chordsAccess).toBe(false);
  });

  it('rate-limits and locks out repeated failed join attempts', async () => {
    currentUser = joiner;
    const wrongCode = 'abcdefabcdefabcdefabcdefabcdefab';

    for (let i = 0; i < 5; i++) {
      const res = await POST(...makeRequest('POST', 'invitations/redeem', { code: wrongCode }, '198.51.100.50'));
      expect(res.status).toBe(404);
    }

    // 6th attempt from same IP/user is locked out with 429
    const lockedRes = await POST(...makeRequest('POST', 'invitations/redeem', { code: wrongCode }, '198.51.100.50'));
    expect(lockedRes.status).toBe(429);
    expect((await lockedRes.json()).error.code).toBe('rate_limited');
  });
});
