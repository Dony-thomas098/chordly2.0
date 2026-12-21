import { cookies } from 'next/headers';
import { getSemitoneDistance, transposeBars, transposeLine } from '../../../features/library/transpose';
import { liveLyricSection, liveLyricSections } from '../../../server/live-lyric-section';
import { publishLiveEvent, subscribeLiveEvents, subscribeLiveSessionEvents } from '../../../server/live-events';
import { serverClient } from '../../../lib/supabase/server';
import { authOperation, isMockAuthEnabled, resolveMockUserFromCookie } from '../../../server/auth';
import {
  isChordsAdminRule,
  isLyricsAdminRule,
  requireArea,
  requireMember,
  requireUser,
  requireWorkspaceAdmin,
  requireWorkspaceOwner,
} from '../../../server/authz';
import {
  canLinkLyricsToChordChartRule,
  canManageAreaRule,
  hasAreaPermissionRule,
  hasChordsAccessRule,
  hasLyricsAccessRule,
} from '../../../lib/area-access-rules';
import { ApiError, body, checked, corsHeaders, handle, reply, requireOrigin } from '../../../server/http';
import { enforceInviteRateLimit, recordInviteFailure } from '../../../server/rate-limit';
import {
  authActionParam,
  chartsListQuery,
  chartsSearchQuery,
  entityId,
  inviteCode,
  inviteRedeem,
  requestStatusQuery,
  serverChartCreate,
  serverChartPatch,
  serverFolderCreate,
  serverFolderPatch,
  serverInviteCreate,
  serverLiveAction,
  serverLivePause,
  serverLivePresence,
  serverLiveRecovery,
  serverLiveRegister,
  serverMePatch,
  musicProfileSchema,
  serverMemberPatch,
  serverWorkspaceCreate,
  serverWorkspaceSync,
  serverBookmarkCreate,
  serverBookmarkPatch,
  serverFavoriteCreate,
  uuid,
  workspaceInputs,
} from '../../../server/validation';
import {
  upsertLiveSession,
  getLiveSession,
  getLiveSessionForWorkspace,
  hydrateLiveSessionFromDb,
  flushLiveStoreWrites,
  updateLiveSessionState,
  pauseLiveSession,
  resumeLiveSession,
  archiveLiveSession,
  upsertMemberRecovery,
  getRecoverableSessionForUser,
  upsertLivePresenceRow,
  removeLivePresenceRow,
  getLivePresenceCounts,
  generateUniqueJoinCode,
} from '../../../server/live-store';
import {
  getGuestRejoinSession,
  getGuestSessionState,
  joinLiveSessionByCode,
  leaveGuestSession,
  setGuestPreferredView,
} from '../../../server/live-guest';
import { adminClient } from '../../../lib/supabase/admin';
import {
  getServerUserPreferences,
  updateServerUserPreferences,
  getWorkspaceLibrary,
  hydrateWorkspaceFromDbIfNeeded,
  normalizeLinkedChartIds,
  upsertWorkspaceChart,
  deleteWorkspaceChart,
  upsertWorkspaceFolder,
  DuplicateFolderNameError,
  deleteWorkspaceFolder,
  syncWorkspace,
  flushWorkspaceStoreWrites,
  loadWorkspaceData,
  saveServerInvitation,
  findServerInvitationByCode,
  incrementServerInvitationUses,
  listServerInvitations,
  revokeServerInvitation,
  saveServerMembershipRequest,
  listServerMembershipRequests,
  updateServerMembershipRequestState,
  listServerWorkspaceMembers,
  hydrateWorkspaceMembersFromDb,
  addServerWorkspaceMember,
  updateServerWorkspaceMember,
  transferServerWorkspaceOwnership,
  getApprovedWorkspacesForUser,
  removeServerWorkspaceMember,
  deleteServerWorkspace,
  loadRequestsFile,
  loadWorkspacesFile,
  saveServerWorkspace,
  getServerWorkspace,
  ensurePersonalWorkspaceForUser,
  hydrateUserBookmarksFromDb,
  listUserBookmarks,
  upsertUserBookmark,
  updateUserBookmark,
  deleteUserBookmark,
  hydrateUserFavoritesFromDb,
  listUserFavorites,
  upsertUserFavorite,
  deleteUserFavorite,
  RevisionConflictError,
  AreaBoundaryError,
  ForeignResourceConflictError,
  verifyNoForeignDbResource,
  StoredWorkspace,
  StoredInvitation,
} from '../../../server/workspace-store';
import { z } from 'zod';
import { isTestWorkspace } from '../../../features/shared/types';

export const runtime = 'nodejs';
export const preferredRegion = 'bom1';
type Context = { params: Promise<{ path: string[] }> };
const invitationFields = 'id,workspace_id,expires_at,revoked_at,max_uses,uses';

