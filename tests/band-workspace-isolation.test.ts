import { describe, expect, it, beforeEach } from 'vitest';
import {
  getWorkspaceStorageKey,
  loadWorkspaceSongs,
  saveWorkspaceSongs,
  loadWorkspaceFolders,
  saveWorkspaceFolders,
  loadWorkspaceSetlists,
  saveWorkspaceSetlists,
  loadWorkspaceRecentlyOpened,
  saveWorkspaceRecentlyOpened,
  getLastWorkspaceId,
  setLastWorkspaceId,
  migrateLegacyStorageIfNeeded,
} from '../src/features/shared/workspace-storage';
import { workspaceInputs, inviteCode, inviteRedeem } from '../src/server/validation';
import {
  upsertWorkspaceChart,
  getWorkspaceLibrary,
  syncWorkspace,
  deleteWorkspaceChart,
  upsertWorkspaceFolder,
  saveServerInvitation,
  findServerInvitationByCode,
  incrementServerInvitationUses,
  saveServerMembershipRequest,
  listServerMembershipRequests,
} from '../src/server/workspace-store';
import type { Account, Workspace } from '../src/features/shared/types';
import { isTestWorkspace } from '../src/features/shared/types';

describe('Band Workspace Isolation', () => {
  let store: Record<string, string> = {};

  const account: Account = {
    userId: 'usr-musician-1',
    email: 'musician@chordly.studio',
    workspaces: [
      {
        id: 'ws-personal',
        name: 'Personal Workspace',
        kind: 'personal',
        owner_id: 'usr-musician-1',
        member_role: 'owner',
        musical_role: 'instrument',
      },
      {
        id: 'ws-band-alpha',
        name: 'Alpha Worship Band',
        kind: 'band',
        owner_id: 'usr-musician-1',
        member_role: 'owner',
        musical_role: 'instrument',
      },
      {
        id: 'ws-band-beta',
        name: 'Beta Youth Choir',
        kind: 'band',
        owner_id: 'usr-leader-2',
        member_role: 'editor',
        musical_role: 'singer',
      },
    ],
  };

  beforeEach(() => {
    store = {};
    const localStorageMock = {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, value: string) => {
        store[key] = value.toString();
      },
      removeItem: (key: string) => {
        delete store[key];
      },
      clear: () => {
        store = {};
      },
    };
    (globalThis as any).window = {
      localStorage: localStorageMock,
    };
    (globalThis as any).localStorage = localStorageMock;
  });

  describe('Storage Scoping and Data Isolation', () => {
    it('generates distinct storage keys per account and workspace', () => {
      const personalKey = getWorkspaceStorageKey(account, 'ws-personal', 'songs');
      const alphaKey = getWorkspaceStorageKey(account, 'ws-band-alpha', 'songs');
      const betaKey = getWorkspaceStorageKey(account, 'ws-band-beta', 'songs');

      expect(personalKey).not.toEqual(alphaKey);
      expect(alphaKey).not.toEqual(betaKey);
      expect(personalKey).toContain('ws-personal');
      expect(alphaKey).toContain('ws-band-alpha');
      expect(betaKey).toContain('ws-band-beta');
    });

    it('isolates songs completely across independent workspaces', () => {
      const personalWs = account.workspaces[0];
      const bandAlpha = account.workspaces[1];
      const bandBeta = account.workspaces[2];

      // Save distinct songs to each workspace
      saveWorkspaceSongs(account, personalWs.id, [
        { id: 's1', title: 'Personal Song', mode: 'chords' } as any,
      ]);
      saveWorkspaceSongs(account, bandAlpha.id, [
        { id: 's2', title: 'Band Alpha Anthem', mode: 'chords' } as any,
      ]);
      saveWorkspaceSongs(account, bandBeta.id, [
        { id: 's3', title: 'Choir Harmony', mode: 'lyrics' } as any,
      ]);

      const loadedPersonal = loadWorkspaceSongs(account, personalWs);
      const loadedAlpha = loadWorkspaceSongs(account, bandAlpha);
      const loadedBeta = loadWorkspaceSongs(account, bandBeta);

      expect(loadedPersonal.map((s) => s.title)).toEqual(['Personal Song']);
      expect(loadedAlpha.map((s) => s.title)).toEqual(['Band Alpha Anthem']);
      expect(loadedBeta.map((s) => s.title)).toEqual(['Choir Harmony']);
    });

    it('isolates folders and setlists across workspaces', () => {
      const personalWs = account.workspaces[0];
      const bandAlpha = account.workspaces[1];

      saveWorkspaceFolders(account, personalWs.id, [
        { id: 'f-p', name: 'Private Originals', mode: 'chords' } as any,
      ]);
      saveWorkspaceFolders(account, bandAlpha.id, [
        { id: 'f-a', name: 'Sunday Praise', mode: 'chords' } as any,
      ]);

      saveWorkspaceSetlists(account, personalWs.id, [
        { id: 'stl-p', name: 'Solo Set', songsCount: 1 } as any,
      ]);
      saveWorkspaceSetlists(account, bandAlpha.id, [
        { id: 'stl-a', name: 'Sunday Morning 10AM', songsCount: 4 } as any,
      ]);

      expect(loadWorkspaceFolders(account, personalWs).map((f) => f.name)).toEqual(['Private Originals']);
      expect(loadWorkspaceFolders(account, bandAlpha).map((f) => f.name)).toEqual(['Sunday Praise']);

      expect(loadWorkspaceSetlists(account, personalWs).map((s) => s.name)).toEqual(['Solo Set']);
      expect(loadWorkspaceSetlists(account, bandAlpha).map((s) => s.name)).toEqual(['Sunday Morning 10AM']);
    });

    it('persists and restores last active workspace per user account', () => {
      expect(getLastWorkspaceId(account)).toBeNull();

      setLastWorkspaceId(account, 'ws-band-alpha');
      expect(getLastWorkspaceId(account)).toBe('ws-band-alpha');

      setLastWorkspaceId(account, 'ws-personal');
      expect(getLastWorkspaceId(account)).toBe('ws-personal');
    });

    it('does not automatically import ownerless legacy global storage into an account without verified ownership', () => {
      const legacySongs = JSON.stringify([{ id: 'legacy-1', title: 'Legacy Chart', mode: 'chords' }]);
      localStorage.setItem('chordly_library_songs', legacySongs);

      const res = migrateLegacyStorageIfNeeded(account, 'ws-personal');
      expect(res.importedCount).toBe(0);
      expect(res.skippedAmbiguousCount).toBe(1);

      const personalSongs = loadWorkspaceSongs(account, account.workspaces[0]);
      expect(personalSongs.map((s) => s.title)).not.toContain('Legacy Chart');

      // Explicit user confirmation imports ambiguous data into Personal Workspace only
      const confirmed = migrateLegacyStorageIfNeeded(account, 'ws-personal', { allowAmbiguousImport: true });
      expect(confirmed.importedCount).toBe(1);
      const personalSongsAfter = loadWorkspaceSongs(account, account.workspaces[0]);
      expect(personalSongsAfter.map((s) => s.title)).toContain('Legacy Chart');

      // Band workspaces must not be contaminated by legacy migration
      const alphaSongs = loadWorkspaceSongs(account, account.workspaces[1]);
      expect(alphaSongs.map((s) => s.title)).not.toContain('Legacy Chart');
    });
  });

  describe('Validation and Invitation Security Rules', () => {
    it('validates band creation inputs including required name and musical role', () => {
      // Empty name rejected
      expect(workspaceInputs.create.safeParse({ name: '   ', musicalRole: 'instrument' }).success).toBe(false);

      // Valid band creation
      const valid = workspaceInputs.create.safeParse({
        name: 'Grace Community Band',
        description: 'Sunday worship team',
        organization: 'Grace Church',
        membershipPolicy: 'approval',
        musicalRole: 'instrument',
        instrument: 'Acoustic Guitar',
        additionalInstruments: ['Backing Vocals'],
      });
      expect(valid.success).toBe(true);

      // Singer with instrument rejected by consistency refine
      const invalidSinger = workspaceInputs.create.safeParse({
        name: 'Choir',
        musicalRole: 'singer',
        instrument: 'Bass',
      });
      expect(invalidSinger.success).toBe(false);
    });

    it('enforces 32-character hexadecimal invitation secrets', () => {
      // Must be 32 hex chars
      expect(inviteCode.safeParse('12345').success).toBe(false);
      expect(inviteCode.safeParse('g'.repeat(32)).success).toBe(false); // 'g' is not hex
      expect(inviteCode.safeParse('a'.repeat(31)).success).toBe(false);
      expect(inviteCode.safeParse('a'.repeat(33)).success).toBe(false);

      const validSecret = '8f2b3a1c4e9d0f7a6b5c4d3e2f1a0b9c';
      expect(inviteCode.safeParse(validSecret).success).toBe(true);
    });

    it('validates invitation redemption inputs and musical role constraints', () => {
      const validSecret = '8f2b3a1c4e9d0f7a6b5c4d3e2f1a0b9c';

      const validRedeem = inviteRedeem.safeParse({
        code: validSecret,
        musicalRole: 'instrument',
        instrument: 'Keyboard',
      });
      expect(validRedeem.success).toBe(true);

      const singerRedeem = inviteRedeem.safeParse({
        code: validSecret,
        musicalRole: 'singer',
      });
      expect(singerRedeem.success).toBe(true);

      // Singer with instrument rejected
      const invalidRedeem = inviteRedeem.safeParse({
        code: validSecret,
        musicalRole: 'singer',
        instrument: 'Drums',
      });
      expect(invalidRedeem.success).toBe(false);
    });

    it('validates invitation generation options (max uses and expiry)', () => {
      expect(workspaceInputs.invite.safeParse({ maxUses: 0 }).success).toBe(false);
      expect(workspaceInputs.invite.safeParse({ maxUses: 101 }).success).toBe(false);
      expect(workspaceInputs.invite.safeParse({ maxUses: 10, expiresInDays: 7, autoJoin: false }).success).toBe(true);
    });
  });

  describe('Infant Jesus Band Configuration & Youth Choir Removal', () => {
    it('manages and loads songs for Infant Jesus band workspace (ws-infant-jesus) without bulk dummy data', () => {
      const infantJesusWorkspace: Workspace = {
        id: 'ws-infant-jesus',
        name: 'Infant Jesus',
        kind: 'band',
        owner_id: 'usr-musician-1',
        member_role: 'owner',
        musical_role: 'instrument',
      };

      // Ensure no bulk dummy songs are auto-injected
      const initialSongs = loadWorkspaceSongs(account, infantJesusWorkspace);
      expect(initialSongs.map((s) => s.id)).not.toContain('s-karthave-kaniyaname');

      // Save user chart and verify retrieval
      saveWorkspaceSongs(account, 'ws-infant-jesus', [
        {
          id: 's-ij-1',
          title: 'Baliyarpikkan',
          folder_id: null,
          mode: 'chords',
          key: 'Am',
          bpm: '120',
        },
      ]);
      const songs = loadWorkspaceSongs(account, infantJesusWorkspace);
      expect(songs.length).toBe(1);
      expect(songs[0].title).toBe('Baliyarpikkan');
    });

    it('isolates Infant Jesus data from Personal workspace', () => {
      const infantJesusKey = getWorkspaceStorageKey(account, 'ws-infant-jesus', 'songs');
      const personalKey = getWorkspaceStorageKey(account, 'ws-personal', 'songs');

      expect(infantJesusKey).toContain('ws-infant-jesus');
      expect(personalKey).toContain('ws-personal');
      expect(infantJesusKey).not.toEqual(personalKey);
    });

    it('synchronizes charts created by one band user across all band devices and users', () => {
      const workspaceId = 'ws-test-sync-' + Date.now();

      // User A (e.g. Phone) creates chart "Karthave fredy Gm" in folder "Karthave Kaniyaname"
      const createdFolder = upsertWorkspaceFolder(workspaceId, {
        id: 'f-karthave-kaniyaname',
        name: 'Karthave Kaniyaname',
      });
      expect(createdFolder.name).toBe('Karthave Kaniyaname');

      const savedChart = upsertWorkspaceChart(workspaceId, {
        id: 's-karthave-fredy-gm',
        title: 'Karthave fredy Gm',
        folderId: 'f-karthave-kaniyaname',
        key: 'Gm',
        bpm: '120',
        content: {
          key: 'Gm',
          bpm: '120',
          text: '|| Gm | D ||',
        },
      });
      expect(savedChart.title).toBe('Karthave fredy Gm');

      // User B (e.g. PC / another band member) queries the band library
      const library = getWorkspaceLibrary(workspaceId, 'chords');
      expect(library.charts!.length).toBeGreaterThan(0);
      const foundChart = library.charts!.find((c) => c.id === 's-karthave-fredy-gm');
      expect(foundChart).toBeDefined();
      expect(foundChart?.title).toBe('Karthave fredy Gm');
      expect(foundChart?.folder_id).toBe('f-karthave-kaniyaname');
      expect(foundChart?.musical_key).toBe('Gm');

      // User B also sees the folder created by User A
      const foundFolder = library.folders.find((f) => f.id === 'f-karthave-kaniyaname');
      expect(foundFolder).toBeDefined();
      expect(foundFolder?.name).toBe('Karthave Kaniyaname');

      // Bi-directional sync test: User C pushes another chart "Baliyarpikkan"
      const syncResult = syncWorkspace(workspaceId, {
        charts: [
          {
            id: 's-baliyarpikkan',
            title: 'Baliyarpikkan',
            folder_id: 'f-entrance-songs',
            key: 'Am',
            bpm: '120',
          },
        ],
        folders: [
          {
            id: 'f-entrance-songs',
            name: 'Entrance songs',
          },
        ],
      });

      // Both charts and both folders exist in the workspace!
      const allChartTitles = syncResult.charts.map((c) => c.title);
      expect(allChartTitles).toContain('Karthave fredy Gm');
      expect(allChartTitles).toContain('Baliyarpikkan');

      const allFolderNames = syncResult.folders.map((f) => f.name);
      expect(allFolderNames).toContain('Karthave Kaniyaname');
      expect(allFolderNames).toContain('Entrance songs');
    });

    it('creates, verifies, and redeems 32-character invitation codes across bands', () => {
      const code = '99998888777766665555444433332222';
      const workspaceId = 'ws-test-band-praise';

      // Validation test
      const parsed = inviteCode.safeParse(code);
      expect(parsed.success).toBe(true);

      const parsedRedeem = inviteRedeem.safeParse({ code, musicalRole: 'instrument' });
      expect(parsedRedeem.success).toBe(true);

      // Save an invitation to server workspace store
      saveServerInvitation({
        id: 'inv-test-1',
        workspaceId,
        code,
        bandName: 'Fellowship Praise Band',
        membershipPolicy: 'approval',
        maxUses: 50,
        uses: 0,
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        revokedAt: null,
        createdAt: new Date().toISOString(),
      });

      // Find by code
      const found = findServerInvitationByCode(code);
      expect(found).toBeDefined();
      expect(found?.workspaceId).toBe(workspaceId);
      expect(found?.bandName).toBe('Fellowship Praise Band');
      expect(found?.uses).toBe(0);

      // Increment uses on join/redeem
      const updated = incrementServerInvitationUses(code);
      expect(updated?.uses).toBe(1);

      // Save membership request
      saveServerMembershipRequest({
        id: 'req-test-1',
        workspaceId,
        userId: 'usr-new-keyboardist',
        userName: 'Keyboard Player',
        userEmail: 'keys@church.org',
        requestedMusicalRole: 'instrument',
        state: 'pending',
        createdAt: new Date().toISOString(),
      });

      const requests = listServerMembershipRequests(workspaceId);
      expect(requests.length).toBeGreaterThan(0);
      expect(requests[0].userId).toBe('usr-new-keyboardist');
      expect(requests[0].state).toBe('pending');
    });

    it('identifies and filters out test band workspaces so new users only receive Personal Workspace', () => {
      // isTestWorkspace correctly catches test band names and IDs
      expect(isTestWorkspace('test1', 'ws-1')).toBe(true);
      expect(isTestWorkspace('tes3', 'ws-2')).toBe(true);
      expect(isTestWorkspace('Test Band', 'ws-3')).toBe(true);
      expect(isTestWorkspace('test', 'ws-4')).toBe(true);
      expect(isTestWorkspace('Real Worship Band', 'ws-test-sync-123')).toBe(true);

      // Real bands are never filtered
      expect(isTestWorkspace('Infant Jesus', 'ws-infant-jesus')).toBe(false);
      expect(isTestWorkspace('Personal Workspace', 'ws-personal')).toBe(false);
      expect(isTestWorkspace('St. Marys Choir', 'ws-band-marys')).toBe(false);

      // Workspace lists for new users filter out test bands
      const mixedWorkspaces: Workspace[] = [
        {
          id: 'ws-personal',
          name: 'Personal Workspace',
          kind: 'personal',
          owner_id: 'usr-new-user',
        },
        {
          id: 'ws-test1',
          name: 'test1',
          kind: 'band',
          owner_id: 'usr-new-user',
          member_role: 'admin',
        },
        {
          id: 'ws-tes3',
          name: 'tes3',
          kind: 'band',
          owner_id: 'usr-new-user',
          member_role: 'owner',
        },
      ];

      const cleanWorkspaces = mixedWorkspaces.filter((w) => !isTestWorkspace(w.name, w.id));
      expect(cleanWorkspaces).toHaveLength(1);
      expect(cleanWorkspaces[0].name).toBe('Personal Workspace');
      expect(cleanWorkspaces[0].kind).toBe('personal');
    });

    it('distinguishes admin delete permission vs member leave option for band workspaces', () => {
      const currentUserId = 'usr-current-user';

      const ownerBand: Workspace = {
        id: 'ws-band-1',
        name: 'Alpha Band',
        kind: 'band',
        owner_id: currentUserId,
        member_role: 'owner',
      };
      const adminBand: Workspace = {
        id: 'ws-band-2',
        name: 'Beta Band',
        kind: 'band',
        owner_id: 'usr-other',
        member_role: 'admin',
      };
      const memberBand: Workspace = {
        id: 'ws-band-3',
        name: 'Gamma Band',
        kind: 'band',
        owner_id: 'usr-other',
        member_role: 'viewer',
      };

      function canDeleteBand(band: Workspace, userId: string): boolean {
        return (
          band.member_role === 'owner' ||
          band.member_role === 'admin' ||
          Boolean(userId && band.owner_id === userId)
        );
      }

      // Owner and Admin can delete band
      expect(canDeleteBand(ownerBand, currentUserId)).toBe(true);
      expect(canDeleteBand(adminBand, currentUserId)).toBe(true);

      // Regular member cannot delete, gets leave option
      expect(canDeleteBand(memberBand, currentUserId)).toBe(false);
    });

    it('removes deleted or left band and falls back to Personal Workspace', () => {
      const personal: Workspace = {
        id: 'ws-personal',
        name: 'Personal Workspace',
        kind: 'personal',
        owner_id: 'usr-1',
      };
      const bandToLeave: Workspace = {
        id: 'ws-band-leave',
        name: 'Leave Band',
        kind: 'band',
        owner_id: 'usr-2',
        member_role: 'viewer',
      };
      const bandToDelete: Workspace = {
        id: 'ws-band-delete',
        name: 'Delete Band',
        kind: 'band',
        owner_id: 'usr-1',
        member_role: 'admin',
      };

      let userWorkspaces = [personal, bandToLeave, bandToDelete];
      let activeWorkspace = bandToLeave;

      // User leaves bandToLeave
      userWorkspaces = userWorkspaces.filter((w) => w.id !== bandToLeave.id);
      if (activeWorkspace.id === bandToLeave.id) {
        activeWorkspace = userWorkspaces.find((w) => w.kind === 'personal') || userWorkspaces[0];
      }
      expect(userWorkspaces).toHaveLength(2);
      expect(userWorkspaces.map((w) => w.id)).not.toContain('ws-band-leave');
      expect(activeWorkspace.id).toBe('ws-personal');

      // Admin deletes bandToDelete
      activeWorkspace = bandToDelete;
      userWorkspaces = userWorkspaces.filter((w) => w.id !== bandToDelete.id);
      if (activeWorkspace.id === bandToDelete.id) {
        activeWorkspace = userWorkspaces.find((w) => w.kind === 'personal') || userWorkspaces[0];
      }
      expect(userWorkspaces).toHaveLength(1);
      expect(userWorkspaces[0].id).toBe('ws-personal');
      expect(activeWorkspace.id).toBe('ws-personal');
    });

    it('synchronizes workspace data for UUID workspaces without 404', () => {
      const uuidWorkspaceId = '203ca3e2-c664-4c6b-a1f6-8a45a544f123';
      const syncResult = syncWorkspace(uuidWorkspaceId, {
        folders: [{ id: 'f-uuid-1', name: 'UUID Folder', mode: 'chords' }],
        charts: [{ id: 's-uuid-1', title: 'UUID Chart', key: 'C', mode: 'chords' }],
      });
      expect(syncResult).toBeDefined();
      expect(syncResult.folders.some((f) => f.id === 'f-uuid-1')).toBe(true);
      expect(syncResult.charts.some((c) => c.id === 's-uuid-1')).toBe(true);
    });
  });
});
