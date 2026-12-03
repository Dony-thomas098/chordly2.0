'use client';

import React, { useEffect, useState, startTransition } from 'react';
import styles from './mobile-bottom-nav.module.css';

export interface MobileBottomNavProps {
  activeTab: 'home' | 'library' | 'setlists' | 'tools';
  onHome: () => void;
  onLibrary: () => void;
  onSetlists: () => void;
  onTools: () => void;
  fixed?: boolean;
}

export function MobileBottomNav({
  activeTab,
  onHome,
  onLibrary,
  onSetlists,
  onTools,
  fixed = false,
}: MobileBottomNavProps) {
  const [pendingTab, setPendingTab] = useState<'home' | 'library' | 'setlists' | 'tools' | null>(null);

  useEffect(() => {
    setPendingTab(null);
  }, [activeTab]);

  const currentTab = pendingTab ?? activeTab;

  const handleSelect = (tab: 'home' | 'library' | 'setlists' | 'tools', action: () => void) => {
    if (tab === currentTab) {
      action();
      return;
    }
    setPendingTab(tab);
    startTransition(() => {
      action();
    });
  };

  return (
    <nav
      className={`${styles.mobileBottomNav} ${fixed ? styles.fixedNav : ''}`}
      aria-label="Mobile Navigation"
    >
      <button
        type="button"
        className={`${styles.bottomNavItem} ${currentTab === 'home' ? styles.activeTab : ''}`}
        onClick={() => handleSelect('home', onHome)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
          <polyline points="9 22 9 12 15 12 15 22"></polyline>
        </svg>
        <span>Home</span>
      </button>

      <button
        type="button"
        className={`${styles.bottomNavItem} ${currentTab === 'library' ? styles.activeTab : ''}`}
        onClick={() => handleSelect('library', onLibrary)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z"></path>
        </svg>
        <span>Library</span>
      </button>

      <button
        type="button"
        className={`${styles.bottomNavItem} ${currentTab === 'setlists' ? styles.activeTab : ''}`}
        onClick={() => handleSelect('setlists', onSetlists)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <line x1="8" y1="6" x2="21" y2="6"></line>
          <line x1="8" y1="12" x2="21" y2="12"></line>
          <line x1="8" y1="18" x2="21" y2="18"></line>
        </svg>
        <span>Setlist</span>
      </button>

      <button
        type="button"
        className={`${styles.bottomNavItem} ${currentTab === 'tools' ? styles.activeTab : ''}`}
        onClick={() => handleSelect('tools', onTools)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <line x1="4" y1="21" x2="4" y2="14"></line>
          <line x1="4" y1="10" x2="4" y2="3"></line>
          <line x1="12" y1="21" x2="12" y2="12"></line>
          <line x1="12" y1="8" x2="12" y2="3"></line>
          <line x1="20" y1="21" x2="20" y2="16"></line>
          <line x1="20" y1="12" x2="20" y2="3"></line>
        </svg>
        <span>Tools</span>
      </button>
    </nav>
  );
}
