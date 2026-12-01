import { describe, it, expect, afterAll } from 'vitest';
import {
  loadWorkspacesFile,
  loadMembersFile,
  saveServerWorkspace,
  deleteServerWorkspace,
  addServerWorkspaceMember,
  updateServerWorkspaceMember,
  listServerWorkspaceMembers,
  transferServerWorkspaceOwnership,
  getApprovedWorkspacesForUser,
} from '../src/server/workspace-store';

describe('Band Member Permissions and Ownership Transfer', () => {
  const testWsId = 'ws-test-transfer-' + Date.now();
  const ownerId = 'usr-orig-owner-' + Date.now();
  const targetUserId = 'usr-target-musician-' + Date.now();

  it('updates member area permissions and roles', () => {
    saveServerWorkspace({
      id: testWsId,
      name: 'Transfer Test Band',
      kind: 'band',
      owner_id: ownerId,
      createdAt: new Date().toISOString(),
    });

    addServerWorkspaceMember({
      workspaceId: testWsId,
      userId: ownerId,
      role: 'owner',
      musicalRole: 'instrument',
      instrument: 'Piano',
      displayName: 'Original Leader',
      email: 'leader@test.com',
      chordsAccess: true,
      lyricsAccess: true,
      chordsAdmin: true,
      lyricsAdmin: true,
      createdAt: new Date().toISOString(),
    });

    addServerWorkspaceMember({
      workspaceId: testWsId,
      userId: targetUserId,
      role: 'viewer',
      musicalRole: 'singer',
      instrument: null,
      displayName: 'Vocalist Jane',
      email: 'jane@test.com',
      chordsAccess: false,
      lyricsAccess: true,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });

    // 1. Owner grants Chords Access & Editor role to Vocalist
    const updated = updateServerWorkspaceMember(testWsId, targetUserId, {
      role: 'editor',
      chordsAccess: true,
      chordsAdmin: false,
    });
    expect(updated).toBe(true);

    const members = loadMembersFile();
    const jane = members.find((m) => m.workspaceId === testWsId && m.userId === targetUserId);
    expect(jane).toBeDefined();
    expect(jane?.role).toBe('editor');
    expect(jane?.chordsAccess).toBe(true);
    expect(jane?.lyricsAccess).toBe(true);
  });

  it('atomically transfers ownership to another member', () => {
    const success = transferServerWorkspaceOwnership(testWsId, targetUserId);
    expect(success).toBe(true);

    // Verify in workspaces.json
    const allWs = loadWorkspacesFile();
    const ws = allWs.find((w) => w.id === testWsId);
    expect(ws?.owner_id).toBe(targetUserId);

    // Verify in workspace_members.json
    const members = loadMembersFile();
    const newOwner = members.find((m) => m.workspaceId === testWsId && m.userId === targetUserId);
    const oldOwner = members.find((m) => m.workspaceId === testWsId && m.userId === ownerId);

    expect(newOwner?.role).toBe('owner');
    expect(newOwner?.chordsAccess).toBe(true);
    expect(newOwner?.lyricsAccess).toBe(true);
    expect(newOwner?.chordsAdmin).toBe(true);
    expect(newOwner?.lyricsAdmin).toBe(true);

    expect(oldOwner?.role).toBe('admin');

    // Verify getApprovedWorkspacesForUser reflects the new owner role
    const approvedForJane = getApprovedWorkspacesForUser(targetUserId, 'jane@test.com');
    const janeWs = approvedForJane.find((m) => m.workspaceId === testWsId);
    expect(janeWs?.role).toBe('owner');
  });

  it('guarantees workspace owner role and prevents demotion via updateServerWorkspaceMember', () => {
    // 1. Verify listServerWorkspaceMembers guarantees owner role for targetUserId
    const members = listServerWorkspaceMembers(testWsId);
    const ownerMember = members.find((m) => m.userId === targetUserId);
    expect(ownerMember?.role).toBe('owner');
    expect(ownerMember?.chordsAdmin).toBe(true);
    expect(ownerMember?.lyricsAdmin).toBe(true);

    // 2. Attempt to update owner's role to 'viewer'
    updateServerWorkspaceMember(testWsId, targetUserId, { role: 'viewer' as any });

    // 3. Verify owner role was NOT demoted
    const membersAfter = listServerWorkspaceMembers(testWsId);
    const ownerAfter = membersAfter.find((m) => m.userId === targetUserId);
    expect(ownerAfter?.role).toBe('owner');
  });

  it('correctly sorts members with Owner first, logged-in user second, and others alphabetically', () => {
    const rawMembers = [
      { user_id: 'usr-charlie', display_name: 'Charlie Drummer', role: 'viewer', email: 'charlie@test.com' },
      { user_id: 'usr-alice', display_name: 'Alice Singer (You)', role: 'admin', email: 'alice@test.com' },
      { user_id: 'usr-bob', display_name: 'Bob Bassist', role: 'admin', email: 'bob@test.com' },
      { user_id: 'usr-zack', display_name: 'Zack Owner', role: 'owner', email: 'zack@test.com' },
    ];

    const currentUserId = 'usr-alice';
    const ownerId = 'usr-zack';

    const sorted = [...rawMembers].sort((a, b) => {
      const aIsOwner = a.role === 'owner' || a.user_id === ownerId;
      const bIsOwner = b.role === 'owner' || b.user_id === ownerId;
      if (aIsOwner && !bIsOwner) return -1;
      if (!aIsOwner && bIsOwner) return 1;

      const aIsSelf = a.user_id === currentUserId;
      const bIsSelf = b.user_id === currentUserId;
      if (aIsSelf && !bIsSelf) return -1;
      if (!aIsSelf && bIsSelf) return 1;

      return a.display_name.localeCompare(b.display_name);
    });

    // #1 must be Zack (Band Owner)
    expect(sorted[0].user_id).toBe('usr-zack');
    // #2 must be Alice (Logged-in user)
    expect(sorted[1].user_id).toBe('usr-alice');
    // #3 must be Bob (alphabetical before Charlie)
    expect(sorted[2].user_id).toBe('usr-bob');
    // #4 must be Charlie
    expect(sorted[3].user_id).toBe('usr-charlie');
  });

  afterAll(() => {
    deleteServerWorkspace(testWsId);
  });
});
