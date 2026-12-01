import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { loadEnv } from '../../server/env';

export async function serverClient() {
  const env = loadEnv();
  const url = env.supabaseUrl;
  const key = env.supabaseAnonKey;
  if (!url || !key) throw new Error('Supabase environment is incomplete');
  const jar = await cookies();
  const secureCookies = env.isProduction || env.appOrigin.startsWith('https://');
  return createServerClient(url, key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (entries) => {
        for (const { name, value, options } of entries) {
          jar.set(name, value, {
            ...options,
            httpOnly: options?.httpOnly ?? true,
            sameSite: options?.sameSite ?? 'lax',
            secure: secureCookies ? true : options?.secure,
          });
        }
      },
    },
  });
}
