/**
 * In-process per-session pub/sub bus for real-time SSE broadcasts.
 * Host actions (start, move, section, pause, resume, end, append-chart)
 * publish immediately to all connected subscribers in the workspace.
 */

export interface LiveBroadcastEvent {
  type: 'session' | 'ended';
  workspaceId: string;
  sessionId: string;
  revision: number;
  songIndex?: number;
  sectionId?: string | null;
  sectionLine?: number | null;
  paused?: boolean;
  timestamp: string;
}

type Listener = (event: LiveBroadcastEvent) => void;

const listenersByWorkspace = new Map<string, Set<Listener>>();
const listenersBySession = new Map<string, Set<Listener>>();

export function subscribeLiveEvents(workspaceId: string, listener: Listener): () => void {
  let set = listenersByWorkspace.get(workspaceId);
  if (!set) {
    set = new Set();
    listenersByWorkspace.set(workspaceId, set);
  }
  set.add(listener);
  return () => {
    const current = listenersByWorkspace.get(workspaceId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      listenersByWorkspace.delete(workspaceId);
    }
  };
}

export function subscribeLiveSessionEvents(sessionId: string, listener: Listener): () => void {
  let set = listenersBySession.get(sessionId);
  if (!set) {
    set = new Set();
    listenersBySession.set(sessionId, set);
  }
  set.add(listener);
  return () => {
    const current = listenersBySession.get(sessionId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      listenersBySession.delete(sessionId);
    }
  };
}

export function publishLiveEvent(event: LiveBroadcastEvent): void {
  const wsListeners = listenersByWorkspace.get(event.workspaceId);
  if (wsListeners && wsListeners.size > 0) {
    for (const listener of wsListeners) {
      try {
        listener(event);
      } catch {}
    }
  }
  const sessListeners = listenersBySession.get(event.sessionId);
  if (sessListeners && sessListeners.size > 0) {
    for (const listener of sessListeners) {
      try {
        listener(event);
      } catch {}
    }
  }
}
