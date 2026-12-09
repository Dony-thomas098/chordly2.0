import { z } from 'zod';
import { cookies } from 'next/headers';
import { serverClient } from '../lib/supabase/server';
import { loadEnv } from './env';
import { ApiError, body, reply } from './http';
import { credentials, newPassword } from './validation';

export interface MockUserCookie {
  id: string;
  email: string;
  name: string;
}

/**
 * Mock auth is only permitted when ENABLE_MOCK_AUTH=true AND NODE_ENV !== 'production'.
 */
export function isMockAuthEnabled(): boolean {
  return loadEnv().enableMockAuth;
}

/**
 * Parses the mock user cookie only when mock auth is enabled.
 * Always returns null in production.
 */
export function resolveMockUserFromCookie(cookieValue?: string | null): MockUserCookie | null {
  if (!isMockAuthEnabled() || !cookieValue) return null;
  try {
    const parsed = JSON.parse(cookieValue) as Partial<MockUserCookie>;
    if (
      typeof parsed.id === 'string' &&
      parsed.id.length > 0 &&
      typeof parsed.email === 'string' &&
      parsed.email.length > 0 &&
      typeof parsed.name === 'string'
    ) {
      return { id: parsed.id, email: parsed.email, name: parsed.name };
    }
  } catch {}
  return null;
}

export const FAKE_ACCOUNTS = [
  {
    id: 'usr-test-user-1',
    email: 'user1@chordly.studio',
    password: 'Password12345!',
    name: 'User 1',
  },
  {
    id: 'usr-test-user-2',
    email: 'user2@chordly.studio',
    password: 'Password12345!',
    name: 'User 2',
  },
  {
    id: 'usr-dony-worship',
    email: 'dony@chordly.studio',
    password: 'Password12345!',
    name: 'Dony Varghese',
  },
];

const globalAuth = globalThis as typeof globalThis & {
  __chordlyRegisteredMockAccounts?: Map<string, { id: string; email: string; password: string; name: string }>;
};
function getRegisteredMockAccounts() {
  if (!globalAuth.__chordlyRegisteredMockAccounts) {
    globalAuth.__chordlyRegisteredMockAccounts = new Map();
  }
  return globalAuth.__chordlyRegisteredMockAccounts;
}

export function findFakeAccount(email?: string | null, password?: string | null) {
  if (!isMockAuthEnabled()) return null;
  if (!email || !password) return null;
  const normalizedEmail = email.trim().toLowerCase();
  const registered = getRegisteredMockAccounts().get(normalizedEmail);
  if (registered && registered.password === password) return registered;
  const directMatch = FAKE_ACCOUNTS.find(
    (a) => a.email.toLowerCase() === normalizedEmail && a.password === password
  );
  if (directMatch) return directMatch;

  // Support any user test account with Password12345!
  if (
    password === 'Password12345!' &&
    (normalizedEmail.endsWith('@chordly.studio') || normalizedEmail.endsWith('@test.com') || normalizedEmail.startsWith('user'))
  ) {
    const username = normalizedEmail.split('@')[0];
    const capitalized = username.charAt(0).toUpperCase() + username.slice(1);
    return {
      id: `usr-fake-${username.replace(/[^a-z0-9]/gi, '-')}`,
      email: normalizedEmail,
      password: 'Password12345!',
      name: capitalized,
    };
  }

  return null;
}

type Client = Awaited<ReturnType<typeof serverClient>>;

export async function identity(client: Client) {
  const { data, error } = await client.auth.getUser();
  if (error && error.status && error.status >= 500) throw new ApiError(503, 'auth_unavailable');
  if (!data.user) throw new ApiError(401, 'authentication_required');
  return data.user;
}

function authError(error: { status?: number } | null) {
  if (!error) return;
  if (error.status === 429) throw new ApiError(429, 'rate_limited');
  if (error.status && error.status >= 500) throw new ApiError(503, 'auth_unavailable');
  throw new ApiError(400, 'auth_operation_failed');
}

