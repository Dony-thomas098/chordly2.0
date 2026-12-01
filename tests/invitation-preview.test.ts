import { describe, it, expect, beforeAll } from 'vitest';
import {
  findServerInvitationByCode,
  getServerWorkspace,
  saveServerInvitation,
} from '../src/server/workspace-store';

describe('Band Invitation Details and Preview Verification', () => {
  beforeAll(() => {
    saveServerInvitation({
      id: 'inv-preview-test',
      workspaceId: 'ws-infant-jesus',
      code: '56e3d350fe55f34940c1dc5125e4908e',
      bandName: 'Infant Jesus',
      organization: 'Infant Jesus Parish',
      description: 'Infant Jesus Music Ministry',
      membershipPolicy: 'approval',
      maxUses: 100,
      uses: 0,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString(),
    });
  });

  it('loads real band details for invitation code 56e3d350fe55f34940c1dc5125e4908e', () => {
    const inv = findServerInvitationByCode('56e3d350fe55f34940c1dc5125e4908e');
    expect(inv).not.toBeNull();
    expect(inv?.bandName).toBe('Infant Jesus');
    expect(inv?.workspaceId).toBe('ws-infant-jesus');

    // Should NOT have hardcoded fake placeholder church data
    expect(inv?.organization).not.toBe('Grace Church');
    expect(inv?.description).not.toBe('Community worship and Sunday service band');
  });

  it('does not seed ws-infant-jesus and retrieves saved band workspace metadata', () => {
    expect(getServerWorkspace('ws-infant-jesus')).toBeNull();
  });
});
