import type { Workspace, Account, BandMember } from '../shared/types';
import {
  canManageAreaRule,
  hasChordsAccessRule,
  hasLyricsAccessRule,
  isChordsAdminRule,
  isLyricsAdminRule,
  type AreaType,
} from '../../lib/area-access-rules';

export type { AreaType };

function extractWorkspace(target: Workspace | Account | null): Workspace | null {
  if (!target) return null;
  if ('workspaces' in target) {
    return target.workspaces[0] || null;
  }
  return target;
}

/**
 * Checks if the user has access to the Chords Area.
 * Band Owner and Personal Workspace always have access.
 * Band members require chords_access or chords_admin grant.
 */
export function hasChordsAccess(target: Workspace | Account | null): boolean {
  return hasChordsAccessRule(extractWorkspace(target));
}

/**
 * Checks if the user has access to the Lyrics Area.
 * Band Owner and Personal Workspace always have access.
 * Band members require lyrics_access or lyrics_admin grant.
 */
export function hasLyricsAccess(target: Workspace | Account | null): boolean {
  return hasLyricsAccessRule(extractWorkspace(target));
}

/**
 * Checks if the user is a Chords Admin in this workspace.
 */
export function isChordsAdmin(target: Workspace | Account | null): boolean {
  return isChordsAdminRule(extractWorkspace(target));
}

/**
 * Checks if the user is a Lyrics Admin in this workspace.
 */
export function isLyricsAdmin(target: Workspace | Account | null): boolean {
  return isLyricsAdminRule(extractWorkspace(target));
}

/**
 * Determines if the user can manage resources (create/edit/delete charts/sheets, folders, setlists)
 * in the specified area.
 */
export function canManageArea(target: Workspace | Account | null, area: AreaType): boolean {
  return canManageAreaRule(extractWorkspace(target), area);
}

/**
 * Checks if the user has access to BOTH areas (Chords and Lyrics).
 * Users with dual-area access see the area switcher.
 */
export function hasBothAreasAccess(target: Workspace | Account | null): boolean {
  return hasChordsAccess(target) && hasLyricsAccess(target);
}

export interface ResolvedLandingArea {
  area: AreaType;
  landingArea: AreaType | 'switcher';
  showSwitcher: boolean;
  deniedRequestedArea: boolean;
  isOwnerLanding: boolean;
  allowedAreas: AreaType[];
}

/**
 * Resolves the landing area according to the user specification:
 * - Band Owner: Lands on the area switcher (or switcher landing page).
 * - Chords Admin: Opens Chords Home directly.
 * - Lyrics Admin: Opens Lyrics Home directly.
 * - Members with access to both areas: Show area switcher.
 * - Members with access to one area: Open that area directly.
 */
export function resolveLandingArea(target: Workspace | Account | null, requestedArea?: string | null): ResolvedLandingArea {
  const workspace = extractWorkspace(target);
  const chords = hasChordsAccess(workspace);
  const lyrics = hasLyricsAccess(workspace);
  const isOwner = workspace?.member_role === 'owner';

  const allowedAreas: AreaType[] = [];
  if (chords) allowedAreas.push('chords');
  if (lyrics) allowedAreas.push('lyrics');

  // If user only has access to one area, force that area
  if (chords && !lyrics) {
    const denied = requestedArea === 'lyrics';
    return {
      area: 'chords',
      landingArea: 'chords',
      showSwitcher: false,
      deniedRequestedArea: denied,
      isOwnerLanding: false,
      allowedAreas,
    };
  }

  if (lyrics && !chords) {
    const denied = requestedArea === 'chords';
    return {
      area: 'lyrics',
      landingArea: 'lyrics',
      showSwitcher: false,
      deniedRequestedArea: denied,
      isOwnerLanding: false,
      allowedAreas,
    };
  }

  // User has access to both areas
  const defaultArea: AreaType = workspace?.musical_role === 'singer' ? 'lyrics' : 'chords';
  const effective: AreaType = (requestedArea === 'lyrics' || requestedArea === 'chords') ? requestedArea : defaultArea;
  if (isOwner) {
    return {
      area: effective,
      landingArea: requestedArea ? effective : 'switcher',
      showSwitcher: true,
      deniedRequestedArea: false,
      isOwnerLanding: true,
      allowedAreas,
    };
  }

  // Dual area member
  return {
    area: effective,
    landingArea: effective,
    showSwitcher: true,
    deniedRequestedArea: false,
    isOwnerLanding: false,
    allowedAreas,
  };
}

/**
 * Standard Persona Accounts for Verification:
 * 1. Owner: usr-dony-worship (Infant Jesus Band Owner / "Superadmin")
 * 2. Chords Admin: usr-sarah-guitar (Chords Admin, no lyrics grant)
 * 3. Lyrics Admin: usr-anna-vocal (Lyrics Admin, no chords grant)
 */
export const VERIFICATION_PERSONAS: Record<'owner' | 'chords_admin' | 'lyrics_admin' | 'dual_member', Account> = {
  owner: {
    userId: 'usr-dony-worship',
    email: 'dony@chordly.studio',
    workspaces: [
      {
        id: 'ws-infant-jesus',
        name: 'Infant Jesus',
        kind: 'band',
        owner_id: 'usr-dony-worship',
        member_role: 'owner',
        musical_role: 'instrument',
        chords_access: true,
        lyrics_access: true,
        chords_admin: true,
        lyrics_admin: true,
      },
      {
        id: 'ws-personal',
        name: 'Personal Workspace',
        kind: 'personal',
        owner_id: 'usr-dony-worship',
        member_role: 'owner',
        musical_role: 'instrument',
        chords_access: true,
        lyrics_access: true,
        chords_admin: true,
        lyrics_admin: true,
      },
    ],
  },
  chords_admin: {
    userId: 'usr-sarah-guitar',
    email: 'sarah@worship.org',
    workspaces: [
      {
        id: 'ws-infant-jesus',
        name: 'Infant Jesus',
        kind: 'band',
        owner_id: 'usr-dony-worship',
        member_role: 'admin',
        musical_role: 'instrument',
        chords_access: true,
        chords_admin: true,
        lyrics_access: false,
        lyrics_admin: false,
      },
    ],
  },
  lyrics_admin: {
    userId: 'usr-anna-vocal',
    email: 'anna@worship.org',
    workspaces: [
      {
        id: 'ws-infant-jesus',
        name: 'Infant Jesus',
        kind: 'band',
        owner_id: 'usr-dony-worship',
        member_role: 'admin',
        musical_role: 'singer',
        chords_access: false,
        chords_admin: false,
        lyrics_access: true,
        lyrics_admin: true,
      },
    ],
  },
  dual_member: {
    userId: 'usr-marcus-bass',
    email: 'marcus@worship.org',
    workspaces: [
      {
        id: 'ws-infant-jesus',
        name: 'Infant Jesus',
        kind: 'band',
        owner_id: 'usr-dony-worship',
        member_role: 'editor',
        musical_role: 'instrument',
        chords_access: true,
        lyrics_access: true,
        chords_admin: false,
        lyrics_admin: false,
      },
    ],
  },
};