export async function authOperation(client: Client, action: string, request: Request) {
  const appOrigin = loadEnv().appOrigin;
  switch (action) {
    case 'register': {
      const input = credentials.extend({ password: newPassword }).parse(await body(request));
      if (isMockAuthEnabled()) {
        const normalizedEmail = input.email.trim().toLowerCase();
        const username = normalizedEmail.split('@')[0] || 'member';
        const displayName = username.charAt(0).toUpperCase() + username.slice(1);
        getRegisteredMockAccounts().set(normalizedEmail, {
          id: `usr-mock-${username.replace(/[^a-z0-9]/gi, '-')}`,
          email: normalizedEmail,
          password: input.password,
          name: displayName,
        });
        return reply({ accepted: true }, 202);
      }
      const emailRedirectTo = new URL('/auth/callback', appOrigin).href;
      const { error } = await client.auth.signUp({ ...input, options: { emailRedirectTo } });
      authError(error);
      return reply({ accepted: true }, 202);
    }
    case 'resend-confirmation': {
      const { email } = z.strictObject({ email: z.email().max(254) }).parse(await body(request));
      const emailRedirectTo = new URL('/auth/callback', appOrigin).href;
      const { error } = await client.auth.resend({ type: 'signup', email, options: { emailRedirectTo } });
      authError(error);
      return reply({ accepted: true }, 202);
    }
    case 'login': {
      const creds = credentials.parse(await body(request));
      const fake = isMockAuthEnabled() ? findFakeAccount(creds.email, creds.password) : null;
      if (fake) {
        try {
          const jar = await cookies();
          jar.set('chordly_mock_user', JSON.stringify({
            id: fake.id,
            email: fake.email,
            name: fake.name,
          }), {
            path: '/',
            httpOnly: true,
            sameSite: 'lax',
            secure: loadEnv().isProduction || appOrigin.startsWith('https://'),
            maxAge: 60 * 60 * 24 * 7,
          });
        } catch {}
        return reply({ id: fake.id });
      }
      try {
        const jar = await cookies();
        jar.delete('chordly_mock_user');
      } catch {}
      const { data, error } = await client.auth.signInWithPassword(creds);
      if (error?.code === 'email_not_confirmed') throw new ApiError(403, 'email_not_confirmed');
      authError(error);
      return reply({ id: data.user?.id });
    }
    case 'refresh': {
      const { data, error } = await client.auth.refreshSession();
      if (error) throw new ApiError(401, 'session_refresh_failed');
      return reply({ id: data.user?.id ?? null });
    }
    case 'google':
    case 'email-link': {
      const redirectTo = new URL('/auth/callback', appOrigin).href;
      if (action === 'google') {
        const { data, error } = await client.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo,
            skipBrowserRedirect: true,
            queryParams: { prompt: 'select_account' },
          },
        });
        authError(error);
        if (!data.url) throw new ApiError(503, 'auth_unavailable');
        return reply({ url: data.url });
      }
      const { email } = z.strictObject({ email: z.email().max(254) }).parse(await body(request));
      const { error } = await client.auth.signInWithOtp({
        email, options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
      });
      if (error?.status === 429 || (error?.status && error.status >= 500)) authError(error);
      return reply({ accepted: true }, 202);
    }
    case 'logout': {
      authError((await client.auth.signOut({ scope: 'local' })).error);
      try {
        const jar = await cookies();
        jar.delete('chordly_mock_user');
      } catch {}
      return reply({ signedOut: true });
    }
    case 'reset': {
      const { email } = z.strictObject({ email: z.email().max(254) }).parse(await body(request));
      const { error } = await client.auth.resetPasswordForEmail(email);
      if (error?.status === 429 || (error?.status && error.status >= 500)) authError(error);
      return reply({ accepted: true }, 202);
    }
    case 'confirm': {
      const input = z.strictObject({
        type: z.enum(['email', 'recovery']),
        token_hash: z.string().min(1).max(256),
      }).parse(await body(request));
      authError((await client.auth.verifyOtp(input)).error);
      return reply({});
    }
    case 'password': {
      await identity(client);
      const input = z.strictObject({ password: newPassword }).parse(await body(request));
      authError((await client.auth.updateUser(input)).error);
      return reply({});
    }
    default:
      throw new ApiError(404, 'not_found');
  }
}

