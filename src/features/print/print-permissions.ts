import type { Workspace } from '../shared/types';
import {
  canManageAreaRule,
  type AreaType,
} from '../../lib/area-access-rules';

export type PrintStudioType = 'chords' | 'lyrics';

/**
 * Evaluates whether the signed-in user can access Print Studio for a given area
 * in the active workspace, per docs/printer.md:
 * - Personal workspace: all signed-in users can print both chords and lyrics.
 * - Band workspace:
 *   - Owner: can print both chords and lyrics.
 *   - Instrumentalist with Chords edit access: Chord Print Studio only.
 *   - Singer with Lyrics edit access: Lyrics Print Studio only.
 *   - Viewers / read-only / guests: no print access.
 */
export function canPrintArea(
  workspace: Workspace | null | undefined,
  area: PrintStudioType,
  isGuest = false
): boolean {
  if (isGuest || !workspace) return false;
  if (workspace.kind === 'personal') return true;

  const role = workspace.member_role;
  if (role === 'owner') return true;
  if (role === 'viewer') return false;

  if (area === 'chords') {
    // Must be an instrumentalist (not singer) AND have Chords edit access
    if (workspace.musical_role === 'singer') return false;
    return canManageAreaRule(workspace, 'chords');
  }

  // Lyrics: must be a singer AND have Lyrics edit access
  if (workspace.musical_role !== 'singer') return false;
  return canManageAreaRule(workspace, 'lyrics');
}

export function getAllowedPrintStudios(
  workspace: Workspace | null | undefined,
  isGuest = false
): PrintStudioType[] {
  const allowed: PrintStudioType[] = [];
  if (canPrintArea(workspace, 'chords', isGuest)) allowed.push('chords');
  if (canPrintArea(workspace, 'lyrics', isGuest)) allowed.push('lyrics');
  return allowed;
}

export function resolveDefaultPrintStudio(
  workspace: Workspace | null | undefined,
  preferredMode: AreaType = 'chords',
  isGuest = false
): PrintStudioType | null {
  const allowed = getAllowedPrintStudios(workspace, isGuest);
  if (allowed.length === 0) return null;
  if (allowed.includes(preferredMode)) return preferredMode;
  return allowed[0];
}
