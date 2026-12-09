import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAccount, performConfirmedSignOut, RequestError } from '../src/features/shared/studio-store';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('Issue 9: Confirmed logout security', () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    (globalThis as any).window = { localStorage: storage };
    (globalThis as any).localStorage = storage;
    localStorage.setItem('chordly_cached_session', JSON.stringify({ userId: 'usr-logout-1' }));
    localStorage.setItem('chordly_returning_user', '1');
  });

  it('surfaces failure and preserves session state on offline, timeout, and 500 server errors', async () => {
    const clearCaches = vi.fn(async () => {});
    const onConfirmed = vi.fn();

    // 1. Offline failure
    const offlineRes = await performConfirmedSignOut({
      userId: 'usr-logout-1',
      logoutFn: async () => {
        throw new Error('Offline');
      },
      clearCachesFn: clearCaches,
      onConfirmed,
    });
    expect(offlineRes.ok).toBe(false);
    if (!offlineRes.ok) expect(offlineRes.error).toMatch(/offline/i);
    expect(clearCaches).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(localStorage.getItem('chordly_cached_session')).not.toBeNull();

    // 2. Timeout / abort failure
    const timeoutRes = await performConfirmedSignOut({
      userId: 'usr-logout-1',
      logoutFn: async () => {
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        throw err;
      },
      clearCachesFn: clearCaches,
      onConfirmed,
    });
    expect(timeoutRes.ok).toBe(false);
    expect(clearCaches).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();

    // 3. Server 500 error
    const serverErrRes = await performConfirmedSignOut({
      userId: 'usr-logout-1',
      logoutFn: async () => {
        throw new RequestError(500, 'auth_unavailable');
      },
      clearCachesFn: clearCaches,
      onConfirmed,
    });
    expect(serverErrRes.ok).toBe(false);
    expect(clearCaches).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(localStorage.getItem('chordly_cached_session')).not.toBeNull();
  });

  it('clears local private state and coordinates tabs only after confirmed server sign-out', async () => {
    const clearCaches = vi.fn(async () => {});
    const onConfirmed = vi.fn();
    const postedMessages: unknown[] = [];

    class MockBroadcastChannel {
      constructor(readonly name: string) {}
      postMessage(msg: unknown) {
        postedMessages.push({ channel: this.name, msg });
      }
      close() {}
    }
    (globalThis as any).BroadcastChannel = MockBroadcastChannel;

    const okRes = await performConfirmedSignOut({
      userId: 'usr-logout-1',
      logoutFn: async () => ({ signedOut: true }),
      clearCachesFn: clearCaches,
      onConfirmed,
    });

    expect(okRes).toEqual({ ok: true });
    expect(clearCaches).toHaveBeenCalledWith('usr-logout-1');
    expect(onConfirmed).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('chordly_cached_session')).toBeNull();
    expect(localStorage.getItem('chordly_returning_user')).toBeNull();
    expect(postedMessages).toHaveLength(1);
    expect((postedMessages[0] as any).channel).toBe('chordly_auth_sync');
    expect((postedMessages[0] as any).msg).toMatchObject({
      type: 'signed_out',
      userId: 'usr-logout-1',
    });
  });

  it('clears stale session hints and does not prefetch workspaces when /api/me returns 401', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      const result = await loadAccount();
      expect(result).toEqual({ account: null, mockAuthEnabled: false });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/me');
      expect(localStorage.getItem('chordly_cached_session')).toBeNull();
      expect(localStorage.getItem('chordly_returning_user')).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
