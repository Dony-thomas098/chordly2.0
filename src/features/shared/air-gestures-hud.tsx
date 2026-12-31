'use client';

import React from 'react';
import type { AirGestureState } from './use-air-gestures';

interface AirGesturesHudProps {
  enabled: boolean;
  state: AirGestureState;
  hasSongNav?: boolean;
  onClose: () => void;
}

/**
 * Compact floating HUD showing the mirrored camera preview and active air-gesture status.
 */
export function AirGesturesHud({ enabled, state, hasSongNav = false, onClose }: AirGesturesHudProps) {
  if (!enabled) return null;

  const statusText =
    state.status === 'loading'
      ? 'Starting hand tracker…'
      : state.status === 'error'
      ? state.errorMessage || 'Camera unavailable'
      : state.lastGesture || 'Ready · Show hand';

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        bottom: '4.25rem',
        right: '0.85rem',
        zIndex: 10020,
        width: '188px',
        background: 'rgba(18, 16, 26, 0.94)',
        border: '1.5px solid rgba(183, 239, 22, 0.55)',
        borderRadius: '0.75rem',
        padding: '0.5rem',
        color: '#f5f1df',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.55)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.4rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem' }}>
        <span style={{ fontSize: '0.72rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
          <span
            aria-hidden="true"
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: state.status === 'ready' ? '#22c55e' : state.status === 'error' ? '#ef4444' : '#f59e0b',
              boxShadow: state.status === 'ready' ? '0 0 8px #22c55e' : undefined,
            }}
          />
          Air Gestures
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Turn off Air Gestures"
          style={{
            background: 'rgba(255,255,255,0.1)',
            border: 'none',
            borderRadius: '0.35rem',
            color: '#f5f1df',
            fontSize: '0.7rem',
            fontWeight: 700,
            padding: '0.15rem 0.4rem',
            cursor: 'pointer',
          }}
        >
          Off
        </button>
      </div>

      <video
        ref={state.videoRef}
        playsInline
        muted
        style={{
          width: '100%',
          height: '92px',
          objectFit: 'cover',
          borderRadius: '0.45rem',
          background: '#09090b',
          transform: 'scaleX(-1)',
          display: state.status === 'error' ? 'none' : 'block',
        }}
      />

      <div
        style={{
          fontSize: '0.72rem',
          fontWeight: 700,
          color: state.lastGesture ? '#b7ef16' : state.status === 'error' ? '#fca5a5' : '#e4e4e7',
          textAlign: 'center',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {statusText}
      </div>

      <div style={{ fontSize: '0.64rem', color: '#a1a1aa', lineHeight: 1.35 }}>
        {hasSongNav && <div>👋 Swipe L/R: Prev / Next</div>}
        <div>☝️ Point High/Low: Scroll</div>
        <div>🤏 Pinch Center: Zoom</div>
      </div>
    </div>
  );
}
