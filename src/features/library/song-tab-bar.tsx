'use client';

import { capitalizeName } from '../shared/display-name';
import React, { useState, useRef, useEffect, useMemo } from 'react';
import styles from './song-tab-bar.module.css';
import type { LibrarySong } from '../shared/types';

export interface SongTabItem {
  id: string;
  title: string;
  mode: 'chords' | 'lyrics';
  key?: string | null;
  bpm?: string | null;
  folderName?: string;
  song: LibrarySong;
}

export interface SongTabBarProps {
  tabs: SongTabItem[];
  activeTabId: string;
  onSelectTab: (tab: SongTabItem) => void;
  onCloseTab: (tabId: string) => void;
  allSongs: LibrarySong[];
  onOpenSongInTab: (song: LibrarySong) => void;
  onBack?: () => void;
  backLabel?: string;
  showAreaSwitcher?: boolean;
  mode?: 'chords' | 'lyrics';
}

export function SongTabBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  allSongs,
  onOpenSongInTab,
  onBack,
  backLabel = 'Back to Library',
  showAreaSwitcher = true,
  mode = 'chords',
}: SongTabBarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'chords' | 'lyrics'>(
    !showAreaSwitcher && mode ? mode : 'all'
  );
  const searchInputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Synchronize filter when mode changes and area switcher is disabled
  useEffect(() => {
    if (!showAreaSwitcher && mode) {
      setModeFilter(mode);
    }
  }, [showAreaSwitcher, mode]);

  // Auto-focus search input when popover opens
  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 50);
    } else {
      setSearchQuery('');
    }
  }, [searchOpen]);

  // Close search popover on outside click or Escape key
  useEffect(() => {
    if (!searchOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };

    const handleOutsideClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [searchOpen]);

  // Filter songs for the search dropdown
  const filteredSearchResults = useMemo(() => {
    if (!searchOpen) return [];
    const q = searchQuery.toLowerCase().trim();

    return allSongs
      .filter((s) => !s.trashed_at)
      .filter((s) => {
        const isLyrics =
          s.mode === 'lyrics' ||
          (Boolean(s.lyrics) && (!s.content?.sections || (s.content?.sections as any[]).length === 0) && !s.key);

        if (modeFilter === 'chords' && isLyrics) return false;
        if (modeFilter === 'lyrics' && !isLyrics) return false;

        if (!q) return true;
        const matchTitle = s.title.toLowerCase().includes(q);
        const matchKey = (s.key || '').toLowerCase().includes(q);
        const matchLyrics = (s.lyrics || s.content?.text || '').toLowerCase().includes(q);
        return matchTitle || matchKey || matchLyrics;
      })
      .slice(0, 15);
  }, [allSongs, searchQuery, modeFilter, searchOpen]);

  const openTabIds = useMemo(() => new Set(tabs.map((t) => t.id)), [tabs]);

  return (
    <nav className={styles.tabBarContainer} aria-label="Open song tabs">
      {onBack && (
        <button
          type="button"
          className={styles.backBtn}
          onClick={onBack}
          title={backLabel}
          aria-label={backLabel}
        >
          <span className={styles.backArrow}>←</span>
          <span className={styles.backLabelText}>{backLabel.replace('Back to ', '')}</span>
        </button>
      )}

      {/* Google-style horizontal tabs list */}
      <div className={styles.tabsScrollArea} role="tablist">
        {tabs.map((tab, idx) => {
          const isActive = tab.id === activeTabId;
          const nextTab = tabs[idx + 1];
          const isNextActive = nextTab && nextTab.id === activeTabId;
          const showDivider = !isActive && !isNextActive && idx < tabs.length - 1;

          return (
            <React.Fragment key={tab.id}>
              <div
                role="tab"
                aria-selected={isActive}
                className={`${styles.tabItem} ${isActive ? styles.tabItemActive : ''}`}
                onClick={() => onSelectTab(tab)}
                title={`${tab.title} (${tab.mode === 'lyrics' ? 'Lyrics' : 'Chords'})`}
              >
                <span className={styles.tabIcon} aria-hidden="true">
                  {tab.mode === 'lyrics' ? '🎤' : '🎵'}
                </span>
                <span className={styles.tabTitle}>{capitalizeName(tab.title)}</span>
                {tab.key && <span className={styles.tabKeyBadge}>{tab.key}</span>}

                <button
                  type="button"
                  className={styles.tabCloseBtn}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  title={`Close ${tab.title}`}
                  aria-label={`Close ${tab.title}`}
                >
                  ✕
                </button>
              </div>
              {showDivider && <div className={styles.tabDivider} aria-hidden="true" />}
            </React.Fragment>
          );
        })}

        {/* Chrome-style New Tab '+' Button */}
        <button
          type="button"
          className={styles.newTabBtn}
          onClick={() => setSearchOpen((prev) => !prev)}
          title="Open song in new tab (+)"
          aria-label="Open song in new tab"
        >
          +
        </button>
      </div>

      {/* Floating Search & Add Dropdown Popover */}
      {searchOpen && (
        <div ref={popoverRef} className={styles.searchPopover} role="dialog" aria-label="Search and add tab">
          <div className={styles.searchHeader}>
            <input
              ref={searchInputRef}
              type="text"
              className={styles.searchInput}
              placeholder={
                showAreaSwitcher
                  ? 'Search chords or lyrics to open in tab...'
                  : mode === 'lyrics'
                  ? 'Search lyrics to open in tab...'
                  : 'Search chords to open in tab...'
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <button
              type="button"
              className={styles.popoverCloseBtn}
              onClick={() => setSearchOpen(false)}
              aria-label="Close search"
              title="Close"
            >
              ✕
            </button>
          </div>

          {showAreaSwitcher && (
            <div className={styles.filterPills}>
              <button
                type="button"
                className={`${styles.filterPill} ${modeFilter === 'all' ? styles.filterPillActive : ''}`}
                onClick={() => setModeFilter('all')}
              >
                All Songs
              </button>
              <button
                type="button"
                className={`${styles.filterPill} ${modeFilter === 'chords' ? styles.filterPillActive : ''}`}
                onClick={() => setModeFilter('chords')}
              >
                🎵 Chords Only
              </button>
              <button
                type="button"
                className={`${styles.filterPill} ${modeFilter === 'lyrics' ? styles.filterPillActive : ''}`}
                onClick={() => setModeFilter('lyrics')}
              >
                🎤 Lyrics Only
              </button>
            </div>
          )}

          <ul className={styles.resultsList}>
            {filteredSearchResults.length > 0 ? (
              filteredSearchResults.map((song) => {
                const isAlreadyOpen = openTabIds.has(song.id);
                const isLyrics =
                  song.mode === 'lyrics' ||
                  (Boolean(song.lyrics) && (!song.content?.sections || (song.content?.sections as any[]).length === 0) && !song.key);

                return (
                  <li
                    key={song.id}
                    className={styles.resultItem}
                    onClick={() => {
                      onOpenSongInTab(song);
                      setSearchOpen(false);
                    }}
                  >
                    <div className={styles.resultLeft}>
                      <span aria-hidden="true">{isLyrics ? '🎤' : '🎵'}</span>
                      <div>
                        <div className={styles.resultTitle}>{capitalizeName(song.title)}</div>
                        {song.key && !isLyrics && (
                          <div className={styles.resultMeta}>
                            Key: {song.key} {song.bpm ? `• ${song.bpm} BPM` : ''}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className={styles.resultBadges}>
                      {isAlreadyOpen ? (
                        <span className={styles.openedPill}>Opened</span>
                      ) : (
                        <span style={{ fontSize: '0.72rem', color: '#f59e0b', fontWeight: 600 }}>+ Open</span>
                      )}
                    </div>
                  </li>
                );
              })
            ) : (
              <li className={styles.emptyResults}>
                {searchQuery ? `No songs found matching "${searchQuery}"` : 'No songs available in this filter'}
              </li>
            )}
          </ul>
        </div>
      )}
    </nav>
  );
}
