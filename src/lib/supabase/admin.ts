import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnv } from '../../server/env';

let cachedAdminClient: SupabaseClient | null | undefined;

/**
 * Returns a Supabase service-role client for server-side persistence,
 * or null in test/unconfigured environments so in-memory test doubles are used.
 */
export function adminClient(): SupabaseClient | null {
  if (cachedAdminClient !== undefined) {
    return cachedAdminClient;
  }

  const env = getEnv();
  if (env.nodeEnv === 'test' || !env.supabaseUrl || !env.supabaseServiceRoleKey) {
    cachedAdminClient = null;
    return null;
  }

  cachedAdminClient = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return cachedAdminClient;
}

/**
 * Resets the cached admin client (for tests).
 */
export function resetAdminClient(): void {
  cachedAdminClient = undefined;
}
