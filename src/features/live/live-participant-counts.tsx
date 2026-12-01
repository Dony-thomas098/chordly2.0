'use client';

import { useEffect, useState } from 'react';

type Counts = { singers: number; instrumentalists: number };

export function LiveParticipantCounts({ path, session, api }: {
  path: string;
  session: string;
  api: <T>(path: string, input: object) => Promise<T>;
}) {
  const [counts, setCounts] = useState<Counts>();
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    // Use getRandomValues so this also works over HTTP on the local network.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    const connection = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    const endpoint = path + '/presence';
    let mounted = true;
    let pending: Promise<void> | undefined;
    let registered = false;
    let stopped = false;
    let retryAfter = 0;

    function refresh() {
      if (stopped || pending || Date.now() < retryAfter) return;
      pending = api<Counts | { available: false }>(endpoint, { session, connection, leaving: false })
        .then((result) => {
          if ('available' in result) {
            stopped = true;
            if (mounted) setUnavailable(true);
            return;
          }
          registered = true;
          if (mounted) {
            setCounts(result);
            setUnavailable(false);
          }
        })
        .catch((error: { status?: number } | null) => {
          stopped = [401, 403, 404].includes(error?.status ?? 0);
          retryAfter = Date.now() + 30000;
          if (mounted) setUnavailable(true);
        })
        .finally(() => { pending = undefined; });
    }

    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      void Promise.resolve(pending).then(() => {
        if (registered && !stopped) return api(endpoint, { session, connection, leaving: true });
      }).catch(() => {});
    };
  }, [api, path, session]);

  if (unavailable) return <p>Participant counts unavailable</p>;
  if (!counts) return null;
  return <p role="status">Connected: {counts.singers + counts.instrumentalists}
    {' · Singers: '}{counts.singers}{' · Instrumentalists: '}{counts.instrumentalists}
  </p>;
}
