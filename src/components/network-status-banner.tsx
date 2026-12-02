'use client';

import { useEffect, useState } from 'react';

export function NetworkStatusBanner() {
  const [offline, setOffline] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setOffline(typeof navigator !== 'undefined' && navigator.onLine === false);

    const onOffline = () => {
      setOffline(true);
      setDismissed(false);
    };
    const onOnline = () => {
      setOffline(false);
      setDegraded(false);
    };
    const onNetworkStatus = (e: Event) => {
      const detail = (e as CustomEvent<{ degraded?: boolean }>).detail;
      if (detail?.degraded) {
        setDegraded(true);
      } else {
        setDegraded(false);
      }
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('chordly:network-status', onNetworkStatus);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('chordly:network-status', onNetworkStatus);
    };
  }, []);

  if ((!offline && !degraded) || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        top: 'max(8px, env(safe-area-inset-top))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        maxWidth: 'calc(100vw - 24px)',
        padding: '7px 12px',
        borderRadius: '10px',
        border: '2px solid #171717',
        background: offline ? '#f8d7da' : '#fef3c7',
        color: '#171717',
        fontSize: '0.8rem',
        fontWeight: 600,
        boxShadow: '2px 2px 0 #171717',
      }}
    >
      <span>
        {offline
          ? 'Offline — cached charts & setlists still work'
          : 'Weak internet — retrying requests automatically'}
      </span>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss network notice"
        style={{
          background: 'transparent',
          border: 'none',
          color: '#171717',
          fontWeight: 800,
          cursor: 'pointer',
          padding: '2px 4px',
          lineHeight: 1,
        }}
      >
        ✕
      </button>
    </div>
  );
}
