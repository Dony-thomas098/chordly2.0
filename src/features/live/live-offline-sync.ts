export type ConnectionStatus = 'connected' | 'reconnecting' | 'offline';

export interface LiveOfflineState {
  connStatus: ConnectionStatus;
  hostIndex: number;
  hostTitle: string;
  localIndex: number;
  navigatedAway: boolean;
  pendingHostPrompt: { index: number; title: string } | null;
  screenLocked: boolean;
}

export function createInitialLiveOfflineState(hostIndex = 1, hostTitle = ''): LiveOfflineState {
  return {
    connStatus: 'connected',
    hostIndex,
    hostTitle,
    localIndex: hostIndex,
    navigatedAway: false,
    pendingHostPrompt: null,
    screenLocked: false,
  };
}

export function markConnectionLost(state: LiveOfflineState, offline = false): LiveOfflineState {
  return {
    ...state,
    connStatus: offline ? 'offline' : 'reconnecting',
  };
}

export function navigateLocally(
  state: LiveOfflineState,
  delta: -1 | 1,
  totalSongs: number
): LiveOfflineState {
  if (state.screenLocked || totalSongs < 1) return state;
  const nextIndex = Math.max(1, Math.min(totalSongs, state.localIndex + delta));
  if (nextIndex === state.localIndex) return state;
  return {
    ...state,
    localIndex: nextIndex,
    navigatedAway: nextIndex !== state.hostIndex,
  };
}

export function toggleScreenLock(state: LiveOfflineState, locked?: boolean): LiveOfflineState {
  return {
    ...state,
    screenLocked: locked !== undefined ? locked : !state.screenLocked,
  };
}

/**
 * Applies a host session update (or reconnect snapshot).
 * If the member has navigated away locally, does NOT force-jump;
 * instead sets `pendingHostPrompt` so the member can choose to resync.
 */
export function applyHostUpdate(
  state: LiveOfflineState,
  hostIndex: number,
  hostTitle: string
): LiveOfflineState {
  if (state.navigatedAway && hostIndex !== state.localIndex) {
    return {
      ...state,
      connStatus: 'connected',
      hostIndex,
      hostTitle,
      pendingHostPrompt: { index: hostIndex, title: hostTitle },
    };
  }

  return {
    ...state,
    connStatus: 'connected',
    hostIndex,
    hostTitle,
    localIndex: hostIndex,
    navigatedAway: false,
    pendingHostPrompt: null,
  };
}

export function acceptHostResync(state: LiveOfflineState): LiveOfflineState {
  return {
    ...state,
    localIndex: state.hostIndex,
    navigatedAway: false,
    pendingHostPrompt: null,
  };
}

export function dismissHostResyncPrompt(state: LiveOfflineState): LiveOfflineState {
  return {
    ...state,
    pendingHostPrompt: null,
  };
}
