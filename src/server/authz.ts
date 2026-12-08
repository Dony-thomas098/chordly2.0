import {
  hasAreaPermissionRule,
  hasChordsAccessRule,
  hasLyricsAccessRule,
  isChordsAdminRule,
  isLyricsAdminRule,
  type AreaAccessSubject,
  type AreaPermissionLevel,
  type AreaType,
} from '../lib/area-access-rules';
import type { serverClient } from '../lib/supabase/server';
import type { MockUserCookie } from './auth';
import { ApiError } from './http';
import {
  getApprovedWorkspacesForUser,
  getServerWorkspace,
  listServerWorkspaceMembers,
  type StoredWorkspace,
} from './workspace-store';

type SupabaseServerClient = Awaited<ReturnType<typeof serverClient>>;

export interface AuthUser {
  id: string;
  email: string | null;
  name: string | null;
}

export interface MemberContext {
  user: AuthUser;
  workspace: StoredWorkspace | { id: string; kind: 'personal' | 'band'; name: string; owner_id: string };
  membership: AreaAccessSubject & {
    role: 'owner' | 'admin' | 'editor' | 'viewer';
    musical_role: 'instrument' | 'singer';
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ensures an authenticated user is present (either via Supabase Auth or
 * a mock user cookie when ENABLE_MOCK_AUTH=true in non-production).
 * Throws 401 if unauthenticated.
 */
export async function requireUser(
  client: SupabaseServerClient,
  mockUser?: MockUserCookie | null
): Promise<AuthUser> {
  if (mockUser) {
    return {
      id: mockUser.id,
      email: mockUser.email,
      name: mockUser.name,
    };
  }
  const { data, error } = await client.auth.getUser();
  if (error && error.status && error.status >= 500) {
    throw new ApiError(503, 'auth_unavailable');
  }
  if (!data?.user) {
    throw new ApiError(401, 'authentication_required');
  }
  return {
    id: data.user.id,
    email: data.user.email ?? null,
    name:
      (data.user.user_metadata?.full_name as string | undefined) ??
      data.user.email ??
      null,
  };
}

/**
 * Verifies that `user` is an active member of `workspaceId`.
 * Never trusts client-supplied roles or access flags.
 * Throws 403 if the user is not a member of the workspace.
 */
export async function requireMember(
  client: SupabaseServerClient,
  user: AuthUser,
  workspaceId: string
): Promise<MemberContext> {
  if (!workspaceId) {
    throw new ApiError(400, 'invalid_input');
  }

  // 1. Try Supabase Postgres if workspaceId is a UUID
  if (UUID_REGEX.test(workspaceId)) {
    try {
      const [wsRes, memRes] = await Promise.all([
        client.from('workspaces').select('id,kind,name,owner_id').eq('id', workspaceId).maybeSingle(),
        client
          .from('workspace_members')
          .select('role,musical_role,chords_access,lyrics_access,chords_admin,lyrics_admin')
          .eq('workspace_id', workspaceId)
          .eq('user_id', user.id)
          .maybeSingle(),
      ]);

      const ws = wsRes.data as { id: string; kind: 'personal' | 'band'; name: string; owner_id: string } | null;
      const mem = memRes.data as {
        role: 'owner' | 'admin' | 'editor' | 'viewer';
        musical_role: 'instrument' | 'singer';
        chords_access?: boolean;
        lyrics_access?: boolean;
        chords_admin?: boolean;
        lyrics_admin?: boolean;
      } | null;

      if (ws) {
        if (ws.kind === 'personal') {
          if (ws.owner_id !== user.id) {
            throw new ApiError(403, 'forbidden');
          }
          return {
            user,
            workspace: ws,
            membership: {
              kind: 'personal',
              role: 'owner',
              member_role: 'owner',
              musical_role: 'instrument',
              chords_access: true,
              lyrics_access: true,
              chords_admin: true,
              lyrics_admin: true,
            },
          };
        }

        // Band workspace owner may not have a workspace_members row (e.g. created via Supabase directly);
        // grant full owner access based on workspaces.owner_id alone.
        if (ws.owner_id === user.id && !mem) {
          return {
            user,
            workspace: ws,
            membership: {
              kind: 'band',
              role: 'owner',
              member_role: 'owner',
              musical_role: 'instrument',
              chords_access: true,
              lyrics_access: true,
              chords_admin: true,
              lyrics_admin: true,
            },
          };
        }

        if (mem) {
          const isOwner = ws.owner_id === user.id || mem.role === 'owner';
          const role = isOwner ? 'owner' : mem.role;
          return {
            user,
            workspace: ws,
            membership: {
              kind: 'band',
              role,
              member_role: role,
              musical_role: mem.musical_role || 'instrument',
              chords_access: isOwner ? true : mem.chords_access,
              lyrics_access: isOwner ? true : mem.lyrics_access,
              chords_admin: isOwner ? true : mem.chords_admin,
              lyrics_admin: isOwner ? true : mem.lyrics_admin,
            },
          };
        }
      }
    } catch (err) {
      if (err instanceof ApiError) throw err;
    }
  }

  // 2. Check server-side store (for ws-* / in-memory workspaces)
  // Reject the legacy shared 'ws-personal' alias unconditionally so accounts never share a namespace.
  if (workspaceId === 'ws-personal') {
    throw new ApiError(403, 'forbidden');
  }

  const serverWs = getServerWorkspace(workspaceId);
  if (serverWs?.kind === 'personal') {
    const isPersonalOwner =
      serverWs.owner_id === user.id ||
      (Boolean(user.email) && serverWs.owner_id.toLowerCase() === user.email!.toLowerCase());
    if (!isPersonalOwner) {
      throw new ApiError(403, 'forbidden');
    }
    return {
      user,
      workspace: serverWs,
      membership: {
        kind: 'personal',
        role: 'owner',
        member_role: 'owner',
        musical_role: 'instrument',
        chords_access: true,
        lyrics_access: true,
        chords_admin: true,
        lyrics_admin: true,
      },
    };
  }

  const members = listServerWorkspaceMembers(workspaceId);
  const member = members.find(
    (m) =>
      m.userId === user.id ||
      (Boolean(user.email) && m.email?.toLowerCase() === user.email?.toLowerCase())
  );
  const approved = !member
    ? getApprovedWorkspacesForUser(user.id, user.email).find((m) => m.workspaceId === workspaceId)
    : undefined;

  const resolvedMember = member ?? approved;
  const isOwner = Boolean(
    serverWs &&
      (serverWs.owner_id === user.id ||
        (Boolean(user.email) && serverWs.owner_id.toLowerCase() === user.email!.toLowerCase()))
  );

  if (!resolvedMember && !isOwner) {
    throw new ApiError(403, 'forbidden');
  }

  const role = isOwner ? 'owner' : (resolvedMember?.role ?? 'viewer');
  const musicalRole = resolvedMember?.musicalRole ?? 'instrument';
  const kind = serverWs?.kind ?? 'band';

  const subject: MemberContext['membership'] = {
    kind,
    role,
    member_role: role,
    musical_role: musicalRole,
    chords_access: isOwner ? true : resolvedMember?.chordsAccess,
    lyrics_access: isOwner ? true : resolvedMember?.lyricsAccess,
    chords_admin: isOwner ? true : resolvedMember?.chordsAdmin,
    lyrics_admin: isOwner ? true : resolvedMember?.lyricsAdmin,
  };

  return {
    user,
    workspace: serverWs ?? {
      id: workspaceId,
      kind,
      name: 'Band Workspace',
      owner_id: user.id,
    },
    membership: subject,
  };
}

/**
 * Verifies that `user` is a member of `workspaceId` AND holds the requested
 * area permission (`read`, `write`, or `admin`) for `chords` or `lyrics`.
 * Throws 403 if denied.
 */
export async function requireArea(
  client: SupabaseServerClient,
  user: AuthUser,
  workspaceId: string,
  area: AreaType,
  level: AreaPermissionLevel
): Promise<MemberContext> {
  const ctx = await requireMember(client, user, workspaceId);
  if (!hasAreaPermissionRule(ctx.membership, area, level)) {
    throw new ApiError(403, area === 'chords' ? 'chords_access_required' : 'lyrics_access_required');
  }
  return ctx;
}

/**
 * Verifies that `user` is a whole-band Owner or Admin of `workspaceId`.
 * Area-scoped admins (`chords_admin`, `lyrics_admin` with editor/viewer role)
 * do NOT satisfy whole-band administration.
 * Throws 403 if denied.
 */
export async function requireWorkspaceAdmin(
  client: SupabaseServerClient,
  user: AuthUser,
  workspaceId: string
): Promise<MemberContext> {
  const ctx = await requireMember(client, user, workspaceId);
  const isOwner = ctx.workspace.owner_id === user.id || ctx.membership.role === 'owner';
  const isAdmin = isOwner || ctx.membership.role === 'admin';
  if (!isAdmin) {
    throw new ApiError(403, 'admin_permission_required');
  }
  return ctx;
}

/**
 * Verifies that `user` is the Owner of `workspaceId`.
 * Throws 403 if denied.
 */
export async function requireWorkspaceOwner(
  client: SupabaseServerClient,
  user: AuthUser,
  workspaceId: string
): Promise<MemberContext> {
  const ctx = await requireMember(client, user, workspaceId);
  const isOwner = ctx.workspace.owner_id === user.id || ctx.membership.role === 'owner';
  if (!isOwner) {
    throw new ApiError(403, 'owner_required');
  }
  return ctx;
}

export { hasChordsAccessRule, hasLyricsAccessRule, isChordsAdminRule, isLyricsAdminRule };
