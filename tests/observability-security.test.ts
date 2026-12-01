import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GET as healthGet } from '../src/app/api/health/route';
import { POST as telemetryErrorPost } from '../src/app/api/telemetry/error/route';
import { formatStructuredLog } from '../src/server/logger';
import { captureServerException, parseSentryDsn } from '../src/server/sentry';
import { ApiError, corsHeaders, requireOrigin } from '../src/server/http';
import { resetEnvCache } from '../src/server/env';
import nextConfig from '../next.config.mjs';

describe('Observability and security controls', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetEnvCache();
    vi.stubEnv('APP_ORIGIN', 'https://app.chordly.studio');
    vi.stubEnv('NODE_ENV', 'test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = { ...originalEnv };
    resetEnvCache();
  });

  it('GET /api/health returns 200 and structured health status', async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(typeof body.uptimeSeconds).toBe('number');
    expect(typeof body.timestamp).toBe('string');
    expect(['connected', 'not_configured', 'error']).toContain(body.database);
  });

  it('formats structured JSON logs and redacts sensitive fields', () => {
    const line = formatStructuredLog('info', 'auth.login', {
      userId: 'usr-1',
      password: 'super-secret-password',
      token: 'jwt-token-value',
      nested: { secret: 'hidden-key' },
    });
    const parsed = JSON.parse(line);
    expect(parsed.level).toBe('info');
    expect(parsed.event).toBe('auth.login');
    expect(parsed.userId).toBe('usr-1');
    expect(parsed.password).toBe('[REDACTED]');
    expect(parsed.token).toBe('[REDACTED]');
    expect(parsed.nested.secret).toBe('[REDACTED]');
  });

  it('parses valid Sentry DSNs and safely no-ops when SENTRY_DSN is unset', async () => {
    const parsed = parseSentryDsn('https://publicKey123@o12345.ingest.sentry.io/67890');
    expect(parsed).toEqual({
      endpoint: 'https://o12345.ingest.sentry.io/api/67890/envelope/',
      publicKey: 'publicKey123',
      projectId: '67890',
    });

    delete process.env.SENTRY_DSN;
    const sent = await captureServerException(new Error('test error'));
    expect(sent).toBe(false);
  });

  it('restricts CORS and CSRF origin checks to APP_ORIGIN', () => {
    const allowedReq = new Request('https://app.chordly.studio/api/workspaces', {
      method: 'POST',
      headers: { origin: 'https://app.chordly.studio', 'sec-fetch-site': 'same-origin' },
    });
    expect(() => requireOrigin(allowedReq)).not.toThrow();
    expect(corsHeaders(allowedReq)['Access-Control-Allow-Origin']).toBe('https://app.chordly.studio');

    const foreignReq = new Request('https://app.chordly.studio/api/workspaces', {
      method: 'POST',
      headers: { origin: 'https://evil.example.com', 'sec-fetch-site': 'cross-site' },
    });
    expect(() => requireOrigin(foreignReq)).toThrow(ApiError);
    expect(corsHeaders(foreignReq)['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('configures CSP, HSTS, and hardening headers in next.config.mjs', async () => {
    const headerRules = await nextConfig.headers();
    expect(headerRules.length).toBeGreaterThan(0);
    const headers = headerRules[0].headers as Array<{ key: string; value: string }>;
    const map = new Map(headers.map((h) => [h.key, h.value]));

    expect(map.get('Strict-Transport-Security')).toContain('max-age=');
    expect(map.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(map.get('X-Frame-Options')).toBe('DENY');
    expect(map.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('POST /api/telemetry/error accepts origin-verified client error reports', async () => {
    const req = new Request('https://app.chordly.studio/api/telemetry/error', {
      method: 'POST',
      headers: {
        origin: 'https://app.chordly.studio',
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify({
        name: 'TypeError',
        message: 'Cannot read properties of null',
        route: '/library',
        source: 'window.onerror',
      }),
    });

    const res = await telemetryErrorPost(req);
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.data.accepted).toBe(true);
  });
});
