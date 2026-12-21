'use client';

import { Activity, useState } from 'react';
import { AuthScreen } from '../auth/auth-screen';
import { CreateJoinBandModal } from '../band/create-join-band-modal';
import { ManageBandModal } from '../band/manage-band-modal';
import { LibraryView } from '../library/library-view';
import type { ChordChartData } from '../library/chord-editor/chord-types';
import { JoinLiveModal } from '../live/join-live-modal';
import { LivePerformanceViewer } from '../live/live-performance-viewer';
import { LiveRecoveryBanner, type LiveNotificationSession } from '../live/live-recovery-banner';
import { LiveSessionManager } from '../live/live-session-manager';
import { SetlistView } from '../setlists/setlist-view';
import { SettingsView } from '../settings/settings-view';
import { BookmarksView } from '../bookmarks/bookmarks-view';
import { FavoritesView } from '../favorites/favorites-view';
import { PrintStudioView } from '../print/print-studio-view';
import { ToolsView } from '../tools/tools-view';
import { HomePage } from './homepage';
import { NeoBrutalistSplash } from './neo-brutalist-splash';
import { StudioNavigationProvider, StudioSidebarPage } from './sidebar';
import type { StudioRouteState } from './studio-routes';
import { api, loadAccount, StudioProvider, useStudio } from './studio-store';

