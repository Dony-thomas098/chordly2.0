'use client';

import React, { useState, useEffect } from 'react';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

export interface JoinLiveModalProps {
  isOpen: boolean;
  initialCode?: string | null;
  api: Api;
  onJoined: (session: any) => void;
  onClose: () => void;
}

export function JoinLiveModal({
  isOpen,
  initialCode,
  api,
  onJoined,
  onClose,
}: JoinLiveModalProps) {
  const [code, setCode] = useState(initialCode || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setCode(initialCode || '');
      setError('');
    }
  }, [isOpen, initialCode]);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      setError('Enter a Live Sync session code.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api<{ session: any }>('live/join', { code: trimmed }, 'POST');
      if (res?.session) {
        onJoined(res.session);
      } else {
        setError('This Live Sync has ended. Ask the host for a new code.');
      }
    } catch (err: any) {
      if (err?.status === 410 || err?.status === 404 || err?.code === 'live_session_ended') {
        setError('This Live Sync has ended. Ask the host for a new code.');
      } else if (err?.status === 400) {
        setError('Enter a valid Live Sync session code.');
      } else {
        setError('Could not join Live Sync. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Join Live Sync"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 7500,
        background: 'rgba(0,0,0,0.7)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--nb-surface)',
          border: 'var(--nb-border)',
          borderRadius: 'var(--nb-radius)',
          padding: '1.5rem',
          width: '100%',
          maxWidth: '25rem',
          boxShadow: 'var(--nb-shadow)',
          maxHeight: 'calc(100dvh - 2rem)',
          overflowY: 'auto',
          color: 'var(--nb-ink)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1rem' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--nb-accent-text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
            <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" /><path d="M16.3 7.7c2.3 2.3 2.3 6.1 0 8.5" />
            <circle cx="12" cy="12" r="2" fill="var(--nb-accent-text)" stroke="none" />
            <path d="M7.7 7.7c-2.3 2.3-2.3 6.1 0 8.5" /><path d="M4.9 4.9C1 8.8 1 15.1 4.9 19" />
          </svg>
          <div style={{ flex: 1, marginLeft: '0.7rem' }}>
            <h2 style={{ margin: 0, fontSize: '1rem', color: 'var(--nb-ink)', fontWeight: 700 }}>Join Live Sync</h2>
            <p style={{ margin: 0, fontSize: '0.76rem', color: 'var(--nb-muted)' }}>
              Enter the session code shared by the host
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Join Live Sync"
            style={{ background: 'none', border: 'none', color: 'var(--nb-muted)', cursor: 'pointer', padding: '0.25rem' }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <label style={{ display: 'block', marginBottom: '0.9rem' }}>
            <span style={{ display: 'block', fontSize: '0.78rem', color: 'var(--nb-muted)', marginBottom: '0.35rem' }}>
              Session Code
            </span>
            <input
              type="text"
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. K7M9P2QR"
              maxLength={20}
              disabled={busy}
              style={{
                width: '100%',
                background: 'var(--nb-soft)',
                color: 'var(--nb-ink)',
                border: 'var(--nb-border)',
                borderRadius: 'var(--nb-control-radius)',
                minHeight: 'var(--nb-touch)',
                padding: '0.65rem 0.85rem',
                fontSize: '1.05rem',
                fontWeight: 700,
                letterSpacing: '0.14em',
                textAlign: 'center',
                boxSizing: 'border-box',
              }}
            />
          </label>

          {error && (
            <p role="alert" style={{ color: 'var(--nb-danger-text)', fontSize: '0.82rem', margin: '0 0 0.85rem', lineHeight: 1.4 }}>
              {error}
            </p>
          )}

          <div style={{ display: 'flex', gap: '0.6rem' }}>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              style={{
                flex: 1,
                background: 'var(--nb-soft)',
                color: 'var(--nb-ink)',
                border: 'var(--nb-border)',
                borderRadius: 'var(--nb-control-radius)',
                minHeight: 'var(--nb-touch)',
                padding: '0.6rem',
                fontSize: '0.88rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !code.trim()}
              style={{
                flex: 2,
                background: 'var(--nb-lime)',
                color: 'var(--nb-on-accent)',
                border: '2px solid var(--nb-on-accent)',
                borderRadius: 'var(--nb-control-radius)',
                minHeight: 'var(--nb-touch)',
                padding: '0.6rem',
                fontSize: '0.9rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {busy ? 'Joining…' : 'Join Session'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
