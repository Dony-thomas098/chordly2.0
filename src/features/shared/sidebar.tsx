'use client';

import { StudioBrand } from './studio-appearance';

import { capitalizeName } from './display-name';
import { MobileBottomNav } from './mobile-bottom-nav';
import React, { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './sidebar.module.css';
import type { Account, Workspace } from './types';
import { isTestWorkspace } from './types';
import { getAllowedPrintStudios } from '../print/print-permissions';

export interface SidebarProps {
  activeNav: 'home' | 'library' | 'setlists' | 'favorites' | 'bookmarks' | 'print' | 'tools' | 'settings';
  sidebarOpen: boolean;
  onCloseSidebar: () => void;
  onNavigateHome: () => void;
  onNavigateLibrary: () => void;
  onNavigateSetlists: () => void;
  onNavigateFavorites?: () => void;
  onNavigateBookmarks?: () => void;
  onNavigateTools?: () => void;
  onPrint?: () => void;
  activeWorkspace: Workspace;
  account?: Account | null;
  onSelectWorkspace?: (workspace: Workspace) => void;
  onOpenCreateJoinBand?: (tab?: 'create' | 'join') => void;
  onOpenManageBand?: (workspace: Workspace) => void;
  showAreaSwitcher?: boolean;
  currentArea?: 'chords' | 'lyrics';
  onAreaChange?: (area: 'chords' | 'lyrics') => void;
  onDeleteBand?: (workspace: Workspace) => Promise<void> | void;
  onLeaveBand?: (workspace: Workspace) => Promise<void> | void;
  onOpenLiveSync?: () => void;
  liveSessionActive?: boolean;
}

type SharedSidebarProps = Omit<SidebarProps, 'activeNav' | 'sidebarOpen' | 'onCloseSidebar'>;

const StudioNavigation = createContext<SharedSidebarProps | null>(null);

export const StudioNavigationProvider = StudioNavigation.Provider;

export function StudioSidebarPage({ activeNav, children }: { activeNav: SidebarProps['activeNav']; children: ReactNode }) {
  const navigation = useContext(StudioNavigation);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  if (!navigation) return children;

  return (
    <div className={styles.sidebarPage}>
      <Sidebar {...navigation} activeNav={activeNav} sidebarOpen={sidebarOpen} onCloseSidebar={() => setSidebarOpen(false)} />
      <div className={styles.sidebarPageMain}>
        <header className={styles.sidebarPageMobileHeader}>
          <button type="button" className={styles.sidebarPageToggle} aria-label="Open studio navigation" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(true)}>
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <StudioBrand />
        </header>
        <div className={styles.sidebarPageContent}>{children}</div>
        {activeNav === 'tools' && navigation.onNavigateTools && (
          <MobileBottomNav
            activeTab="tools"
            onHome={navigation.onNavigateHome}
            onLibrary={navigation.onNavigateLibrary}
            onSetlists={navigation.onNavigateSetlists}
            onTools={navigation.onNavigateTools}
          />
        )}
      </div>
    </div>
  );
}

