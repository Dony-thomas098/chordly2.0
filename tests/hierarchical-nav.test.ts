import { describe, expect, it } from 'vitest';
import {
  buildHierarchicalUrl,
  resolveHierarchicalBack,
} from '../src/features/shared/hierarchical-nav';

describe('Hierarchical parent-based back navigation', () => {
  it('stays on Home Dashboard from Level 1 without exiting', () => {
    expect(resolveHierarchicalBack({ screen: 'home' })).toEqual({ type: 'stay_home' });
  });

  it('returns to Home Dashboard from every Level 2 module main page', () => {
    const modules = [
      'library',
      'setlists',
      'favorites',
      'bookmarks',
      'tools',
      'settings',
      'print',
    ] as const;

    for (const screen of modules) {
      expect(resolveHierarchicalBack({ screen })).toEqual({ type: 'go_home' });
    }
  });

  it('returns from Level 3 module pages to their Level 2 module main page', () => {
    expect(
      resolveHierarchicalBack({
        screen: 'library',
        libraryLevel: 'contents',
        libraryFolderId: 'fld-1',
      })
    ).toEqual({ type: 'go_library_main' });

    expect(
      resolveHierarchicalBack({
        screen: 'setlists',
        setlistLevel: 'detail',
        selectedSetlistId: 'stl-1',
      })
    ).toEqual({ type: 'go_setlists_main' });

    expect(
      resolveHierarchicalBack({
        screen: 'tools',
        toolId: 'transpose',
        toolOpId: null,
      })
    ).toEqual({ type: 'go_tools_main' });

    expect(
      resolveHierarchicalBack({
        screen: 'settings',
        settingsCategory: 'account',
      })
    ).toEqual({ type: 'go_settings_main' });
  });

  it('returns from Level 4 nested pages to their immediate parent', () => {
    expect(
      resolveHierarchicalBack({
        screen: 'library',
        libraryLevel: 'editor',
        libraryFolderId: 'fld-1',
      })
    ).toEqual({ type: 'close_editor' });

    expect(
      resolveHierarchicalBack({
        screen: 'library',
        libraryLevel: 'viewer',
        libraryFolderId: 'fld-1',
      })
    ).toEqual({ type: 'close_viewer' });

    expect(
      resolveHierarchicalBack({
        screen: 'library',
        libraryLevel: 'viewer',
        openedFromBookmarks: true,
      })
    ).toEqual({ type: 'go_bookmarks' });

    expect(
      resolveHierarchicalBack({
        screen: 'library',
        libraryLevel: 'viewer',
        openedFromSetlist: true,
      })
    ).toEqual({ type: 'go_setlist_detail' });

    expect(
      resolveHierarchicalBack({
        screen: 'library',
        libraryLevel: 'viewer',
        openedFromRecent: true,
      })
    ).toEqual({ type: 'go_home' });

    expect(
      resolveHierarchicalBack({
        screen: 'setlists',
        setlistLevel: 'present',
        selectedSetlistId: 'stl-1',
      })
    ).toEqual({ type: 'close_setlist_present' });

    expect(
      resolveHierarchicalBack({
        screen: 'tools',
        toolId: 'transpose',
        toolOpId: 'op-1',
      })
    ).toEqual({ type: 'close_tool_op' });
  });

  it('builds canonical URLs for replaceState synchronization', () => {
    expect(buildHierarchicalUrl({ screen: 'home' })).toBe('/?view=home');
    expect(buildHierarchicalUrl({ screen: 'library', libraryLevel: 'gallery' })).toBe('/?view=library');
    expect(
      buildHierarchicalUrl({
        screen: 'library',
        libraryLevel: 'contents',
        libraryFolderId: 'fld-1',
      })
    ).toBe('/?view=library&folder=fld-1');
    expect(
      buildHierarchicalUrl({
        screen: 'setlists',
        setlistLevel: 'detail',
        selectedSetlistId: 'stl-1',
      })
    ).toBe('/?view=setlists&setlist=stl-1');
    expect(
      buildHierarchicalUrl({
        screen: 'tools',
        toolId: 'transpose',
        toolOpId: 'batch',
      })
    ).toBe('/tools/transpose?op=batch');
    expect(
      buildHierarchicalUrl({
        screen: 'settings',
        settingsCategory: 'display',
      })
    ).toBe('/settings/display');
  });
});
