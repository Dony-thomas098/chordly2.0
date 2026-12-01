import { z } from 'zod';

const nonEmptyString = z.string().trim().min(1);
const httpUrl = z
  .string()
  .trim()
  .url()
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be an http or https URL');

const optionalHttpUrl = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === '' ? undefined : value))
  .pipe(httpUrl.optional());

const optionalNonEmpty = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === '' ? undefined : value));

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ORIGIN: optionalHttpUrl,
  NEXT_PUBLIC_SUPABASE_URL: optionalHttpUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optionalNonEmpty,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: optionalNonEmpty,
  SUPABASE_SERVICE_ROLE_KEY: optionalNonEmpty,
  ENABLE_MOCK_AUTH: z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((value) => value === 'true' || value === '1'),
  SENTRY_DSN: optionalHttpUrl,
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).optional().default('info'),
});

export interface AppEnv {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  appOrigin: string;
  supabaseUrl: string | undefined;
  supabaseAnonKey: string | undefined;
  supabaseServiceRoleKey: string | undefined;
  enableMockAuth: boolean;
  sentryDsn: string | undefined;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

/**
 * Parses and validates environment variables using Zod.
 * In production (`NODE_ENV === 'production'`), fails fast if required
 * Supabase or origin variables are missing and forces `enableMockAuth` to `false`.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = baseSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const raw = parsed.data;
  const isProduction = raw.NODE_ENV === 'production';
  const supabaseAnonKey =
    raw.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? raw.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (isProduction) {
    const missing: string[] = [];
    if (!raw.NEXT_PUBLIC_SUPABASE_URL) missing.push('NEXT_PUBLIC_SUPABASE_URL');
    if (!supabaseAnonKey) {
      missing.push('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY)');
    }
    if (!raw.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
    if (!raw.APP_ORIGIN) missing.push('APP_ORIGIN');

    if (missing.length > 0) {
      throw new Error(
        `Missing required production environment variables: ${missing.join(', ')}`
      );
    }
  }

  return {
    nodeEnv: raw.NODE_ENV,
    isProduction,
    appOrigin: raw.APP_ORIGIN ?? 'http://localhost:3000',
    supabaseUrl: raw.NEXT_PUBLIC_SUPABASE_URL,
    supabaseAnonKey,
    supabaseServiceRoleKey: raw.SUPABASE_SERVICE_ROLE_KEY,
    enableMockAuth: isProduction ? false : raw.ENABLE_MOCK_AUTH,
    sentryDsn: raw.SENTRY_DSN,
    logLevel: raw.LOG_LEVEL,
  };
}

let cachedEnv: AppEnv | null = null;

/**
 * Returns the validated environment config, caching it for the current process.
 */
export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}

/**
 * Clears the cached environment (for tests).
 */
export function resetEnvCache(): void {
  cachedEnv = null;
}

export { nonEmptyString };
