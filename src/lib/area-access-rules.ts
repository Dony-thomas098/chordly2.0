export type AreaType = 'chords' | 'lyrics';
export type AreaPermissionLevel = 'read' | 'write' | 'admin';

export interface AreaAccessSubject {
  kind?: 'personal' | 'band';
  member_role?: 'owner' | 'admin' | 'editor' | 'viewer';
  role?: 'owner' | 'admin' | 'editor' | 'viewer';
  musical_role?: 'instrument' | 'singer';
  chords_access?: boolean;
  lyrics_access?: boolean;
  chords_admin?: boolean;
  lyrics_admin?: boolean;
  owner_id?: string;
}

function getRole(workspace: AreaAccessSubject | null): string | undefined {
  if (!workspace) return undefined;
  return workspace.member_role || workspace.role;
}

function hasAreaAccess(workspace: AreaAccessSubject | null, area: AreaType): boolean {
  if (!workspace) return false;
  if (workspace.kind === 'personal' || getRole(workspace) === 'owner') return true;

  // If explicit area permissions are defined on the workspace/membership, respect them
  if (area === 'chords' && (workspace.chords_access !== undefined || workspace.chords_admin !== undefined)) {
    return Boolean(workspace.chords_access ?? workspace.chords_admin);
  }
  if (area === 'lyrics' && (workspace.lyrics_access !== undefined || workspace.lyrics_admin !== undefined)) {
    return Boolean(workspace.lyrics_access ?? workspace.lyrics_admin);
  }

  // Fallback to musical role defaults
  if (workspace.musical_role === 'instrument') return area === 'chords';
  if (workspace.musical_role === 'singer') return area === 'lyrics';

  return area === 'chords'
    ? Boolean(workspace.chords_access ?? workspace.chords_admin)
    : Boolean(workspace.lyrics_access ?? workspace.lyrics_admin);
}

export function hasChordsAccessRule(workspace: AreaAccessSubject | null): boolean {
  return hasAreaAccess(workspace, 'chords');
}

export function hasLyricsAccessRule(workspace: AreaAccessSubject | null): boolean {
  return hasAreaAccess(workspace, 'lyrics');
}

export function isChordsAdminRule(workspace: AreaAccessSubject | null): boolean {
  if (!workspace) return false;
  if (workspace.kind === 'personal') return true;
  if (getRole(workspace) === 'owner') return true;
  return hasChordsAccessRule(workspace) && Boolean(workspace.chords_admin);
}

export function isLyricsAdminRule(workspace: AreaAccessSubject | null): boolean {
  if (!workspace) return false;
  if (workspace.kind === 'personal') return true;
  if (getRole(workspace) === 'owner') return true;
  return hasLyricsAccessRule(workspace) && Boolean(workspace.lyrics_admin);
}

/**
 * A lyrics sheet can be associated with a chord chart by either area admin.
 * This intentionally permits a lyrics-only admin to discover chord chart titles
 * for linking without granting general chord editing permissions.
 */
export function canLinkLyricsToChordChartRule(workspace: AreaAccessSubject | null): boolean {
  if (!workspace) return false;
  const role = getRole(workspace);
  return Boolean(
    workspace.kind === 'personal' ||
    role === 'owner' ||
    role === 'admin' ||
    isChordsAdminRule(workspace) ||
    isLyricsAdminRule(workspace),
  );
}

export function canManageAreaRule(workspace: AreaAccessSubject | null, area: AreaType): boolean {
  if (!workspace) return false;
  if (workspace.kind === 'personal') return true;
  const role = getRole(workspace);
  if (role === 'owner') return true;

  if (!hasAreaAccess(workspace, area)) return false;

  if (area === 'chords') {
    return Boolean(
      workspace.chords_admin ||
      (hasChordsAccessRule(workspace) &&
        (role === 'admin' || role === 'editor'))
    );
  }
  return Boolean(
    workspace.lyrics_admin ||
    (hasLyricsAccessRule(workspace) &&
      (role === 'admin' || role === 'editor'))
  );
}

export function hasAreaPermissionRule(
  workspace: AreaAccessSubject | null,
  area: AreaType,
  level: AreaPermissionLevel
): boolean {
  if (level === 'read') {
    return area === 'chords' ? hasChordsAccessRule(workspace) : hasLyricsAccessRule(workspace);
  }
  if (level === 'write') {
    return canManageAreaRule(workspace, area);
  }
  return area === 'chords' ? isChordsAdminRule(workspace) : isLyricsAdminRule(workspace);
}