function dispatch(request: Request, context: Context) {
  return handle(async () => {
    const { method } = request;
    const path = (await context.params).path;
    const [root, id, resource, subject, operation] = path;
    if (path.length > 5) throw new ApiError(404, 'not_found');
    if (method !== 'GET') requireOrigin(request);
    const jar = await cookies().catch(() => null);
    const mockAuthEnabled = isMockAuthEnabled();
    const mockCookieVal = jar?.get('chordly_mock_user')?.value || request.headers.get('x-chordly-mock-user');
    const mockUser = resolveMockUserFromCookie(mockCookieVal);
    if (root === 'me' && path.length === 1 && method === 'GET') {
      if (mockUser) {
        const prefs = getServerUserPreferences(mockUser.id);
        return reply({
          profile: {
            id: mockUser.id,
            display_name: prefs.displayName ?? mockUser.name,
            music_profile: prefs.musicProfile,
            preferred_instrument: prefs.preferredInstrument,
            capo_preferences: prefs.capoBySong,
            capo_display_mode: prefs.capoDisplayMode,
            default_chart_zoom: prefs.defaultChartZoom,
            show_recovery_prompt: prefs.showRecoveryPrompt,
            keep_screen_awake: prefs.keepScreenAwake,
            focus_reminder: prefs.focusReminder,
          },
          email: mockUser.email,
          guest: false,
          mockAuthEnabled,
        });
      }
      try {
        const client = await serverClient();
        const { data: { user: currentUser } } = await client.auth.getUser();
        if (!currentUser) {
          return reply({ profile: null, email: null, guest: true, mockAuthEnabled });
        }
        const profile = checked(await client.from('profiles').select().eq('id', currentUser.id).maybeSingle());
        const memPrefs = getServerUserPreferences(currentUser.id);
        const mergedProfile = profile
          ? {
              ...profile,
              display_name: memPrefs.displayName ?? (profile as any).display_name,
              music_profile: musicProfileSchema.safeParse(currentUser.user_metadata?.chordly_music_profile).data,
              preferred_instrument: (profile as any).preferred_instrument ?? memPrefs.preferredInstrument,
              capo_preferences: (profile as any).capo_preferences ?? memPrefs.capoBySong,
              capo_display_mode: memPrefs.capoDisplayMode,
              default_chart_zoom: memPrefs.defaultChartZoom,
              show_recovery_prompt: memPrefs.showRecoveryPrompt,
              keep_screen_awake: memPrefs.keepScreenAwake,
              focus_reminder: memPrefs.focusReminder,
            }
          : null;
        return reply({ profile: mergedProfile, email: currentUser.email, guest: false, mockAuthEnabled });
      } catch (err) {
        if (process.env.NODE_ENV !== 'production') {
          return reply({ profile: null, email: null, guest: true, mockAuthEnabled });
        }
        throw err;
      }
    }
    if (root === 'me' && path.length === 1 && method === 'PATCH') {
      const patch = serverMePatch.parse(await body(request));
      if (mockUser) {
        const updated = updateServerUserPreferences(mockUser.id, {
          displayName: patch.display_name,
          musicProfile: patch.music_profile,
          preferredInstrument: patch.preferred_instrument,
          capo: patch.capo,
          capoDisplayMode: patch.capo_display_mode,
          defaultChartZoom: patch.default_chart_zoom,
          showRecoveryPrompt: patch.show_recovery_prompt,
          keepScreenAwake: patch.keep_screen_awake,
          focusReminder: patch.focus_reminder,
        });
        return reply({
          profile: {
            id: mockUser.id,
            display_name: updated.displayName ?? mockUser.name,
            music_profile: updated.musicProfile,
            preferred_instrument: updated.preferredInstrument,
            capo_preferences: updated.capoBySong,
            capo_display_mode: updated.capoDisplayMode,
            default_chart_zoom: updated.defaultChartZoom,
            show_recovery_prompt: updated.showRecoveryPrompt,
            keep_screen_awake: updated.keepScreenAwake,
            focus_reminder: updated.focusReminder,
          },
        });
      }
      const client = await serverClient();
      const authUser = await requireUser(client, mockUser);
      if (patch.music_profile) {
        const { error } = await client.auth.updateUser({ data: { chordly_music_profile: patch.music_profile } });
        if (error) throw new ApiError(502, 'music_profile_save_failed');
      }
      const updated = updateServerUserPreferences(authUser.id, {
        displayName: patch.display_name,
        preferredInstrument: patch.preferred_instrument,
        capo: patch.capo,
        capoDisplayMode: patch.capo_display_mode,
        defaultChartZoom: patch.default_chart_zoom,
        showRecoveryPrompt: patch.show_recovery_prompt,
        keepScreenAwake: patch.keep_screen_awake,
        focusReminder: patch.focus_reminder,
      });
      try {
        const dbPatch: Record<string, unknown> = {};
        if (patch.display_name) {
          dbPatch.display_name = patch.display_name;
        }
        if (patch.preferred_instrument) {
          dbPatch.preferred_instrument = patch.preferred_instrument;
        }
        if (patch.capo) {
          dbPatch.capo_preferences = updated.capoBySong;
        }
        if (Object.keys(dbPatch).length > 0) {
          await client.from('profiles').update(dbPatch).eq('id', authUser.id);
        }
      } catch {
        // Fallback to in-memory preferences if migration hasn't been applied yet
      }
      return reply({
        profile: {
          id: authUser.id,
          display_name: updated.displayName,
          music_profile: patch.music_profile,
          preferred_instrument: updated.preferredInstrument,
          capo_preferences: updated.capoBySong,
          capo_display_mode: updated.capoDisplayMode,
          default_chart_zoom: updated.defaultChartZoom,
          show_recovery_prompt: updated.showRecoveryPrompt,
          keep_screen_awake: updated.keepScreenAwake,
          focus_reminder: updated.focusReminder,
        },
      });
    }
    const client = await serverClient();
    if (root === 'bookmarks') {
      const authUser = await requireUser(client, mockUser);
      const userId = authUser.id;
      const hasWorkspaceAccess = async (workspaceId: string): Promise<boolean> => {
        try {
          await requireMember(client, authUser, workspaceId);
          return true;
        } catch {
          return false;
        }
      };

      if (path.length === 1 && method === 'GET') {
        await hydrateUserBookmarksFromDb(userId);
        const raw = listUserBookmarks(userId);
        const enriched = await Promise.all(
          raw.map(async (b) => {
            const wsAccess = await hasWorkspaceAccess(b.workspaceId);
            if (!wsAccess) {
              return { ...b, accessible: false, unavailableReason: 'revoked' as const };
            }
            const wsData = loadWorkspaceData(b.workspaceId);
            const trashed = wsData.charts.some((c) => c.id === b.chartId && Boolean(c.trashed_at));
            if (trashed) {
              return { ...b, accessible: false, unavailableReason: 'deleted' as const };
            }
            return { ...b, accessible: true, unavailableReason: null };
          })
        );
        return reply({ bookmarks: enriched });
      }

      if (path.length === 1 && method === 'POST') {
        const input = serverBookmarkCreate.parse(await body(request));
        const wsAccess = await hasWorkspaceAccess(input.workspaceId);
        if (!wsAccess) {
          throw new ApiError(403, 'forbidden');
        }
        const result = await upsertUserBookmark({
          userId,
          workspaceId: input.workspaceId,
          chartId: input.chartId,
          sectionId: input.sectionId ?? null,
          barId: input.barId ?? null,
          title: input.title ?? null,
          note: input.note ?? null,
          targetLabel: input.targetLabel ?? null,
          updateIfExists: input.updateIfExists,
        });
        return reply(
          {
            bookmark: { ...result.bookmark, accessible: true, unavailableReason: null },
            created: result.created,
            updated: result.updated,
          },
          result.created ? 201 : 200
        );
      }

      if (path.length === 2 && id && method === 'PATCH') {
        const bookmarkId = entityId.parse(id);
        const patch = serverBookmarkPatch.parse(await body(request));
        await hydrateUserBookmarksFromDb(userId);
        const updated = updateUserBookmark(userId, bookmarkId, patch);
        if (!updated) {
          throw new ApiError(404, 'not_found');
        }
        await flushWorkspaceStoreWrites();
        return reply({ bookmark: updated });
      }

      if (path.length === 2 && id && method === 'DELETE') {
        const bookmarkId = entityId.parse(id);
        await hydrateUserBookmarksFromDb(userId);
        const removed = deleteUserBookmark(userId, bookmarkId);
        if (!removed) {
          throw new ApiError(404, 'not_found');
        }
        await flushWorkspaceStoreWrites();
        return reply({ deleted: true, id: bookmarkId });
      }

      throw new ApiError(404, 'not_found');
    }

    if (root === 'favorites') {
      const authUser = await requireUser(client, mockUser);
      const userId = authUser.id;
      const hasWorkspaceAccess = async (workspaceId: string): Promise<boolean> => {
        try {
          await requireMember(client, authUser, workspaceId);
          return true;
        } catch {
          return false;
        }
      };

      if (path.length === 1 && method === 'GET') {
        await hydrateUserFavoritesFromDb(userId);
        const raw = listUserFavorites(userId);
        const enriched = await Promise.all(
          raw.map(async (f) => {
            const wsAccess = await hasWorkspaceAccess(f.workspaceId);
            if (!wsAccess) {
              return { ...f, accessible: false, unavailableReason: 'revoked' as const };
            }
            const wsData = loadWorkspaceData(f.workspaceId);
            const trashed = wsData.charts.some((c) => c.id === f.itemId && Boolean(c.trashed_at));
            if (trashed) {
              return { ...f, accessible: false, unavailableReason: 'deleted' as const };
            }
            return { ...f, accessible: true, unavailableReason: null };
          })
        );
        return reply({ favorites: enriched });
      }

      if (path.length === 1 && method === 'POST') {
        const input = serverFavoriteCreate.parse(await body(request));
        const wsAccess = await hasWorkspaceAccess(input.workspaceId);
        if (!wsAccess) {
          throw new ApiError(403, 'forbidden');
        }
        const result = await upsertUserFavorite({
          userId,
          workspaceId: input.workspaceId,
          itemId: input.itemId,
          songId: input.songId,
          version: input.version,
          titleSnapshot: input.titleSnapshot ?? null,
        });
        return reply(
          {
            favorite: { ...result.favorite, accessible: true, unavailableReason: null },
            created: result.created,
          },
          result.created ? 201 : 200
        );
      }

      if (path.length === 2 && id && method === 'DELETE') {
        const favoriteId = entityId.parse(id);
        await hydrateUserFavoritesFromDb(userId);
        const removed = deleteUserFavorite(userId, favoriteId);
        if (!removed) {
          throw new ApiError(404, 'not_found');
        }
        await flushWorkspaceStoreWrites();
        return reply({ deleted: true, id: favoriteId });
      }

      throw new ApiError(404, 'not_found');
    }

    if (root === 'auth' && path.length === 2 && method === 'POST') {
      return authOperation(client, authActionParam.parse(id), request);
    }

    if (root === 'invitations' && id === 'preview' && path.length === 2 && method === 'GET') {
      await enforceInviteRateLimit(request, mockUser?.id ?? null);
      const url = new URL(request.url);
      const code = inviteCode.parse(url.searchParams.get('code'));
      const crypto = await import('node:crypto');
      const hashed = crypto.createHash('sha256').update(code.toLowerCase()).digest();
      let invitation: any = null;
      let error: any = null;
      try {
        const dbClient = adminClient() ?? client;
        let queryRes: any = await dbClient
          .from('band_invitations')
          .select('id, workspace_id, expires_at, revoked_at, max_uses, uses, auto_join, workspaces(id, name, kind)')
          .eq('code_hash', '\\x' + hashed.toString('hex'))
          .maybeSingle();
        if (queryRes.error && String(queryRes.error.message || '').includes('auto_join')) {
          queryRes = await dbClient
            .from('band_invitations')
            .select('id, workspace_id, expires_at, revoked_at, max_uses, uses, workspaces(id, name, kind)')
            .eq('code_hash', '\\x' + hashed.toString('hex'))
            .maybeSingle();
        }
        invitation = queryRes.data;
        error = queryRes.error;
      } catch (e) {
        error = e;
      }
      if (!error && invitation) {
        if (invitation.revoked_at || (invitation.expires_at && new Date(invitation.expires_at) <= new Date())) {
          await recordInviteFailure(request, mockUser?.id ?? null);
          throw new ApiError(410, 'invitation_expired_or_revoked');
        }
        if (invitation.uses >= invitation.max_uses) {
          await recordInviteFailure(request, mockUser?.id ?? null);
          throw new ApiError(410, 'invitation_exhausted');
        }
        const ws = Array.isArray(invitation.workspaces) ? invitation.workspaces[0] : invitation.workspaces;
        const serverInvHint = findServerInvitationByCode(code);
        const isAutoJoin = Boolean(invitation.auto_join) || serverInvHint?.membershipPolicy === 'auto_join';
        return reply({
          valid: true,
          workspaceId: invitation.workspace_id,
          bandName: ws?.name || 'Infant Jesus',
          kind: ws?.kind || 'band',
          membershipPolicy: isAutoJoin ? 'auto_join' : 'approval',
        });
      }

      // Check server-side stored invitations
      const serverInv = findServerInvitationByCode(code);
      if (serverInv) {
        if (serverInv.revokedAt || (serverInv.expiresAt && new Date(serverInv.expiresAt) <= new Date())) {
          await recordInviteFailure(request, mockUser?.id ?? null);
          throw new ApiError(410, 'invitation_expired_or_revoked');
        }
        if (serverInv.uses >= serverInv.maxUses) {
          await recordInviteFailure(request, mockUser?.id ?? null);
          throw new ApiError(410, 'invitation_exhausted');
        }
        const ws = getServerWorkspace(serverInv.workspaceId);
        const resolvedBandName = ws?.name || (serverInv.bandName && serverInv.bandName !== 'Band Workspace' ? serverInv.bandName : null) || 'Infant Jesus';
        return reply({
          valid: true,
          workspaceId: serverInv.workspaceId,
          bandName: resolvedBandName,
          kind: 'band',
          organization: ws?.organization || serverInv.organization || undefined,
          description: ws?.description || serverInv.description || undefined,
          membershipPolicy: serverInv.membershipPolicy || ws?.membershipPolicy || 'approval',
        });
      }

      await recordInviteFailure(request, mockUser?.id ?? null);
      throw new ApiError(404, 'invalid_invitation');
    }

    if (root === 'invitations' && id === 'request-status' && path.length === 2 && method === 'GET') {
      const authUser = await requireUser(client, mockUser);
      const url = new URL(request.url);
      const { id: reqId } = requestStatusQuery.parse({ id: url.searchParams.get('id') });

      const allReqs = loadRequestsFile();
      const match = allReqs.find((r) => r.id === reqId);
      if (!match) {
        const db = adminClient();
        if (db && uuid.safeParse(reqId).success) {
          const { data: dbReq } = await db
            .from('membership_requests')
            .select('id, workspace_id, user_id, requested_musical_role, state')
            .eq('id', reqId)
            .maybeSingle();
          if (dbReq) {
            if (dbReq.user_id !== authUser.id) {
              throw new ApiError(403, 'forbidden');
            }
            if (dbReq.state === 'approved') {
              const [{ data: wsRow }, { data: memberRow }] = await Promise.all([
                db.from('workspaces').select('id, name, kind, owner_id, organization, description').eq('id', dbReq.workspace_id).maybeSingle(),
                db.from('workspace_members').select('role, musical_role, chords_access, lyrics_access, chords_admin, lyrics_admin').eq('workspace_id', dbReq.workspace_id).eq('user_id', authUser.id).maybeSingle(),
              ]);
              const isSinger = (memberRow?.musical_role ?? dbReq.requested_musical_role) === 'singer';
              return reply({
                state: 'approved',
                requestId: dbReq.id,
                workspace: {
                  id: dbReq.workspace_id,
                  name: wsRow?.name || 'Band Workspace',
                  kind: wsRow?.kind || 'band',
                  owner_id: wsRow?.owner_id,
                  member_role: memberRow?.role || 'viewer',
                  musical_role: memberRow?.musical_role || (isSinger ? 'singer' : 'instrument'),
                  organization: wsRow?.organization,
                  description: wsRow?.description,
                  chords_access: memberRow?.chords_access ?? !isSinger,
                  lyrics_access: memberRow?.lyrics_access ?? isSinger,
                  chords_admin: Boolean(memberRow?.chords_admin),
                  lyrics_admin: Boolean(memberRow?.lyrics_admin),
                },
              });
            }
            return reply({ state: dbReq.state, requestId: dbReq.id });
          }
        }
        return reply({ state: 'pending' });
      }
      if (
        match.userId !== authUser.id &&
        !(authUser.email && match.userEmail?.toLowerCase() === authUser.email.toLowerCase())
      ) {
        throw new ApiError(403, 'forbidden');
      }

      if (match.state === 'approved') {
        const ws = getServerWorkspace(match.workspaceId);
        const bandName = ws?.name || (match.workspaceId === 'ws-infant-jesus' ? 'Infant Jesus' : 'Band Workspace');
        const isSinger = match.requestedMusicalRole === 'singer';
        return reply({
          state: 'approved',
          requestId: match.id,
          workspace: {
            id: match.workspaceId,
            name: bandName,
            kind: 'band',
            member_role: 'viewer',
            musical_role: isSinger ? 'singer' : 'instrument',
            organization: ws?.organization,
            description: ws?.description,
            chords_access: !isSinger,
            lyrics_access: isSinger,
            chords_admin: false,
            lyrics_admin: false,
          },
        });
      }

      return reply({
        state: match.state,
        requestId: match.id,
      });
    }

    if (root === 'invitations' && id === 'redeem' && path.length === 2 && method === 'POST') {
      const authUser = await requireUser(client, mockUser);
      await enforceInviteRateLimit(request, authUser.id);
      const { code, musicalRole } = inviteRedeem.parse(await body(request));

      const adminDb = adminClient();
      const serverInvHint = findServerInvitationByCode(code);
      let dbInvAutoJoin = false;
      let dbInvWorkspaceId: string | null = null;
      let dbInvBandName = 'Band Workspace';
      if (adminDb) {
        try {
          const crypto = await import('node:crypto');
          const hashedHex = crypto.createHash('sha256').update(code.toLowerCase()).digest('hex');
          let invLookup: any = await adminDb
            .from('band_invitations')
            .select('id, workspace_id, auto_join, workspaces(id, name, kind)')
            .eq('code_hash', '\\x' + hashedHex)
            .maybeSingle();
          if (invLookup.error && String(invLookup.error.message || '').includes('auto_join')) {
            invLookup = await adminDb
              .from('band_invitations')
              .select('id, workspace_id, workspaces(id, name, kind)')
              .eq('code_hash', '\\x' + hashedHex)
              .maybeSingle();
          }
          if (invLookup.data) {
            dbInvAutoJoin = Boolean(invLookup.data.auto_join);
            dbInvWorkspaceId = invLookup.data.workspace_id;
            const wsObj = Array.isArray(invLookup.data.workspaces) ? invLookup.data.workspaces[0] : invLookup.data.workspaces;
            if (wsObj?.name) dbInvBandName = wsObj.name;
          }
        } catch {}
      }
      const isAutoJoinInvite = dbInvAutoJoin || serverInvHint?.membershipPolicy === 'auto_join';
      const roleToStore = musicalRole === 'instrument' ? 'instrument' : 'singer';

      // Try Supabase RPC if authenticated
      try {
        const redemption = await client.rpc('redeem_band_invitation', musicalRole ? { code, musical_role: musicalRole } : { code });
        if (!redemption.error) {
          const result = redemption.data as any;
          if (result && result.outcome && result.outcome !== 'invalid') {
            if (result.outcome === 'rate_limited') throw new ApiError(429, 'rate_limited');
            if (result.outcome === 'pending' && isAutoJoinInvite && adminDb && dbInvWorkspaceId) {
              await adminDb
                .from('workspace_members')
                .upsert(
                  { workspace_id: dbInvWorkspaceId, user_id: authUser.id, role: 'viewer', musical_role: roleToStore },
                  { onConflict: 'workspace_id,user_id', ignoreDuplicates: true }
                );
              if (result.requestId) {
                await adminDb.from('membership_requests').update({ state: 'approved' }).eq('id', result.requestId);
              }
              return reply({ outcome: 'approved', workspaceId: dbInvWorkspaceId, bandName: dbInvBandName });
            }
            return reply(result);
          }
        }
      } catch (rpcErr: any) {
        if (rpcErr?.status === 429) throw rpcErr;
      }

      // Check Supabase band_invitations directly via adminClient (handles compact 10-char codes even before SQL migration)
      if (adminDb) {
        try {
          const crypto = await import('node:crypto');
          const hashedHex = crypto.createHash('sha256').update(code.toLowerCase()).digest('hex');
          const { data: dbInv } = await adminDb
            .from('band_invitations')
            .select('id, workspace_id, expires_at, revoked_at, max_uses, uses, workspaces(id, name, kind)')
            .eq('code_hash', '\\x' + hashedHex)
            .maybeSingle();
          if (dbInv) {
            if (dbInv.revoked_at || (dbInv.expires_at && new Date(dbInv.expires_at) <= new Date())) {
              await recordInviteFailure(request, authUser.id);
              throw new ApiError(410, 'invitation_expired_or_revoked');
            }
            if (dbInv.uses >= dbInv.max_uses) {
              await recordInviteFailure(request, authUser.id);
              throw new ApiError(410, 'invitation_exhausted');
            }
            const wsObj = Array.isArray(dbInv.workspaces) ? dbInv.workspaces[0] : dbInv.workspaces;
            const bandName = wsObj?.name || 'Band Workspace';
            const { data: existingMember } = await adminDb
              .from('workspace_members')
              .select('user_id')
              .eq('workspace_id', dbInv.workspace_id)
              .eq('user_id', authUser.id)
              .maybeSingle();
            if (existingMember) {
              return reply({ outcome: 'already_member', workspaceId: dbInv.workspace_id, bandName });
            }
            if (isAutoJoinInvite) {
              await adminDb
                .from('workspace_members')
                .upsert(
                  { workspace_id: dbInv.workspace_id, user_id: authUser.id, role: 'viewer', musical_role: roleToStore },
                  { onConflict: 'workspace_id,user_id', ignoreDuplicates: true }
                );
              await adminDb.from('band_invitations').update({ uses: dbInv.uses + 1 }).eq('id', dbInv.id);
              return reply({ outcome: 'approved', workspaceId: dbInv.workspace_id, bandName });
            }
            const { data: existingReq } = await adminDb
              .from('membership_requests')
              .select('id')
              .eq('workspace_id', dbInv.workspace_id)
              .eq('user_id', authUser.id)
              .eq('state', 'pending')
              .maybeSingle();
            if (existingReq) {
              return reply({ outcome: 'pending', requestId: existingReq.id, workspaceId: dbInv.workspace_id, bandName });
            }
            const { data: newReq } = await adminDb
              .from('membership_requests')
              .insert({ workspace_id: dbInv.workspace_id, user_id: authUser.id, requested_musical_role: roleToStore })
              .select('id')
              .single();
            await adminDb.from('band_invitations').update({ uses: dbInv.uses + 1 }).eq('id', dbInv.id);
            return reply({ outcome: 'pending', requestId: newReq?.id, workspaceId: dbInv.workspace_id, bandName });
          }
        } catch (err: any) {
          if (err instanceof ApiError) throw err;
        }
      }

      // Check server stored invitations
      const serverInv = findServerInvitationByCode(code);
      if (serverInv) {
        if (serverInv.revokedAt || (serverInv.expiresAt && new Date(serverInv.expiresAt) <= new Date())) {
          await recordInviteFailure(request, authUser.id);
          throw new ApiError(410, 'invitation_expired_or_revoked');
        }
        if (serverInv.uses >= serverInv.maxUses) {
          await recordInviteFailure(request, authUser.id);
          throw new ApiError(410, 'invitation_exhausted');
        }

        const ws = getServerWorkspace(serverInv.workspaceId);
        const resolvedBandName = ws?.name || (serverInv.bandName && serverInv.bandName !== 'Band Workspace' ? serverInv.bandName : null) || 'Infant Jesus';
        const existingMembers = listServerWorkspaceMembers(serverInv.workspaceId);
        const alreadyMember = existingMembers.some(
          (m) => m.userId === authUser.id || (Boolean(authUser.email) && m.email?.toLowerCase() === authUser.email?.toLowerCase())
        );
        if (alreadyMember) {
          return reply({
            outcome: 'already_member',
            workspaceId: serverInv.workspaceId,
            bandName: resolvedBandName,
          });
        }

        incrementServerInvitationUses(code);

        if (serverInv.membershipPolicy === 'auto_join' || serverInv.membershipPolicy === 'open') {
          const isSinger = musicalRole === 'singer';
          addServerWorkspaceMember({
            workspaceId: serverInv.workspaceId,
            userId: authUser.id,
            role: 'viewer',
            musicalRole: isSinger ? 'singer' : 'instrument',
            instrument: null,
            displayName: authUser.name || 'Musician',
            email: authUser.email,
            chordsAccess: !isSinger,
            lyricsAccess: isSinger,
            chordsAdmin: false,
            lyricsAdmin: false,
            createdAt: new Date().toISOString(),
          });
          return reply({
            outcome: 'approved',
            workspaceId: serverInv.workspaceId,
            bandName: resolvedBandName,
            requestId: 'req-' + Date.now(),
          });
        }

        const reqId = 'req-' + Date.now();
        saveServerMembershipRequest({
          id: reqId,
          workspaceId: serverInv.workspaceId,
          userId: authUser.id,
          userName: authUser.name || 'New Musician',
          userEmail: authUser.email || 'musician@chordly.app',
          requestedMusicalRole: musicalRole || 'instrument',
          state: 'pending',
          createdAt: new Date().toISOString(),
        });

        return reply({
          outcome: 'pending',
          requestId: reqId,
          workspaceId: serverInv.workspaceId,
          bandName: resolvedBandName,
        });
      }

      await recordInviteFailure(request, authUser.id);
      throw new ApiError(404, 'invalid_invitation');
    }

    if (root === 'live') {
      const authUser = await requireUser(client, mockUser);
      if (id === 'join' && path.length === 2 && method === 'POST') {
        const input = z.strictObject({ code: z.string().trim().min(1).max(32) }).parse(await body(request));
        return reply(await joinLiveSessionByCode(authUser.id, input.code));
      }
      if (id === 'rejoin' && path.length === 2 && method === 'GET') {
        return reply(await getGuestRejoinSession(authUser.id));
      }
      if (id === 'guest' && resource) {
        if (path.length === 3 && method === 'GET') {
          const previewParam = new URL(request.url).searchParams.get('previewIndex');
          const previewIndex = previewParam ? Number(previewParam) : undefined;
          return reply(
            await getGuestSessionState(
              authUser.id,
              resource,
              Number.isInteger(previewIndex) && previewIndex! >= 1 ? previewIndex : undefined
            )
          );
        }
        if (path.length === 4 && subject === 'stream' && method === 'GET') {
          const initialState = await getGuestSessionState(authUser.id, resource);
          const encoder = new TextEncoder();
          let unsubscribe: (() => void) | null = null;
          let keepAliveTimer: ReturnType<typeof setInterval> | null = null;

          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              const sendEvent = (eventName: string, payload: unknown) => {
                try {
                  controller.enqueue(
                    encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`)
                  );
                } catch {}
              };

              sendEvent('session', initialState);

              unsubscribe = subscribeLiveSessionEvents(resource, (ev) => {
                if (ev.type === 'ended') {
                  sendEvent('ended', { session: null, event: ev });
                  return;
                }
                void getGuestSessionState(authUser.id, resource)
                  .then((latest) => sendEvent('session', latest))
                  .catch(() => sendEvent('ended', { session: null }));
              });

              keepAliveTimer = setInterval(() => {
                try {
                  controller.enqueue(encoder.encode(': keepalive\n\n'));
                } catch {}
              }, 15000);
            },
            cancel() {
              if (unsubscribe) unsubscribe();
              if (keepAliveTimer) clearInterval(keepAliveTimer);
            },
          });

          return new Response(stream, {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
            },
          });
        }
        if (path.length === 3 && method === 'POST') {
          throw new ApiError(403, 'forbidden');
        }
        if (path.length === 4 && subject === 'view' && method === 'POST') {
          const input = z.strictObject({ viewMode: z.enum(['chords', 'lyrics']) }).parse(await body(request));
          return reply(await setGuestPreferredView(authUser.id, resource, input.viewMode));
        }
        if (path.length === 4 && subject === 'leave' && method === 'POST') {
          leaveGuestSession(authUser.id, resource);
          return reply({ ok: true });
        }
      }
      throw new ApiError(404, 'not_found');
    }

    if (root === 'workspaces') {
      const authUser = await requireUser(client, mockUser);
      if (id) entityId.parse(id);
      if (!id && method === 'POST' && mockUser) {
        const raw = serverWorkspaceCreate.parse(await body(request));
        const wsId = raw.id && raw.id !== 'ws-infant-jesus' ? raw.id : 'ws-band-' + Date.now();
        const wsName = raw.name;
        const createdWs: StoredWorkspace = {
          id: wsId,
          name: wsName,
          kind: 'band',
          owner_id: authUser.id,
          organization: raw.organization || undefined,
          description: raw.description || undefined,
          membershipPolicy: raw.membershipPolicy || 'approval',
          createdAt: new Date().toISOString(),
        };
        saveServerWorkspace(createdWs);
        addServerWorkspaceMember({
          workspaceId: wsId,
          userId: authUser.id,
          role: 'owner',
          musicalRole: raw.musicalRole === 'singer' ? 'singer' : 'instrument',
          instrument: raw.instrument || null,
          displayName: authUser.name || 'Band Leader',
          email: authUser.email,
          chordsAccess: true,
          lyricsAccess: true,
          chordsAdmin: true,
          lyricsAdmin: true,
          createdAt: new Date().toISOString(),
        });
        return reply({
          id: wsId,
          name: wsName,
          kind: 'band',
          owner_id: authUser.id,
          member_role: 'owner',
          musical_role: raw.musicalRole || 'instrument',
          organization: createdWs.organization,
          description: createdWs.description,
          chords_access: true,
          lyrics_access: true,
          chords_admin: true,
          lyrics_admin: true,
        }, 201);
      }
      if (id && resource === 'sync' && method === 'POST') {
        const ctx = await requireMember(client, authUser, id);
        await hydrateWorkspaceFromDbIfNeeded(id);
        const raw = serverWorkspaceSync.parse(await body(request));
        const canWriteChords = canManageAreaRule(ctx.membership, 'chords');
        const canWriteLyrics = canManageAreaRule(ctx.membership, 'lyrics');
        const canReadChords = hasAreaPermissionRule(ctx.membership, 'chords', 'read');
        const canReadLyrics = hasAreaPermissionRule(ctx.membership, 'lyrics', 'read');
        if (!canWriteChords && !canWriteLyrics) {
          throw new ApiError(403, 'forbidden');
        }
        try {
          for (const f of raw.folders ?? []) {
            if (f?.id) await verifyNoForeignDbResource(id, 'folder', f.id);
          }
          for (const c of raw.charts ?? []) {
            if (c?.id) await verifyNoForeignDbResource(id, 'chart', c.id);
          }
          const synced = syncWorkspace(id, raw, {
            canWriteChords,
            canWriteLyrics,
            canReadChords,
            canReadLyrics,
          });
          await flushWorkspaceStoreWrites();
          return reply(synced);
        } catch (err) {
          if (err instanceof ForeignResourceConflictError || err instanceof AreaBoundaryError) {
            throw new ApiError(403, 'forbidden', err.message);
          }
          throw err;
        }
      }
      const isSupabaseChartSearch = Boolean(
        !mockUser && id && uuid.safeParse(id).success && resource === 'charts' && subject === 'search' && method === 'GET'
      );
      const isServerWorkspace = !isSupabaseChartSearch && Boolean(
        id && (
          id.startsWith('ws-') ||
          id.startsWith('demo-') ||
          Boolean(getServerWorkspace(id)) ||
          resource === 'folders' ||
          resource === 'charts' ||
          resource === 'lyrics' ||
          resource === 'library' ||
          resource === 'sync' ||
          resource === 'invitations' ||
          resource === 'members' ||
          resource === 'leave' ||
          resource === 'live'
        )
      );
      if (isServerWorkspace) {
        if (resource === 'leave' && method === 'POST') {
          await requireMember(client, authUser, id);
          removeServerWorkspaceMember(id, authUser.id, authUser.email);
          return reply({ success: true, left: true });
        }
        if (method === 'DELETE' && !resource) {
          await requireWorkspaceOwner(client, authUser, id);
          deleteServerWorkspace(id);
          return reply({ success: true, deleted: true });
        }
        if (resource === 'library') {
          const ctx = await requireArea(client, authUser, id, 'chords', 'read');
          await hydrateWorkspaceFromDbIfNeeded(id);
          const lib = getWorkspaceLibrary(id, 'chords');
          return reply({
            ...lib,
            editable: canManageAreaRule(ctx.membership, 'chords'),
            singer: ctx.membership.musical_role === 'singer',
            canPurge: isChordsAdminRule(ctx.membership),
          });
        }
        if (resource === 'lyrics') {
          const ctx = await requireArea(client, authUser, id, 'lyrics', 'read');
          await hydrateWorkspaceFromDbIfNeeded(id);
          const lib = getWorkspaceLibrary(id, 'lyrics');
          return reply({
            ...lib,
            editable: canManageAreaRule(ctx.membership, 'lyrics'),
            singer: ctx.membership.musical_role === 'singer',
            canPurge: isLyricsAdminRule(ctx.membership),
          });
        }
        if (resource === 'charts') {
          await hydrateWorkspaceFromDbIfNeeded(id);
          async function confirmSavedLyrics(workspaceId: string, chart: { id: string; mode?: string; revision: number; chart_id?: string | null }) {
            if (chart.mode !== 'lyrics' || !uuid.safeParse(workspaceId).success || !uuid.safeParse(chart.id).success) return;
            const db = adminClient();
            if (!db) return;
            await flushWorkspaceStoreWrites();
            const { data: saved, error: savedError } = await db
              .from('lyric_sheets')
              .select('chart_id,revision')
              .eq('workspace_id', workspaceId)
              .eq('id', chart.id)
              .maybeSingle();
            if (savedError) {
              checked({ data: null, error: savedError });
            }
            if (!saved || saved.chart_id !== (chart.chart_id ?? null) || saved.revision !== chart.revision) {
              throw new ApiError(409, 'lyrics_save_failed', 'The lyrics sheet or chord chart link could not be saved.');
            }
          }

          if (subject === 'search' && method === 'GET') {
            const ctx = await requireMember(client, authUser, id);
            if (!hasChordsAccessRule(ctx.membership) && !canLinkLyricsToChordChartRule(ctx.membership)) {
              throw new ApiError(403, 'chords_access_required');
            }
            const { q } = chartsSearchQuery.parse({
              q: new URL(request.url).searchParams.get('q'),
            });
            const queryLower = q.toLowerCase();
            const wsData = loadWorkspaceData(id);
            const folderMap = new Map(wsData.folders.map((f) => [f.id, f.name]));
            const matches = wsData.charts
              .filter((c) => !c.trashed_at && !c.deleted_at && c.mode !== 'lyrics' && (
                c.title.toLowerCase().includes(queryLower) ||
                (c.folder_id && (folderMap.get(c.folder_id) || '').toLowerCase().includes(queryLower))
              ))
              .slice(0, 50)
              .map((c) => ({
                id: c.id,
                title: c.title,
                folder_name: c.folder_id ? (folderMap.get(c.folder_id) || 'Folder') : 'Library root',
              }));
            return reply(matches);
          }
          if (method === 'GET') {
            const url = new URL(request.url);
            const { mode } = chartsListQuery.parse({
              mode: url.searchParams.get('mode') ?? undefined,
            });
            const requestedMode = mode === 'lyrics' ? 'lyrics' : 'chords';
            if (subject) {
              const targetChartId = entityId.parse(subject);
              const data = loadWorkspaceData(id);
              const chart = data.charts.find((c) => c.id === targetChartId && !c.deleted_at);
              if (!chart) throw new ApiError(404, 'not_found');
              if (chart.mode === 'lyrics') {
                await requireArea(client, authUser, id, 'lyrics', 'read');
                return reply(chart);
              }
              const ctx = await requireMember(client, authUser, id);
              if (hasChordsAccessRule(ctx.membership)) {
                return reply(chart);
              }
              if (canLinkLyricsToChordChartRule(ctx.membership)) {
                return reply({ id: chart.id, title: chart.title, mode: 'chords' });
              }
              throw new ApiError(403, 'chords_access_required');
            }
            await requireArea(client, authUser, id, requestedMode, 'read');
            return reply(
              loadWorkspaceData(id).charts.filter((c) =>
                !c.deleted_at && (requestedMode === 'lyrics' ? c.mode === 'lyrics' : c.mode !== 'lyrics')
              )
            );
          }
          if (method === 'POST') {
            const raw = serverChartCreate.parse(await body(request));
            const area = raw.mode === 'lyrics' ? 'lyrics' : 'chords';
            const ctx = await requireArea(client, authUser, id, area, 'write');
            const linkId = raw.chart_id !== undefined ? raw.chart_id : raw.chartId;
            const linkIdsRaw = raw.chart_ids !== undefined ? raw.chart_ids : raw.chartIds;
            const hasLinkInput = linkIdsRaw !== undefined || linkId !== undefined;
            const linkIds = hasLinkInput ? normalizeLinkedChartIds(linkId, linkIdsRaw) : undefined;
            if (linkIds && linkIds.length > 0 && ctx.workspace.kind === 'band') {
              if (!canLinkLyricsToChordChartRule(ctx.membership)) {
                throw new ApiError(403, 'admin_required');
              }
            }
            try {
              if (raw.id) {
                await verifyNoForeignDbResource(id, 'chart', raw.id);
              }
              const created = upsertWorkspaceChart(id, {
                ...raw,
                createNew: true,
                key: raw.key ?? undefined,
                lyrics: raw.lyrics ?? undefined,
                bpm: raw.bpm !== undefined && raw.bpm !== null ? String(raw.bpm) : undefined,
                chart_id: linkIds !== undefined ? (linkIds[0] ?? null) : linkId,
                chart_ids: linkIds,
                created_by: authUser.id,
              });
              await flushWorkspaceStoreWrites();
              await confirmSavedLyrics(id, created);
              return reply(created, 201);
            } catch (err) {
              if (err instanceof ForeignResourceConflictError) {
                throw new ApiError(403, 'forbidden', err.message);
              }
              throw err;
            }
          }
          if (method === 'PATCH' && subject) {
            const targetChartId = entityId.parse(subject);
            const raw = serverChartPatch.parse(await body(request));
            const wsData = loadWorkspaceData(id);
            const existing = wsData.charts.find((c) => c.id === targetChartId);
            const existingArea = existing ? (existing.mode === 'lyrics' ? 'lyrics' : 'chords') : undefined;
            const area = existingArea ?? (raw.mode === 'lyrics' ? 'lyrics' : 'chords');
            const ctx = await requireArea(client, authUser, id, area, 'write');
            if (existingArea && raw.mode && raw.mode !== existingArea) {
              throw new ApiError(403, 'forbidden', 'Cannot change chart area/mode');
            }
            const linkId = raw.chart_id !== undefined ? raw.chart_id : raw.chartId;
            const linkIdsRaw = raw.chart_ids !== undefined ? raw.chart_ids : raw.chartIds;
            const hasLinkInput = linkIdsRaw !== undefined || linkId !== undefined;
            const nextLinkIds = hasLinkInput ? normalizeLinkedChartIds(linkId, linkIdsRaw) : undefined;
            const existingLinkIds = existing ? normalizeLinkedChartIds(existing.chart_id, existing.chart_ids) : [];
            const isLinkChanging = nextLinkIds !== undefined
              ? JSON.stringify(nextLinkIds) !== JSON.stringify(existingLinkIds)
              : false;
            if (isLinkChanging && nextLinkIds && nextLinkIds.length > 0 && ctx.workspace.kind === 'band') {
              if (!canLinkLyricsToChordChartRule(ctx.membership)) {
                throw new ApiError(403, 'admin_required');
              }
            }
            try {
              await verifyNoForeignDbResource(id, 'chart', targetChartId);
              const updated = upsertWorkspaceChart(id, {
                ...raw,
                key: raw.key ?? undefined,
                lyrics: raw.lyrics ?? undefined,
                created_by: raw.created_by ?? undefined,
                bpm: raw.bpm !== undefined && raw.bpm !== null ? String(raw.bpm) : undefined,
                title: raw.title ?? existing?.title ?? 'Untitled Song',
                id: targetChartId,
                expectedRevision: raw.revision,
                chart_id: nextLinkIds !== undefined ? (nextLinkIds[0] ?? null) : existing?.chart_id,
                chart_ids: nextLinkIds,
              });
              await flushWorkspaceStoreWrites();
              if (raw.trashed_at === undefined) {
                await confirmSavedLyrics(id, updated);
              }
              return reply(updated, 200);
            } catch (err) {
              if (err instanceof ForeignResourceConflictError || err instanceof AreaBoundaryError) {
                throw new ApiError(403, 'forbidden', err.message);
              }
              if (err instanceof RevisionConflictError) {
                throw new ApiError(409, 'conflict', 'Chart has a newer revision on the server', {
                  current: err.current,
                });
              }
              throw err;
            }
          }
          if (method === 'DELETE' && subject) {
            const targetChartId = entityId.parse(subject);
            const wsData = loadWorkspaceData(id);
            const existing = wsData.charts.find((c) => c.id === targetChartId);
            const area = existing?.mode === 'lyrics' ? 'lyrics' : 'chords';
            await requireArea(client, authUser, id, area, 'write');
            try {
              await verifyNoForeignDbResource(id, 'chart', targetChartId);
              deleteWorkspaceChart(id, targetChartId, area);
            } catch (err) {
              if (err instanceof ForeignResourceConflictError || err instanceof AreaBoundaryError) {
                throw new ApiError(403, 'forbidden', err.message);
              }
              throw err;
            }
            await flushWorkspaceStoreWrites();
            return reply({ success: true }, 200);
          }
        }
        if (resource === 'folders') {
          await hydrateWorkspaceFromDbIfNeeded(id);
          if (method === 'GET') {
            const ctx = await requireMember(client, authUser, id);
            const canReadChords = hasAreaPermissionRule(ctx.membership, 'chords', 'read');
            const canReadLyrics = hasAreaPermissionRule(ctx.membership, 'lyrics', 'read');
            return reply(
              loadWorkspaceData(id).folders.filter((f) =>
                !f.deleted_at && (f.mode === 'lyrics' ? canReadLyrics : canReadChords)
              )
            );
          }
          if (method === 'POST') {
            const raw = serverFolderCreate.parse(await body(request));
            await requireArea(client, authUser, id, raw.mode === 'lyrics' ? 'lyrics' : 'chords', 'write');
            try {
              if (raw.id) {
                await verifyNoForeignDbResource(id, 'folder', raw.id);
              }
              const createdFolder = upsertWorkspaceFolder(id, { ...raw, createNew: true, created_by: authUser.id });
              await flushWorkspaceStoreWrites();
              return reply(createdFolder, 201);
            } catch (err) {
              if (err instanceof ForeignResourceConflictError) {
                throw new ApiError(403, 'forbidden', err.message);
              }
              if (err instanceof DuplicateFolderNameError) {
                throw new ApiError(409, 'duplicate_folder_name', err.message);
              }
              throw err;
            }
          }
          if (method === 'PATCH' && subject) {
            const targetFolderId = entityId.parse(subject);
            const raw = serverFolderPatch.parse(await body(request));
            const existing = loadWorkspaceData(id).folders.find((f) => f.id === targetFolderId);
            const existingArea = existing ? (existing.mode === 'lyrics' ? 'lyrics' : 'chords') : undefined;
            const area = existingArea ?? (raw.mode === 'lyrics' ? 'lyrics' : 'chords');
            await requireArea(client, authUser, id, area, 'write');
            if (existingArea && raw.mode && raw.mode !== existingArea) {
              throw new ApiError(403, 'forbidden', 'Cannot change folder area/mode');
            }
            try {
              await verifyNoForeignDbResource(id, 'folder', targetFolderId);
              const updatedFolder = upsertWorkspaceFolder(id, { ...raw, id: targetFolderId, expectedRevision: raw.revision });
              await flushWorkspaceStoreWrites();
              return reply(updatedFolder, 200);
            } catch (err) {
              if (err instanceof ForeignResourceConflictError || err instanceof AreaBoundaryError) {
                throw new ApiError(403, 'forbidden', err.message);
              }
              if (err instanceof DuplicateFolderNameError) {
                throw new ApiError(409, 'duplicate_folder_name', err.message);
              }
              if (err instanceof RevisionConflictError) {
                throw new ApiError(409, 'conflict', 'Folder has a newer revision on the server', {
                  current: err.current,
                });
              }
              throw err;
            }
          }
          if (method === 'DELETE' && subject) {
            const targetFolderId = entityId.parse(subject);
            const existing = loadWorkspaceData(id).folders.find((f) => f.id === targetFolderId);
            const area = existing?.mode === 'lyrics' ? 'lyrics' : 'chords';
            await requireArea(client, authUser, id, area, 'write');
            try {
              await verifyNoForeignDbResource(id, 'folder', targetFolderId);
              deleteWorkspaceFolder(id, targetFolderId, area);
            } catch (err) {
              if (err instanceof ForeignResourceConflictError || err instanceof AreaBoundaryError) {
                throw new ApiError(403, 'forbidden', err.message);
              }
              throw err;
            }
            await flushWorkspaceStoreWrites();
            return reply({ success: true }, 200);
          }
        }
        if (resource === 'invitations') {
          await requireWorkspaceAdmin(client, authUser, id);
          if (method === 'GET') {
            return reply(listServerInvitations(id).map((inv) => ({
              id: inv.id,
              workspace_id: inv.workspaceId,
              max_uses: inv.maxUses,
              uses: inv.uses,
              expires_at: inv.expiresAt,
              revoked_at: inv.revokedAt,
            })));
          }
          if (method === 'POST') {
            const crypto = await import('node:crypto');
            const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
            const code = Array.from({ length: 10 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
            const codeHash = crypto.createHash('sha256').update(code.toLowerCase()).digest('hex');
            const raw = serverInviteCreate.parse(await body(request));
            const maxUses = raw.maxUses ?? 100;
            const expiresInDays = raw.expiresInDays ?? 7;
            const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();

            const ws = getServerWorkspace(id);
            const bandName = raw.bandName || ws?.name || (id === 'ws-infant-jesus' ? 'Infant Jesus' : 'Band Workspace');

            const inv: StoredInvitation = {
              id: crypto.randomUUID(),
              workspaceId: id,
              codeHash,
              bandName,
              organization: raw.organization || ws?.organization || undefined,
              description: raw.description || ws?.description || undefined,
              membershipPolicy: raw.membershipPolicy || (raw.autoJoin ? 'auto_join' : 'approval'),
              maxUses,
              uses: 0,
              expiresAt,
              revokedAt: null,
              createdAt: new Date().toISOString(),
            };
            for (const existingInv of listServerInvitations(id)) {
              if (!existingInv.revokedAt) {
                revokeServerInvitation(id, existingInv.id);
              }
            }
            saveServerInvitation(inv);

            return reply({
              id: inv.id,
              workspace_id: id,
              code,
              max_uses: maxUses,
              uses: 0,
              expires_at: expiresAt,
              revoked_at: null,
            }, 201);
          }
          if (method === 'DELETE') {
            if (subject) revokeServerInvitation(id, entityId.parse(subject));
            return reply({ success: true, revoked_at: new Date().toISOString() }, 200);
          }
        }
        if (resource === 'requests') {
          await requireWorkspaceAdmin(client, authUser, id);
          if (method === 'GET') {
            return reply(listServerMembershipRequests(id).map((r) => ({
              id: r.id,
              workspace_id: r.workspaceId,
              workspaceId: r.workspaceId,
              user_id: r.userId,
              userId: r.userId,
              user_name: r.userName || r.userId,
              userName: r.userName || r.userId,
              user_email: r.userEmail,
              userEmail: r.userEmail,
              requested_musical_role: r.requestedMusicalRole || 'instrument',
              requestedMusicalRole: r.requestedMusicalRole || 'instrument',
              state: r.state,
              created_at: r.createdAt,
              createdAt: r.createdAt,
            })));
          }
          if (method === 'POST' && subject) {
            if (operation === 'approve') {
              updateServerMembershipRequestState(id, subject, 'approved');
              return reply({ success: true, state: 'approved' });
            }
            if (operation === 'reject') {
              updateServerMembershipRequestState(id, subject, 'rejected');
              return reply({ success: true, state: 'rejected' });
            }
          }
        }
        if (resource === 'member-directory' || resource === 'members') {
          if (method === 'GET') {
            await requireMember(client, authUser, id);
            const members = await hydrateWorkspaceMembersFromDb(id);
            const serverWs = getServerWorkspace(id);
            return reply(members.map((m) => {
              const isOwner = m.role === 'owner' || m.userId === serverWs?.owner_id || (Boolean(serverWs?.owner_id) && m.email === serverWs?.owner_id);
              return {
                user_id: m.userId,
                role: isOwner ? 'owner' : m.role,
                musical_role: m.musicalRole,
                instrument: m.instrument,
                display_name: m.displayName,
                email: m.email,
                chords_access: isOwner ? true : m.chordsAccess,
                lyrics_access: isOwner ? true : m.lyricsAccess,
                chords_admin: isOwner ? true : m.chordsAdmin,
                lyrics_admin: isOwner ? true : m.lyricsAdmin,
              };
            }));
          }
          if (subject) {
            const targetMemberId = entityId.parse(subject);
            if (operation === 'transfer' && method === 'POST') {
              const ctx = await requireMember(client, authUser, id);
              if (ctx.membership.role !== 'owner' && ctx.workspace.owner_id !== authUser.id) {
                throw new ApiError(403, 'owner_required');
              }
              await hydrateWorkspaceMembersFromDb(id);
              transferServerWorkspaceOwnership(id, targetMemberId);
              await flushWorkspaceStoreWrites();
              return reply({ success: true, transferred: true });
            }
            if (method === 'PATCH') {
              const ctx = await requireMember(client, authUser, id);
              const isOwner = ctx.workspace.owner_id === authUser.id || ctx.membership.role === 'owner';
              const isBandAdmin = isOwner || ctx.membership.role === 'admin';
              const isChordsAdmin = isChordsAdminRule(ctx.membership);
              const isLyricsAdmin = isLyricsAdminRule(ctx.membership);
              if (!isBandAdmin && !isChordsAdmin && !isLyricsAdmin) {
                throw new ApiError(403, 'admin_permission_required');
              }

              const raw = serverMemberPatch.parse(await body(request));

              const currentMembers = await hydrateWorkspaceMembersFromDb(id);
              const serverWs = getServerWorkspace(id);
              const targetMember = currentMembers.find((m) => m.userId === targetMemberId);
              if (!targetMember && targetMemberId !== serverWs?.owner_id) {
                throw new ApiError(404, 'not_found');
              }
              if (targetMemberId === serverWs?.owner_id || targetMember?.role === 'owner') {
                throw new ApiError(403, 'forbidden', 'Cannot change the role or permissions of the band owner');
              }

              if (targetMember?.role === 'admin' && !isOwner) {
                throw new ApiError(403, 'owner_required', 'Only the band owner can modify administrators');
              }
              if (raw.role === 'admin' && !isOwner) {
                throw new ApiError(403, 'owner_required', 'Only the band owner can promote administrators');
              }
              if ((raw.chords_admin !== undefined || raw.lyrics_admin !== undefined) && !isOwner) {
                throw new ApiError(403, 'owner_required', 'Only the band owner can grant or revoke area admin authority');
              }
              if ((raw.role !== undefined || raw.musicalRole !== undefined || raw.instrument !== undefined) && !isBandAdmin) {
                throw new ApiError(403, 'admin_permission_required', 'Area administrators cannot change whole-band roles');
              }
              if (raw.chords_access !== undefined && !isBandAdmin && !isChordsAdmin) {
                throw new ApiError(403, 'chords_admin_required', 'Missing chords admin authority');
              }
              if (raw.lyrics_access !== undefined && !isBandAdmin && !isLyricsAdmin) {
                throw new ApiError(403, 'lyrics_admin_required', 'Missing lyrics admin authority');
              }

              const updates: any = {};
              if (raw.role) {
                updates.role = raw.role;
                if (raw.role === 'viewer') {
                  updates.chordsAdmin = false;
                  updates.lyricsAdmin = false;
                }
              }
              if (raw.musicalRole) updates.musicalRole = raw.musicalRole;
              if (raw.instrument !== undefined) updates.instrument = raw.instrument;
              if (raw.chords_access !== undefined) updates.chordsAccess = Boolean(raw.chords_access);
              if (raw.lyrics_access !== undefined) updates.lyricsAccess = Boolean(raw.lyrics_access);
              if (raw.chords_admin !== undefined) updates.chordsAdmin = raw.role === 'viewer' ? false : Boolean(raw.chords_admin);
              if (raw.lyrics_admin !== undefined) updates.lyricsAdmin = raw.role === 'viewer' ? false : Boolean(raw.lyrics_admin);
              updateServerWorkspaceMember(id, targetMemberId, updates);
              await flushWorkspaceStoreWrites();
              return reply({ success: true, updated: true, updates });
            }
            if (method === 'DELETE') {
              const ctx = await requireWorkspaceAdmin(client, authUser, id);
              const isOwner = ctx.workspace.owner_id === authUser.id || ctx.membership.role === 'owner';
              const currentMembers = await hydrateWorkspaceMembersFromDb(id);
              const serverWs = getServerWorkspace(id);
              const targetMember = currentMembers.find((m) => m.userId === targetMemberId);
              if (targetMemberId === serverWs?.owner_id || targetMember?.role === 'owner') {
                throw new ApiError(403, 'forbidden', 'Cannot remove the band owner');
              }
              if (targetMember?.role === 'admin' && !isOwner) {
                throw new ApiError(403, 'owner_required', 'Only the band owner can remove administrators');
              }
              removeServerWorkspaceMember(id, targetMemberId);
              await flushWorkspaceStoreWrites();
              return reply({ success: true, removed: true });
            }
          }
        }
        if (resource === 'charts' && subject === 'search' && method === 'GET') {
          const q = (new URL(request.url).searchParams.get('q') || '').trim().toLowerCase();
          if (!q) return reply([]);
          const wsData = loadWorkspaceData(id);
          const folderMap = new Map(wsData.folders.map((f) => [f.id, f.name]));
          const matches = wsData.charts
            .filter((c) => !c.trashed_at && c.mode !== 'lyrics' && (
              c.title.toLowerCase().includes(q) ||
              (c.folder_id && (folderMap.get(c.folder_id) || '').toLowerCase().includes(q))
            ))
            .slice(0, 50)
            .map((c) => ({
              id: c.id,
              title: c.title,
              folder_name: c.folder_id ? (folderMap.get(c.folder_id) || 'Folder') : 'Library root',
            }));
          return reply(matches);
        }
        if (resource === 'live') {
          const ctx = await requireMember(client, authUser, id);
          await Promise.all([
            hydrateWorkspaceFromDbIfNeeded(id),
            hydrateLiveSessionFromDb(id),
          ]);
          await hydrateWorkspaceFromDbIfNeeded(id);
          const actorId = authUser.id;
          const members = listServerWorkspaceMembers(id);
          const memberRecord = members.find((m) => m.userId === actorId || (authUser.email && m.email === authUser.email));
          const canManageChords = canManageAreaRule(ctx.membership, 'chords');
          const canManageLyrics = canManageAreaRule(ctx.membership, 'lyrics');
          const canLeadLive =
            ctx.membership.role === 'owner' ||
            ctx.membership.role === 'admin' ||
            isChordsAdminRule(ctx.membership) ||
            isLyricsAdminRule(ctx.membership) ||
            canManageChords ||
            canManageLyrics;

          const buildDemoSnapshot = (
            meta: ReturnType<typeof getLiveSessionForWorkspace>,
            membership = ctx.membership
          ) => {
            if (!meta || meta.archived) return null;
            const canReadChords = hasChordsAccessRule(membership);
            const canReadLyrics = hasLyricsAccessRule(membership);
            if (!canReadChords && !canReadLyrics) return null;
            const songs = meta.songs || [];
            const idx = Math.max(1, Math.min(meta.songIndex || 1, Math.max(1, songs.length)));
            const currentChartId = songs[idx - 1];
            const wsData = loadWorkspaceData(id);
            const chartDoc = currentChartId ? wsData.charts.find((c) => c.id === currentChartId && !c.trashed_at) : null;
            const lyricCandidates = canReadLyrics
              ? wsData.charts.filter((c) => !c.trashed_at && (c.mode === 'lyrics' || Boolean(c.lyrics)))
              : [];
            const matchingLyric = chartDoc && canReadLyrics
              ? lyricCandidates.find(
                  (c) =>
                    normalizeLinkedChartIds(c.chart_id, c.chart_ids).includes(chartDoc.id) ||
                    c.id === (chartDoc as any).linkedLyricSheetId
                ) ??
                lyricCandidates.find(
                  (c) => c.title.toLowerCase().trim() === chartDoc.title.toLowerCase().trim()
                ) ??
                null
              : null;
            const chordCandidates = canReadChords
              ? wsData.charts.filter((c) => !c.trashed_at && c.mode !== 'lyrics')
              : [];
            const chartDocLinkedIds = chartDoc ? normalizeLinkedChartIds(chartDoc.chart_id, chartDoc.chart_ids) : [];
            const matchingChord = chartDoc && canReadChords
              ? chordCandidates.find(
                  (c) => chartDocLinkedIds.includes(c.id) || (c as any).linkedLyricSheetId === chartDoc.id
                ) ??
                chordCandidates.find(
                  (c) => c.title.toLowerCase().trim() === chartDoc.title.toLowerCase().trim()
                ) ??
                null
              : null;

            const override = currentChartId && meta.overrides ? meta.overrides[currentChartId] : null;
            const chartMode = chartDoc?.mode || (override?.lyrics || chartDoc?.lyrics ? 'lyrics' : 'chords');
            const filteredOverrides = meta.overrides
              ? Object.fromEntries(
                  Object.entries(meta.overrides).map(([k, v]) => [
                    k,
                    {
                      ...v,
                      ...(canReadChords ? {} : { content: undefined, key: undefined, bpm: undefined, timeSignature: undefined }),
                      ...(canReadLyrics ? {} : { lyrics: undefined }),
                    },
                  ])
                )
              : {};

            const memberCanLead = membership.role === 'owner' || canManageAreaRule(membership, 'chords') || canManageAreaRule(membership, 'lyrics');
            const isHost = meta.hostUserId === actorId && memberCanLead;
            const isBackup = Boolean(meta.backupHostId && meta.backupHostId === actorId && memberCanLead);
            const hostDisconnected = meta.hostLastSeenAt
              ? Date.now() - new Date(meta.hostLastSeenAt).getTime() >= 20000
              : false;
            const hasPermittedChart = Boolean(
              (chartDoc && (chartMode === 'lyrics' ? (canReadLyrics || Boolean(matchingChord)) : (canReadChords || Boolean(matchingLyric)))) ||
              (override && ((canReadChords && override.content) || (canReadLyrics && override.lyrics !== undefined)))
            );
            return {
              id: meta.sessionId,
              name: meta.name || 'Live Session',
              index: idx,
              count: songs.length,
              revision: meta.revision || 1,
              host: isHost,
              joinCode: (isHost || isBackup) ? (meta.joinCode ?? null) : undefined,
              backupHostId: isHost ? (meta.backupHostId ?? null) : undefined,
              isBackupHost: isBackup,
              canTakeOver: isBackup && hostDisconnected,
              handoffPending: Boolean(meta.handoffRequestedBy && meta.handoffRequestedBy === meta.backupHostId && (isHost || isBackup)),
              queuedChartIds: isHost ? songs : [],
              sectionId: meta.sectionId ?? null,
              sectionLine: meta.sectionLine ?? null,
              sectionCueRevision: meta.sectionCueRevision ?? null,
              chart: hasPermittedChart ? {
                id: chartDoc?.id || override?.chartId || currentChartId,
                title: override?.title || chartDoc?.title || 'Chart',
                revision: override?.revision || chartDoc?.revision || 1,
                key: canReadChords ? (override?.key || chartDoc?.key || chartDoc?.content?.key || matchingChord?.key || matchingChord?.content?.key) : undefined,
                bpm: canReadChords ? (override?.bpm || chartDoc?.bpm || chartDoc?.content?.bpm || matchingChord?.bpm || matchingChord?.content?.bpm) : undefined,
                timeSignature: canReadChords ? (override?.timeSignature || chartDoc?.timeSignature || chartDoc?.content?.timeSignature || matchingChord?.timeSignature) : undefined,
                mode: chartMode,
                lyrics: canReadLyrics ? (override?.lyrics !== undefined ? override.lyrics : (chartDoc?.lyrics || matchingLyric?.lyrics || undefined)) : undefined,
                content: canReadChords ? (override?.content || chartDoc?.content || matchingChord?.content || { sections: [] }) : undefined,
                isLiveDraft: Boolean(override),
              } : null,
              sharedDraft: override && ((canReadChords && override.content) || (canReadLyrics && override.lyrics !== undefined))
                ? {
                    title: override.title,
                    content: canReadChords ? override.content : undefined,
                    lyrics: canReadLyrics ? override.lyrics : undefined,
                  }
                : undefined,
              overrides: filteredOverrides,
            };
          };

          if (subject === 'recovery') {
            if (!hasChordsAccessRule(ctx.membership) && !hasLyricsAccessRule(ctx.membership)) {
              throw new ApiError(403, 'forbidden');
            }
            if (method === 'GET') {
              const recoverable = getRecoverableSessionForUser(id, actorId);
              if (!recoverable) return reply({ session: null });
              return reply({
                session: {
                  id: recoverable.session.sessionId,
                  paused: recoverable.session.paused,
                  isHost: recoverable.session.hostUserId === actorId && canManageChords,
                  isBackupHost: recoverable.session.backupHostId === actorId && canManageChords,
                },
              });
            }
            if (method === 'POST') {
              const raw = serverLiveRecovery.parse(await body(request));
              upsertMemberRecovery({
                sessionId: raw.sessionId,
                workspaceId: id,
                userId: actorId,
                role: raw.role || 'member',
                lastSongId: raw.lastSongId ?? null,
                lastSectionId: raw.lastSectionId ?? null,
                lastBar: raw.lastBar ?? null,
                lastRevision: raw.lastRevision ?? null,
                lastSeenAt: new Date().toISOString(),
              });
              return reply({ ok: true });
            }
          }

          if (subject === 'stream' && method === 'GET') {
            if (!hasChordsAccessRule(ctx.membership) && !hasLyricsAccessRule(ctx.membership)) {
              throw new ApiError(403, 'forbidden');
            }
            const encoder = new TextEncoder();
            let unsubscribe: (() => void) | null = null;
            let keepAliveTimer: ReturnType<typeof setInterval> | null = null;

            const stream = new ReadableStream<Uint8Array>({
              start(controller) {
                const sendEvent = (eventName: string, payload: unknown) => {
                  try {
                    controller.enqueue(
                      encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`)
                    );
                  } catch {}
                };

                // Send initial snapshot immediately
                const initialMeta = getLiveSessionForWorkspace(id);
                sendEvent('session', { session: buildDemoSnapshot(initialMeta, ctx.membership) });

                unsubscribe = subscribeLiveEvents(id, (ev) => {
                  void requireMember(client, authUser, id)
                    .then((freshCtx) => {
                      const canReadAny =
                        hasChordsAccessRule(freshCtx.membership) || hasLyricsAccessRule(freshCtx.membership);
                      if (!canReadAny) {
                        sendEvent('ended', { session: null, revoked: true });
                        if (unsubscribe) unsubscribe();
                        return;
                      }
                      const latest = ev.type === 'ended' ? null : getLiveSessionForWorkspace(id);
                      sendEvent(ev.type, {
                        session: buildDemoSnapshot(latest, freshCtx.membership),
                        event: ev,
                      });
                    })
                    .catch(() => {
                      sendEvent('ended', { session: null, revoked: true });
                      if (unsubscribe) unsubscribe();
                    });
                });

                keepAliveTimer = setInterval(() => {
                  try {
                    controller.enqueue(encoder.encode(': keepalive\n\n'));
                  } catch {}
                }, 15000);
              },
              cancel() {
                if (unsubscribe) unsubscribe();
                if (keepAliveTimer) clearInterval(keepAliveTimer);
              },
            });

            return new Response(stream, {
              status: 200,
              headers: {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
                Connection: 'keep-alive',
              },
            });
          }

          if (subject === 'pause' && method === 'POST') {
            const raw = serverLivePause.parse(await body(request));
            const meta = raw.sessionId ? getLiveSession(raw.sessionId) : getLiveSessionForWorkspace(id);
            if (!meta || meta.archived) throw new ApiError(404, 'not_found');
            if (meta.hostUserId !== actorId || !canLeadLive) throw new ApiError(403, 'forbidden');
            const updated = raw.action === 'pause' ? pauseLiveSession(meta.sessionId) : resumeLiveSession(meta.sessionId);
            if (updated) {
              publishLiveEvent({
                type: 'session',
                workspaceId: id,
                sessionId: updated.sessionId,
                revision: updated.revision || 1,
                songIndex: updated.songIndex,
                paused: updated.paused,
                timestamp: new Date().toISOString(),
              });
            }
            return reply({ paused: updated?.paused ?? false });
          }

          if (subject === 'register' && method === 'POST') {
            serverLiveRegister.parse(await body(request));
            return reply({ ok: true });
          }

          if (subject === 'presence' && method === 'POST') {
            const raw = serverLivePresence.parse(await body(request));
            const meta = raw.session ? getLiveSession(raw.session) : getLiveSessionForWorkspace(id);
            if (!meta || meta.archived) return reply({ singers: 0, instrumentalists: 0 });
            const connKey = `${actorId}:${raw.connection || 'default'}`;
            if (raw.leaving) {
              removeLivePresenceRow(meta.sessionId, connKey);
            } else {
              upsertLivePresenceRow({
                sessionId: meta.sessionId,
                workspaceId: id,
                connectionKey: connKey,
                userId: actorId,
                musicalRole: memberRecord?.musicalRole === 'singer' ? 'singer' : 'instrument',
              });
              upsertMemberRecovery({
                sessionId: meta.sessionId,
                workspaceId: id,
                userId: actorId,
                role: meta.hostUserId === actorId ? 'host' : 'member',
                lastSeenAt: new Date().toISOString(),
              });
            }
            return reply(getLivePresenceCounts(meta.sessionId));
          }

          if (subject === 'members' && method === 'GET') {
            const candidates = members
              .filter((m) => m.userId !== actorId && (m.role === 'owner' || m.role === 'admin' || m.role === 'editor' || m.chordsAdmin || m.lyricsAdmin))
              .map((m) => ({ user_id: m.userId, display_name: m.displayName || m.email || 'Band member' }));
            return reply(candidates);
          }

          if (!subject && method === 'GET') {
            if (!hasChordsAccessRule(ctx.membership) && !hasLyricsAccessRule(ctx.membership)) {
              throw new ApiError(403, 'forbidden');
            }
            const meta = getLiveSessionForWorkspace(id);
            return reply({ session: buildDemoSnapshot(meta, ctx.membership) });
          }

          if (subject === 'lyrics' && method === 'GET') {
            if (!hasLyricsAccessRule(ctx.membership)) {
              throw new ApiError(403, 'lyrics_access_required');
            }
            const meta = getLiveSessionForWorkspace(id);
            const snapshot = buildDemoSnapshot(meta, ctx.membership);
            if (!snapshot) return reply({ session: null });
            return reply({
              session: {
                ...snapshot,
                chart: snapshot.chart
                  ? {
                      id: snapshot.chart.id,
                      title: snapshot.chart.title,
                      revision: snapshot.chart.revision,
                      key: snapshot.chart.key,
                      bpm: snapshot.chart.bpm,
                      mode: 'lyrics' as const,
                      lyrics: snapshot.chart.lyrics,
                    }
                  : null,
              },
            });
          }

          if (!subject && method === 'POST') {
            const raw = serverLiveAction.parse(await body(request));
            const action = raw.action;
            const existing = getLiveSessionForWorkspace(id);

            if (action === 'start') {
              if (!canLeadLive) throw new ApiError(403, 'forbidden');
              if (existing && !existing.archived) throw new ApiError(409, 'conflict');
              const crypto = await import('node:crypto');
              const sessionId = crypto.randomUUID();
              const joinCode = generateUniqueJoinCode();
              const now = new Date().toISOString();
              const songs: string[] = raw.songs ?? [];
              const meta = upsertLiveSession({
                sessionId,
                workspaceId: id,
                hostUserId: actorId,
                paused: false,
                createdAt: now,
                lastActivityAt: now,
                joinCode,
                name: raw.setlistName || 'Live Setlist',
                songs,
                songIndex: 1,
                revision: 1,
                hostLastSeenAt: now,
                presence: {},
              });
              upsertMemberRecovery({
                sessionId,
                workspaceId: id,
                userId: actorId,
                role: 'host',
                lastSeenAt: now,
              });
              publishLiveEvent({
                type: 'session',
                workspaceId: id,
                sessionId: meta.sessionId,
                revision: meta.revision || 1,
                songIndex: meta.songIndex,
                timestamp: now,
              });
              await flushLiveStoreWrites();
              return reply({ session: buildDemoSnapshot(meta) });
            }

            if (!existing || existing.archived) throw new ApiError(404, 'not_found');
            if (raw.sessionId && raw.sessionId !== existing.sessionId) throw new ApiError(409, 'conflict');

            if (action === 'heartbeat') {
              if (existing.hostUserId === actorId && canLeadLive) {
                const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                  ...s,
                  hostLastSeenAt: new Date().toISOString(),
                }));
                return reply({ session: buildDemoSnapshot(updated) });
              }
              return reply({ session: buildDemoSnapshot(existing) });
            }

            if (action === 'end') {
              if (existing.hostUserId !== actorId || !canLeadLive) throw new ApiError(403, 'forbidden');
              archiveLiveSession(existing.sessionId);
              publishLiveEvent({
                type: 'ended',
                workspaceId: id,
                sessionId: existing.sessionId,
                revision: (existing.revision || 1) + 1,
                timestamp: new Date().toISOString(),
              });
              await flushLiveStoreWrites();
              return reply({ session: null });
            }

            const skipSessionRevisionCheck =
              action === 'publish-chart' ||
              action === 'publish-lyrics' ||
              action === 'move' ||
              action === 'section' ||
              action === 'concert-key';
            if (!skipSessionRevisionCheck && raw.revision !== undefined && raw.revision !== (existing.revision || 1)) {
              throw new ApiError(409, 'conflict');
            }

            if (action === 'move') {
              if (existing.hostUserId !== actorId || !canLeadLive) throw new ApiError(403, 'forbidden');
              const idx = raw.index;
              const total = (existing.songs || []).length;
              if (idx < 1 || idx > total) throw new ApiError(400, 'invalid_input');
              const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                ...s,
                songIndex: idx,
                sectionId: null,
                sectionLine: null,
                hostLastSeenAt: new Date().toISOString(),
                revision: (s.revision || 1) + 1,
              }));
              if (updated) {
                publishLiveEvent({
                  type: 'session',
                  workspaceId: id,
                  sessionId: updated.sessionId,
                  revision: updated.revision || 1,
                  songIndex: updated.songIndex,
                  sectionId: null,
                  sectionLine: null,
                  timestamp: new Date().toISOString(),
                });
              }
              return reply({ session: buildDemoSnapshot(updated) });
            }

            if (action === 'section') {
              const isHostOrBackup = existing.hostUserId === actorId || existing.backupHostId === actorId;
              const isAreaAdmin = canManageChords || canManageLyrics || ctx.membership.role === 'owner' || ctx.membership.role === 'admin';
              if (!isHostOrBackup && !isAreaAdmin) throw new ApiError(403, 'forbidden');
              const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                ...s,
                sectionId: raw.sectionId ?? null,
                sectionLine: raw.line ?? null,
                sectionCueRevision: (s.revision || 1) + 1,
                hostLastSeenAt: new Date().toISOString(),
                revision: (s.revision || 1) + 1,
              }));
              if (updated) {
                publishLiveEvent({
                  type: 'session',
                  workspaceId: id,
                  sessionId: updated.sessionId,
                  revision: updated.revision || 1,
                  songIndex: updated.songIndex,
                  sectionId: updated.sectionId,
                  sectionLine: updated.sectionLine,
                  timestamp: new Date().toISOString(),
                });
              }
              return reply({ session: buildDemoSnapshot(updated) });
            }

            if (action === 'append-chart') {
              if (existing.hostUserId !== actorId || !canLeadLive) throw new ApiError(403, 'forbidden');
              const chartId = raw.chartId;
              const updated = updateLiveSessionState(existing.sessionId, (s) => {
                const songs = s.songs || [];
                if (songs.includes(chartId)) return s;
                return { ...s, songs: [...songs, chartId], revision: (s.revision || 1) + 1 };
              });
              if (updated) {
                publishLiveEvent({
                  type: 'session',
                  workspaceId: id,
                  sessionId: updated.sessionId,
                  revision: updated.revision || 1,
                  songIndex: updated.songIndex,
                  timestamp: new Date().toISOString(),
                });
              }
              return reply({ session: buildDemoSnapshot(updated) });
            }

            if (action === 'assign-backup') {
              if (existing.hostUserId !== actorId || !canLeadLive) throw new ApiError(403, 'forbidden');
              const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                ...s,
                backupHostId: raw.userId ?? null,
                revision: (s.revision || 1) + 1,
              }));
              return reply({ session: buildDemoSnapshot(updated) });
            }

            if (action === 'request-handoff') {
              if (existing.backupHostId !== actorId || !canLeadLive) throw new ApiError(403, 'forbidden');
              const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                ...s,
                handoffRequestedBy: actorId,
                revision: (s.revision || 1) + 1,
              }));
              return reply({ session: buildDemoSnapshot(updated) });
            }

            if (action === 'approve-handoff' || action === 'decline-handoff') {
              if (existing.hostUserId !== actorId || !canLeadLive) throw new ApiError(403, 'forbidden');
              const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                ...s,
                hostUserId: action === 'approve-handoff' && s.handoffRequestedBy ? s.handoffRequestedBy : s.hostUserId,
                backupHostId: action === 'approve-handoff' ? null : s.backupHostId,
                handoffRequestedBy: null,
                hostLastSeenAt: new Date().toISOString(),
                revision: (s.revision || 1) + 1,
              }));
              return reply({ session: buildDemoSnapshot(updated) });
            }

            if (action === 'take-over') {
              if (existing.backupHostId !== actorId || !canLeadLive) throw new ApiError(403, 'forbidden');
              const hostDisconnected = existing.hostLastSeenAt
                ? Date.now() - new Date(existing.hostLastSeenAt).getTime() >= 20000
                : true;
              if (!hostDisconnected) throw new ApiError(409, 'conflict');
              const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                ...s,
                hostUserId: actorId,
                backupHostId: null,
                handoffRequestedBy: null,
                hostLastSeenAt: new Date().toISOString(),
                revision: (s.revision || 1) + 1,
              }));
              return reply({ session: buildDemoSnapshot(updated) });
            }

            if (action === 'concert-key') {
              if (existing.hostUserId !== actorId || !canLeadLive) throw new ApiError(403, 'forbidden');
              const chartId = raw.chartId;
              const songs = existing.songs || [];
              if (!songs.includes(chartId)) {
                throw new ApiError(404, 'song_not_in_session');
              }
              const wsLib = getWorkspaceLibrary(id, 'chords');
              const baseChart = wsLib.charts.find((c) => c.id === chartId);
              const currentOverride = existing.overrides?.[chartId];
              const currentKey = currentOverride?.key || baseChart?.musical_key || baseChart?.content?.key || 'C';
              const currentContent = currentOverride?.content || baseChart?.content || { sections: [] };
              const steps = getSemitoneDistance(currentKey, raw.key);
              const preferFlats = raw.key.includes('b') || raw.key.includes('♭') || /^F(?:m|maj|min)?$/i.test(raw.key.trim());

              const shiftWithSpelling = (chordStr: string) => {
                if (!steps || !chordStr) return chordStr;
                const shifted = transposeBars(chordStr, steps);
                if (!preferFlats) return shifted;
                return shifted
                  .replace(/([A-G])#/g, (_, note: string) => {
                    const map: Record<string, string> = { C: 'Db', D: 'Eb', F: 'Gb', G: 'Ab', A: 'Bb' };
                    return map[note] ?? `${note}#`;
                  });
              };

              const transposedContent = {
                ...(currentContent || {}),
                key: raw.key,
                sections: Array.isArray(currentContent?.sections)
                  ? currentContent.sections.map((sec: any) => ({
                      ...sec,
                      lines: Array.isArray(sec?.lines)
                        ? sec.lines.map((line: any) => ({
                            ...line,
                            lyricText: line?.lyricText ? transposeLine(line.lyricText, steps) : line?.lyricText,
                            bars: Array.isArray(line?.bars)
                              ? line.bars.map((bar: any) => ({
                                  ...bar,
                                  chord: bar?.chord ? shiftWithSpelling(bar.chord) : bar?.chord,
                                  events: Array.isArray(bar?.events)
                                    ? bar.events.map((ev: any) => ({
                                        ...ev,
                                        chord: ev?.chord ? shiftWithSpelling(ev.chord) : ev?.chord,
                                      }))
                                    : bar?.events,
                                }))
                              : line?.bars,
                          }))
                        : sec?.lines,
                    }))
                  : currentContent?.sections,
              };

              const newChartRevision = (currentOverride?.revision || baseChart?.revision || 1) + 1;
              const newOverride = {
                chartId,
                title: currentOverride?.title || baseChart?.title,
                content: transposedContent,
                key: raw.key,
                bpm: currentOverride?.bpm || baseChart?.bpm || undefined,
                timeSignature: currentOverride?.timeSignature || baseChart?.content?.timeSignature || undefined,
                revision: newChartRevision,
                updatedAt: new Date().toISOString(),
                publishedBy: actorId,
              };

              const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                ...s,
                hostLastSeenAt: new Date().toISOString(),
                overrides: {
                  ...(s.overrides || {}),
                  [chartId]: {
                    ...(s.overrides?.[chartId] || {}),
                    ...newOverride,
                  },
                },
                revision: (s.revision || 1) + 1,
              }));

              if (updated) {
                publishLiveEvent({
                  type: 'session',
                  workspaceId: id,
                  sessionId: updated.sessionId,
                  revision: updated.revision || 1,
                  songIndex: updated.songIndex,
                  sectionId: updated.sectionId,
                  sectionLine: updated.sectionLine,
                  timestamp: new Date().toISOString(),
                });
              }
              await flushLiveStoreWrites();
              return reply({ session: buildDemoSnapshot(updated), override: newOverride });
            }

            if (action === 'publish-chart') {
              if (!canManageChords) throw new ApiError(403, 'forbidden');
              const chartId = raw.chartId;
              const songs = existing.songs || [];
              if (!songs.includes(chartId)) {
                throw new ApiError(404, 'song_not_in_session');
              }
              const currentOverride = existing.overrides?.[chartId];
              // Detect conflicting edits to the same chart draft without treating host navigation as conflict
              if (raw.chartRevision !== undefined && currentOverride && currentOverride.revision > raw.chartRevision) {
                throw new ApiError(409, 'conflict');
              }
              const newChartRevision = (currentOverride?.revision || raw.chartRevision || 1) + 1;
              const newOverride = {
                chartId,
                title: raw.title,
                content: raw.content,
                key: raw.key,
                bpm: raw.bpm,
                timeSignature: raw.timeSignature,
                revision: newChartRevision,
                updatedAt: new Date().toISOString(),
                publishedBy: actorId,
              };

              // Check section cue: If currently cued section was deleted, clear cue safely
              let clearedSection = false;
              if (existing.sectionId) {
                const currentPlayingSongId = songs[(existing.songIndex || 1) - 1];
                if (currentPlayingSongId === chartId) {
                  const sections = Array.isArray(raw.content?.sections) ? raw.content.sections : [];
                  const stillExists = sections.some((s: any) => s && s.id === existing.sectionId);
                  if (!stillExists) {
                    clearedSection = true;
                  }
                }
              }

              const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                ...s,
                sectionId: clearedSection ? null : s.sectionId,
                sectionLine: clearedSection ? null : s.sectionLine,
                overrides: {
                  ...(s.overrides || {}),
                  [chartId]: {
                    ...(s.overrides?.[chartId] || {}),
                    ...newOverride,
                  },
                },
                revision: (s.revision || 1) + 1,
              }));

              if (updated) {
                publishLiveEvent({
                  type: 'session',
                  workspaceId: id,
                  sessionId: updated.sessionId,
                  revision: updated.revision || 1,
                  songIndex: updated.songIndex,
                  sectionId: updated.sectionId,
                  sectionLine: updated.sectionLine,
                  timestamp: new Date().toISOString(),
                });
              }
              await flushLiveStoreWrites();
              return reply({ session: buildDemoSnapshot(updated), override: newOverride });
            }

            if (action === 'publish-lyrics') {
              if (!canManageLyrics) throw new ApiError(403, 'forbidden');
              const chartId = raw.chartId;
              const songs = existing.songs || [];
              if (!songs.includes(chartId)) {
                throw new ApiError(404, 'song_not_in_session');
              }
              const currentOverride = existing.overrides?.[chartId];
              if (raw.lyricsRevision !== undefined && currentOverride && currentOverride.revision > raw.lyricsRevision) {
                throw new ApiError(409, 'conflict');
              }
              const newLyricsRevision = (currentOverride?.revision || raw.lyricsRevision || 1) + 1;
              const newOverride = {
                chartId,
                title: raw.title || currentOverride?.title,
                lyrics: raw.lyrics,
                revision: newLyricsRevision,
                updatedAt: new Date().toISOString(),
                publishedBy: actorId,
              };

              let clearedSection = false;
              if (existing.sectionId) {
                const currentPlayingSongId = songs[(existing.songIndex || 1) - 1];
                if (currentPlayingSongId === chartId) {
                  const headingRegex = new RegExp(`\\[${existing.sectionId.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\]`, 'i');
                  if (!headingRegex.test(raw.lyrics) && !raw.lyrics.toLowerCase().includes(existing.sectionId.toLowerCase())) {
                    clearedSection = true;
                  }
                }
              }

              const updated = updateLiveSessionState(existing.sessionId, (s) => ({
                ...s,
                sectionId: clearedSection ? null : s.sectionId,
                sectionLine: clearedSection ? null : s.sectionLine,
                overrides: {
                  ...(s.overrides || {}),
                  [chartId]: {
                    ...(s.overrides?.[chartId] || {}),
                    ...newOverride,
                  },
                },
                revision: (s.revision || 1) + 1,
              }));

              if (updated) {
                publishLiveEvent({
                  type: 'session',
                  workspaceId: id,
                  sessionId: updated.sessionId,
                  revision: updated.revision || 1,
                  songIndex: updated.songIndex,
                  sectionId: updated.sectionId,
                  sectionLine: updated.sectionLine,
                  timestamp: new Date().toISOString(),
                });
              }
              return reply({ session: buildDemoSnapshot(updated), override: newOverride });
            }

            return reply({ session: buildDemoSnapshot(existing) });
          }
        }
        if (method === 'GET') {
          if (resource === 'favorites' || resource === 'lyric-favorites') {
            await requireMember(client, authUser, id);
            return reply([]);
          }
        }
        throw new ApiError(404, 'not_found');
      }
    }

    const user = await requireUser(client, mockUser);
    if (root !== 'workspaces') throw new ApiError(404, 'not_found');

    const workspace = id ? uuid.parse(id) : null;
    if (workspace && resource === 'lyric-favorites') {
      const favorites = client.from('lyric_favorites');
      if (path.length === 3 && method === 'GET') {
        return reply(checked(await favorites.select('sheet_id').eq('workspace_id', workspace)
          .eq('user_id', user.id)).map((item) => item.sheet_id));
      }
      if (path.length === 4 && (method === 'POST' || method === 'DELETE')) {
        const sheetId = uuid.parse(subject);
        const result = method === 'POST'
          ? await favorites.upsert({ user_id: user.id, workspace_id: workspace, sheet_id: sheetId },
            { onConflict: 'user_id,workspace_id,sheet_id', ignoreDuplicates: true })
          : await favorites.delete().eq('user_id', user.id).eq('workspace_id', workspace).eq('sheet_id', sheetId);
        return reply(checked({ data: {}, error: result.error }));
      }
    }
    if (workspace && resource === 'lyric-rehearsal' && path.length === 3) {
      if (method === 'GET') {
        await requireArea(client, user, workspace, 'lyrics', 'read');
        return reply(checked(await client.rpc('lyric_rehearsal', { workspace, action: 'read', input: {} })));
      }
      if (method === 'POST') {
        await requireArea(client, user, workspace, 'lyrics', 'write');
        const revision = z.number().int().positive().max(2147483647);
        const input = z.discriminatedUnion('action', [
          z.strictObject({ action: z.literal('start'), setlistId: uuid }),
          z.strictObject({ action: z.literal('move'), sessionId: uuid, revision, sheetId: uuid }),
          z.strictObject({ action: z.literal('end'), sessionId: uuid, revision }),
        ]).parse(await body(request));
        return reply(checked(await client.rpc('lyric_rehearsal', { workspace, action: input.action, input })));
      }
    }
    if (workspace && resource === 'lyric-setlists' && (path.length === 3 || path.length === 4)) {
      if (mockUser && !subject && method === 'GET') {
        return reply([]);
      }
      const memberRes = await client.from('workspace_members').select('role,musical_role,lyrics_access,lyrics_admin')
        .eq('workspace_id', workspace).eq('user_id', user.id).maybeSingle();
      const member = memberRes.data;
      const hasLyrics = hasLyricsAccessRule(member);
      if (!hasLyrics) throw new ApiError(403, 'lyrics_access_required');

      if (subject && method === 'DELETE') {
        const revision = z.coerce.number().int().min(1).max(2147483647).parse(new URL(request.url).searchParams.get('revision'));
        return reply(checked(await client.rpc('delete_lyric_setlist', {
          workspace, target: uuid.parse(subject), expected_revision: revision,
        })));
      }
      if (!subject && method === 'GET') {
        const rows = checked(await client.from('lyric_setlists')
          .select('id,name,revision,lyric_setlist_items(sheet_id,position)').eq('workspace_id', workspace).order('name'));
        return reply(rows.map(({ lyric_setlist_items, ...row }) => ({
          ...row, songs: lyric_setlist_items.sort((a, b) => a.position - b.position).map((item) => item.sheet_id),
        })));
      }
      if ((!subject && method === 'POST') || (subject && method === 'PATCH')) {
        const schema = z.strictObject({ name: z.string().trim().min(1).max(120), songs: z.array(uuid).max(200) });
        const raw = await body(request);
        const input = subject ? schema.extend({ revision: z.number().int().min(1).max(2147483647) }).parse(raw)
          : { ...schema.parse(raw), revision: null };
        if (input.songs.length === 0) {
          if (!canManageAreaRule(member, 'lyrics')) throw new ApiError(403, 'forbidden');
          const admin = adminClient();
          if (!admin) throw new ApiError(503, 'service_unavailable');
          if (!subject) {
            const inserted = checked(
              await admin.from('lyric_setlists').insert({ workspace_id: workspace, name: input.name }).select().single()
            ) as Record<string, any>;
            return reply({ ...inserted, songs: [] }, 201);
          } else {
            const targetId = uuid.parse(subject);
            const updated = checked(
              await admin
                .from('lyric_setlists')
                .update({ name: input.name, revision: (input.revision as number) + 1 })
                .eq('id', targetId)
                .eq('workspace_id', workspace)
                .eq('revision', input.revision as number)
                .select()
                .maybeSingle()
            ) as Record<string, any> | null;
            if (!updated) throw new ApiError(409, 'conflict');
            await admin.from('lyric_setlist_items').delete().eq('setlist_id', targetId);
            return reply({ ...updated, songs: [] }, 200);
          }
        }
        return reply(checked(await client.rpc('save_lyric_setlist', {
          workspace, title: input.name, songs: input.songs, expected_revision: input.revision,
          target: subject ? uuid.parse(subject) : null,
        })), subject ? 200 : 201);
      }
    }
    if (workspace && resource === 'member-directory' && path.length === 3 && method === 'GET') {
      const result = await client.rpc('band_member_directory', { workspace });
      if (result.error?.code === 'PGRST202') throw new ApiError(503, 'member_names_unavailable');
      if (result.error?.code === 'PT403') {
        const callerMember = checked(
          await client.from('workspace_members').select('role').eq('workspace_id', workspace).eq('user_id', user.id).maybeSingle()
        );
        if (!callerMember) throw new ApiError(403, 'forbidden');
        const admin = adminClient();
        if (!admin) throw new ApiError(403, 'forbidden');
        const [membersRes, wsRes] = await Promise.all([
          admin.from('workspace_members')
            .select('user_id,role,musical_role,instrument,chords_access,lyrics_access,chords_admin,lyrics_admin')
            .eq('workspace_id', workspace),
          admin.from('workspaces').select('owner_id').eq('id', workspace).maybeSingle(),
        ]);
        const memberRows = checked(membersRes);
        const ownerId = wsRes.data?.owner_id;
        const userIds = memberRows.map((m) => m.user_id);
        const nameById = new Map<string, string>();
        await Promise.all(
          userIds.map(async (uid) => {
            try {
              const { data } = await admin.auth.admin.getUserById(uid);
              const u = data?.user;
              const metaName =
                typeof u?.user_metadata?.full_name === 'string'
                  ? u.user_metadata.full_name.trim().slice(0, 80)
                  : typeof u?.user_metadata?.name === 'string'
                    ? u.user_metadata.name.trim().slice(0, 80)
                    : '';
              const emailPrefix =
                typeof u?.email === 'string'
                  ? (u.email.split('@')[0] || '').trim().slice(0, 80)
                  : '';
              if (metaName || emailPrefix) {
                nameById.set(uid, metaName || emailPrefix);
              }
            } catch {
              // Ignore individual auth lookup errors and fall back below
            }
          })
        );
        return reply(
          memberRows.map((m) => ({
            user_id: m.user_id,
            role: m.user_id === ownerId ? 'owner' : m.role,
            musical_role: m.musical_role,
            instrument: m.instrument,
            display_name: nameById.get(m.user_id) || (m.user_id === user.id ? (user.email?.split('@')[0] || 'You') : 'Band member'),
            email: m.user_id === user.id ? (user.email ?? undefined) : undefined,
            chords_access: m.chords_access,
            lyrics_access: m.lyrics_access,
            chords_admin: m.chords_admin,
            lyrics_admin: m.lyrics_admin,
          }))
        );
      }
      return reply(checked(result));
    }
    if (workspace && resource === 'lyrics' && path.length <= 4) {
      checked(await client.from('workspaces').select('id').eq('id', workspace).maybeSingle());
      const memberRes = await client.from('workspace_members').select('role,musical_role,lyrics_access,lyrics_admin')
        .eq('workspace_id', workspace).eq('user_id', user.id).maybeSingle();
      const member = memberRes.data;
      const hasLyrics = hasLyricsAccessRule(member);
      if (!hasLyrics) throw new ApiError(403, 'lyrics_access_required');

      if (!subject && method === 'GET') {
        const [access, folders, sheets] = await Promise.all([
          client.rpc('lyrics_command', { workspace, action: 'read', input: {} }),
          client.from('lyric_folders').select('id,name,parent_id').eq('workspace_id', workspace).order('name'),
          client.from('lyric_sheets').select('id,title,folder_id,revision,chart_id').eq('workspace_id', workspace).is('trashed_at', null).order('title'),
        ]);
        const permissions = access.data || { editable: true, canPurge: true };
        return reply({
          editable: permissions.editable ?? true,
          canPurge: permissions.canPurge ?? true,
          singer: member?.musical_role === 'singer',
          folders: checked(folders),
          sheets: checked(sheets),
        });
      }
      if (subject === 'trash' && method === 'GET') {
        return reply(checked(await client.rpc('lyrics_command', { workspace, action: 'trash-list', input: {} })));
      }
      if (subject && method === 'GET') {
        return reply(checked(await client.from('lyric_sheets').select().eq('workspace_id', workspace)
          .eq('id', uuid.parse(subject)).maybeSingle()));
      }
      if (!subject && method === 'POST') {
        const idField = uuid.nullable();
        const title = z.string().trim().min(1).max(200);
        const lyrics = z.string().max(60000);
        const revision = z.number().int().min(1).max(2147483647);
        const input = z.discriminatedUnion('action', [
          z.strictObject({ action: z.literal('create-folder'), folderId: idField, name: title.max(120) }),
          z.strictObject({ action: z.literal('create-sheet'), folderId: idField, title, lyrics, chartId: idField.optional() }),
          z.strictObject({ action: z.literal('update-sheet'), id: uuid, title, lyrics, revision, chartId: idField.optional() }),
          z.strictObject({ action: z.enum(['delete-sheet', 'trash-sheet', 'restore-sheet', 'purge-sheet']), id: uuid, revision }),
          z.strictObject({ action: z.literal('delete-folder'), id: uuid }),
        ]).parse(await body(request));
        if ((input.action === 'create-sheet' || input.action === 'update-sheet') && input.chartId !== undefined) {
          if (member?.role !== 'owner' && member?.role !== 'admin') {
            throw new ApiError(403, 'admin_required');
          }
        }
        const result = await client.rpc('lyrics_command', { workspace, action: input.action, input });
        if (result.error?.code === '23505' && ['create-sheet', 'update-sheet', 'restore-sheet'].includes(input.action)) {
          throw new ApiError(422, 'chart_already_linked');
        }
        return reply(checked(result));
      }
    }
    if (workspace && resource === 'favorites') {
      if (path.length === 3 && method === 'GET') {
        return reply(checked(await client.from('chart_favorites').select('chart_id').eq('workspace_id', workspace)
          .eq('user_id', user.id)).map((item) => item.chart_id));
      }
      if (path.length === 4 && (method === 'POST' || method === 'DELETE')) {
        const chartId = uuid.parse(subject);
        const favorites = client.from('chart_favorites');
        const result = method === 'POST'
          ? await favorites.upsert({ user_id: user.id, workspace_id: workspace, chart_id: chartId },
            { onConflict: 'user_id,workspace_id,chart_id', ignoreDuplicates: true })
          : await favorites.delete().eq('user_id', user.id).eq('workspace_id', workspace).eq('chart_id', chartId);
        if (result.error) checked({ data: {}, error: result.error });
        return reply({});
      }
    }
    if (workspace && resource === 'charts' && subject === 'search' && path.length === 4 && method === 'GET') {
      const query = z.string().trim().min(1).max(200).parse(new URL(request.url).searchParams.get('q'));
      const result = await client.rpc('search_workspace_charts', { workspace, query });
      if (!result.error && Array.isArray(result.data) && result.data.length > 0) {
        return reply(result.data);
      }
      checked(await client.from('workspaces').select('id').eq('id', workspace).maybeSingle());
      const [allChartsRes, allFoldersRes] = await Promise.all([
        client.from('charts').select('id,title,folder_id').eq('workspace_id', workspace).is('trashed_at', null).order('title').limit(250),
        client.from('folders').select('id,name').eq('workspace_id', workspace),
      ]);
      const allCharts = checked(allChartsRes);
      const allFolders = checked(allFoldersRes);
      const folderNameById = new Map(allFolders.map((f) => [f.id, f.name]));
      const norm = (s: string) =>
        s.toLowerCase().replace(/[^a-z0-9\u0D00-\u0D7F\s]/g, ' ').replace(/h/g, '').replace(/(.)\1+/g, '$1').replace(/\s+/g, ' ').trim();
      const qLower = query.toLowerCase();
      const qNorm = norm(query);
      const qTokens = qNorm.split(' ').filter(Boolean);
      const matched = allCharts.filter((c) => {
        const tLower = c.title.toLowerCase();
        const fLower = (c.folder_id ? folderNameById.get(c.folder_id) || '' : '').toLowerCase();
        if (tLower.includes(qLower) || fLower.includes(qLower)) return true;
        const tNorm = norm(c.title);
        if (qNorm && tNorm.includes(qNorm)) return true;
        return qTokens.length > 0 && qTokens.every((tok) => tNorm.includes(tok));
      }).slice(0, 50);
      return reply(matched.map(({ id, title, folder_id }) => ({
        id, title, folder_name: folder_id ? (folderNameById.get(folder_id) ?? 'Unfiled') : 'Unfiled',
      })));
    }
    if (workspace && resource === 'live' && subject === 'presence' && path.length === 4 && method === 'POST') {
      const input = z.strictObject({ session: uuid, connection: uuid, leaving: z.boolean() }).parse(await body(request));
      const result = await client.rpc('live_participant_counts', { workspace, ...input });
      if (result.error?.code === 'PGRST202' || result.error?.code === '42883') {
        return reply({ available: false });
      }
      // If the live session just ended, treat presence leave/stale ping as a benign no-op instead of 404.
      if (result.error?.code === 'PT404' || result.error?.message?.includes('PT404')) {
        return reply({ ok: true, ended: true });
      }
      // Update member recovery tracking on each heartbeat presence call
      if (!input.leaving && input.session) {
        try {
          upsertMemberRecovery({
            sessionId: input.session,
            workspaceId: workspace,
            userId: user.id,
            role: 'member',
            lastSeenAt: new Date().toISOString(),
          });
        } catch {}
      }
      return reply(checked(result));
    }

    // ── Live Sync: pause/resume ──────────────────────────────────────────────
    if (workspace && resource === 'live' && subject === 'pause' && path.length === 4 && method === 'POST') {
      const input = z.strictObject({ sessionId: uuid, action: z.enum(['pause', 'resume']) }).parse(await body(request));
      // Verify caller is host by reading the current session from Supabase
      const snap = await client.rpc('band_live', { workspace, action: 'read', input: {} });
      const session = (snap.data as any)?.session;
      if (!session) throw new ApiError(404, 'not_found');
      if (!session.host) throw new ApiError(403, 'forbidden');
      if (session.id !== input.sessionId) throw new ApiError(409, 'conflict');
      let meta = getLiveSession(input.sessionId);
      if (!meta) {
        meta = upsertLiveSession({
          sessionId: input.sessionId,
          workspaceId: workspace,
          hostUserId: user.id,
          paused: false,
          createdAt: new Date().toISOString(),
          lastActivityAt: new Date().toISOString(),
        });
      }
      const updated = input.action === 'pause'
        ? pauseLiveSession(input.sessionId)
        : resumeLiveSession(input.sessionId);
      return reply({ paused: updated?.paused ?? false });
    }

    // ── Live Sync: recovery check ────────────────────────────────────────────
    if (workspace && resource === 'live' && subject === 'recovery' && path.length === 4 && method === 'GET') {
      const recoverable = getRecoverableSessionForUser(workspace, user.id);
      if (!recoverable) return reply({ session: null });
      // Cross-check with Supabase to confirm the session is still live
      const snap = await client.rpc('band_live', { workspace, action: 'read', input: {} });
      const liveSession = (snap.data as any)?.session;
      if (!liveSession || liveSession.id !== recoverable.session.sessionId) {
        // Archive stale recovery data
        archiveLiveSession(recoverable.session.sessionId);
        return reply({ session: null });
      }
      const meta = getLiveSession(recoverable.session.sessionId);
      return reply({
        session: {
          id: recoverable.session.sessionId,
          paused: meta?.paused ?? false,
          isHost: liveSession.host ?? false,
          isBackupHost: liveSession.isBackupHost ?? false,
        },
      });
    }

    // ── Live Sync: member recovery upsert ────────────────────────────────────
    if (workspace && resource === 'live' && subject === 'recovery' && path.length === 4 && method === 'POST') {
      const input = z.strictObject({
        sessionId: uuid,
        role: z.enum(['host', 'backup', 'member']),
        lastSongId: uuid.nullable().optional(),
        lastSectionId: uuid.nullable().optional(),
        lastBar: z.number().int().min(1).max(9999).nullable().optional(),
        lastRevision: z.number().int().min(1).max(2147483647).nullable().optional(),
      }).parse(await body(request));
      upsertMemberRecovery({
        sessionId: input.sessionId,
        workspaceId: workspace,
        userId: user.id,
        role: input.role,
        lastSongId: input.lastSongId ?? null,
        lastSectionId: input.lastSectionId ?? null,
        lastBar: input.lastBar ?? null,
        lastRevision: input.lastRevision ?? null,
        lastSeenAt: new Date().toISOString(),
      });
      return reply({ ok: true });
    }

    // ── Live Sync: session registration (called on start to persist meta) ────
    if (workspace && resource === 'live' && subject === 'register' && path.length === 4 && method === 'POST') {
      const input = z.strictObject({ sessionId: uuid }).parse(await body(request));
      const snap = await client.rpc('band_live', { workspace, action: 'read', input: {} });
      const session = (snap.data as any)?.session;
      if (!session || session.id !== input.sessionId || !session.host) throw new ApiError(403, 'forbidden');
      let existing = getLiveSession(input.sessionId);
      if (!existing || !existing.joinCode) {
        let existingJoinCode: string | null = existing?.joinCode ?? null;
        let existingSongs: string[] = Array.isArray(session.queuedChartIds) ? session.queuedChartIds : (existing?.songs ?? []);
        const dbAdmin = adminClient();
        if (dbAdmin && !existingJoinCode) {
          const { data: dbRow } = await dbAdmin
            .from('live_sessions')
            .select('join_code, songs')
            .eq('id', input.sessionId)
            .is('deleted_at', null)
            .maybeSingle();
          if (dbRow?.join_code) existingJoinCode = dbRow.join_code;
          if (existingSongs.length === 0 && Array.isArray(dbRow?.songs)) {
            existingSongs = dbRow.songs;
          }
        }
        const joinCode = existingJoinCode || generateUniqueJoinCode();
        existing = upsertLiveSession({
          ...(existing ?? {}),
          sessionId: input.sessionId,
          workspaceId: workspace,
          hostUserId: user.id,
          paused: existing?.paused ?? false,
          createdAt: existing?.createdAt ?? new Date().toISOString(),
          lastActivityAt: new Date().toISOString(),
          joinCode,
          name: session.name,
          songs: existingSongs,
          songIndex: session.index || 1,
          revision: session.revision || 1,
        });
        // Also record host recovery
        upsertMemberRecovery({
          sessionId: input.sessionId,
          workspaceId: workspace,
          userId: user.id,
          role: 'host',
          lastSeenAt: new Date().toISOString(),
        });
        await flushLiveStoreWrites();
      }
      return reply({ ok: true, joinCode: existing.joinCode ?? null });
    }
    if (workspace && resource === 'live' && subject === 'members' && path.length === 4 && method === 'GET') {
      const result = await client.rpc('live_backup_candidates', { workspace });
      if (result.error?.code === 'PGRST202') throw new ApiError(503, 'backup_names_unavailable');
      return reply(checked(result));
    }
    if (workspace && resource === 'live' && (path.length === 3 || (path.length === 4 && subject === 'lyrics' && method === 'GET'))) {
      if (method === 'GET') {
        if (subject !== 'lyrics') {
          let result = await client.rpc('live_chart_snapshot', { workspace, action: 'read', input: {} });
          if (result.error?.code === 'PGRST202') {
            result = await client.rpc('live_handoff', { workspace, action: 'read', input: {} });
          }
          if (result.error?.code === 'PGRST202') {
            result = await client.rpc('band_live', { workspace, action: 'read', input: {} });
          }
          const payload = checked(result) as any;
          if (payload?.session?.chart?.id && !payload.session.chart.lyrics) {
            try {
              const { data: linkedSheet } = await client
                .from('lyric_sheets')
                .select('id,title,lyrics')
                .eq('workspace_id', workspace)
                .eq('chart_id', payload.session.chart.id)
                .is('trashed_at', null)
                .limit(1)
                .maybeSingle();
              if (linkedSheet?.lyrics) {
                payload.session.chart.lyrics = linkedSheet.lyrics;
              } else if (payload.session.chart.title) {
                const { data: titleSheet } = await client
                  .from('lyric_sheets')
                  .select('id,title,lyrics')
                  .eq('workspace_id', workspace)
                  .ilike('title', payload.session.chart.title.trim())
                  .is('trashed_at', null)
                  .limit(1)
                  .maybeSingle();
                if (titleSheet?.lyrics) {
                  payload.session.chart.lyrics = titleSheet.lyrics;
                }
              }
            } catch {}
          }
          if (payload?.session && (payload.session.host || payload.session.isBackupHost)) {
            let joinCode = getLiveSession(payload.session.id)?.joinCode ?? null;
            if (!joinCode) {
              const db = adminClient();
              if (db) {
                const { data: row } = await db
                  .from('live_sessions')
                  .select('join_code')
                  .eq('id', payload.session.id)
                  .maybeSingle();
                joinCode = row?.join_code ?? null;
              }
            }
            payload.session.joinCode = joinCode;
          }
          const previewParam = new URL(request.url).searchParams.get('previewIndex');
          const previewIdx = previewParam ? Number(previewParam) : NaN;
          if (payload?.session?.id && Number.isInteger(previewIdx) && previewIdx >= 1) {
            const db = adminClient();
            if (db) {
              const { data: liveRow } = await db
                .from('live_sessions')
                .select('songs')
                .eq('id', payload.session.id)
                .maybeSingle();
              const targetChartId = Array.isArray(liveRow?.songs) ? liveRow.songs[previewIdx - 1] : null;
              if (targetChartId) {
                const [{ data: chartRow }, { data: lyricRow }] = await Promise.all([
                  db.from('charts').select('id,title,revision,musical_key,bpm,content').eq('workspace_id', workspace).eq('id', targetChartId).is('trashed_at', null).maybeSingle(),
                  db.from('lyric_sheets').select('id,title,lyrics').eq('workspace_id', workspace).eq('chart_id', targetChartId).is('trashed_at', null).limit(1).maybeSingle(),
                ]);
                if (chartRow) {
                  payload.previewChart = {
                    id: chartRow.id,
                    title: chartRow.title,
                    key: chartRow.musical_key || chartRow.content?.key || undefined,
                    bpm: chartRow.bpm || chartRow.content?.bpm || undefined,
                    timeSignature: chartRow.content?.timeSignature || undefined,
                    lyrics: lyricRow?.lyrics || chartRow.content?.text || undefined,
                    content: chartRow.content || undefined,
                    revision: chartRow.revision || 1,
                  };
                }
              }
            }
          }
          return reply(payload);
        }
        const { session } = checked(await client.rpc('band_live', { workspace, action: 'lyrics-read', input: {} }));
        if (!session) return reply({ session: null });
        let lyrics: { id: string; title: string; lyrics: string } | null = null;
        if (session.chart?.id) {
          const multiRes = await client
            .from('lyric_sheets')
            .select('id,title,lyrics')
            .eq('workspace_id', workspace)
            .or(`chart_id.eq.${session.chart.id},chart_ids.cs.{${session.chart.id}}`)
            .is('trashed_at', null)
            .limit(1)
            .maybeSingle();
          if (multiRes.error && multiRes.error.message?.includes('chart_ids')) {
            lyrics = checked(
              await client
                .from('lyric_sheets')
                .select('id,title,lyrics')
                .eq('workspace_id', workspace)
                .eq('chart_id', session.chart.id)
                .is('trashed_at', null)
                .maybeSingle()
            );
          } else {
            lyrics = checked(multiRes);
          }
        }
        return reply({ session: {
          id: session.id, name: session.name, index: session.index, count: session.count,
          chartId: session.chart?.id, title: session.chart?.title, lyrics,
          section: lyrics ? liveLyricSection(session, lyrics.lyrics) : null,
          sectionCueRevision: session.sectionCueRevision,
          revision: session.revision, chartRevision: session.chart?.revision,
          sections: lyrics && session.sectionCueRevision !== undefined
            ? liveLyricSections(session.chart, lyrics.lyrics)
              .filter(({ cue }) => typeof cue === 'string' || !session.chart?.content?.sections?.length)
            : [],
        } });
      }
      if (method === 'POST') {
        const input = z.discriminatedUnion('action', [
          z.strictObject({
            action: z.literal('start'),
            setlistId: uuid.optional(),
            setlistName: z.string().trim().min(1).max(120).optional(),
            songs: z.array(uuid).max(200).optional(),
          }),
          z.strictObject({ action: z.literal('move'), sessionId: uuid, index: z.number().int().min(1).max(201),
            revision: z.number().int().min(1).max(2147483647) }),
          z.strictObject({ action: z.literal('end'), sessionId: uuid }),
          z.strictObject({ action: z.enum(['request-handoff', 'approve-handoff', 'decline-handoff']), sessionId: uuid,
            revision: z.number().int().min(1).max(2147483647) }),
          z.strictObject({ action: z.literal('section'), sessionId: uuid,
            revision: z.number().int().min(1).max(2147483647),
            chartRevision: z.number().int().positive(), line: z.number().int().min(1).max(524288).optional(),
            sectionId: uuid.optional() }),
          z.strictObject({ action: z.literal('heartbeat'), sessionId: uuid }),
          workspaceInputs['update-chart'].extend({
            action: z.literal('publish-chart'), sessionId: uuid, chartId: uuid,
            sessionRevision: z.number().int().positive().optional(), chartRevision: z.number().int().positive().optional(),
            key: z.string().trim().max(16).optional(),
            bpm: z.string().trim().max(16).optional(),
            timeSignature: z.string().trim().max(16).optional(),
          }).omit({ folderId: true, revision: true }),
          z.strictObject({
            action: z.literal('publish-lyrics'), sessionId: uuid, chartId: uuid,
            sessionRevision: z.number().int().positive().optional(),
            chartRevision: z.number().int().positive().optional(),
            lyricsRevision: z.number().int().positive().optional(),
            title: z.string().trim().min(1).max(200).optional(),
            lyrics: z.string().max(60000),
          }),
          z.strictObject({ action: z.literal('assign-backup'), sessionId: uuid, userId: uuid.nullable(),
            revision: z.number().int().min(1).max(2147483647) }),
          z.strictObject({ action: z.literal('take-over'), sessionId: uuid,
            revision: z.number().int().min(1).max(2147483647) }),
          z.strictObject({ action: z.literal('append'), sessionId: uuid, setlistId: uuid,
            revision: z.number().int().min(1).max(2147483647) }),
          z.strictObject({ action: z.literal('append-chart'), sessionId: uuid, chartId: uuid,
            revision: z.number().int().min(1).max(2147483647) }),
          z.strictObject({ action: z.literal('reorder'), sessionId: uuid,
            revision: z.number().int().min(1).max(2147483647),
            source: z.number().int().min(1).max(200), destination: z.number().int().min(1).max(200) }),
          z.strictObject({ action: z.literal('remove-chart'), sessionId: uuid,
            revision: z.number().int().min(1).max(2147483647), source: z.number().int().min(1).max(200) }),
        ]).parse(await body(request));
        if (input.action === 'publish-chart') {
          let publishInput = { ...input } as any;
          if (!publishInput.sessionRevision) {
            const sessRes = await client.from('live_sessions').select('revision').eq('workspace_id', workspace).eq('id', input.sessionId).maybeSingle();
            if (sessRes.data?.revision) {
              publishInput.sessionRevision = sessRes.data.revision;
            }
          }
          if (!publishInput.chartRevision) {
            const chartRes = await client.from('charts').select('revision').eq('workspace_id', workspace).eq('id', input.chartId).maybeSingle();
            if (chartRes.data?.revision) {
              publishInput.chartRevision = chartRes.data.revision;
            }
          }
          let result = await client.rpc('live_chart_snapshot', { workspace, action: input.action, input: publishInput });
          if (result.error?.code === 'PT409' || result.error?.message?.includes('PT409')) {
            const [sessRes, chartRes] = await Promise.all([
              client.from('live_sessions').select('revision').eq('workspace_id', workspace).eq('id', input.sessionId).maybeSingle(),
              client.from('charts').select('revision').eq('workspace_id', workspace).eq('id', input.chartId).maybeSingle(),
            ]);
            if (sessRes.data?.revision) {
              publishInput.sessionRevision = sessRes.data.revision;
            }
            if (chartRes.data?.revision) {
              publishInput.chartRevision = chartRes.data.revision;
            }
            result = await client.rpc('live_chart_snapshot', { workspace, action: input.action, input: publishInput });
          }
          if (result.error?.code === 'PGRST202') throw new ApiError(503, 'live_draft_unavailable');
          const payload = checked(result) as any;

          const existingMemory = getLiveSession(input.sessionId) || getLiveSessionForWorkspace(workspace);
          if (existingMemory) {
            updateLiveSessionState(existingMemory.sessionId, (s) => ({
              ...s,
              overrides: {
                ...(s.overrides || {}),
                [input.chartId]: {
                  chartId: input.chartId,
                  title: input.title,
                  content: input.content,
                  key: input.key,
                  bpm: input.bpm,
                  timeSignature: input.timeSignature,
                  revision: (s.overrides?.[input.chartId]?.revision || 1) + 1,
                  updatedAt: new Date().toISOString(),
                  publishedBy: user.id,
                },
              },
              revision: (s.revision || 1) + 1,
            }));
            publishLiveEvent({
              type: 'session',
              workspaceId: workspace,
              sessionId: existingMemory.sessionId,
              revision: (existingMemory.revision || 1) + 1,
              songIndex: existingMemory.songIndex,
              sectionId: existingMemory.sectionId,
              sectionLine: existingMemory.sectionLine,
              timestamp: new Date().toISOString(),
            });
          }

          return reply(payload);
        }
        if (input.action === 'publish-lyrics') {
          const sessRes = await client.from('live_sessions').select('id,songs,revision').eq('workspace_id', workspace).eq('id', input.sessionId).maybeSingle();
          if (!sessRes.data || !sessRes.data.songs?.includes(input.chartId)) {
            throw new ApiError(404, 'song_not_in_session');
          }

          const existingMemory = getLiveSession(input.sessionId) || getLiveSessionForWorkspace(workspace);
          let newOverride: any = null;
          if (existingMemory) {
            newOverride = {
              chartId: input.chartId,
              title: input.title,
              lyrics: input.lyrics,
              revision: (existingMemory.overrides?.[input.chartId]?.revision || 1) + 1,
              updatedAt: new Date().toISOString(),
              publishedBy: user.id,
            };
            updateLiveSessionState(existingMemory.sessionId, (s) => ({
              ...s,
              overrides: {
                ...(s.overrides || {}),
                [input.chartId]: {
                  ...(s.overrides?.[input.chartId] || {}),
                  ...newOverride,
                },
              },
              revision: (s.revision || 1) + 1,
            }));
            publishLiveEvent({
              type: 'session',
              workspaceId: workspace,
              sessionId: existingMemory.sessionId,
              revision: (existingMemory.revision || 1) + 1,
              songIndex: existingMemory.songIndex,
              sectionId: existingMemory.sectionId,
              sectionLine: existingMemory.sectionLine,
              timestamp: new Date().toISOString(),
            });
          }

          return reply({ ok: true, override: newOverride });
        }
        if (input.action === 'request-handoff' || input.action === 'approve-handoff' || input.action === 'decline-handoff') {
          return reply(checked(await client.rpc('live_handoff', { workspace, action: input.action, input })));
        }
        if (input.action === 'heartbeat') {
          const liveChart = await client.rpc('live_chart_snapshot', { workspace, action: input.action, input });
          if (liveChart.error?.code !== 'PGRST202') return reply(checked(liveChart));
          const result = await client.rpc('live_handoff', { workspace, action: input.action, input });
          if (result.error?.code !== 'PGRST202') return reply(checked(result));
        }
        if (input.action === 'remove-chart') return reply(checked(await client.rpc('remove_live_chart', {
          workspace, session_id: input.sessionId, expected_revision: input.revision, source: input.source,
        })));
        if (input.action === 'reorder') {
          const result = await client.rpc('reorder_live_queue', {
            workspace, session_id: input.sessionId, expected_revision: input.revision,
            source: input.source, destination: input.destination,
          });
          if (result.error?.code === 'PGRST202') throw new ApiError(503, 'live_reorder_unavailable');
          return reply(checked(result));
        }
        if (input.action === 'append-chart') return reply(checked(await client.rpc('append_live_chart', {
          workspace, session_id: input.sessionId, chart_id: input.chartId, expected_revision: input.revision,
        })));
        if (input.action === 'append') return reply(checked(await client.rpc('append_live_setlist', {
          workspace, session_id: input.sessionId, setlist_id: input.setlistId, expected_revision: input.revision,
        })));
        if (input.action === 'section' && Boolean(input.line) === Boolean(input.sectionId)) throw new ApiError(400, 'invalid_input');
        let liveInput = input;
        if (input.action === 'start') {
          let startSetlistId = input.setlistId;
          if (!startSetlistId && input.songs && input.songs.length > 0) {
            const title = input.setlistName?.trim() || `Live Set (${input.songs.length} Songs)`;
            const saved = checked(await client.rpc('save_setlist', {
              workspace,
              title,
              songs: input.songs,
              target: null,
              expected_revision: null,
            })) as any;
            startSetlistId = saved?.id;
          }
          if (!startSetlistId) throw new ApiError(400, 'setlist_required');
          liveInput = { action: 'start', setlistId: startSetlistId } as any;
        }
        let reusedExistingOnStart = false;
        let rpcRes = await client.rpc('band_live', { workspace, action: liveInput.action, input: liveInput });
        if (rpcRes.error?.code === 'PT409' || rpcRes.error?.message?.includes('PT409')) {
          if (liveInput.action === 'start') {
            const readRes = await client.rpc('band_live', { workspace, action: 'read', input: {} });
            const freshSession = (readRes.data as any)?.session;
            if (freshSession?.id && freshSession.host) {
              if (!liveInput.setlistId || freshSession.setlistId === liveInput.setlistId) {
                reusedExistingOnStart = true;
                rpcRes = { data: readRes.data, error: null } as any;
              } else {
                // Host explicitly started a new setlist while an older session was still open
                await client.rpc('band_live', { workspace, action: 'end', input: { action: 'end', sessionId: freshSession.id } });
                rpcRes = await client.rpc('band_live', { workspace, action: 'start', input: liveInput });
              }
            }
          } else if (liveInput.action === 'move' || liveInput.action === 'section') {
            const readRes = await client.rpc('band_live', { workspace, action: 'read', input: {} });
            const freshSession = (readRes.data as any)?.session;
            if (freshSession?.id && (freshSession.id === (liveInput as any).sessionId || freshSession.host)) {
              const retriedInput: Record<string, unknown> = {
                ...liveInput,
                sessionId: freshSession.id,
                revision: freshSession.revision,
              };
              if (liveInput.action === 'section' && freshSession.chart?.revision) {
                retriedInput.chartRevision = freshSession.chart.revision;
              }
              rpcRes = await client.rpc('band_live', { workspace, action: liveInput.action, input: retriedInput });
            }
          }
        }
        // Allow band owners/admins (Chords Admin / Lyrics Admin) to cue sections even if they are not session.host
        if (
          (rpcRes.error?.code === 'PT403' || rpcRes.error?.message?.includes('PT403')) &&
          liveInput.action === 'section'
        ) {
          const { data: memberRow } = await client
            .from('workspace_members')
            .select('role, chords_admin, lyrics_admin')
            .eq('workspace_id', workspace)
            .eq('user_id', user.id)
            .maybeSingle();
          const canAdminCue = Boolean(
            memberRow &&
              (memberRow.role === 'owner' ||
                memberRow.role === 'admin' ||
                memberRow.chords_admin ||
                memberRow.lyrics_admin)
          );
          const dbAdmin = canAdminCue ? adminClient() : null;
          if (dbAdmin) {
            const { data: currentLive } = await dbAdmin
              .from('live_sessions')
              .select('id, songs, song_index, revision')
              .eq('workspace_id', workspace)
              .is('deleted_at', null)
              .maybeSingle();
            const activeChartId = Array.isArray(currentLive?.songs)
              ? currentLive.songs[Math.max(0, (currentLive.song_index || 1) - 1)]
              : null;
            if (currentLive?.id && activeChartId) {
              const { data: chartRow } = await dbAdmin
                .from('charts')
                .select('id, revision')
                .eq('workspace_id', workspace)
                .eq('id', activeChartId)
                .maybeSingle();
              if (chartRow) {
                const nextRev = (currentLive.revision || 1) + 1;
                await dbAdmin
                  .from('live_sessions')
                  .update({
                    section_id: (liveInput as any).sectionId ?? null,
                    section_chart_id: chartRow.id,
                    section_line: (liveInput as any).line ?? null,
                    section_chart_revision: chartRow.revision,
                    section_cue_revision: nextRev,
                    revision: nextRev,
                  })
                  .eq('id', currentLive.id);
                rpcRes = await client.rpc('band_live', { workspace, action: 'read', input: {} });
              }
            }
          }
        }
        const bandLiveResult = checked(rpcRes) as any;
        if ((input.action === 'move' || input.action === 'section') && bandLiveResult?.session?.id) {
          const s = bandLiveResult.session;
          updateLiveSessionState(s.id, (prev) => ({
            ...prev,
            songIndex: s.index ?? prev.songIndex,
            revision: s.revision ?? prev.revision,
            sectionId: s.sectionId ?? null,
            sectionLine: s.sectionLine ?? null,
            sectionCueRevision: s.sectionCueRevision ?? null,
            lastActivityAt: new Date().toISOString(),
          }));
          publishLiveEvent({
            type: 'session',
            workspaceId: workspace,
            sessionId: s.id,
            revision: s.revision || 1,
            songIndex: s.index,
            sectionId: s.sectionId ?? null,
            sectionLine: s.sectionLine ?? null,
            timestamp: new Date().toISOString(),
          });
        }
        if (input.action === 'start' && bandLiveResult?.session?.id) {
          let existingJoinCode: string | null = getLiveSession(bandLiveResult.session.id)?.joinCode ?? null;
          if (!existingJoinCode) {
            const dbAdmin = adminClient();
            if (dbAdmin) {
              const { data: row } = await dbAdmin
                .from('live_sessions')
                .select('join_code')
                .eq('id', bandLiveResult.session.id)
                .is('deleted_at', null)
                .maybeSingle();
              existingJoinCode = row?.join_code ?? null;
            }
          }
          const joinCode = existingJoinCode || generateUniqueJoinCode();
          const now = new Date().toISOString();
          upsertLiveSession({
            sessionId: bandLiveResult.session.id,
            workspaceId: workspace,
            hostUserId: user.id,
            paused: false,
            createdAt: now,
            lastActivityAt: now,
            joinCode,
            name: bandLiveResult.session.name,
            songs: Array.isArray(bandLiveResult.session.queuedChartIds) ? bandLiveResult.session.queuedChartIds : [],
            songIndex: bandLiveResult.session.index || 1,
            revision: bandLiveResult.session.revision || 1,
          });
          await flushLiveStoreWrites();
          bandLiveResult.session.joinCode = joinCode;
        }
        // Archive live-store meta when session is ended
        if (input.action === 'end') {
          try {
            archiveLiveSession(input.sessionId);
            await flushLiveStoreWrites();
          } catch {}
        }
        return reply(bandLiveResult);
      }
    }
    if (workspace && resource === 'chart-trash' && (method === 'GET' || method === 'POST')
      && (path.length === 3 || path.length === 4)) {
      await requireArea(client, user, workspace, 'chords', method === 'GET' ? 'read' : 'write');
      const target = subject ? uuid.parse(subject) : undefined;
      if (!target && method !== 'GET') throw new ApiError(404, 'not_found');
      const action = method === 'GET' ? (target ? 'usage' : 'list')
        : z.strictObject({ action: z.enum(['trash', 'restore']) }).parse(await body(request)).action;
      const result = await client.rpc('chart_trash', { workspace, action, target });
      if (result.error?.code === 'PGRST202') throw new ApiError(503, 'chart_trash_unavailable');
      return reply(checked(result));
    }
    if (workspace && method === 'DELETE' && path.length === 4 && (resource === 'charts' || resource === 'setlists')) {
      const target = uuid.parse(subject);
      const result = resource === 'charts'
        ? await client.rpc('chart_trash', { workspace, action: 'purge', target })
        : await client.rpc('delete_library_item', { workspace, resource, target });
      if (result.error?.code === 'PGRST202') throw new ApiError(503, 'library_deletion_unavailable');
      return reply(checked(result));
    }
    if (workspace && resource === 'setlists' && operation === 'lyrics' && path.length === 5 && method === 'GET') {
      const list = checked(await client.from('setlists').select('setlist_items(chart_id)')
        .eq('workspace_id', workspace).eq('id', uuid.parse(subject)).maybeSingle());
      if (!list) throw new ApiError(404, 'not_found');
      const chartIds = list.setlist_items.map((item) => item.chart_id);
      return reply(chartIds.length ? checked(await client.from('lyric_sheets').select('chart_id,title')
        .eq('workspace_id', workspace).in('chart_id', chartIds)) : []);
    }
    if (workspace && resource === 'setlists' && (path.length === 3 || path.length === 4)) {
      if (mockUser && !subject && method === 'GET') {
        return reply([]);
      }
      const memberRes = await client.from('workspace_members').select('role,musical_role,chords_access,chords_admin')
        .eq('workspace_id', workspace).eq('user_id', user.id).maybeSingle();
      const member = memberRes.data;
      const hasChords = hasChordsAccessRule(member);
      if (!hasChords) throw new ApiError(403, 'chords_access_required');

      const target = subject ? uuid.parse(subject) : null;
      if (!target && method === 'GET') {
        const wsCheck = await client.from('workspaces').select('id').eq('id', workspace).maybeSingle();
        if (!wsCheck.data) {
          if (getServerWorkspace(workspace)) return reply([]);
          checked(wsCheck);
        }
        const rows = checked(await client.from('setlists')
          .select('id,name,revision,setlist_items(chart_id,position)').eq('workspace_id', workspace).order('name'));
        return reply(rows.map(({ setlist_items, ...row }) => ({
          ...row, songs: setlist_items.sort((a, b) => a.position - b.position).map((item) => item.chart_id),
        })));
      }
      if ((!target && method === 'POST') || (target && method === 'PATCH')) {
        const schema = z.strictObject({ name: z.string().trim().min(1).max(120), songs: z.array(uuid).max(200) });
        const raw = await body(request);
        const input = target ? schema.extend({ revision: z.number().int().min(1).max(2147483647) }).parse(raw)
          : { ...schema.parse(raw), revision: null };
        return reply(checked(await client.rpc('save_setlist', {
          workspace, title: input.name, songs: input.songs, target, expected_revision: input.revision,
        })), target ? 200 : 201);
      }
    }
    async function command(action: string, input: object = {}, status = 200) {
      return reply(checked(await client.rpc('workspace_command', { action, workspace, input })), status);
    }

    if (!workspace) {
      if (method === 'GET') {
        if (mockUser) {
          const allServer = loadWorkspacesFile();
          const memberships = getApprovedWorkspacesForUser(user.id, user.email);
          const roleMap = new Map(memberships.map((m) => [m.workspaceId, m]));
          const bandWorkspaces = allServer
            .filter((w) => {
              if (isTestWorkspace(w.name, w.id)) return false;
              return w.owner_id === user.id || roleMap.has(w.id);
            })
            .map((w) => {
              const m = roleMap.get(w.id);
              const isOwner = w.owner_id === user.id || m?.role === 'owner';
              const isSinger = m?.musicalRole === 'singer';
              return {
                id: w.id,
                name: w.name,
                kind: w.kind,
                owner_id: w.owner_id,
                member_role: isOwner ? 'owner' : (m?.role ?? 'viewer'),
                musical_role: m?.musicalRole ?? w.musical_role ?? 'instrument',
                instrument: m?.instrument ?? null,
                chords_access: isOwner ? true : (m?.chordsAccess ?? !isSinger),
                lyrics_access: isOwner ? true : (m?.lyricsAccess ?? true),
                chords_admin: isOwner ? true : Boolean(m?.chordsAdmin),
                lyrics_admin: isOwner ? true : Boolean(m?.lyricsAdmin),
                organization: w.organization,
                description: w.description,
              };
            });
          const personalWs = await ensurePersonalWorkspaceForUser(user, client);
          return reply([
            {
              id: personalWs.id,
              name: personalWs.name || 'Personal Workspace',
              kind: 'personal',
              owner_id: user.id,
              member_role: 'owner',
              musical_role: 'instrument',
              chords_access: true,
              lyrics_access: true,
              chords_admin: true,
              lyrics_admin: true,
            },
            ...bandWorkspaces,
          ]);
        }
        const admin = adminClient();
        const [workspaces, memberships, ownedRes] = await Promise.all([
          client.from('workspaces').select().order('created_at'),
          client.from('workspace_members').select('workspace_id,role,musical_role,instrument,chords_access,lyrics_access,chords_admin,lyrics_admin').eq('user_id', user.id),
          admin
            ? admin.from('workspaces').select().eq('owner_id', user.id).order('created_at')
            : Promise.resolve({ data: null, error: null }),
        ]);
        const allWorkspaces = [...checked(workspaces)];
        const roles = new Map(checked(memberships).map((member) => [member.workspace_id, member]));

        // Recover any workspaces owned by this user that RLS hid due to a missing workspace_members row
        if (admin && ownedRes?.data) {
          try {
            const existingWsIds = new Set(allWorkspaces.map((w) => w.id));
            for (const ow of ownedRes.data ?? []) {
              if (!existingWsIds.has(ow.id)) {
                allWorkspaces.push(ow);
                existingWsIds.add(ow.id);
              }
              if (ow.kind === 'band' && !roles.has(ow.id) && !isTestWorkspace(ow.name, ow.id)) {
                try {
                  await admin.from('workspace_members').upsert(
                    {
                      workspace_id: ow.id,
                      user_id: user.id,
                      role: 'owner',
                      musical_role: 'instrument',
                      chords_access: true,
                      lyrics_access: true,
                      chords_admin: true,
                      lyrics_admin: true,
                    },
                    { onConflict: 'workspace_id,user_id' }
                  );
                } catch {}
                roles.set(ow.id, {
                  workspace_id: ow.id,
                  role: 'owner',
                  musical_role: 'instrument',
                  instrument: null,
                  chords_access: true,
                  lyrics_access: true,
                  chords_admin: true,
                  lyrics_admin: true,
                });
              }
            }
          } catch {}
        }

        // Cleanup any test band workspaces owned by this user
        for (const w of allWorkspaces) {
          if (isTestWorkspace(w.name, w.id) && w.owner_id === user.id) {
            try {
              await client.from('workspaces').delete().eq('id', w.id);
            } catch {}
          }
        }

        const validWorkspaces = allWorkspaces.filter((w) => {
          if (isTestWorkspace(w.name, w.id)) return false;
          if (w.kind === 'personal') return w.owner_id === user.id;
          return w.owner_id === user.id || roles.has(w.id);
        });

        if (!validWorkspaces.some((w) => w.kind === 'personal' && w.owner_id === user.id)) {
          const personalWs = await ensurePersonalWorkspaceForUser(user, client);
          validWorkspaces.unshift({
            id: personalWs.id,
            name: personalWs.name,
            kind: 'personal',
            owner_id: personalWs.owner_id,
            created_at: personalWs.createdAt,
          } as any);
        }

        const formatted = validWorkspaces.map((workspace) => {
          const m = roles.get(workspace.id);
          const isOwner = workspace.owner_id === user.id || m?.role === 'owner' || workspace.kind === 'personal';
          const role = { ...m, role: isOwner ? 'owner' as const : m?.role };
          const chordsAccess = hasChordsAccessRule(role);
          const lyricsAccess = hasLyricsAccessRule(role);
          return {
            ...workspace,
            member_role: role.role,
            musical_role: m?.musical_role,
            instrument: m?.instrument ?? null,
            chords_access: chordsAccess,
            lyrics_access: lyricsAccess,
            chords_admin: isOwner || (chordsAccess && Boolean(m?.chords_admin)),
            lyrics_admin: isOwner || (lyricsAccess && Boolean(m?.lyrics_admin)),
          };
        });

        // Include any server-store band workspaces where this user is approved or a member
        const serverApproved = getApprovedWorkspacesForUser(user.id, user.email);
        const existingIds = new Set(formatted.map((w) => w.id));
        for (const m of serverApproved) {
          if (!existingIds.has(m.workspaceId) && !isTestWorkspace('', m.workspaceId)) {
            const serverWs = getServerWorkspace(m.workspaceId);
            const isOwner = m.role === 'owner' || serverWs?.owner_id === user.id || (Boolean(user.email) && serverWs?.owner_id === user.email);
            const role = {
              role: isOwner ? 'owner' as const : m.role,
              musical_role: m.musicalRole,
              chords_access: m.chordsAccess,
              lyrics_access: m.lyricsAccess,
              chords_admin: m.chordsAdmin,
              lyrics_admin: m.lyricsAdmin,
            };
            const chordsAccess = hasChordsAccessRule(role);
            const lyricsAccess = hasLyricsAccessRule(role);
            formatted.push({
              id: m.workspaceId,
              name: serverWs?.name || 'Band Workspace',
              kind: 'band',
              owner_id: serverWs?.owner_id || (isOwner ? user.id : 'usr-creator'),
              member_role: isOwner ? 'owner' : m.role,
              musical_role: m.musicalRole,
              instrument: m.instrument ?? null,
              organization: serverWs?.organization,
              description: serverWs?.description,
              chords_access: chordsAccess,
              lyrics_access: lyricsAccess,
              chords_admin: isOwner || (chordsAccess && Boolean(m.chordsAdmin)),
              lyrics_admin: isOwner || (lyricsAccess && Boolean(m.lyricsAdmin)),
            } as any);
            existingIds.add(m.workspaceId);
          }
        }

        const allStored = loadWorkspacesFile();
        for (const sw of allStored) {
          if (sw.id === 'ws-infant-jesus') continue;
          if (!existingIds.has(sw.id) && !isTestWorkspace(sw.name, sw.id)) {
            const isOwner = sw.owner_id === user.id || sw.owner_id === user.email;
            if (isOwner) {
              const mem = listServerWorkspaceMembers(sw.id).find((m) => m.userId === user.id || (Boolean(user.email) && m.email === user.email));
              const musicalRole = mem?.musicalRole || sw.musical_role || 'instrument';
              const isSinger = musicalRole === 'singer';
              const chordsAccess = isSinger ? Boolean(mem?.chordsAccess || mem?.chordsAdmin) : (mem?.chordsAccess !== false);
              const lyricsAccess = isSinger ? (mem?.lyricsAccess !== false) : Boolean(mem?.lyricsAccess || mem?.lyricsAdmin);
              formatted.push({
                id: sw.id,
                name: sw.name,
                kind: sw.kind || 'band',
                owner_id: sw.owner_id || user.id,
                member_role: mem?.role || sw.member_role || 'owner',
                musical_role: musicalRole,
                organization: sw.organization,
                description: sw.description,
                chords_access: chordsAccess,
                lyrics_access: lyricsAccess,
                chords_admin: isSinger ? Boolean(mem?.chordsAdmin) : true,
                lyrics_admin: isSinger ? true : Boolean(mem?.lyricsAdmin),
              } as any);
              existingIds.add(sw.id);
            }
          }
        }

        return reply(formatted);
      }
      if (method === 'POST') {
        const parsed = workspaceInputs.create.parse(await body(request));
        const created = checked(await client.rpc('workspace_command', { action: 'create', workspace, input: parsed })) as Record<string, any>;
        return reply({
          ...created,
          member_role: created?.member_role ?? 'owner',
          musical_role: created?.musical_role ?? parsed.musicalRole ?? 'instrument',
          chords_access: created?.chords_access ?? true,
          lyrics_access: created?.lyrics_access ?? true,
          chords_admin: created?.chords_admin ?? true,
          lyrics_admin: created?.lyrics_admin ?? true,
        }, 201);
      }
    } else if (!resource) {
      if (method === 'GET') return reply(checked(await client.from('workspaces').select().eq('id', workspace).maybeSingle()));
      if (method === 'PATCH') return command('rename', workspaceInputs.rename.parse(await body(request)));
      if (method === 'DELETE') {
        const band = checked(await client.from('workspaces').select('owner_id,kind').eq('id', workspace).maybeSingle());
        if (!band) throw new ApiError(404, 'not_found');
        if (band.kind !== 'band') throw new ApiError(400, 'cannot_delete_personal_workspace');
        const membership = checked(await client.from('workspace_members').select('role,chords_admin,lyrics_admin')
          .eq('workspace_id', workspace).eq('user_id', user.id).maybeSingle());
        const isOwnerOrAdmin = band.owner_id === user.id || membership?.role === 'owner' || membership?.role === 'admin' || Boolean(membership?.chords_admin && membership?.lyrics_admin);
        if (!isOwnerOrAdmin) throw new ApiError(403, 'admin_permission_required');
        deleteServerWorkspace(workspace);
        await client.from('workspaces').delete().eq('id', workspace);
        return reply({ deleted: true });
      }
    } else if (method === 'GET' && path.length === 3) {
      if (resource === 'library') {
        const membership = checked(await client.from('workspace_members').select('role,musical_role,chords_access,chords_admin')
          .eq('workspace_id', workspace).eq('user_id', user.id).maybeSingle());
        if (!membership) throw new ApiError(404, 'not_found');
        const isOwner = membership.role === 'owner';
        const hasChords = hasChordsAccessRule(membership);
        if (!hasChords) throw new ApiError(403, 'chords_access_required');

        const [details, folders, charts] = await Promise.all([
          client.from('workspaces').select('kind').eq('id', workspace).single(),
          client.from('folders').select('id,name,parent_id').eq('workspace_id', workspace),
          client.from('charts').select('id,folder_id,title,revision,musical_key:content->>key').eq('workspace_id', workspace),
        ]);
        const collaborative = checked(details).kind === 'band';
        const editable = isOwner || Boolean(membership.chords_admin) || (collaborative && ['owner', 'admin', 'editor'].includes(membership.role));
        return reply({
          folders: checked(folders),
          charts: checked(charts),
          editable,
          singer: membership.musical_role === 'singer',
          canPurge: isOwner || Boolean(membership.chords_admin) || ['owner', 'admin'].includes(membership.role),
        });
      }
      const band = checked(await client.from('workspaces').select('owner_id').eq('id', workspace).maybeSingle());
      const membership = checked(await client.from('workspace_members').select('role')
        .eq('workspace_id', workspace).eq('user_id', user.id).maybeSingle());
      if (resource === 'requests' || resource === 'invitations') {
        if (band.owner_id !== user.id && membership.role !== 'admin') throw new ApiError(403, 'forbidden');
      }
      switch (resource) {
        case 'members': return reply(checked(await client.from('workspace_members').select().eq('workspace_id', workspace)));
        case 'folders': return reply(checked(await client.from('folders').select().eq('workspace_id', workspace)));
        case 'charts': return reply(checked(await client.from('charts').select('id,folder_id,title,revision,content,key:content->>key,bpm:content->>bpm').eq('workspace_id', workspace).is('trashed_at', null)));
        case 'requests': {
          const reqRows = checked(
            await client.from('membership_requests').select().eq('workspace_id', workspace).eq('state', 'pending')
          ) as Array<Record<string, any>>;
          const reqUserIds = [...new Set(reqRows.map((r) => r.user_id).filter(Boolean))];
          const admin = adminClient();
          const profileClient = admin ?? client;
          const nameById = new Map<string, string>();
          const emailById = new Map<string, string>();
          if (reqUserIds.length > 0) {
            try {
              const profilesRes = await profileClient.from('profiles').select('id,display_name').in('id', reqUserIds);
              for (const p of profilesRes.data ?? []) {
                if (p.display_name) nameById.set(p.id, p.display_name);
              }
            } catch {}
            if (admin) {
              await Promise.all(
                reqUserIds.map(async (uid) => {
                  try {
                    const { data } = await admin.auth.admin.getUserById(uid);
                    const authEmail = data?.user?.email;
                    const authName =
                      (data?.user?.user_metadata?.full_name as string | undefined) ||
                      (data?.user?.user_metadata?.name as string | undefined);
                    if (authEmail) emailById.set(uid, authEmail);
                    if (!nameById.has(uid) && authName) nameById.set(uid, authName);
                  } catch {}
                })
              );
            }
          }
          return reply(
            reqRows.map((r) => {
              const email = emailById.get(r.user_id);
              const name = nameById.get(r.user_id) || (email ? email.split('@')[0] : undefined);
              return {
                ...r,
                user_name: name || r.user_name || r.userName,
                user_email: email || r.user_email || r.userEmail,
              };
            })
          );
        }
        case 'invitations': {
          let invRes: any = await client.from('band_invitations').select(`${invitationFields},auto_join`).eq('workspace_id', workspace);
          if (invRes.error && String(invRes.error.message || '').includes('auto_join')) {
            invRes = await client.from('band_invitations').select(invitationFields).eq('workspace_id', workspace);
          }
          return reply(checked(invRes));
        }
      }
    } else if (method === 'POST' && path.length === 3) {
      switch (resource) {
        case 'leave': {
          removeServerWorkspaceMember(workspace, user.id, user.email);
          try {
            await client.from('workspace_members').delete().eq('workspace_id', workspace).eq('user_id', user.id);
          } catch {}
          try {
            return await command('leave');
          } catch {
            return reply({ success: true, left: true });
          }
        }
        case 'invitations': {
          const rawInviteBody = (await body(request)) as Record<string, any>;
          const inviteInput = workspaceInputs.invite.parse(rawInviteBody);
          const created = checked(await client.rpc('workspace_command', { action: 'invite', workspace, input: inviteInput })) as any;
          const isAutoJoin = Boolean(inviteInput.autoJoin || rawInviteBody?.membershipPolicy === 'auto_join');
          if (created?.id) {
            const adminDb = adminClient();
            if (adminDb) {
              try {
                await adminDb
                  .from('band_invitations')
                  .update({ revoked_at: new Date().toISOString() })
                  .eq('workspace_id', workspace)
                  .neq('id', created.id)
                  .is('revoked_at', null);
                await adminDb.from('band_invitations').update({ auto_join: isAutoJoin }).eq('id', created.id);
              } catch {}
            }
            for (const existingInv of listServerInvitations(workspace)) {
              if (!existingInv.revokedAt && existingInv.id !== created.id) {
                revokeServerInvitation(workspace, existingInv.id);
              }
            }
            if (created.code) {
              const crypto = await import('node:crypto');
              const codeHash = crypto.createHash('sha256').update(String(created.code).toLowerCase()).digest('hex');
              saveServerInvitation({
                id: created.id,
                workspaceId: workspace,
                codeHash,
                bandName: typeof rawInviteBody?.bandName === 'string' ? rawInviteBody.bandName : undefined,
                organization: typeof rawInviteBody?.organization === 'string' ? rawInviteBody.organization : undefined,
                description: typeof rawInviteBody?.description === 'string' ? rawInviteBody.description : undefined,
                membershipPolicy: isAutoJoin ? 'auto_join' : 'approval',
                maxUses: created.max_uses ?? inviteInput.maxUses ?? 10,
                uses: created.uses ?? 0,
                expiresAt: created.expires_at ?? new Date(Date.now() + (inviteInput.expiresInDays ?? 7) * 86400_000).toISOString(),
                revokedAt: null,
                createdAt: new Date().toISOString(),
              });
            }
          }
          return reply({ ...created, auto_join: isAutoJoin, membershipPolicy: isAutoJoin ? 'auto_join' : 'approval' }, 201);
        }
        case 'folders': return command('create-folder', workspaceInputs['create-folder'].parse(await body(request)), 201);
        case 'charts': return command('create-chart', workspaceInputs['create-chart'].parse(await body(request)), 201);
      }
    } else if (subject) {
      const target = uuid.parse(subject);
      if (resource === 'charts' && path.length === 4) {
        if (method === 'GET') return reply(checked(await client.from('charts').select()
          .eq('workspace_id', workspace).eq('id', target).maybeSingle()));
        if (method === 'PATCH') return command('update-chart', {
          ...workspaceInputs['update-chart'].parse(await body(request)), id: target,
        });
      }
      if (resource === 'invitations' && path.length === 4 && method === 'DELETE') return command('revoke', { id: target });
      if (resource === 'members') {
        if (path.length === 4 && method === 'DELETE') {
          const rpcRes = await client.rpc('workspace_command', { action: 'remove', workspace, input: { id: target } });
          if (rpcRes.error) {
            const band = await client.from('workspaces').select('owner_id,kind').eq('id', workspace).maybeSingle();
            const isOwnerFallback = band.data?.kind === 'band' && band.data.owner_id === user.id && target !== user.id;
            if (isOwnerFallback) {
              const delRes = await client.from('workspace_members').delete().eq('workspace_id', workspace).eq('user_id', target);
              if (delRes.error) checked({ data: null, error: delRes.error });
              removeServerWorkspaceMember(workspace, target);
              return reply({ success: true, removed: true });
            }
            checked(rpcRes);
          }
          removeServerWorkspaceMember(workspace, target);
          return reply(rpcRes.data ?? {});
        }
        if (path.length === 4 && method === 'PATCH') {
          const raw = (await body(request)) as Record<string, any>;
          const ctx = await requireMember(client, user, workspace);
          const isOwner = ctx.workspace.owner_id === user.id || ctx.membership.role === 'owner';
          const isBandAdmin = isOwner || ctx.membership.role === 'admin';
          const isChordsAdmin = isChordsAdminRule(ctx.membership);
          const isLyricsAdmin = isLyricsAdminRule(ctx.membership);
          if (raw && (raw.chords_access !== undefined || raw.lyrics_access !== undefined || raw.chords_admin !== undefined || raw.lyrics_admin !== undefined)) {
            const areaPerms = workspaceInputs['member-area-permissions'].parse(raw);
            if ((raw.chords_admin !== undefined || raw.lyrics_admin !== undefined) && !isOwner) {
              throw new ApiError(403, 'owner_required', 'Only the band owner can grant or revoke area admin authority');
            }
            const permResult = await client.rpc('update_member_area_permissions', {
              workspace,
              target_user: target,
              chords_access: areaPerms.chords_access,
              lyrics_access: areaPerms.lyrics_access,
              chords_admin: Boolean(areaPerms.chords_admin),
              lyrics_admin: Boolean(areaPerms.lyrics_admin),
            });
            if (permResult.error?.code === 'PGRST202' || permResult.error?.code === '42883') {
              if (!isBandAdmin && !isChordsAdmin && !isLyricsAdmin) {
                throw new ApiError(403, 'admin_permission_required');
              }
              if (areaPerms.chords_access !== undefined && !isBandAdmin && !isChordsAdmin) {
                throw new ApiError(403, 'chords_admin_required');
              }
              if (areaPerms.lyrics_access !== undefined && !isBandAdmin && !isLyricsAdmin) {
                throw new ApiError(403, 'lyrics_admin_required');
              }
              updateServerWorkspaceMember(workspace, target, {
                chordsAccess: areaPerms.chords_access,
                lyricsAccess: areaPerms.lyrics_access,
                chordsAdmin: Boolean(areaPerms.chords_admin),
                lyricsAdmin: Boolean(areaPerms.lyrics_admin),
              });
              await client.from('workspace_members').update({
                chords_access: areaPerms.chords_access,
                lyrics_access: areaPerms.lyrics_access,
                chords_admin: Boolean(areaPerms.chords_admin),
                lyrics_admin: Boolean(areaPerms.lyrics_admin),
              }).eq('workspace_id', workspace).eq('user_id', target);
            } else if (permResult.error) {
              checked(permResult);
            }
          }
          if (raw && (raw.role || raw.musicalRole)) {
            if (!isBandAdmin) {
              throw new ApiError(403, 'admin_permission_required');
            }
            if (raw.role === 'admin' && !isOwner) {
              throw new ApiError(403, 'owner_required');
            }
            const roleUpdates: any = {};
            if (raw.role) {
              roleUpdates.role = raw.role;
              if (raw.role === 'viewer') {
                roleUpdates.chordsAdmin = false;
                roleUpdates.lyricsAdmin = false;
                try {
                  await client.from('workspace_members').update({
                    chords_admin: false,
                    lyrics_admin: false,
                  }).eq('workspace_id', workspace).eq('user_id', target);
                } catch {}
              }
            }
            if (raw.musicalRole) roleUpdates.musicalRole = raw.musicalRole;
            const roleRes = await command('member-role', {
              ...workspaceInputs['member-role'].parse(raw), id: target,
            });
            updateServerWorkspaceMember(workspace, target, roleUpdates);
            return roleRes;
          }
          return reply({ success: true, id: target });
        }
        if (operation === 'transfer' && method === 'POST') {
          transferServerWorkspaceOwnership(workspace, target);
          return command('transfer', { id: target });
        }
      }
      if (resource === 'requests' && method === 'POST' && (operation === 'approve' || operation === 'reject')) {
        const rpcRes = await client.rpc('workspace_command', { action: operation, workspace, input: { id: target } });
        if (!rpcRes.error) {
          updateServerMembershipRequestState(workspace, target, operation === 'approve' ? 'approved' : 'rejected');
          return reply(rpcRes.data ?? { success: true, state: operation === 'approve' ? 'approved' : 'rejected' });
        }

        // Fallback when RPC fails (e.g., missing owner row in workspace_members, RLS, or server-store request)
        const db = adminClient() ?? client;
        const [bandRes, memberRes] = await Promise.all([
          db.from('workspaces').select('owner_id,kind').eq('id', workspace).maybeSingle(),
          db.from('workspace_members').select('role').eq('workspace_id', workspace).eq('user_id', user.id).maybeSingle(),
        ]);
        const isAuthorized =
          bandRes.data?.owner_id === user.id ||
          memberRes.data?.role === 'owner' ||
          memberRes.data?.role === 'admin';
        if (!isAuthorized) {
          throw new ApiError(403, 'forbidden');
        }

        const nextState = operation === 'approve' ? 'approved' : 'rejected';
        const { data: reqRow } = await db
          .from('membership_requests')
          .select('*')
          .eq('id', target)
          .eq('workspace_id', workspace)
          .maybeSingle();

        if (reqRow) {
          if (operation === 'approve') {
            const musicalRole = reqRow.requested_musical_role === 'singer' ? 'singer' : 'instrument';
            const { error: memberErr } = await db
              .from('workspace_members')
              .upsert(
                {
                  workspace_id: workspace,
                  user_id: reqRow.user_id,
                  role: 'viewer',
                  musical_role: musicalRole,
                },
                { onConflict: 'workspace_id,user_id', ignoreDuplicates: true }
              );
            if (memberErr) {
              checked({ data: null, error: memberErr });
            }
          }
          const { data: updatedReq, error: updateErr } = await db
            .from('membership_requests')
            .update({ state: nextState })
            .eq('id', target)
            .eq('workspace_id', workspace)
            .select()
            .maybeSingle();
          if (updateErr) {
            checked({ data: null, error: updateErr });
          }
          updateServerMembershipRequestState(workspace, target, nextState);
          return reply(updatedReq ?? { ...reqRow, state: nextState });
        }

        const serverReqs = listServerMembershipRequests(workspace);
        if (serverReqs.some((r) => r.id === target)) {
          updateServerMembershipRequestState(workspace, target, nextState);
          return reply({ success: true, id: target, state: nextState });
        }

        checked(rpcRes);
      }
    }
    throw new ApiError(404, 'not_found');
  });
}

async function withCors(request: Request, responsePromise: Promise<Response>): Promise<Response> {
  const response = await responsePromise;
  const headers = corsHeaders(request);
  for (const [k, v] of Object.entries(headers)) {
    response.headers.set(k, v);
  }
  return response;
}

export function OPTIONS(request: Request) {
  const origin = request.headers.get('origin');
  const headers = corsHeaders(request);
  if (origin && !headers['Access-Control-Allow-Origin']) {
    return new Response(null, { status: 403, headers });
  }
  return new Response(null, { status: 204, headers });
}

export function GET(request: Request, context: Context) {
  return withCors(request, dispatch(request, context));
}
export function POST(request: Request, context: Context) {
  return withCors(request, dispatch(request, context));
}
export function PATCH(request: Request, context: Context) {
  return withCors(request, dispatch(request, context));
}
export function DELETE(request: Request, context: Context) {
  return withCors(request, dispatch(request, context));
}

