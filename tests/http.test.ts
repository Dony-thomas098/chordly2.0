import { afterEach, describe, expect, it, vi } from 'vitest';
import { body, handle, requireOrigin } from '../src/server/http';
import { newPassword, workspaceInputs } from '../src/server/validation';

afterEach(() => vi.unstubAllEnvs());

describe('request boundary', () => {
  it('rejects a foreign origin before invoking the operation', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://studio.example');
    const operation = vi.fn();
    const response = await handle(async () => {
      requireOrigin(new Request('https://studio.example/api/workspaces', {
        method: 'POST', headers: { origin: 'https://foreign.example' },
      }));
      return operation();
    });
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(operation).not.toHaveBeenCalled();
  });

  it('rejects oversized JSON before parsing', async () => {
    const response = await handle(async () => {
      await body(new Request('https://studio.example', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify('a'.repeat(512_000)),
      }));
      return new Response();
    });
    expect(response.status).toBe(413);
  });

  it('validates role, instrument and password constraints', () => {
    expect(workspaceInputs['member-role'].safeParse({ role: 'owner', musicalRole: 'instrument' }).success).toBe(false);
    expect(workspaceInputs['member-role'].safeParse({ role: 'viewer', musicalRole: 'singer', instrument: 'Bass' }).success).toBe(false);
    expect(newPassword.safeParse('🎵'.repeat(19)).success).toBe(false);
  });
});
