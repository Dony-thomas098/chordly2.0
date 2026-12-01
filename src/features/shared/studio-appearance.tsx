'use client';

import { useSyncExternalStore } from 'react';

const themeKey = 'chordly-studio-theme';
const themeEvent = 'chordly-studio-theme-change';

function getTheme() {
  return document.documentElement.dataset.studioTheme === 'dark';
}

function subscribe(listener: () => void) {
  window.addEventListener(themeEvent, listener);
  return () => window.removeEventListener(themeEvent, listener);
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, getTheme, () => false);
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode';

  function toggleTheme() {
    const theme = getTheme() ? 'light' : 'dark';
    document.documentElement.dataset.studioTheme = theme;
    try { localStorage.setItem(themeKey, theme); } catch {}
    window.dispatchEvent(new Event(themeEvent));
  }

  return (
    <button type="button" className="studio-theme-toggle" aria-label={label} title={label} onClick={toggleTheme}>
      <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {dark
          ? <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0" />
          : <path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11z" />}
      </svg>
    </button>
  );
}

export function StudioBrand() {
  return (
    <span className="studio-brand">
      <img
        src="/assets/chordly_symbol.png"
        alt=""
        aria-hidden="true"
        className="studio-brand-waveform"
        width={249}
        height={274}
      />
      <span className="studio-brand-divider" aria-hidden="true" />
      <span className="studio-brand-text">
        <span className="studio-brand-wordmark">Chordly</span>
        <span className="studio-brand-studio">STUDIO</span>
      </span>
    </span>
  );
}
