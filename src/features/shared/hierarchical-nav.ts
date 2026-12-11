export type StudioScreen =
  | 'home'
  | 'library'
  | 'setlists'
  | 'favorites'
  | 'bookmarks'
  | 'settings'
  | 'print'
  | 'tools';

export type LibraryNavLevel = 'gallery' | 'contents' | 'viewer' | 'editor';
export type SetlistNavLevel = 'deck' | 'detail' | 'present';

export interface NavHierarchySnapshot {
  screen: StudioScreen;
  libraryLevel?: LibraryNavLevel;
  libraryFolderId?: string | null;
  openedFromRecent?: boolean;
  openedFromSetlist?: boolean;
  openedFromBookmarks?: boolean;
  openedFromHomeCreate?: 'newSong' | 'newFolder' | null;
  setlistLevel?: SetlistNavLevel;
  selectedSetlistId?: string | null;
  toolId?: string | null;
  toolOpId?: string | null;
  settingsCategory?: string | null;
}

export type HierarchicalBackAction =
  | { type: 'close_editor' }
  | { type: 'close_viewer' }
  | { type: 'go_bookmarks' }
  | { type: 'go_setlist_detail' }
  | { type: 'go_library_main' }
  | { type: 'close_setlist_present' }
  | { type: 'go_setlists_main' }
  | { type: 'close_tool_op' }
  | { type: 'go_tools_main' }
  | { type: 'go_settings_main' }
  | { type: 'go_home' }
  | { type: 'stay_home' };

/**
 * Pure, parent-based hierarchical back-navigation resolver.
 * Hierarchy:
 *   1. Home Dashboard ('home')
 *   2. Module Main Pages ('library' gallery, 'setlists' deck, 'tools' index, 'settings' index, 'favorites', 'bookmarks', 'print')
 *   3. Module Pages ('library' folder contents, 'setlists' detail, 'tools' selected tool, 'settings' category)
 *   4. Nested Pages ('library' viewer/editor, 'setlists' presentation, 'tools' nested operation)
 */
export function resolveHierarchicalBack(snapshot: NavHierarchySnapshot): HierarchicalBackAction {
  switch (snapshot.screen) {
    case 'home':
      return { type: 'stay_home' };

    case 'library': {
      const level = snapshot.libraryLevel ?? (snapshot.libraryFolderId ? 'contents' : 'gallery');
      if (level === 'editor') {
        return { type: 'close_editor' };
      }
      if (level === 'viewer') {
        if (snapshot.openedFromBookmarks) return { type: 'go_bookmarks' };
        if (snapshot.openedFromSetlist) return { type: 'go_setlist_detail' };
        if (snapshot.openedFromRecent || snapshot.openedFromHomeCreate === 'newSong') {
          return { type: 'go_home' };
        }
        return { type: 'close_viewer' };
      }
      if (level === 'contents') {
        if (snapshot.openedFromHomeCreate === 'newFolder') {
          return { type: 'go_home' };
        }
        return { type: 'go_library_main' };
      }
      return { type: 'go_home' };
    }

    case 'setlists': {
      const level = snapshot.setlistLevel ?? (snapshot.selectedSetlistId ? 'detail' : 'deck');
      if (level === 'present') {
        return { type: 'close_setlist_present' };
      }
      if (level === 'detail') {
        return { type: 'go_setlists_main' };
      }
      return { type: 'go_home' };
    }

    case 'tools': {
      if (snapshot.toolId && snapshot.toolOpId) {
        return { type: 'close_tool_op' };
      }
      if (snapshot.toolId) {
        return { type: 'go_tools_main' };
      }
      return { type: 'go_home' };
    }

    case 'settings': {
      if (snapshot.settingsCategory) {
        return { type: 'go_settings_main' };
      }
      return { type: 'go_home' };
    }

    case 'favorites':
    case 'bookmarks':
    case 'print':
      return { type: 'go_home' };

    default:
      return { type: 'go_home' };
  }
}

export function buildHierarchicalUrl(snapshot: NavHierarchySnapshot): string {
  switch (snapshot.screen) {
    case 'home':
      return '/?view=home';
    case 'library': {
      const params = new URLSearchParams({ view: 'library' });
      if (snapshot.libraryFolderId && snapshot.libraryLevel !== 'gallery') {
        params.set('folder', snapshot.libraryFolderId);
      }
      return `/?${params.toString()}`;
    }
    case 'setlists': {
      const params = new URLSearchParams({ view: 'setlists' });
      if (snapshot.selectedSetlistId && snapshot.setlistLevel !== 'deck') {
        params.set('setlist', snapshot.selectedSetlistId);
      }
      return `/?${params.toString()}`;
    }
    case 'favorites':
      return '/favorites';
    case 'bookmarks':
      return '/bookmarks';
    case 'print':
      return '/print';
    case 'tools':
      if (snapshot.toolId) {
        return snapshot.toolOpId
          ? `/tools/${snapshot.toolId}?op=${encodeURIComponent(snapshot.toolOpId)}`
          : `/tools/${snapshot.toolId}`;
      }
      return '/tools';
    case 'settings':
      return snapshot.settingsCategory ? `/settings/${snapshot.settingsCategory}` : '/settings';
    default:
      return '/?view=home';
  }
}
