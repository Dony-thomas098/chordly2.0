export interface NavigationState {
  screen: 'home' | 'library' | 'setlists' | 'favorites' | 'bookmarks' | 'tools';
  mode?: 'chords' | 'lyrics';
  folderId?: string | null;
  songTitle?: string | null;
  songId?: string | null;
  viewingSongTitle?: string | null;
  viewingSongId?: string | null;
  editingSongTitle?: string | null;
  editingSongId?: string | 'new' | null;
  action?: 'newSong' | 'newFolder' | 'editSong' | null;
  mobileScreen?: 'gallery' | 'contents';
  showTrash?: boolean;
  openedFromRecent?: boolean;
  openedFromSetlist?: boolean;
  openedFromHomeCreate?: 'newSong' | 'newFolder' | boolean | null;
  setlistId?: string | null;
  setlistAction?: 'new' | 'edit' | null;
  setlistPresentId?: string | null;
}

const NAV_STORAGE_KEY = 'chordly_nav_state';
let popStateNavigating = false;

export function setPopStateNavigating(active: boolean): void {
  popStateNavigating = active;
}

export function isPopStateNavigating(): boolean {
  return popStateNavigating;
}

export function getSavedNavState(): NavigationState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(NAV_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as NavigationState;
  } catch {
    return null;
  }
}

export function saveNavState(patch: Partial<NavigationState>, options?: { push?: boolean }): NavigationState {
  if (typeof window === 'undefined') return { screen: 'home' };
  try {
    const current = getSavedNavState() || { screen: 'home' };
    const merged: NavigationState = { ...current, ...patch };

    // Clean up mutually exclusive fields
    if (patch.viewingSongTitle !== undefined && patch.viewingSongTitle !== null) {
      merged.editingSongTitle = null;
      merged.editingSongId = null;
      if (merged.action === 'editSong' || merged.action === 'newSong') {
        merged.action = null;
      }
    } else if (patch.editingSongTitle !== undefined && patch.editingSongTitle !== null) {
      merged.viewingSongTitle = null;
      merged.viewingSongId = null;
    }

    if (merged.screen === 'home') {
      merged.viewingSongTitle = null;
      merged.viewingSongId = null;
      merged.editingSongTitle = null;
      merged.editingSongId = null;
      merged.action = null;
      merged.folderId = null;
      merged.mobileScreen = 'gallery';
      merged.setlistId = null;
      merged.setlistPresentId = null;
      merged.setlistAction = null;
      merged.openedFromHomeCreate = null;
    } else if (merged.screen === 'setlists') {
      merged.viewingSongTitle = null;
      merged.viewingSongId = null;
      merged.editingSongTitle = null;
      merged.editingSongId = null;
      merged.action = null;
      merged.folderId = null;
      merged.mobileScreen = 'gallery';
    }

    localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify(merged));

    // Synchronize browser URL bar without full page reload
    if (typeof window !== 'undefined' && window.history && window.history.replaceState) {
      const params = new URLSearchParams();
      if (merged.screen === 'library') {
        params.set('view', 'library');
        if (merged.mode) params.set('mode', merged.mode);
        if (merged.mobileScreen !== 'gallery' && merged.folderId && merged.folderId !== '__unfiled__') {
          params.set('folder', merged.folderId);
        }
        if (merged.editingSongTitle) {
          params.set('edit', merged.editingSongTitle);
        } else if (merged.editingSongId === 'new') {
          params.set('action', 'newSong');
        } else if (merged.viewingSongTitle) {
          params.set('song', merged.viewingSongTitle);
        } else if (merged.action) {
          params.set('action', merged.action);
        }
      } else if (merged.screen === 'setlists') {
        params.set('view', 'setlists');
        if (merged.mode) params.set('mode', merged.mode);
        if (merged.setlistPresentId) {
          params.set('present', merged.setlistPresentId);
        } else if (merged.setlistId) {
          params.set('setlist', merged.setlistId);
        }
        if (merged.setlistAction) {
          params.set('action', merged.setlistAction);
        }
      } else {
        params.set('view', 'home');
        if (merged.mode) params.set('mode', merged.mode);
      }
      const queryStr = params.toString();
      const newUrl = queryStr ? `/?${queryStr}` : '/';
      
      const performNavigation = () => {
        try {
          const currentState =
            window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
          const hasUserActivation =
            typeof navigator !== 'undefined' && Boolean((navigator as { userActivation?: { isActive?: boolean } }).userActivation?.isActive);
          const shouldPush =
            !popStateNavigating &&
            (options?.push || (hasUserActivation && merged.screen !== 'home'));
          const preservedState = {
            ...currentState,
            ...(shouldPush ? { chordlyNavGuard: true } : {}),
          };
          if (shouldPush && typeof window.history.pushState === 'function') {
            window.history.pushState(preservedState, '', newUrl);
          } else {
            window.history.replaceState(preservedState, '', newUrl);
          }
        } catch {}
      };

      if (typeof window.location !== 'undefined') {
        const currentPathWithSearch = (window.location.pathname || '') + (window.location.search || '');
        if (currentPathWithSearch !== newUrl) {
          // Defer URL update outside synchronous React render phase to prevent
          // "Cannot update a component ('Router') while rendering a different component" warnings
          if (typeof queueMicrotask === 'function') {
            queueMicrotask(performNavigation);
          } else {
            setTimeout(performNavigation, 0);
          }
        }
      } else {
        performNavigation();
      }
    }

    return merged;
  } catch {
    return { screen: 'home' };
  }
}
