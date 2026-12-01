import { describe, it, expect, beforeAll } from 'vitest';
import {
  addServerWorkspaceMember,
  deleteServerWorkspace,
  loadWorkspacesFile,
  loadWorkspaceData,
  listServerInvitations,
  listServerMembershipRequests,
  listServerWorkspaceMembers,
  getApprovedWorkspacesForUser,
  saveServerInvitation,
  saveServerMembershipRequest,
  saveServerWorkspace,
  upsertWorkspaceChart,
  upsertWorkspaceFolder,
} from '../src/server/workspace-store';
import { getLiveSession, upsertLiveSession } from '../src/server/live-store';

describe('Workspace persistence, deletion and approval', () => {
  beforeAll(() => {
    addServerWorkspaceMember({
      workspaceId: 'ws-infant-jesus',
      userId: 'b1d6601a-7d08-40f3-ae4c-028165d429b0',
      role: 'editor',
      musicalRole: 'instrument',
      instrument: 'Guitar',
      displayName: 'Test Member',
      email: 'ddosatt1223@gmail.com',
      chordsAccess: true,
      lyricsAccess: false,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
  });

  it('correctly returns approved membership for ddosatt1223@gmail.com', () => {
    const memberships = getApprovedWorkspacesForUser('b1d6601a-7d08-40f3-ae4c-028165d429b0', 'ddosatt1223@gmail.com');
    expect(memberships.some((m) => m.workspaceId === 'ws-infant-jesus')).toBe(true);
  });

  it('permanently deletes a workspace from workspaces.json when deleteServerWorkspace is called', () => {
    const testWsId = 'ws-temp-to-delete-' + Date.now();
    saveServerWorkspace({
      id: testWsId,
      name: 'Temporary Test Band',
      kind: 'band',
      owner_id: 'usr-test',
      createdAt: new Date().toISOString(),
    });

    let stored = loadWorkspacesFile();
    expect(stored.some((w) => w.id === testWsId)).toBe(true);

    deleteServerWorkspace(testWsId);

    stored = loadWorkspacesFile();
    expect(stored.some((w) => w.id === testWsId)).toBe(false);
  });

  it('cascades workspace deletion to charts, folders, members, invitations, requests, and live sessions', () => {
    const wsId = 'ws-cascade-' + Date.now();
    const sessionId = 'sess-cascade-' + Date.now();
    saveServerWorkspace({
      id: wsId,
      name: 'Cascade Band',
      kind: 'band',
      owner_id: 'usr-owner-cascade',
      createdAt: new Date().toISOString(),
    });
    upsertWorkspaceFolder(wsId, { id: 'fld-cascade', name: 'Cascade Folder' });
    upsertWorkspaceChart(wsId, { id: 'cht-cascade', title: 'Cascade Chart', folder_id: 'fld-cascade' });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: 'usr-member-cascade',
      role: 'editor',
      musicalRole: 'instrument',
      instrument: 'Keys',
      displayName: 'Cascade Member',
      chordsAccess: true,
      lyricsAccess: true,
      createdAt: new Date().toISOString(),
    });
    saveServerInvitation({
      id: 'inv-cascade',
      workspaceId: wsId,
      code: 'deadbeefdeadbeefdeadbeefdeadbeef',
      maxUses: 5,
      uses: 0,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString(),
    });
    saveServerMembershipRequest({
      id: 'req-cascade',
      workspaceId: wsId,
      userId: 'usr-req-cascade',
      userName: 'Requester',
      requestedMusicalRole: 'instrument',
      state: 'pending',
      createdAt: new Date().toISOString(),
    });
    upsertLiveSession({
      sessionId,
      workspaceId: wsId,
      hostUserId: 'usr-owner-cascade',
      paused: false,
      createdAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    });

    deleteServerWorkspace(wsId);

    expect(loadWorkspacesFile().some((w) => w.id === wsId)).toBe(false);
    expect(listServerWorkspaceMembers(wsId)).toHaveLength(0);
    expect(listServerInvitations(wsId)).toHaveLength(0);
    expect(listServerMembershipRequests(wsId)).toHaveLength(0);
    expect(getLiveSession(sessionId)).toBeNull();
    const emptyWs = loadWorkspaceData(wsId);
    expect(emptyWs.charts.some((c) => c.id === 'cht-cascade')).toBe(false);
    expect(emptyWs.folders.some((f) => f.id === 'fld-cascade')).toBe(false);
  });
});
