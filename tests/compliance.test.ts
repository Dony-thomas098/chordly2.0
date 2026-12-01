import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mockCookieMap = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mockCookieMap.get(name);
      return value ? { name, value } : undefined;
    },
    getAll: () => Array.from(mockCookieMap.entries()).map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      mockCookieMap.set(name, value);
    },
    delete: (name: string) => {
      mockCookieMap.delete(name);
    },
  }),
}));

vi.mock('../src/lib/supabase/server', () => ({
  serverClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
      signOut: async () => ({ error: null }),
    },
  }),
}));

import { GET as exportGet } from '../src/app/api/account/export/route';
import { DELETE as accountDelete } from '../src/app/api/account/route';
import PrivacyPolicyPage from '../src/app/privacy/page';
import TermsPage from '../src/app/terms/page';
import { resetEnvCache } from '../src/server/env';
import {
  addServerWorkspaceMember,
  loadWorkspacesFile,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
  upsertWorkspaceChart,
} from '../src/server/workspace-store';

describe('Step 19 Compliance basics', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetEnvCache();
    resetWorkspaceStoreForTests();
    mockCookieMap.clear();
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('ENABLE_MOCK_AUTH', 'true');
    vi.stubEnv('APP_ORIGIN', 'http://localhost:3000');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = { ...originalEnv };
    resetEnvCache();
    mockCookieMap.clear();
  });

  it('renders Privacy Policy and Terms of Service pages', () => {
    expect(PrivacyPolicyPage()).toBeTruthy();
    expect(TermsPage()).toBeTruthy();
  });

  it('rejects unauthenticated requests to /api/account/export and /api/account', async () => {
    const exportRes = await exportGet(new Request('http://localhost:3000/api/account/export'));
    expect(exportRes.status).toBe(401);

    const deleteRes = await accountDelete(
      new Request('http://localhost:3000/api/account', {
        method: 'DELETE',
        headers: { origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' },
      })
    );
    expect(deleteRes.status).toBe(401);
  });

  it('exports personal workspace data as JSON download for authenticated users', async () => {
    mockCookieMap.set(
      'chordly_mock_user',
      JSON.stringify({ id: 'usr-export-1', email: 'export@chordly.studio', name: 'Exporter' })
    );
    saveServerWorkspace({
      id: 'ws-personal-export-1',
      name: 'Personal Workspace',
      kind: 'personal',
      owner_id: 'usr-export-1',
      createdAt: new Date().toISOString(),
    });
    upsertWorkspaceChart('ws-personal-export-1', {
      id: 'cht-export-1',
      title: 'Exported Song',
      folder_id: null,
    });

    const res = await exportGet(new Request('http://localhost:3000/api/account/export'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('chordly-personal-export.json');

    const data = await res.json();
    expect(data.account.id).toBe('usr-export-1');
    expect(data.charts.some((c: { id: string }) => c.id === 'cht-export-1')).toBe(true);
  });

  it('deletes account, cascades owned workspaces, and clears session cookie', async () => {
    mockCookieMap.set(
      'chordly_mock_user',
      JSON.stringify({ id: 'usr-del-1', email: 'delete@chordly.studio', name: 'Deleter' })
    );
    saveServerWorkspace({
      id: 'ws-owned-del-1',
      name: 'Owned Band',
      kind: 'band',
      owner_id: 'usr-del-1',
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: 'ws-infant-jesus',
      userId: 'usr-del-1',
      role: 'viewer',
      musicalRole: 'singer',
      instrument: null,
      displayName: 'Deleter',
      email: 'delete@chordly.studio',
      chordsAccess: false,
      lyricsAccess: true,
      createdAt: new Date().toISOString(),
    });

    const res = await accountDelete(
      new Request('http://localhost:3000/api/account', {
        method: 'DELETE',
        headers: { origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' },
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.deleted).toBe(true);
    expect(loadWorkspacesFile().some((w) => w.id === 'ws-owned-del-1')).toBe(false);
    expect(mockCookieMap.has('chordly_mock_user')).toBe(false);
  });
});
