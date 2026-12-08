'use client';

import { ThemeToggle } from '../shared/studio-appearance';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import styles from './settings.module.css';
import {
  clearDownloadedOfflineCopies,
  inspectLocalOfflineData,
  SETTINGS_CATEGORIES,
  type CapoDisplayMode,
  type ChartZoomPreset,
  type OfflineDataSummary,
  type SettingsCategory,
  type UserSettingsPreferences,
} from './user-preferences';
import type { Account, Workspace } from '../shared/types';
import { resolveInstrumentDefault } from '../library/chord-editor/chart-display-context';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

export interface SettingsViewProps {
  account: Account;
  activeWorkspace: Workspace;
  selectedCategory: SettingsCategory | null;
  onSelectCategory: (category: SettingsCategory | null) => void;
  onBackHome: () => void;
  onSignOut: () => void;
  onOpenManageBand?: (ws: Workspace) => void;
  userPrefs: UserSettingsPreferences;
  saveStatus: 'idle' | 'saving' | 'saved' | 'error';
  saveError: string;
  onUpdatePrefs: (patch: Partial<UserSettingsPreferences>) => Promise<boolean>;
  onRetrySave: () => Promise<boolean>;
  api: Api;
  songsCount: number;
  setlistsCount: number;
}

export function SettingsView({
  account,
  activeWorkspace,
  selectedCategory,
  onSelectCategory,
  onBackHome,
  onSignOut,
  onOpenManageBand,
  userPrefs,
  saveStatus,
  saveError,
  onUpdatePrefs,
  onRetrySave,
  api,
  songsCount,
  setlistsCount,
}: SettingsViewProps) {
  const activeCategory: SettingsCategory = selectedCategory ?? 'profile';
  const showDetailOnMobile = selectedCategory !== null;

  const initialDisplayName = useMemo(() => {
    if (userPrefs.displayName?.trim()) return userPrefs.displayName.trim();
    if (account.displayName?.trim()) return account.displayName.trim();
    return account.email.split('@')[0] || 'Musician';
  }, [userPrefs.displayName, account.displayName, account.email]);

  const [displayNameInput, setDisplayNameInput] = useState(initialDisplayName);
  const initialMusicProfile = userPrefs.musicProfile ?? account.musicProfile;
  const [musicRole, setMusicRole] = useState(initialMusicProfile?.role ?? '');
  const [instrument, setInstrument] = useState(initialMusicProfile?.role === 'instrument' ? initialMusicProfile.instrument : '');
  useEffect(() => {
    setDisplayNameInput(initialDisplayName);
  }, [initialDisplayName]);

  const [offlineSummary, setOfflineSummary] = useState<OfflineDataSummary>(() =>
    inspectLocalOfflineData(activeWorkspace.id)
  );
  const [confirmClearOffline, setConfirmClearOffline] = useState(false);
  const [clearFeedback, setClearFeedback] = useState('');
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);

  const wakeLockSupported =
    typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  useEffect(() => {
    setOfflineSummary(inspectLocalOfflineData(activeWorkspace.id));
  }, [activeWorkspace.id, activeCategory]);

  const initials = useMemo(() => {
    const parts = initialDisplayName.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return initialDisplayName.slice(0, 2).toUpperCase() || 'CH';
  }, [initialDisplayName]);

  const handleMobileBackToList = () => {
    if (typeof window !== 'undefined' && window.history.length > 1 && selectedCategory) {
      window.history.back();
    } else {
      onSelectCategory(null);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = displayNameInput.trim();
    if (!trimmed || (musicRole === 'instrument' && !instrument.trim())) return;
    const musicProfile = musicRole === 'instrument'
      ? { role: 'instrument' as const, instrument: instrument.trim() }
      : musicRole === 'singer' ? { role: 'singer' as const } : undefined;
    await onUpdatePrefs({ displayName: trimmed, ...(musicProfile ? { musicProfile } : {}) });
  };

  const handleConfirmClearOffline = () => {
    const removed = clearDownloadedOfflineCopies(activeWorkspace.id);
    setConfirmClearOffline(false);
    setOfflineSummary(inspectLocalOfflineData(activeWorkspace.id));
    setClearFeedback(
      removed > 0
        ? `Cleared ${removed} downloaded offline ${removed === 1 ? 'copy' : 'copies'}. Drafts and library originals were preserved.`
        : 'No downloaded offline copies to clear.'
    );
  };

  const handleDeleteAccount = async () => {
    setDeletingAccount(true);
    setDeleteAccountError(null);
    try {
      await api('account', undefined, 'DELETE');
      setConfirmDeleteAccount(false);
      await onSignOut();
    } catch {
      setDeleteAccountError('Account deletion failed. Your account and session remain active — please try again.');
    } finally {
      setDeletingAccount(false);
    }
  };

  const hasDrafts =
    offlineSummary.hasActiveEditDraft ||
    offlineSummary.draftHistoryCount > 0 ||
    offlineSummary.hasLiveEditDrafts ||
    offlineSummary.hasNewSongDraft;

  return (
    <div className={styles.shell}>
      <div className={styles.mainArea}>
        {/* Top Bar */}
        <header className={styles.topBar}>
          <div className={styles.topBarLeft}>
            {showDetailOnMobile ? (
              <button
                type="button"
                className={`${styles.mobileBackBtn} ${styles.mobileOnly}`}
                onClick={handleMobileBackToList}
              >
                ← Settings
              </button>
            ) : (
              <button
                type="button"
                className={`${styles.mobileBackBtn} ${styles.mobileOnly}`}
                onClick={onBackHome}
              >
                ← Home
              </button>
            )}
            <h1 className={styles.pageTitle}>
              {showDetailOnMobile
                ? SETTINGS_CATEGORIES.find((c) => c.id === activeCategory)?.label ?? 'Settings'
                : 'Settings'}
            </h1>
          </div>

          <ThemeToggle />
          <div role="status" aria-live="polite">
            {saveStatus === 'saving' && (
              <span className={styles.statusPill}>Saving…</span>
            )}
            {saveStatus === 'saved' && (
              <span className={`${styles.statusPill} ${styles.statusSaved}`}>Saved</span>
            )}
            {saveStatus === 'error' && (
              <span className={`${styles.statusPill} ${styles.statusError}`}>
                <span>{saveError || 'Save failed'}</span>
                <button type="button" className={styles.retryBtn} onClick={() => void onRetrySave()}>
                  Retry
                </button>
              </span>
            )}
          </div>
        </header>

        {/* Category List + Detail Pane */}
        <div className={styles.workspaceGrid}>
          <nav
            aria-label="Settings categories"
            className={`${styles.categoryPane} ${showDetailOnMobile ? styles.hideOnMobileDetail : ''}`}
          >
            <div className={styles.profileSummaryCard}>
              <div className={styles.avatarBadge}>{initials}</div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 750, color: 'var(--nb-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {initialDisplayName}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--nb-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {account.email}
                </div>
              </div>
            </div>

            {SETTINGS_CATEGORIES.map((cat) => {
              const isSelected = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onSelectCategory(cat.id)}
                  aria-current={isSelected ? 'page' : undefined}
                  className={`${styles.categoryBtn} ${isSelected ? styles.categoryBtnActive : ''}`}
                >
                  <span className={styles.categoryLabel}>{cat.label}</span>
                  <span className={styles.categoryDesc}>{cat.description}</span>
                </button>
              );
            })}
          </nav>

          <main
            className={`${styles.detailPane} ${!showDetailOnMobile ? styles.hideOnMobileList : ''}`}
          >
            <div className={styles.detailInner}>
              {activeCategory === 'profile' && (
                <>
                  <div>
                    <h2 className={styles.detailHeading}>My Profile</h2>
                    <p className={styles.detailSubheading}>
                      Signed-in account details and workspace shortcuts.
                    </p>
                  </div>

                  <form className={styles.card} onSubmit={handleSaveProfile}>
                    <label className={styles.fieldLabel}>
                      Email
                      <input
                        type="email"
                        value={account.email}
                        readOnly
                        disabled
                        className={styles.textInput}
                      />
                    </label>

                    <label className={styles.fieldLabel}>
                      Display Name
                      <input
                        type="text"
                        value={displayNameInput}
                        onChange={(e) => setDisplayNameInput(e.target.value)}
                        maxLength={120}
                        className={styles.textInput}
                      />
                    </label>

                    <label className={styles.fieldLabel}>
                      Musical role
                      <select
                        className={styles.textInput}
                        value={musicRole}
                        onChange={(event) => {
                          const role = event.currentTarget.value;
                          setMusicRole(role === 'instrument' || role === 'singer' ? role : '');
                        }}
                      >
                        <option value="" disabled={Boolean(initialMusicProfile)}>Choose a role</option>
                        <option value="singer">Singer</option>
                        <option value="instrument">Instrumentalist</option>
                      </select>
                    </label>

                    {musicRole === 'instrument' && (
                      <label className={styles.fieldLabel}>
                        Instrument
                        <input
                          className={styles.textInput}
                          value={instrument}
                          onChange={(event) => setInstrument(event.currentTarget.value)}
                          placeholder="e.g. Keyboard / Piano"
                          maxLength={80}
                          required
                        />
                      </label>
                    )}

                    <div>
                      <button
                        type="submit"
                        className={styles.primaryBtn}
                        disabled={!displayNameInput.trim() || (musicRole === 'instrument' && !instrument.trim()) || saveStatus === 'saving'}
                      >
                        Save Profile
                      </button>
                    </div>
                  </form>

                  {activeWorkspace.kind === 'band' && (
                    <div className={styles.card}>
                      <h3 className={styles.cardTitle}>My Band Profile</h3>
                      <p className={styles.cardHelp}>
                        Active band: <strong>{activeWorkspace.name}</strong> · Role:{' '}
                        <strong>{activeWorkspace.member_role || 'member'}</strong> · Instrument:{' '}
                        <strong>{activeWorkspace.instrument || resolveInstrumentDefault(activeWorkspace.instrument)}</strong>
                      </p>
                      {onOpenManageBand && (
                        <div>
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            onClick={() => onOpenManageBand(activeWorkspace)}
                          >
                            My band profile & Manage Band
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className={styles.card}>
                    <div className={styles.rowBetween}>
                      <div>
                        <h3 className={styles.cardTitle}>Session</h3>
                        <p className={styles.cardHelp}>Sign out of Chordly Studio on this device.</p>
                      </div>
                      <button type="button" className={styles.dangerBtn} onClick={onSignOut}>
                        Sign Out
                      </button>
                    </div>
                  </div>
                </>
              )}

              {activeCategory === 'charts' && (
                <>
                  <div>
                    <h2 className={styles.detailHeading}>Chord Charts</h2>
                    <p className={styles.detailSubheading}>
                      Personal diagram defaults and chart reading preferences.
                    </p>
                  </div>

                  <div className={styles.card}>
                    <h3 className={styles.cardTitle}>Default chord diagram</h3>
                    <p className={styles.cardHelp}>
                      Applies to your personal workspace and stays in sync with the chord popup switch.
                      Band charts use your band instrument.
                    </p>
                    <div className={styles.segmentedGroup} role="group" aria-label="Default chord diagram">
                      {(['piano', 'guitar'] as const).map((inst) => {
                        const isActive = userPrefs.preferredInstrument === inst;
                        return (
                          <button
                            key={inst}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => void onUpdatePrefs({ preferredInstrument: inst })}
                            className={`${styles.segmentBtn} ${isActive ? styles.segmentBtnActive : ''}`}
                          >
                            {inst === 'guitar' ? 'Guitar' : 'Piano'}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className={styles.card}>
                    <h3 className={styles.cardTitle}>Capo chord display</h3>
                    <p className={styles.cardHelp}>
                      Choose whether capoed guitar charts show shapes only or also display the sounding concert chord cue.
                      Per-song capo frets remain saved per song on the chart.
                    </p>
                    <div className={styles.segmentedGroup} role="group" aria-label="Capo chord display">
                      {(
                        [
                          { id: 'shapes_and_concert', label: 'Shapes + concert chords' },
                          { id: 'shapes_only', label: 'Shapes only' },
                        ] as { id: CapoDisplayMode; label: string }[]
                      ).map((opt) => {
                        const isActive = userPrefs.capoDisplayMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => void onUpdatePrefs({ capoDisplayMode: opt.id })}
                            className={`${styles.segmentBtn} ${isActive ? styles.segmentBtnActive : ''}`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className={styles.card}>
                    <h3 className={styles.cardTitle}>Default chart size</h3>
                    <p className={styles.cardHelp}>
                      Sets the starting zoom in Chart Viewer and Live Sync Performance.
                    </p>
                    <div className={styles.segmentedGroup} role="group" aria-label="Default chart size">
                      {(
                        [
                          { id: 'compact', label: 'Compact (85%)' },
                          { id: 'standard', label: 'Standard (100%)' },
                          { id: 'large', label: 'Large (115%)' },
                        ] as { id: ChartZoomPreset; label: string }[]
                      ).map((opt) => {
                        const isActive = userPrefs.defaultChartZoom === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => void onUpdatePrefs({ defaultChartZoom: opt.id })}
                            className={`${styles.segmentBtn} ${isActive ? styles.segmentBtnActive : ''}`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {activeCategory === 'live-sync' && (
                <>
                  <div>
                    <h2 className={styles.detailHeading}>Live Sync</h2>
                    <p className={styles.detailSubheading}>
                      Personal Live Sync recovery and stage display behavior.
                    </p>
                  </div>

                  <div className={styles.card}>
                    <label className={styles.toggleRow}>
                      <div>
                        <div className={styles.cardTitle}>Show recovery prompt</div>
                        <p className={styles.cardHelp}>
                          Show a one-tap rejoin banner when a band Live Sync session is active.
                          Home’s Rejoin Live Sync button remains available while the server confirms access.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        className={styles.toggleInput}
                        checked={userPrefs.showRecoveryPrompt}
                        onChange={(e) => void onUpdatePrefs({ showRecoveryPrompt: e.target.checked })}
                      />
                    </label>
                  </div>

                  <div className={styles.card}>
                    <label className={styles.toggleRow}>
                      <div>
                        <div className={styles.cardTitle}>Keep screen awake</div>
                        <p className={styles.cardHelp}>
                          Request a screen wake lock during active Live Sync performance and release it on exit.{' '}
                          {wakeLockSupported
                            ? 'Supported by this browser.'
                            : 'Not supported by this browser.'}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        className={styles.toggleInput}
                        checked={userPrefs.keepScreenAwake}
                        onChange={(e) => void onUpdatePrefs({ keepScreenAwake: e.target.checked })}
                      />
                    </label>
                  </div>

                  <div className={styles.card}>
                    <label className={styles.toggleRow}>
                      <div>
                        <div className={styles.cardTitle}>Remind me to turn on device Focus</div>
                        <p className={styles.cardHelp}>
                          Show a dismissible reminder once when entering Live Sync to turn on Do Not Disturb / Focus in your device settings.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        className={styles.toggleInput}
                        checked={userPrefs.focusReminder}
                        onChange={(e) => void onUpdatePrefs({ focusReminder: e.target.checked })}
                      />
                    </label>
                  </div>
                </>
              )}

              {activeCategory === 'data-offline' && (
                <>
                  <div>
                    <h2 className={styles.detailHeading}>Data & Offline</h2>
                    <p className={styles.detailSubheading}>
                      Local workspace copies, draft protection, and offline cache management.
                    </p>
                  </div>

                  <div className={styles.card}>
                    <h3 className={styles.cardTitle}>Local storage & sync status</h3>
                    <p className={styles.cardHelp}>
                      Workspace <strong>{activeWorkspace.name}</strong> has{' '}
                      <strong>{songsCount}</strong> {songsCount === 1 ? 'chart' : 'charts'} and{' '}
                      <strong>{setlistsCount}</strong> {setlistsCount === 1 ? 'setlist' : 'setlists'} in library state.
                    </p>
                    <p className={styles.cardHelp}>
                      Downloaded Live Sync offline copies:{' '}
                      <strong>{offlineSummary.cachedLiveCharts.length}</strong>
                    </p>
                    {offlineSummary.cachedLiveCharts.length > 0 && (
                      <ul style={{ margin: 0, paddingLeft: '1.2rem', color: 'var(--nb-muted)', fontSize: '0.84rem' }}>
                        {offlineSummary.cachedLiveCharts.map((entry) => (
                          <li key={entry.storageKey}>
                            {entry.title}
                            {entry.cachedAt
                              ? ` (cached ${new Date(entry.cachedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
                              : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className={styles.cardHelp}>
                      Unsaved drafts &amp; recovery snapshots:{' '}
                      <strong>
                        {hasDrafts ? 'Protected locally (will not be cleared)' : 'None pending'}
                      </strong>
                    </p>
                  </div>

                  <div className={styles.card}>
                    <h3 className={styles.cardTitle}>Clear downloaded copies</h3>
                    <p className={styles.cardHelp}>
                      Removes downloaded Live Sync offline chart copies for this workspace while keeping library originals, unsynced edits, and live drafts intact.
                    </p>
                    {clearFeedback && (
                      <p role="status" style={{ margin: 0, fontSize: '0.84rem', color: 'var(--nb-success-text)' }}>
                        {clearFeedback}
                      </p>
                    )}
                    {!confirmClearOffline ? (
                      <div>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={offlineSummary.cachedLiveCharts.length === 0}
                          onClick={() => setConfirmClearOffline(true)}
                        >
                          Clear downloaded copies
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          onClick={handleConfirmClearOffline}
                        >
                          Confirm clear downloaded copies
                        </button>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => setConfirmClearOffline(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}

              {activeCategory === 'account-privacy' && (
                <>
                  <div>
                    <h2 className={styles.detailHeading}>Account & Privacy</h2>
                    <p className={styles.detailSubheading}>
                      Export your personal workspace data or permanently delete your account.
                    </p>
                  </div>

                  <div className={styles.card}>
                    <h3 className={styles.cardTitle}>Export personal data</h3>
                    <p className={styles.cardHelp}>
                      Download a JSON archive of your personal workspace charts, folders, and setlists.
                    </p>
                    <div>
                      <a
                        href="/api/account/export"
                        download="chordly-personal-export.json"
                        className={styles.secondaryBtn}
                      >
                        Export Personal Data
                      </a>
                    </div>
                  </div>

                  <div className={styles.card}>
                    <h3 className={styles.cardTitle}>Delete account</h3>
                    <p className={styles.cardHelp}>
                      Permanently deletes your account, personal workspace, and any bands you own. This action cannot be undone.
                    </p>
                    {deleteAccountError && (
                      <p role="alert" style={{ color: '#fca5a5', fontSize: '0.84rem', marginBottom: '0.75rem' }}>
                        {deleteAccountError}
                      </p>
                    )}
                    {!confirmDeleteAccount ? (
                      <div>
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          onClick={() => setConfirmDeleteAccount(true)}
                        >
                          Delete Account
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          disabled={deletingAccount}
                          onClick={() => void handleDeleteAccount()}
                        >
                          {deletingAccount ? 'Deleting…' : 'Confirm permanent deletion'}
                        </button>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={deletingAccount}
                          onClick={() => setConfirmDeleteAccount(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}

              {activeCategory === 'about' && (
                <>
                  <div>
                    <h2 className={styles.detailHeading}>About</h2>
                    <p className={styles.detailSubheading}>
                      Chordly Studio legal documents and application details.
                    </p>
                  </div>

                  <div className={styles.card}>
                    <Link href="/privacy" className={styles.linkCard}>
                      <span>Privacy Policy</span>
                      <span>→</span>
                    </Link>
                    <Link href="/terms" className={styles.linkCard}>
                      <span>Terms of Service</span>
                      <span>→</span>
                    </Link>
                    <div className={styles.rowBetween} style={{ paddingTop: '0.35rem' }}>
                      <span style={{ color: 'var(--nb-muted)', fontSize: '0.86rem' }}>App Version</span>
                      <span style={{ color: 'var(--nb-ink)', fontWeight: 700, fontSize: '0.86rem' }}>
                        Chordly Studio v0.1.0
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
