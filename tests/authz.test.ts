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

import { DELETE, GET, PATCH, POST } from '../src/app/api/[...path]/route';
import {
  addServerWorkspaceMember,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
} from '../src/server/workspace-store';

function makeRequest(method: string, path: string, body?: object): [Request, { params: Promise<{ path: string[] }> }] {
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

describe('Server-side authorization (Step 6)', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  const wsId = 'ws-authz-band';
  const otherWsId = 'ws-authz-other';

  const owner = { id: 'usr-owner', email: 'owner@band.test' };
  const adminChords = { id: 'usr-admin-chords', email: 'admin@band.test' };
  const editorInstrument = { id: 'usr-editor-inst', email: 'guitar@band.test' };
  const editorSinger = { id: 'usr-editor-singer', email: 'singer@band.test' };
  const viewer = { id: 'usr-viewer', email: 'viewer@band.test' };
  const outsider = { id: 'usr-outsider', email: 'outsider@band.test' };

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    currentSupabaseUser = null;

    saveServerWorkspace({
      id: wsId,
      name: 'AuthZ Worship Band',
      kind: 'band',
      owner_id: owner.id,
      createdAt: new Date().toISOString(),
    });
    saveServerWorkspace({
      id: otherWsId,
      name: 'Other Band',
      kind: 'band',
      owner_id: outsider.id,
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
      userId: adminChords.id,
      role: 'admin',
      musicalRole: 'instrument',
      instrument: 'Keys',
      displayName: 'Chords Admin',
      email: adminChords.email,
      chordsAccess: true,
      lyricsAccess: false,
      chordsAdmin: true,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: editorInstrument.id,
      role: 'editor',
      musicalRole: 'instrument',
      instrument: 'Guitar',
      displayName: 'Guitar Editor',
      email: editorInstrument.email,
      chordsAccess: true,
      lyricsAccess: false,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: editorSinger.id,
      role: 'editor',
      musicalRole: 'singer',
      instrument: null,
      displayName: 'Singer Editor',
      email: editorSinger.email,
      chordsAccess: false,
      lyricsAccess: true,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: viewer.id,
      role: 'viewer',
      musicalRole: 'instrument',
      instrument: 'Drums',
      displayName: 'Viewer',
      email: viewer.email,
      chordsAccess: true,
      lyricsAccess: true,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
  });

  it('rejects unauthenticated requests with 401', async () => {
    currentSupabaseUser = null;
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/library`))).status).toBe(401);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Test' }))).status
    ).toBe(401);
    expect((await POST(...makeRequest('POST', 'workspaces', { name: 'New Band' }))).status).toBe(401);
  });

  it('rejects non-members accessing another workspace with 403', async () => {
    currentSupabaseUser = outsider;
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/library`))).status).toBe(403);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/lyrics`))).status).toBe(403);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Hack' }))).status
    ).toBe(403);
    expect((await DELETE(...makeRequest('DELETE', `workspaces/${wsId}`))).status).toBe(403);
  });

  it('allows Owner full access across Chords, Lyrics, and band admin routes', async () => {
    currentSupabaseUser = owner;
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/library`))).status).toBe(200);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/lyrics`))).status).toBe(200);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Owner Chord' }))).status
    ).toBe(201);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Owner Lyric', mode: 'lyrics' }))).status
    ).toBe(201);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/invitations`))).status).toBe(200);
  });

  it('enforces area isolation for Admin (Chords Admin without Lyrics)', async () => {
    currentSupabaseUser = adminChords;
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/library`))).status).toBe(200);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Admin Chord' }))).status
    ).toBe(201);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/invitations`))).status).toBe(200);

    // Denied Lyrics read & write
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/lyrics`))).status).toBe(403);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Admin Lyric', mode: 'lyrics' }))).status
    ).toBe(403);

    // Denied ownership transfer (Owner only)
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/members/${editorInstrument.id}/transfer`, {}))).status
    ).toBe(403);
  });

  it('enforces area and admin isolation for Editor-Instrument', async () => {
    currentSupabaseUser = editorInstrument;
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/library`))).status).toBe(200);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Guitar Chart' }))).status
    ).toBe(201);

    // Denied Lyrics & Admin routes
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/lyrics`))).status).toBe(403);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Lyric', mode: 'lyrics' }))).status
    ).toBe(403);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/invitations`))).status).toBe(403);
    expect(
      (await PATCH(...makeRequest('PATCH', `workspaces/${wsId}/members/${viewer.id}`, { role: 'editor' }))).status
    ).toBe(403);
  });

  it('enforces area and admin isolation for Editor-Singer', async () => {
    currentSupabaseUser = editorSinger;
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/lyrics`))).status).toBe(200);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Vocal Sheet', mode: 'lyrics', lyrics: '[Verse]\nGrace' }))).status
    ).toBe(201);

    // Denied Chords & Admin routes
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/library`))).status).toBe(403);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Chord Hack' }))).status
    ).toBe(403);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/invitations`))).status).toBe(403);
  });

  it('enforces read-only access for Viewer across all write and admin routes', async () => {
    currentSupabaseUser = viewer;
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/library`))).status).toBe(200);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/lyrics`))).status).toBe(200);

    // Denied all writes and admin actions
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Viewer Chord' }))).status
    ).toBe(403);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Viewer Lyric', mode: 'lyrics' }))).status
    ).toBe(403);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/folders`, { name: 'Viewer Folder' }))).status
    ).toBe(403);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/invitations`))).status).toBe(403);
    expect((await DELETE(...makeRequest('DELETE', `workspaces/${wsId}`))).status).toBe(403);
  });
});
