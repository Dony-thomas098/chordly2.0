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
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
    rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
  }),
}));

import { DELETE, PATCH, POST } from '../src/app/api/[...path]/route';
import {
  addServerWorkspaceMember,
  listServerWorkspaceMembers,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
} from '../src/server/workspace-store';

function makeRequest(
  method: string,
  path: string,
  body?: object
): [Request, { params: Promise<{ path: string[] }> }] {
  const origin = 'http://localhost:3000';
  const req = new Request(`${origin}/api/${path}`, {
    method,
    headers: {
      origin,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return [req, { params: Promise.resolve({ path: path.split('/') }) }];
}

describe('Issue 6: Area administrator vs whole-band ownership authority', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  const wsId = 'ws-admin-boundary';
  const owner = { id: 'usr-ab-owner', email: 'owner@ab.test' };
  const bandAdmin = { id: 'usr-ab-bandadmin', email: 'bandadmin@ab.test' };
  const chordsAdmin = { id: 'usr-ab-chordsadmin', email: 'chordsadmin@ab.test' };
  const member = { id: 'usr-ab-member', email: 'member@ab.test' };

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    saveServerWorkspace({
      id: wsId,
      name: 'Admin Boundary Band',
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
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: bandAdmin.id,
      role: 'admin',
      musicalRole: 'instrument',
      instrument: 'Bass',
      displayName: 'Band Admin',
      email: bandAdmin.email,
      chordsAccess: true,
      lyricsAccess: true,
      chordsAdmin: true,
      lyricsAdmin: true,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: chordsAdmin.id,
      role: 'editor',
      musicalRole: 'instrument',
      instrument: 'Guitar',
      displayName: 'Chords Area Admin',
      email: chordsAdmin.email,
      chordsAccess: true,
      lyricsAccess: false,
      chordsAdmin: true,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: member.id,
      role: 'viewer',
      musicalRole: 'singer',
      instrument: null,
      displayName: 'Member',
      email: member.email,
      chordsAccess: false,
      lyricsAccess: true,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
  });

  it('prevents an area-only admin from promoting admins, changing other areas, altering roles, or removing members', async () => {
    currentSupabaseUser = chordsAdmin;

    // 1. Cannot promote to admin
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { role: 'admin' }))).status
    ).toBe(403);

    // 2. Cannot grant area admin flags
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { chords_admin: true }))).status
    ).toBe(403);
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { lyrics_admin: true }))).status
    ).toBe(403);

    // 3. Cannot alter another area's grants (lyrics_access)
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { lyrics_access: false }))).status
    ).toBe(403);

    // 4. Cannot change whole-band role or musicalRole
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { role: 'editor' }))).status
    ).toBe(403);
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { musicalRole: 'instrument' }))).status
    ).toBe(403);

    // 5. Cannot remove members, create whole-band invitations, or delete workspace
    expect(
      (await DELETE(...makeRequest('DELETE', `workspaces/${wsId}/members/${member.id}`))).status
    ).toBe(403);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/invitations`, { role: 'viewer' }))).status
    ).toBe(403);
    expect(
      (await DELETE(...makeRequest('DELETE', `workspaces/${wsId}`))).status
    ).toBe(403);

    // 6. CAN manage chords_access for a non-owner, non-admin member
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { chords_access: true }))).status
    ).toBe(200);

    // Verify protected roles remained untouched
    const target = listServerWorkspaceMembers(wsId).find((m) => m.userId === member.id)!;
    expect(target.role).toBe('viewer');
    expect(target.lyricsAccess).toBe(true);
    expect(target.chordsAdmin).toBe(false);
    expect(target.lyricsAdmin).toBe(false);
  });

  it('enforces owner-only authority for admin promotions, area-admin grants, protected member removal, and workspace deletion', async () => {
    // Whole-band admin cannot promote to admin, grant area-admin, modify/remove another admin or owner, or delete workspace
    currentSupabaseUser = bandAdmin;
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { role: 'admin' }))).status
    ).toBe(403);
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { lyrics_admin: true }))).status
    ).toBe(403);
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${owner.id}`, { role: 'viewer' }))).status
    ).toBe(403);
    expect(
      (await DELETE(...makeRequest('DELETE', `workspaces/${wsId}/members/${owner.id}`))).status
    ).toBe(403);
    expect(
      (await DELETE(...makeRequest('DELETE', `workspaces/${wsId}`))).status
    ).toBe(403);

    // Owner CAN perform documented admin promotions, area-admin grants, member removal, and workspace deletion
    currentSupabaseUser = owner;
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${member.id}`, { role: 'editor', lyrics_admin: true }))).status
    ).toBe(200);
    expect(
      (await DELETE(...makeRequest('DELETE', `workspaces/${wsId}/members/${bandAdmin.id}`))).status
    ).toBe(200);
    expect(
      (await DELETE(...makeRequest('DELETE', `workspaces/${wsId}`))).status
    ).toBe(200);
  });
});
