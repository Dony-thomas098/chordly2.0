'use client';

import { useEffect } from 'react';

const MAX_REPORTS = 10;

function parsePublicSentryDsn(dsn: string): { endpoint: string; publicKey: string } | null {
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const parts = url.pathname.split('/').filter(Boolean);
    const projectId = parts.pop();
    if (!publicKey || !projectId) return null;
    const basePath = parts.length > 0 ? `/${parts.join('/')}` : '';
    return {
      endpoint: `${url.protocol}//${url.host}${basePath}/api/${projectId}/envelope/`,
      publicKey,
    };
  } catch {
    return null;
  }
}

export function ClientErrorReporter() {
  useEffect(() => {
    let reportCount = 0;
    const publicDsn = process.env.NEXT_PUBLIC_SENTRY_DSN || '';
    const parsedDsn = publicDsn ? parsePublicSentryDsn(publicDsn) : null;

    const sendReport = (payload: {
      name: string;
      message: string;
      stack?: string;
      source: 'window.onerror' | 'unhandledrejection';
    }) => {
      if (reportCount >= MAX_REPORTS) return;
      reportCount += 1;

      const route = typeof window !== 'undefined' ? window.location.pathname : '/';

      if (parsedDsn) {
        const eventId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID().replace(/-/g, '')
            : `${Date.now()}0000`;
        const nowIso = new Date().toISOString();
        const envelope = [
          JSON.stringify({ event_id: eventId, sent_at: nowIso, dsn: publicDsn }),
          JSON.stringify({ type: 'event' }),
          JSON.stringify({
            event_id: eventId,
            timestamp: nowIso,
            platform: 'javascript',
            level: 'error',
            exception: {
              values: [{ type: payload.name, value: payload.message }],
            },
            extra: { route, source: payload.source },
          }),
        ].join('\n');

        void fetch(parsedDsn.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-sentry-envelope',
            'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsedDsn.publicKey}, sentry_client=chordly-browser/1.0`,
          },
          body: envelope,
          keepalive: true,
        }).catch(() => {});
        return;
      }

      void fetch('/api/telemetry/error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          route,
        }),
        keepalive: true,
      }).catch(() => {});
    };

    const onError = (event: ErrorEvent) => {
      const err = event.error instanceof Error ? event.error : null;
      sendReport({
        name: err?.name || 'Error',
        message: (err?.message || event.message || 'Unhandled window error').slice(0, 2000),
        stack: err?.stack?.slice(0, 8000),
        source: 'window.onerror',
      });
    };

    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const err = reason instanceof Error ? reason : null;
      const message = err?.message || (typeof reason === 'string' ? reason : 'Unhandled promise rejection');
      sendReport({
        name: err?.name || 'UnhandledRejection',
        message: message.slice(0, 2000),
        stack: err?.stack?.slice(0, 8000),
        source: 'unhandledrejection',
      });
    };

    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  return null;
}
