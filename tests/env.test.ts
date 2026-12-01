import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/server/env';

describe('server environment validation', () => {
  const validProdEnv = {
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://chordly.app',
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_key',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_service_role_test_key',
  };

  it('accepts valid production environment and forces ENABLE_MOCK_AUTH to false', () => {
    const env = loadEnv({ ...validProdEnv, ENABLE_MOCK_AUTH: 'true' });
    expect(env.isProduction).toBe(true);
    expect(env.appOrigin).toBe('https://chordly.app');
    expect(env.supabaseUrl).toBe('https://example.supabase.co');
    expect(env.supabaseAnonKey).toBe('sb_publishable_test_key');
    expect(env.supabaseServiceRoleKey).toBe('sb_service_role_test_key');
    expect(env.enableMockAuth).toBe(false);
  });

  it('accepts NEXT_PUBLIC_SUPABASE_ANON_KEY as fallback in production', () => {
    const { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: _, ...rest } = validProdEnv;
    const env = loadEnv({
      ...rest,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon_key_fallback',
    });
    expect(env.supabaseAnonKey).toBe('anon_key_fallback');
  });

  it('refuses to boot in production when required variables are missing', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(
      /Missing required production environment variables/
    );

    expect(() =>
      loadEnv({ ...validProdEnv, NEXT_PUBLIC_SUPABASE_URL: '' })
    ).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);

    expect(() =>
      loadEnv({ ...validProdEnv, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '' })
    ).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);

    expect(() =>
      loadEnv({ ...validProdEnv, SUPABASE_SERVICE_ROLE_KEY: '' })
    ).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);

    expect(() =>
      loadEnv({ ...validProdEnv, APP_ORIGIN: '' })
    ).toThrow(/APP_ORIGIN/);
  });

  it('rejects malformed URLs in any environment', () => {
    expect(() =>
      loadEnv({ NODE_ENV: 'development', NEXT_PUBLIC_SUPABASE_URL: 'not-a-url' })
    ).toThrow(/Invalid environment configuration/);

    expect(() =>
      loadEnv({ ...validProdEnv, APP_ORIGIN: 'ftp://chordly.app' })
    ).toThrow(/Invalid environment configuration/);
  });

  it('allows development and test environments without production secrets', () => {
    const devEnv = loadEnv({ NODE_ENV: 'development', ENABLE_MOCK_AUTH: 'true' });
    expect(devEnv.isProduction).toBe(false);
    expect(devEnv.appOrigin).toBe('http://localhost:3000');
    expect(devEnv.enableMockAuth).toBe(true);

    const testEnv = loadEnv({ NODE_ENV: 'test' });
    expect(testEnv.nodeEnv).toBe('test');
    expect(testEnv.enableMockAuth).toBe(false);
  });
});
