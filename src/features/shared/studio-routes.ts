import { isValidSettingsCategory, type SettingsCategory } from '../settings/user-preferences';

export interface StudioRouteState {
  screen: 'home' | 'library' | 'setlists' | 'favorites' | 'bookmarks' | 'settings' | 'print' | 'tools';
  folderId: string | null;
  songId: string | null;
  setlistId: string | null;
  liveSessionId: string | null;
  settingsCategory?: SettingsCategory | null;
  toolId?: string | null;
  toolOp?: string | null;
}

/**
 * Parses a Next.js App Router pathname + search string into a StudioRouteState.
 * Used for deep links and browser `popstate` back-button handling.
 */
export function parseStudioRoute(pathname: string, search = ''): StudioRouteState {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);

  if (cleanPath === '/favorites') {
    return {
      screen: 'favorites',
      folderId: null,
      songId: null,
      setlistId: null,
      liveSessionId: null,
    };
  }

  if (cleanPath === '/bookmarks') {
    return {
      screen: 'bookmarks',
      folderId: null,
      songId: null,
      setlistId: null,
      liveSessionId: null,
    };
  }

  if (cleanPath === '/print') {
    return {
      screen: 'print',
      folderId: null,
      songId: params.get('song'),
      setlistId: params.get('setlist'),
      liveSessionId: null,
    };
  }

  const settingsMatch = cleanPath.match(/^\/settings(?:\/([^/]+))?$/);
  if (settingsMatch) {
    const rawCat = settingsMatch[1] ? decodeURIComponent(settingsMatch[1]) : params.get('category');
    return {
      screen: 'settings',
      folderId: null,
      songId: null,
      setlistId: null,
      liveSessionId: null,
      settingsCategory: isValidSettingsCategory(rawCat) ? rawCat : null,
    };
  }

  const toolsMatch = cleanPath.match(/^\/tools(?:\/([^/]+))?$/);
  if (toolsMatch) {
    return {
      screen: 'tools',
      folderId: null,
      songId: null,
      setlistId: null,
      liveSessionId: null,
      toolId: toolsMatch[1] ? decodeURIComponent(toolsMatch[1]) : params.get('tool'),
      toolOp: params.get('op'),
    };
  }

  const libFolderMatch = cleanPath.match(/^\/library\/([^/]+)$/);
  if (libFolderMatch) {
    return {
      screen: 'library',
      folderId: decodeURIComponent(libFolderMatch[1]),
      songId: null,
      setlistId: null,
      liveSessionId: null,
    };
  }

  if (cleanPath === '/library') {
    return {
      screen: 'library',
      folderId: params.get('folder'),
      songId: params.get('song'),
      setlistId: null,
      liveSessionId: null,
    };
  }

  const songMatch = cleanPath.match(/^\/songs\/([^/]+)$/);
  if (songMatch) {
    return {
      screen: 'library',
      folderId: null,
      songId: decodeURIComponent(songMatch[1]),
      setlistId: null,
      liveSessionId: null,
    };
  }

  const setlistMatch = cleanPath.match(/^\/setlists\/([^/]+)$/);
  if (setlistMatch) {
    return {
      screen: 'setlists',
      folderId: null,
      songId: null,
      setlistId: decodeURIComponent(setlistMatch[1]),
      liveSessionId: null,
    };
  }

  if (cleanPath === '/setlists') {
    return {
      screen: 'setlists',
      folderId: null,
      songId: null,
      setlistId: params.get('setlist'),
      liveSessionId: null,
    };
  }

  const liveMatch = cleanPath.match(/^\/live\/([^/]+)$/);
  if (liveMatch) {
    return {
      screen: 'home',
      folderId: null,
      songId: null,
      setlistId: null,
      liveSessionId: decodeURIComponent(liveMatch[1]),
    };
  }

  const view = params.get('view');
  const rawCat = params.get('category');
  const screen =
    view === 'library'
      ? 'library'
      : view === 'setlists'
        ? 'setlists'
        : view === 'favorites'
          ? 'favorites'
          : view === 'bookmarks'
            ? 'bookmarks'
            : view === 'settings'
              ? 'settings'
              : view === 'print'
                ? 'print'
                : view === 'tools'
                  ? 'tools'
                  : 'home';
  return {
    screen,
    folderId: params.get('folder'),
    songId: params.get('song'),
    setlistId: params.get('setlist'),
    liveSessionId: null,
    ...(screen === 'settings' ? { settingsCategory: isValidSettingsCategory(rawCat) ? rawCat : null } : {}),
    ...(screen === 'tools' ? { toolId: params.get('tool'), toolOp: params.get('op') } : {}),
  };
}