export function Sidebar({
  activeNav,
  sidebarOpen,
  onCloseSidebar,
  onNavigateHome,
  onNavigateLibrary,
  onNavigateSetlists,
  onNavigateFavorites,
  onNavigateBookmarks,
  onNavigateTools: navigateTools,
  onPrint: openPrint,
  activeWorkspace,
  account,
  onSelectWorkspace,
  onOpenCreateJoinBand,
  onOpenManageBand,
  showAreaSwitcher = false,
  currentArea = 'chords',
  onAreaChange,
  onDeleteBand,
  onLeaveBand,
  onOpenLiveSync,
  liveSessionActive: liveSessionActiveProp,
}: SidebarProps) {
  const navigation = useContext(StudioNavigation);
  const onNavigateTools = navigateTools ?? navigation?.onNavigateTools;
  const onPrint = openPrint ?? navigation?.onPrint;
  const liveSessionActive = liveSessionActiveProp ?? navigation?.liveSessionActive ?? false;
  const [isWorkspaceMenuOpen, setIsWorkspaceMenuOpen] = useState(false);
  const [bandConfirmModal, setBandConfirmModal] = useState<{ action: 'delete' | 'leave'; band: Workspace } | null>(null);
  const [bandConfirmText, setBandConfirmText] = useState('');
  const [bandConfirmBusy, setBandConfirmBusy] = useState(false);

  const rawWorkspaces = account?.workspaces && account.workspaces.length > 0 ? account.workspaces : [activeWorkspace];
  const workspaces = rawWorkspaces.filter((w) => !isTestWorkspace(w.name, w.id));
  const personalWorkspace = workspaces.find((w) => w.kind === 'personal') || null;
  const bandWorkspaces = workspaces.filter((w) => w.kind === 'band');

  const isBandViewer =
    activeWorkspace.kind === 'band' && activeWorkspace.member_role === 'viewer';
  const canOpenPrint = getAllowedPrintStudios(activeWorkspace).length > 0;

  const isOwnerOrAdmin =
    activeWorkspace.kind === 'band' &&
    (activeWorkspace.member_role === 'owner' ||
      activeWorkspace.member_role === 'admin' ||
      (account?.userId && activeWorkspace.owner_id === account.userId) ||
      (account?.email && activeWorkspace.owner_id === account.email));

  return (
    <>
      {/* Mobile Drawer Backdrop — closes sidebar when clicking on the outside */}
      {sidebarOpen && (
        <div
          className={styles.sidebarBackdrop}
          onClick={onCloseSidebar}
          aria-hidden="true"
        />
      )}

      {/* Unified Side Dashboard */}
      <aside
        className={`${styles.sidebar} ${sidebarOpen ? styles.sidebarOpen : ''}`}
        aria-label="Main Navigation"
      >
        {/* Brand Logo */}
        <div className={styles.brandRow}>
          <button className={styles.brandButton} type="button" onClick={() => { onCloseSidebar(); onNavigateHome(); }}>
            <StudioBrand />
          </button>
        </div>

        {/* Dual-Area Switcher (Visible to Band Owner & Dual-Area Members, Hidden for Single-Area Members) */}
        {showAreaSwitcher && (
          <div className={styles.areaSwitcherSection}>
            <div className={styles.areaSwitcherLabel}>Band Area</div>
            <div className={styles.areaSegmentGroup}>
              <button
                type="button"
                className={`${styles.areaSegmentBtn} ${currentArea === 'chords' ? styles.areaSegmentActive : ''}`}
                onClick={() => onAreaChange && onAreaChange('chords')}
                title="Switch to Chords Area"
              >
                <span className={styles.areaSegmentIcon}>🎸</span>
                <span>Chords</span>
              </button>
              <button
                type="button"
                className={`${styles.areaSegmentBtn} ${currentArea === 'lyrics' ? styles.areaSegmentActive : ''}`}
                onClick={() => onAreaChange && onAreaChange('lyrics')}
                title="Switch to Lyrics Area"
              >
                <span className={styles.areaSegmentIcon}>📜</span>
                <span>Lyrics</span>
              </button>
            </div>
          </div>
        )}

        {/* Primary Navigation Destinations */}
        <nav className={styles.navSection}>
          <button
            type="button"
            className={`${styles.navItem} ${activeNav === 'home' ? styles.navItemActive : ''}`}
            aria-current={activeNav === 'home' ? 'page' : undefined}
            onClick={() => {
              onCloseSidebar();
              onNavigateHome();
            }}
          >
            <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              <polyline points="9 22 9 12 15 12 15 22" />
            </svg>
            <span>Home</span>
          </button>

          <button
            type="button"
            className={`${styles.navItem} ${activeNav === 'library' ? styles.navItemActive : ''}`}
            aria-current={activeNav === 'library' ? 'page' : undefined}
            onClick={() => {
              onCloseSidebar();
              onNavigateLibrary();
            }}
          >
            <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            </svg>
            <span>Library</span>
          </button>

          <button
            type="button"
            className={`${styles.navItem} ${activeNav === 'setlists' ? styles.navItemActive : ''}`}
            aria-current={activeNav === 'setlists' ? 'page' : undefined}
            onClick={() => {
              onCloseSidebar();
              onNavigateSetlists();
            }}
          >
            <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
            <span>Setlists</span>
          </button>

          {onNavigateFavorites && (
            <button
              type="button"
              className={`${styles.navItem} ${activeNav === 'favorites' ? styles.navItemActive : ''}`}
            aria-current={activeNav === 'favorites' ? 'page' : undefined}
              onClick={() => {
                onCloseSidebar();
                onNavigateFavorites();
              }}
            >
              <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
              </svg>
              <span>Favorites</span>
            </button>
          )}

          {onNavigateBookmarks && (
            <button
              type="button"
              className={`${styles.navItem} ${activeNav === 'bookmarks' ? styles.navItemActive : ''}`}
            aria-current={activeNav === 'bookmarks' ? 'page' : undefined}
              onClick={() => {
                onCloseSidebar();
                onNavigateBookmarks();
              }}
            >
              <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
              </svg>
              <span>Bookmarks</span>
            </button>
          )}

          {onNavigateTools && (
            <button
              type="button"
              className={`${styles.navItem} ${activeNav === 'tools' ? styles.navItemActive : ''}`}
            aria-current={activeNav === 'tools' ? 'page' : undefined}
              onClick={() => {
                onCloseSidebar();
                onNavigateTools();
              }}
            >
              <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
              </svg>
              <span>Tools</span>
            </button>
          )}

          {!isBandViewer && onOpenLiveSync && (
            <button
              type="button"
              className={styles.navItem}
              onClick={() => {
                onCloseSidebar();
                onOpenLiveSync();
              }}
            >
              <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" />
                <path d="M16.3 7.7c2.3 2.3 2.3 6.1 0 8.5" />
                <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
                <path d="M7.7 7.7c-2.3 2.3-2.3 6.1 0 8.5" />
                <path d="M4.9 4.9C1 8.8 1 15.1 4.9 19" />
              </svg>
              <span>Live Sync</span>
              {liveSessionActive && (
                <span
                  aria-label="Live Sync active"
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: '#22c55e',
                    boxShadow: '0 0 0 3px rgba(34,197,94,0.25), 0 0 10px #22c55e',
                    marginLeft: 'auto',
                    flexShrink: 0,
                  }}
                />
              )}
            </button>
          )}

          {canOpenPrint && (
            <button
              type="button"
              className={`${styles.navItem} ${activeNav === 'print' ? styles.navItemActive : ''}`}
            aria-current={activeNav === 'print' ? 'page' : undefined}
              onClick={() => {
                onCloseSidebar();
                if (activeNav !== 'print') {
                  if (onPrint) onPrint();
                  else window.print();
                }
              }}
            >
              <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="6 9 6 2 18 2 18 9" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
              <span>Print Studio</span>
            </button>
          )}
        </nav>

        {/* Interactive Workspace Switcher in Side Dashboard */}
        <div className={styles.workspaceSwitcherContainer}>
          {isWorkspaceMenuOpen && (
            <>
              <div
                className={styles.workspaceDropdownBackdrop}
                onClick={() => setIsWorkspaceMenuOpen(false)}
                aria-hidden="true"
              />
              <div className={styles.workspaceDropdown} role="menu">
                <div className={styles.workspaceSectionHeader}>Personal Workspace</div>
                {personalWorkspace ? (
                  <button
                    type="button"
                    className={`${styles.workspaceDropdownItem} ${activeWorkspace.id === personalWorkspace.id ? styles.workspaceDropdownItemActive : ''}`}
                    onClick={() => {
                      if (onSelectWorkspace) onSelectWorkspace(personalWorkspace);
                      setIsWorkspaceMenuOpen(false);
                    }}
                    role="menuitem"
                  >
                    <div className={styles.workspaceItemLeft}>
                      <span className={styles.workspaceItemIcon}>👤</span>
                      <div className={styles.workspaceItemText}>
                        <div className={styles.workspaceItemName}>{personalWorkspace.name}</div>
                        <div className={styles.workspaceItemSub}>Private charts & setlists</div>
                      </div>
                    </div>
                    {activeWorkspace.id === personalWorkspace.id && (
                      <span className={styles.workspaceItemActiveCheck}>✓</span>
                    )}
                  </button>
                ) : (
                  <div className={styles.workspaceEmptyNote}>No personal workspace</div>
                )}

                <div className={styles.workspaceSectionHeader} style={{ marginTop: '0.45rem' }}>
                  Band Workspaces ({bandWorkspaces.length})
                </div>
                {bandWorkspaces.length === 0 ? (
                  <div className={styles.workspaceEmptyNote}>No band workspaces yet</div>
                ) : (
                  bandWorkspaces.map((band) => {
                    const isActive = activeWorkspace.id === band.id;
                    const isAdmin =
                      band.member_role === 'owner' ||
                      band.member_role === 'admin' ||
                      Boolean(account?.userId && band.owner_id === account.userId);

                    return (
                      <div
                        key={band.id}
                        className={`${styles.workspaceBandRow} ${isActive ? styles.workspaceBandRowActive : ''}`}
                      >
                        <button
                          type="button"
                          className={styles.workspaceBandSelectBtn}
                          onClick={() => {
                            if (onSelectWorkspace) onSelectWorkspace(band);
                            setIsWorkspaceMenuOpen(false);
                          }}
                          role="menuitem"
                          title={`Switch to ${band.name}`}
                        >
                          <div className={styles.workspaceItemLeft}>
                            <span className={styles.workspaceItemIcon}>
                              {(band.musical_role === 'singer' || (band as any).musicalRole === 'singer') ? '🎤' : '🎸'}
                            </span>
                            <div className={styles.workspaceItemText}>
                              <div className={styles.workspaceItemName}>{band.name}</div>
                              <div className={styles.workspaceItemSub}>
                                {band.member_role ? band.member_role.toUpperCase() : 'BAND'} • {(band.musical_role === 'singer' || (band as any).musicalRole === 'singer') ? 'Singer' : 'Instrument'}
                              </div>
                            </div>
                          </div>
                          {isActive && (
                            <span className={styles.workspaceItemActiveCheck}>✓</span>
                          )}
                        </button>

                        {/* Admin/Owner gets Delete; Non-admin regular member gets Leave */}
                        {isAdmin ? (
                          <button
                            type="button"
                            className={styles.bandActionDeleteBtn}
                            title={`Delete ${band.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setIsWorkspaceMenuOpen(false);
                              setBandConfirmText('');
                              setBandConfirmModal({ action: 'delete', band });
                            }}
                          >
                            Delete
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={styles.bandActionLeaveBtn}
                            title={`Leave ${band.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setIsWorkspaceMenuOpen(false);
                              setBandConfirmText('');
                              setBandConfirmModal({ action: 'leave', band });
                            }}
                          >
                            Leave
                          </button>
                        )}
                      </div>
                    );
                  })
                )}

                <div className={styles.workspaceDropdownDivider} />

                {/* Create or Join Band */}
                <button
                  type="button"
                  className={styles.workspaceDropdownActionBtn}
                  onClick={() => {
                    setIsWorkspaceMenuOpen(false);
                    if (onOpenCreateJoinBand) onOpenCreateJoinBand('create');
                  }}
                  role="menuitem"
                >
                  <span className={styles.plusIcon}>+</span>
                  <span>Create or Join Band</span>
                </button>

                {/* Manage Band / Band Members (Visible for all members of active band) */}
                {activeWorkspace.kind === 'band' && (
                  <button
                    type="button"
                    className={styles.workspaceDropdownActionBtn}
                    onClick={() => {
                      setIsWorkspaceMenuOpen(false);
                      if (onOpenManageBand) onOpenManageBand(activeWorkspace);
                    }}
                    role="menuitem"
                  >
                    <span>{isOwnerOrAdmin ? '⚙️' : '👥'}</span>
                    <span>
                      {isOwnerOrAdmin
                        ? `Manage ${capitalizeName(activeWorkspace.name)}`
                        : `${capitalizeName(activeWorkspace.name)} Members`}
                    </span>
                  </button>
                )}
              </div>
            </>
          )}

          <button
            type="button"
            className={styles.workspaceTrigger}
            onClick={() => setIsWorkspaceMenuOpen(!isWorkspaceMenuOpen)}
            aria-expanded={isWorkspaceMenuOpen}
            aria-label="Workspace Switcher"
          >
            <div className={styles.workspaceTriggerIcon}>
              {activeWorkspace.kind === 'band'
                ? ((activeWorkspace.musical_role === 'singer' || (activeWorkspace as any).musicalRole === 'singer') ? '🎤' : '🎸')
                : '👤'}
            </div>
            <div className={styles.workspaceTriggerDetails}>
              <span className={styles.workspaceTriggerName}>{capitalizeName(activeWorkspace.name)}</span>
              <div className={styles.workspaceTriggerMeta}>
                <span className={styles.workspaceTriggerKind}>
                  {activeWorkspace.kind === 'band' ? 'Band' : 'Personal'}
                </span>
                {activeWorkspace.member_role && (
                  <span className={styles.workspaceTriggerRole}>
                    {activeWorkspace.member_role}
                  </span>
                )}
              </div>
            </div>
            <svg
              className={`${styles.workspaceChevron} ${isWorkspaceMenuOpen ? styles.workspaceChevronOpen : ''}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
        </div>
      </aside>

      {bandConfirmModal && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sidebar-band-confirm-title"
          onClick={() => {
            if (!bandConfirmBusy) {
              setBandConfirmModal(null);
              setBandConfirmText('');
            }
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(12, 10, 9, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (bandConfirmBusy) return;
              const target = bandConfirmModal.band;
              if (bandConfirmText.trim().toLowerCase() !== target.name.trim().toLowerCase()) return;
              setBandConfirmBusy(true);
              try {
                if (bandConfirmModal.action === 'delete') {
                  if (onDeleteBand) await onDeleteBand(target);
                } else {
                  if (onLeaveBand) await onLeaveBand(target);
                }
                setBandConfirmModal(null);
                setBandConfirmText('');
              } finally {
                setBandConfirmBusy(false);
              }
            }}
            style={{
              width: '100%',
              maxWidth: '420px',
              background: 'var(--nb-paper, #fffefb)',
              color: 'var(--nb-ink, #17120e)',
              border: '1px solid rgba(239, 68, 68, 0.45)',
              borderRadius: '14px',
              padding: '1.25rem 1.35rem',
              boxShadow: '0 20px 56px rgba(0, 0, 0, 0.42)',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <div id="sidebar-band-confirm-title" style={{ fontWeight: 750, fontSize: '1.05rem', color: 'var(--nb-danger-text, #b91c1c)' }}>
              {bandConfirmModal.action === 'delete'
                ? `Delete "${bandConfirmModal.band.name}"?`
                : `Leave "${bandConfirmModal.band.name}"?`}
            </div>
            <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--nb-muted, #57534e)', lineHeight: 1.45 }}>
              {bandConfirmModal.action === 'delete'
                ? 'This will permanently delete this band workspace and all its charts, setlists, and invitations. Personal Workspace content is not affected.'
                : 'You will lose access to this band workspace’s shared charts, lyrics, and setlists until re-invited.'}
            </p>
            <div style={{ fontSize: '0.84rem', color: 'var(--nb-ink, #17120e)' }}>
              Type <strong>{bandConfirmModal.band.name}</strong> to confirm:
            </div>
            <input
              type="text"
              autoFocus
              placeholder={bandConfirmModal.band.name}
              value={bandConfirmText}
              onChange={(e) => setBandConfirmText(e.target.value)}
              style={{
                width: '100%',
                minHeight: '42px',
                padding: '0.55rem 0.8rem',
                borderRadius: '8px',
                border: '1px solid #ef4444',
                background: 'var(--nb-soft, #fafaf9)',
                color: 'var(--nb-ink, #17120e)',
                fontSize: '0.92rem',
                boxSizing: 'border-box',
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem', marginTop: '0.2rem' }}>
              <button
                type="button"
                disabled={bandConfirmBusy}
                onClick={() => {
                  setBandConfirmModal(null);
                  setBandConfirmText('');
                }}
                style={{
                  background: 'var(--nb-soft, #f5f5f4)',
                  border: '1px solid var(--nb-rule, #d6d3d1)',
                  color: 'var(--nb-ink, #17120e)',
                  padding: '0.5rem 0.95rem',
                  borderRadius: '8px',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  bandConfirmBusy ||
                  bandConfirmText.trim().toLowerCase() !== bandConfirmModal.band.name.trim().toLowerCase()
                }
                style={{
                  background: '#dc2626',
                  border: 'none',
                  color: '#ffffff',
                  padding: '0.5rem 1.05rem',
                  borderRadius: '8px',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                  cursor:
                    bandConfirmBusy ||
                    bandConfirmText.trim().toLowerCase() !== bandConfirmModal.band.name.trim().toLowerCase()
                      ? 'not-allowed'
                      : 'pointer',
                  opacity:
                    bandConfirmBusy ||
                    bandConfirmText.trim().toLowerCase() !== bandConfirmModal.band.name.trim().toLowerCase()
                      ? 0.5
                      : 1,
                }}
              >
                {bandConfirmBusy
                  ? (bandConfirmModal.action === 'delete' ? 'Deleting…' : 'Leaving…')
                  : (bandConfirmModal.action === 'delete' ? 'Permanently Delete Band' : 'Confirm Leave Band')}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </>
  );
}