function StudioViewComposer() {
  const s = useStudio();
  const [importedDraft, setImportedDraft] = useState<{ account: string; workspace: string; chart: ChordChartData } | null>(null);
  const [activeBandLiveSession, setActiveBandLiveSession] = useState<LiveNotificationSession | null>(null);

  if (s.loading) {
    return <NeoBrutalistSplash />;
  }

  if (!s.account) {
    return (
      <AuthScreen
        api={api}
        mockAuthEnabled={s.mockAuthEnabled}
        onSuccess={async () => {
          const { account: loadedAcc, mockAuthEnabled: allowMock } = await loadAccount();
          s.completeSignIn(loadedAcc, allowMock);
        }}
        initialFailure={s.failure}
        initialNotice={s.pendingLiveCode ? 'Sign in to join Live Sync.' : s.notice}
      />
    );
  }

  const activeImportDraft = importedDraft?.account === s.account.userId && importedDraft.workspace === s.activeWorkspace.id
    ? importedDraft.chart : undefined;
  const isEditingImport = s.currentScreen === 'library' && s.initialAction === 'newSong' && Boolean(activeImportDraft);
  const effectiveRejoinSession =
    s.rejoinGuestSession ||
    (!s.liveViewerOpen && s.liveViewerSession ? s.liveViewerSession : null) ||
    activeBandLiveSession;

  return (
    <StudioNavigationProvider value={{
      activeWorkspace: s.activeWorkspace,
      account: s.account,
      showAreaSwitcher: s.showAreaSwitcher,
      currentArea: s.libraryMode,
      onAreaChange: s.handleModeChange,
      onNavigateHome: s.handleBackHome,
      onNavigateLibrary: () => s.handleOpenLibrary(),
      onNavigateSetlists: () => s.handleOpenSetlists(),
      onNavigateFavorites: s.handleOpenFavorites,
      onNavigateBookmarks: s.handleOpenBookmarks,
      onNavigateTools: () => {
        if (s.currentScreen !== 'tools' || s.currentToolId) s.handleOpenTools();
      },
      onPrint: () => s.handleOpenPrintStudio({ studioType: s.libraryMode }),
      onSelectWorkspace: s.handleSelectWorkspace,
      onOpenCreateJoinBand: (tab = 'create') => {
        s.setCreateJoinTab(tab);
        s.setIsCreateJoinOpen(true);
      },
      onOpenManageBand: (workspace) => {
        s.setManagingWorkspace(workspace);
        s.setIsManageBandOpen(true);
      },
      onDeleteBand: s.handleDeleteBand,
      onLeaveBand: s.handleLeaveBand,
      onOpenLiveSync: s.handleOpenLiveSync,
      liveSessionActive: Boolean(effectiveRejoinSession),
    }}>
      {s.pendingLegacyImport && (
        <div
          role="dialog"
          aria-label="Unverified local data detected"
          style={{
            position: 'fixed',
            bottom: '1rem',
            right: '1rem',
            zIndex: 9998,
            maxWidth: '420px',
            background: '#1e1b2e',
            color: '#f8fafc',
            border: '1px solid #6366f1',
            borderRadius: '0.65rem',
            padding: '0.85rem 1rem',
            boxShadow: '0 10px 25px rgba(0,0,0,0.45)',
            fontSize: '0.84rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.55rem',
          }}
        >
          <strong>Unverified browser data found</strong>
          <span>
            This browser has legacy local data ({s.pendingLegacyImport.songsCount} songs, {s.pendingLegacyImport.foldersCount} folders) without verified account ownership. Would you like to import it into your Personal Workspace or discard it?
          </span>
          <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={s.discardLegacyImport}
              style={{
                background: 'transparent',
                border: '1px solid rgba(255,255,255,0.3)',
                color: '#f8fafc',
                borderRadius: '0.4rem',
                padding: '0.35rem 0.7rem',
                cursor: 'pointer',
                fontSize: '0.78rem',
              }}
            >
              Discard
            </button>
            <button
              type="button"
              onClick={s.confirmLegacyImport}
              style={{
                background: '#4f46e5',
                border: 'none',
                color: '#ffffff',
                borderRadius: '0.4rem',
                padding: '0.35rem 0.75rem',
                cursor: 'pointer',
                fontSize: '0.78rem',
                fontWeight: 600,
              }}
            >
              Import to My Account
            </button>
          </div>
        </div>
      )}
      {(s.isSigningOut || s.signOutError) && (
        <div
          role="alert"
          style={{
            position: 'fixed',
            top: '0.75rem',
            right: '0.75rem',
            zIndex: 9999,
            maxWidth: '420px',
            background: s.signOutError ? '#7f1d1d' : '#1e1b4b',
            color: '#f8fafc',
            border: `1px solid ${s.signOutError ? '#f87171' : '#818cf8'}`,
            borderRadius: '0.6rem',
            padding: '0.75rem 1rem',
            boxShadow: '0 10px 25px rgba(0,0,0,0.45)',
            fontSize: '0.85rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
          }}
        >
          <span>{s.isSigningOut ? 'Signing out and revoking server session…' : s.signOutError}</span>
          {s.signOutError && (
            <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={s.clearSignOutError}
                style={{
                  background: 'transparent',
                  border: '1px solid rgba(255,255,255,0.35)',
                  color: '#f8fafc',
                  borderRadius: '0.4rem',
                  padding: '0.3rem 0.65rem',
                  cursor: 'pointer',
                  fontSize: '0.78rem',
                }}
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={() => void s.handleSignOut()}
                style={{
                  background: '#dc2626',
                  border: 'none',
                  color: '#ffffff',
                  borderRadius: '0.4rem',
                  padding: '0.3rem 0.75rem',
                  cursor: 'pointer',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                }}
              >
                Retry Sign Out
              </button>
            </div>
          )}
        </div>
      )}
      {s.liveViewerOpen && s.liveViewerSession && (
        <LivePerformanceViewer
          activeWorkspace={s.activeWorkspace}
          api={api}
          initialSession={s.liveViewerSession}
          allSongs={s.songs}
          musicalRole={s.activeWorkspace.musical_role}
          keepScreenAwake={s.userPrefs.keepScreenAwake}
          focusReminder={s.userPrefs.focusReminder}
          defaultChartZoom={s.userPrefs.defaultChartZoom}
          onExit={() => s.setLiveViewerOpen(false)}
          onSessionEnded={() => {
            s.setLiveViewerOpen(false);
            s.setLiveViewerSession(null);
            s.setRejoinGuestSession(null);
            setActiveBandLiveSession(null);
          }}
          onHostEndedForGuest={() => {
            s.setLiveViewerOpen(false);
            s.setLiveViewerSession(null);
            s.setRejoinGuestSession(null);
            setActiveBandLiveSession(null);
            s.setCurrentScreen('home');
            s.setLiveNotice('The host ended Live Sync.');
          }}
        />
      )}

      <JoinLiveModal
        isOpen={s.showJoinLiveModal && !s.liveViewerOpen}
        initialCode={s.pendingLiveCode}
        api={api}
        onJoined={(session) => {
          s.setShowJoinLiveModal(false);
          s.setPendingLiveCode(null);
          try { sessionStorage.removeItem('chordly_pending_live_code'); } catch {}
          s.setLiveNotice('');
          s.setLiveViewerSession(session);
          s.setRejoinGuestSession(session);
          s.setLiveViewerOpen(true);
        }}
        onClose={() => {
          s.setShowJoinLiveModal(false);
          s.setPendingLiveCode(null);
          try { sessionStorage.removeItem('chordly_pending_live_code'); } catch {}
        }}
      />

      {!s.liveViewerOpen && s.sessionVerified && (
        <LiveRecoveryBanner
          activeWorkspace={s.activeWorkspace.kind === 'band' ? s.activeWorkspace : null}
          api={api}
          suppress={s.showLiveManager}
          showRecoveryPrompt={s.userPrefs.showRecoveryPrompt}
          onSessionStatusChange={setActiveBandLiveSession}
          onRecover={(_sessionId, _isHost, fullSession) => {
            if (fullSession && fullSession.revision !== undefined) {
              s.setLiveViewerSession(fullSession);
              s.setLiveViewerOpen(true);
              s.setShowLiveManager(false);
            } else {
              s.setShowLiveManager(true);
            }
          }}
        />
      )}

      {s.showLiveManager && !s.liveViewerOpen && (
        <LiveSessionManager
          key={s.activeWorkspace.id}
          activeWorkspace={s.activeWorkspace}
          api={api}
          setlists={s.setlists}
          songs={s.songs}
          folders={s.folders}
          initialSetlist={s.liveInitialSetlist}
          initialQueuedSongIds={s.liveInitialSongIds}
          onSaveSetlist={s.handleSaveQuickSetAsSetlist}
          onEnterPerformance={(session) => {
            s.setLiveViewerSession(session);
            if ((session as any)?.isGuest) s.setRejoinGuestSession(session);
            s.setLiveViewerOpen(true);
            s.setShowLiveManager(false);
          }}
          onClose={() => {
            s.setShowLiveManager(false);
            s.setLiveInitialSetlist(null);
            s.setLiveInitialSongIds(null);
          }}
        />
      )}

      {/* Keep the source file and review form available when the imported editor is dismissed. */}
      <Activity mode={isEditingImport ? 'hidden' : 'visible'}>
      {!s.liveViewerOpen && (s.currentScreen === 'home' || isEditingImport) && (
        <HomePage
          account={s.account}
          activeWorkspace={s.activeWorkspace}
          mode={s.libraryMode}
          showAreaSwitcher={s.showAreaSwitcher}
          canManageArea={s.canManageCurrentArea}
          onSelectWorkspace={s.handleSelectWorkspace}
          onModeChange={s.handleModeChange}
          onOpenLibrary={s.handleOpenLibrary}
          onImportChart={(chart) => {
            setImportedDraft({ account: s.account!.userId, workspace: s.activeWorkspace.id, chart });
            s.handleOpenLibrary(null, 'newSong');
          }}
          onCreateSong={s.handleCreateSong}
          onCreateFolder={s.handleCreateFolder}
          onOpenSetlists={s.handleOpenSetlists}
          onOpenFavorites={s.handleOpenFavorites}
          onOpenBookmarks={s.handleOpenBookmarks}
          onOpenSong={s.handleOpenSong}
          api={api}
          onSignOut={s.handleSignOut}
          onOpenCreateJoinBand={(tab) => {
            s.setCreateJoinTab(tab || 'create');
            s.setIsCreateJoinOpen(true);
          }}
          onOpenManageBand={(ws) => {
            s.setManagingWorkspace(ws);
            s.setIsManageBandOpen(true);
          }}
          onDeleteBand={s.handleDeleteBand}
          onLeaveBand={s.handleLeaveBand}
          songs={s.songs}
          folders={s.folders}
          setlists={s.setlists}
          recentlyOpened={s.libraryMode === 'lyrics' ? s.recentlyOpenedLyrics : s.recentlyOpenedChords}
          onTrackSongOpen={s.handleTrackRecentlyOpened}
          onCreateSetlist={s.handleCreateSetlist}
          onUpdateFolders={s.handleUpdateFolders}
          onUpdateSongs={s.handleUpdateSongs}
          onDeleteSong={s.handleDeleteSong}
          onOpenLiveSync={s.handleOpenLiveSync}
          onOpenJoinLive={() => s.setShowJoinLiveModal(true)}
          rejoinLiveSession={effectiveRejoinSession}
          onRejoinLive={() => {
            s.setLiveNotice('');
            if (s.rejoinGuestSession) {
              s.setLiveViewerSession(s.rejoinGuestSession);
              s.setLiveViewerOpen(true);
            } else if (s.liveViewerSession) {
              s.setLiveViewerOpen(true);
            } else if (activeBandLiveSession && activeBandLiveSession.revision !== undefined) {
              s.setLiveViewerSession(activeBandLiveSession);
              s.setLiveViewerOpen(true);
            } else {
              s.setShowLiveManager(true);
            }
          }}
          liveNotice={s.liveNotice}
          onDismissLiveNotice={() => s.setLiveNotice('')}
          onOpenSettings={() => s.handleOpenSettings()}
          onOpenPrint={() => s.handleOpenPrintStudio({ studioType: s.libraryMode })}
          onOpenTools={s.handleOpenTools}
        />
      )}
      </Activity>

      {!s.liveViewerOpen && s.currentScreen === 'tools' && (
        <StudioSidebarPage activeNav="tools">
          <ToolsView
            activeWorkspace={s.activeWorkspace}
            initialToolId={s.currentToolId}
            initialOpId={s.currentToolOpId}
            onNavigateHome={s.handleBackHome}
            onSelectTool={(toolId, opId) => {
              s.setCurrentToolId(toolId);
              s.setCurrentToolOpId(opId ?? null);
              if (typeof window !== 'undefined') {
                const nextUrl = toolId
                  ? opId
                    ? `/tools/${toolId}?op=${encodeURIComponent(opId)}`
                    : `/tools/${toolId}`
                  : '/tools';
                window.history.replaceState({ chordlyNavGuard: true }, '', nextUrl);
              }
            }}
          />
        </StudioSidebarPage>
      )}

      {!s.liveViewerOpen && s.currentScreen === 'settings' && (
        <StudioSidebarPage activeNav="settings">
          <SettingsView
            account={s.account}
            activeWorkspace={s.activeWorkspace}
            selectedCategory={s.settingsCategory}
            onSelectCategory={s.handleOpenSettings}
            onBackHome={s.handleBackHome}
            onSignOut={s.handleSignOut}
            onOpenManageBand={(ws) => {
              s.setManagingWorkspace(ws);
              s.setIsManageBandOpen(true);
            }}
            userPrefs={s.userPrefs}
            saveStatus={s.prefsSaveStatus}
            saveError={s.prefsSaveError}
            onUpdatePrefs={s.updateUserPrefs}
            onRetrySave={s.retrySavePrefs}
            api={api}
            songsCount={s.songs.filter((song) => !song.trashed_at).length}
            setlistsCount={s.setlists.length}
          />
        </StudioSidebarPage>
      )}

      {!s.liveViewerOpen && s.currentScreen === 'setlists' && (
        <SetlistView
          account={s.account}
          activeWorkspace={s.activeWorkspace}
          mode={s.libraryMode}
          showAreaSwitcher={s.showAreaSwitcher}
          canManageArea={s.canManageCurrentArea}
          onSelectWorkspace={s.handleSelectWorkspace}
          onModeChange={s.handleSetlistModeChange}
          onBackHome={s.handleBackHome}
          onOpenLibrary={s.handleOpenLibrary}
          onRegisterBackHandler={s.registerSetlistBackHandler}
          onOpenFavorites={s.handleOpenFavorites}
          onOpenBookmarks={s.handleOpenBookmarks}
          onOpenSong={s.handleOpenSong}
          onOpenPrint={(stl) =>
            s.handleOpenPrintStudio({
              studioType: (stl?.mode || s.libraryMode) === 'lyrics' ? 'lyrics' : 'chords',
              setlistId: stl?.id,
            })
          }
          api={api}
          songs={s.songs}
          folders={s.folders}
          setlists={s.setlists}
          onUpdateSetlists={s.handleUpdateSetlists}
          onDeleteSong={s.handleDeleteSong}
          onOpenCreateJoinBand={(tab) => {
            s.setCreateJoinTab(tab || 'create');
            s.setIsCreateJoinOpen(true);
          }}
          onOpenManageBand={(ws) => {
            s.setManagingWorkspace(ws);
            s.setIsManageBandOpen(true);
          }}
          onDeleteBand={s.handleDeleteBand}
          onLeaveBand={s.handleLeaveBand}
          initialSetlistId={s.initialSetlistId}
          initialPresentId={s.initialPresentId}
          onOpenLiveSync={s.handleOpenLiveSync}
          onOpenTools={s.handleOpenTools}
        />
      )}

      {!s.liveViewerOpen && s.currentScreen === 'library' && (
        <LibraryView
          account={s.account}
          activeWorkspace={s.activeWorkspace}
          mode={s.libraryMode}
          showAreaSwitcher={s.showAreaSwitcher}
          canManageArea={s.canManageCurrentArea}
          initialFolderId={s.initialFolderId}
          initialAction={s.initialAction}
          initialSongTitle={s.initialSongTitle}
          initialChartDraft={isEditingImport ? activeImportDraft : undefined}
          onSelectWorkspace={s.handleSelectWorkspace}
          onModeChange={s.handleModeChange}
          onBackHome={s.handleBackHome}
          onOpenSetlists={s.handleOpenSetlists}
          onOpenFavorites={s.handleOpenFavorites}
          onOpenBookmarks={s.handleOpenBookmarks}
          initialSectionId={s.initialSectionId}
          openedFromBookmarks={s.openedFromBookmarks}
          onBackToBookmarks={s.handleBackToBookmarks}
          onOpenTools={s.handleOpenTools}
          bookmarks={s.bookmarks}
          onSaveBookmark={s.handleCreateBookmark}
          onDeleteBookmark={s.handleDeleteBookmark}
          favorites={s.favorites}
          onToggleFavorite={s.handleToggleFavorite}
          onOpenCreateJoinBand={(tab) => {
            s.setCreateJoinTab(tab || 'create');
            s.setIsCreateJoinOpen(true);
          }}
          onOpenManageBand={(ws) => {
            s.setManagingWorkspace(ws);
            s.setIsManageBandOpen(true);
          }}
          onDeleteBand={s.handleDeleteBand}
          onLeaveBand={s.handleLeaveBand}
          api={api}
          songs={s.songs}
          folders={s.folders}
          setlists={s.setlists}
          onUpdateSongs={s.handleUpdateSongs}
          onUpdateFolders={s.handleUpdateFolders}
          onDeleteSong={s.handleDeleteSong}
          onTrackRecentlyOpened={s.handleTrackRecentlyOpened}
          openedFromRecent={s.openedFromRecent}
          openedFromSetlist={s.openedFromSetlist}
          openedFromHomeCreate={s.openedFromHomeCreate}
          onBackToSetlist={s.handleBackToSetlist}
          onClearOpenedFromSetlist={s.handleClearOpenedFromSetlist}
          onClearOpenedFromHomeCreate={() => {
            setImportedDraft(null);
            s.handleClearOpenedFromHomeCreate();
          }}
          onOpenLiveSync={s.handleOpenLiveSync}
          onOpenPrintStudio={(opts) => s.handleOpenPrintStudio(opts)}
          onRegisterBackHandler={s.registerLibraryBackHandler}
        />
      )}

      {!s.liveViewerOpen && s.currentScreen === 'favorites' && (
        <FavoritesView
          account={s.account}
          activeWorkspace={s.activeWorkspace}
          songs={s.songs}
          folders={s.folders}
          favorites={s.favorites}
          onNavigateHome={s.handleBackHome}
          onNavigateLibrary={() => s.handleOpenLibrary()}
          onNavigateSetlists={() => s.handleOpenSetlists()}
          onNavigateBookmarks={s.handleOpenBookmarks}
          onOpenLiveSync={s.handleOpenLiveSync}
          onSelectWorkspace={s.handleSelectWorkspace}
          onOpenCreateJoinBand={(tab) => {
            s.setCreateJoinTab(tab || 'create');
            s.setIsCreateJoinOpen(true);
          }}
          onOpenManageBand={(ws) => {
            s.setManagingWorkspace(ws);
            s.setIsManageBandOpen(true);
          }}
          onDeleteBand={s.handleDeleteBand}
          onLeaveBand={s.handleLeaveBand}
          showAreaSwitcher={s.showAreaSwitcher}
          currentArea={s.libraryMode}
          onAreaChange={s.handleModeChange}
          onOpenVersion={(fav, song) => s.handleOpenFavoriteVersion(fav, song)}
          onRemoveFavorite={(id) => s.handleRemoveFavorite(id)}
          onRestoreFavorite={(fav) => s.handleRestoreFavorite(fav)}
        />
      )}

      {!s.liveViewerOpen && s.currentScreen === 'bookmarks' && (
        <BookmarksView
          account={s.account}
          activeWorkspace={s.activeWorkspace}
          songs={s.songs}
          folders={s.folders}
          bookmarks={s.bookmarks}
          isOnline={s.isOnline}
          searchQuery={s.bookmarksSearchQuery}
          onSearchQueryChange={s.setBookmarksSearchQuery}
          scrollTop={s.bookmarksScrollTop}
          onScrollTopChange={s.setBookmarksScrollTop}
          onNavigateHome={s.handleBackHome}
          onNavigateLibrary={() => s.handleOpenLibrary()}
          onNavigateSetlists={() => s.handleOpenSetlists()}
          onNavigateFavorites={s.handleOpenFavorites}
          onOpenLiveSync={s.handleOpenLiveSync}
          onSelectWorkspace={s.handleSelectWorkspace}
          onOpenCreateJoinBand={(tab) => {
            s.setCreateJoinTab(tab || 'create');
            s.setIsCreateJoinOpen(true);
          }}
          onOpenManageBand={(ws) => {
            s.setManagingWorkspace(ws);
            s.setIsManageBandOpen(true);
          }}
          onDeleteBand={s.handleDeleteBand}
          onLeaveBand={s.handleLeaveBand}
          showAreaSwitcher={s.showAreaSwitcher}
          currentArea={s.libraryMode}
          onAreaChange={s.handleModeChange}
          onOpenBookmark={(bm, song) => s.handleOpenBookmark(bm, song, { fromBookmarks: true })}
          onRenameBookmark={(id, title) => s.handleUpdateBookmark(id, { title })}
          onDeleteBookmark={(id) => s.handleDeleteBookmark(id)}
          onRestoreBookmark={(bm) => s.handleRestoreBookmark(bm)}
        />
      )}

      {!s.liveViewerOpen && s.currentScreen === 'print' && (
        <StudioSidebarPage activeNav="print">
          <PrintStudioView
            account={s.account}
            activeWorkspace={s.activeWorkspace}
            preferredMode={s.libraryMode}
            initialStudioType={s.printStudioType}
            initialSongIds={s.printInitialSongIds}
            initialSetlistId={s.printInitialSetlistId}
            songs={s.songs}
            folders={s.folders}
            setlists={s.setlists}
            recentlyOpenedChords={s.recentlyOpenedChords}
            recentlyOpenedLyrics={s.recentlyOpenedLyrics}
            onBackHome={s.handleBackHome}
            onClearInitialTargets={() => {
              s.setPrintInitialSongIds(null);
              s.setPrintInitialSetlistId(null);
            }}
            api={api}
          />
        </StudioSidebarPage>
      )}

      <CreateJoinBandModal
        isOpen={s.isCreateJoinOpen}
        onClose={() => s.setIsCreateJoinOpen(false)}
        account={s.account}
        onBandCreated={s.handleBandCreated}
        onBandJoined={s.handleBandJoined}
        api={api}
        initialCode={s.inviteCodeParam}
        initialTab={s.createJoinTab}
      />

      {s.managingWorkspace && (
        <ManageBandModal
          isOpen={s.isManageBandOpen}
          onClose={() => {
            s.setIsManageBandOpen(false);
            s.setManagingWorkspace(null);
          }}
          workspace={s.managingWorkspace}
          account={s.account}
          api={api}
          onWorkspaceUpdated={s.handleWorkspaceUpdated}
          onWorkspaceDeleted={s.handleWorkspaceDeleted}
          onLeaveWorkspace={s.handleLeaveWorkspace}
        />
      )}
    </StudioNavigationProvider>
  );
}

export function StudioAppShell({ initialRoute }: { initialRoute?: Partial<StudioRouteState> }) {
  return (
    <StudioProvider initialRoute={initialRoute}>
      <StudioViewComposer />
    </StudioProvider>
  );
}
