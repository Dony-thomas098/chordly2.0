import { loadEnv } from './env';
import { logWarn } from './logger';

export interface ParsedSentryDsn {
  endpoint: string;
  publicKey: string;
  projectId: string;
}

/**
 * Parses a Sentry DSN (`https://<publicKey>@<host>/<projectId>`) into an Envelope API endpoint.
 */
export function parseSentryDsn(dsn: string): ParsedSentryDsn | null {
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const pathParts = url.pathname.split('/').filter(Boolean);
    const projectId = pathParts.pop();
    if (!publicKey || !projectId) return null;
    const basePath = pathParts.length > 0 ? `/${pathParts.join('/')}` : '';
    const endpoint = `${url.protocol}//${url.host}${basePath}/api/${projectId}/envelope/`;
    return { endpoint, publicKey, projectId };
  } catch {
    return null;
  }
}

/**
 * Reports an unexpected server exception to Sentry via the Envelope HTTP API
 * when `SENTRY_DSN` is configured. Safely no-ops otherwise and never throws.
 */
export async function captureServerException(
  error: unknown,
  context: Record<string, unknown> = {}
): Promise<boolean> {
  const env = loadEnv();
  if (!env.sentryDsn) return false;

  const parsed = parseSentryDsn(env.sentryDsn);
  if (!parsed) {
    logWarn('sentry.invalid_dsn', { reason: 'Unable to parse SENTRY_DSN' });
    return false;
  }

  const errObj =
    error instanceof Error
      ? error
      : new Error(typeof error === 'string' ? error : 'Unknown server error');

  const eventId = globalThis.crypto.randomUUID().replace(/-/g, '');
  const nowIso = new Date().toISOString();

  const envelopeHeader = JSON.stringify({
    event_id: eventId,
    sent_at: nowIso,
    dsn: env.sentryDsn,
  });
  const itemHeader = JSON.stringify({ type: 'event' });
  const eventPayload = JSON.stringify({
    event_id: eventId,
    timestamp: nowIso,
    platform: 'node',
    level: 'error',
    environment: env.nodeEnv,
    exception: {
      values: [
        {
          type: errObj.name || 'Error',
          value: errObj.message,
          stacktrace: errObj.stack
            ? {
                frames: errObj.stack
                  .split('\n')
                  .slice(1, 20)
                  .map((line) => ({ filename: line.trim() })),
              }
            : undefined,
        },
      ],
    },
    extra: context,
  });

  const body = `${envelopeHeader}\n${itemHeader}\n${eventPayload}`;

  try {
    const res = await fetch(parsed.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=chordly-server/1.0`,
      },
      body,
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
