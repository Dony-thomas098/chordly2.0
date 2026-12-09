import { describe, expect, it, vi } from 'vitest';
import { credentials, newPassword } from '../src/server/validation';
import {
  authOperation,
  findFakeAccount,
  isMockAuthEnabled,
  resolveMockUserFromCookie,
} from '../src/server/auth';
import fs from 'node:fs';
import path from 'node:path';

describe('auth validations and constraints', () => {
  it('enforces password constraints according to acceptance criteria', () => {
    // Requires at least 12 characters
    expect(newPassword.safeParse('short').success).toBe(false);
    expect(newPassword.safeParse('12345678901').success).toBe(false);
    expect(newPassword.safeParse('123456789012').success).toBe(true);

    // Max 72 bytes
    const seventyTwoBytes = 'a'.repeat(72);
    expect(newPassword.safeParse(seventyTwoBytes).success).toBe(true);
    const seventyThreeBytes = 'a'.repeat(73);
    expect(newPassword.safeParse(seventyThreeBytes).success).toBe(false);

    // Multi-byte UTF-8 character length checks
    // '🎵' is 4 bytes. 18 of them = 72 bytes. 19 of them = 76 bytes (> 72 bytes).
    expect(newPassword.safeParse('🎵'.repeat(18)).success).toBe(true);
    expect(newPassword.safeParse('🎵'.repeat(19)).success).toBe(false);
  });

  it('validates credentials email and length format', () => {
    expect(credentials.safeParse({ email: 'invalid-email', password: 'password12345' }).success).toBe(false);
    expect(credentials.safeParse({ email: 'user@example.com', password: 'password12345' }).success).toBe(true);
  });

  it('verifies that screen adaptation rules are fully implemented in auth.module.css', () => {
    const cssPath = path.resolve(__dirname, '../src/features/auth/auth.module.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    // Phone portrait: at least 16px of side spacing
    expect(css).toContain('max-width: 640px');
    expect(css).toContain('16px');

    // Touch targets at least 44px tall
    expect(css).toContain('min-height: 44px');

    // Phone landscape or short window
    expect(css).toContain('max-height: 640px');
    expect(css).toContain('scroll-margin');

    // Tablet: maximum width about 440px
    expect(css).toContain('max-width: 27.5rem');

    // Safe area insets
    expect(css).toContain('env(safe-area-inset-top)');
    expect(css).toContain('env(safe-area-inset-bottom)');
    expect(css).toContain('env(safe-area-inset-left)');
    expect(css).toContain('env(safe-area-inset-right)');

    // Text wrapping
    expect(css).toContain('overflow-wrap: anywhere');
    expect(css).toContain('word-break: break-word');

    // 320px verification
    expect(css).toContain('max-width: 360px');
  });

  it('validates built-in fake accounts only when ENABLE_MOCK_AUTH=true in non-production', () => {
    const prevEnable = process.env.ENABLE_MOCK_AUTH;
    const prevEnv = process.env.NODE_ENV;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
      process.env.ENABLE_MOCK_AUTH = 'true';

      // User 1
      const user1 = findFakeAccount('user1@chordly.studio', 'Password12345!');
      expect(user1).not.toBeNull();
      expect(user1?.id).toBe('usr-test-user-1');
      expect(user1?.email).toBe('user1@chordly.studio');

      // User 2
      const user2 = findFakeAccount('user2@chordly.studio', 'Password12345!');
      expect(user2).not.toBeNull();
      expect(user2?.id).toBe('usr-test-user-2');
      expect(user2?.email).toBe('user2@chordly.studio');

      // Dony Varghese
      const dony = findFakeAccount('dony@chordly.studio', 'Password12345!');
      expect(dony).not.toBeNull();
      expect(dony?.id).toBe('usr-dony-worship');

      // Dynamic test account
      const dynamic = findFakeAccount('anybody@test.com', 'Password12345!');
      expect(dynamic).not.toBeNull();
      expect(dynamic?.email).toBe('anybody@test.com');

      // Invalid password returns null
      expect(findFakeAccount('user1@chordly.studio', 'wrongpassword')).toBeNull();

      // Disabled when ENABLE_MOCK_AUTH is false
      process.env.ENABLE_MOCK_AUTH = 'false';
      expect(findFakeAccount('user1@chordly.studio', 'Password12345!')).toBeNull();
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
      if (prevEnable === undefined) delete process.env.ENABLE_MOCK_AUTH;
      else process.env.ENABLE_MOCK_AUTH = prevEnable;
    }
  });

  it('makes mock auth completely unreachable in production mode even if ENABLE_MOCK_AUTH=true', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevEnable = process.env.ENABLE_MOCK_AUTH;
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevOrigin = process.env.APP_ORIGIN;

    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
      process.env.ENABLE_MOCK_AUTH = 'true';
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'pk_test';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'sk_test';
      process.env.APP_ORIGIN = 'https://chordly.app';

      expect(isMockAuthEnabled()).toBe(false);
      expect(findFakeAccount('dony@chordly.studio', 'Password12345!')).toBeNull();
      expect(
        resolveMockUserFromCookie(
          JSON.stringify({ id: 'usr-dony-worship', email: 'dony@chordly.studio', name: 'Dony' })
        )
      ).toBeNull();

      // Verify authOperation('login') routes to Supabase Auth instead of mock accounts
      const signInWithPassword = vi.fn().mockResolvedValue({
        data: { user: { id: 'real-supabase-uid' } },
        error: null,
      });
      const signUp = vi.fn().mockResolvedValue({ error: null });
      const signOut = vi.fn().mockResolvedValue({ error: null });
      const refreshSession = vi.fn().mockResolvedValue({
        data: { user: { id: 'real-supabase-uid' } },
        error: null,
      });

      const fakeClient = {
        auth: { signInWithPassword, signUp, signOut, refreshSession },
      } as any;

      const loginReq = new Request('https://chordly.app/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'dony@chordly.studio', password: 'Password12345!' }),
      });
      const loginRes = await authOperation(fakeClient, 'login', loginReq);
      expect(loginRes.status).toBe(200);
      expect(signInWithPassword).toHaveBeenCalledWith({
        email: 'dony@chordly.studio',
        password: 'Password12345!',
      });
      expect(await loginRes.json()).toEqual({ data: { id: 'real-supabase-uid' } });

      // Verify register, refresh, and logout delegate to Supabase Auth
      const regReq = new Request('https://chordly.app/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@chordly.app', password: 'StrongPassword123!' }),
      });
      const regRes = await authOperation(fakeClient, 'register', regReq);
      expect(regRes.status).toBe(202);
      expect(signUp).toHaveBeenCalledTimes(1);

      const refreshReq = new Request('https://chordly.app/api/auth/refresh', { method: 'POST' });
      const refreshRes = await authOperation(fakeClient, 'refresh', refreshReq);
      expect(refreshRes.status).toBe(200);
      expect(refreshSession).toHaveBeenCalledTimes(1);

      const logoutReq = new Request('https://chordly.app/api/auth/logout', { method: 'POST' });
      const logoutRes = await authOperation(fakeClient, 'logout', logoutReq);
      expect(logoutRes.status).toBe(200);
      expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
      if (prevEnable === undefined) delete process.env.ENABLE_MOCK_AUTH;
      else process.env.ENABLE_MOCK_AUTH = prevEnable;
      if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = prevKey;
      if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
      if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
      else process.env.APP_ORIGIN = prevOrigin;
    }
  });

  it('requests Google account selection (prompt=select_account) on OAuth sign-in', async () => {
    const prevOrigin = process.env.APP_ORIGIN;
    process.env.APP_ORIGIN = 'https://chordlystudio.vercel.app';
    try {
      const signInWithOAuth = vi.fn(async () => ({
        data: { url: 'https://accounts.google.com/o/oauth2/v2/auth?prompt=select_account' },
        error: null,
      }));
      const fakeClient = {
        auth: { signInWithOAuth },
      } as unknown as Parameters<typeof authOperation>[0];

      const req = new Request('https://chordlystudio.vercel.app/api/auth/google', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      const res = await authOperation(fakeClient, 'google', req);
      expect(res.status).toBe(200);
      expect(signInWithOAuth).toHaveBeenCalledWith({
        provider: 'google',
        options: {
          redirectTo: 'https://chordlystudio.vercel.app/auth/callback',
          skipBrowserRedirect: true,
          queryParams: { prompt: 'select_account' },
        },
      });
    } finally {
      if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
      else process.env.APP_ORIGIN = prevOrigin;
    }
  });
});
