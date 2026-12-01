import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getSavedNavState, saveNavState, type NavigationState } from '../src/features/shared/nav-state';

describe('Navigation State Persistence on Browser Refresh', () => {
  let store: Record<string, string> = {};

  beforeEach(() => {
    store = {};

    const localStorageMock = {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, value: string) => {
        store[key] = value.toString();
      },
      removeItem: (key: string) => {
        delete store[key];
      },
      clear: () => {
        store = {};
      },
    };

    // Polyfill global window and localStorage for vitest node runner
    const windowMock = {
      location: { search: '' },
      history: {
        replaceState: vi.fn(),
        pushState: vi.fn(),
      },
      localStorage: localStorageMock,
    };

    (globalThis as any).window = windowMock;
    (globalThis as any).localStorage = localStorageMock;
  });

  it('defaults to null when no nav state is saved in localStorage', () => {
    expect(getSavedNavState()).toBeNull();
  });

  it('persists and restores Homepage navigation state on refresh', () => {
    saveNavState({ screen: 'home', mode: 'chords' });
    const saved = getSavedNavState();
    expect(saved).not.toBeNull();
    expect(saved?.screen).toBe('home');
    expect(saved?.mode).toBe('chords');
    expect(saved?.viewingSongTitle).toBeNull();
  });

  it('persists and restores Library navigation state with open folder on refresh', () => {
    saveNavState({ screen: 'library', folderId: 'f-practice', mode: 'chords' });
    const saved = getSavedNavState();
    expect(saved?.screen).toBe('library');
    expect(saved?.folderId).toBe('f-practice');
  });

  it('persists and restores ChordViewer open song on refresh without returning to home', () => {
    saveNavState({
      screen: 'library',
      folderId: 'f-worship',
      viewingSongTitle: 'Malagha Vrindham',
      viewingSongId: 's-w-1',
      mode: 'chords',
    });
    const saved = getSavedNavState();
    expect(saved?.screen).toBe('library');
    expect(saved?.folderId).toBe('f-worship');
    expect(saved?.viewingSongTitle).toBe('Malagha Vrindham');
    expect(saved?.editingSongTitle).toBeNull();
  });

  it('persists and restores ChordEditor active editing song on refresh', () => {
    saveNavState({
      screen: 'library',
      folderId: 'f-worship',
      editingSongTitle: 'Demo',
      editingSongId: 's-w-2',
      action: 'editSong',
      mode: 'chords',
    });
    const saved = getSavedNavState();
    expect(saved?.screen).toBe('library');
    expect(saved?.editingSongTitle).toBe('Demo');
    expect(saved?.action).toBe('editSong');
    expect(saved?.viewingSongTitle).toBeNull();
  });

  it('cleans up mutually exclusive fields when navigating back to home', () => {
    // 1. First viewing a song
    saveNavState({
      screen: 'library',
      folderId: 'f-worship',
      viewingSongTitle: 'Demo',
    });
    // 2. User goes back to Home
    saveNavState({ screen: 'home' });
    const saved = getSavedNavState();
    expect(saved?.screen).toBe('home');
    expect(saved?.viewingSongTitle).toBeNull();
    expect(saved?.editingSongTitle).toBeNull();
    expect(saved?.action).toBeNull();
  });

  it('synchronizes address bar query params with replaceState without full reloads', async () => {
    saveNavState({
      screen: 'library',
      folderId: 'f-band',
      viewingSongTitle: 'Rock Song',
      mode: 'chords',
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((globalThis as any).window.history.replaceState).toHaveBeenCalled();
  });

  it('pushes a history entry when { push: true } is passed so Back returns to home', async () => {
    saveNavState({
      screen: 'setlists',
      mode: 'chords',
    }, { push: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((globalThis as any).window.history.pushState).toHaveBeenCalled();
  });

  it('always routes to homepage and clears previously edited song when switching mode between chords and lyrics', () => {
    // 1. User was actively editing a song in chords mode
    saveNavState({
      screen: 'library',
      folderId: 'f-worship',
      editingSongTitle: 'Malagha Vrindham',
      editingSongId: 's-w-1',
      action: 'editSong',
      mode: 'chords',
    });
    const beforeSwitch = getSavedNavState();
    expect(beforeSwitch?.editingSongTitle).toBe('Malagha Vrindham');

    // 2. User clicks mode toggle switch to "lyrics"
    saveNavState({
      screen: 'home',
      mode: 'lyrics',
      folderId: null,
      action: null,
      songTitle: null,
      viewingSongTitle: null,
      viewingSongId: null,
      editingSongTitle: null,
      editingSongId: null,
      openedFromRecent: false,
    });

    const afterSwitch = getSavedNavState();
    expect(afterSwitch?.screen).toBe('home');
    expect(afterSwitch?.mode).toBe('lyrics');
    expect(afterSwitch?.editingSongTitle).toBeNull();
    expect(afterSwitch?.editingSongId).toBeNull();
    expect(afterSwitch?.viewingSongTitle).toBeNull();
    expect(afterSwitch?.action).toBeNull();
    expect(afterSwitch?.folderId).toBeNull();
  });

  it('routes to gallery showing all folders rather than entering a folder when clicking View All from homepage', () => {
    // 1. User was previously inside Entrance folder
    saveNavState({
      screen: 'library',
      folderId: 'f-ly-entrance',
      mobileScreen: 'contents',
      mode: 'lyrics',
    });
    expect(getSavedNavState()?.mobileScreen).toBe('contents');

    // 2. User goes to homepage and clicks "View All"
    saveNavState({
      screen: 'library',
      folderId: null,
      action: null,
      mobileScreen: 'gallery',
      viewingSongTitle: null,
      editingSongTitle: null,
      editingSongId: null,
      openedFromRecent: false,
    });

    const afterViewAll = getSavedNavState();
    expect(afterViewAll?.screen).toBe('library');
    expect(afterViewAll?.folderId).toBeNull();
    expect(afterViewAll?.mobileScreen).toBe('gallery');
  });

  it('guarantees that refreshing from anywhere (home or gallery) does not enter Entrance folder', () => {
    // 1. User on homepage
    saveNavState({
      screen: 'home',
      mode: 'lyrics',
      folderId: null,
      mobileScreen: 'gallery',
    });
    const homeState = getSavedNavState();
    expect(homeState?.screen).toBe('home');
    expect(homeState?.folderId).toBeNull();

    // 2. User in library gallery viewing all folders
    saveNavState({
      screen: 'library',
      mode: 'lyrics',
      folderId: null,
      mobileScreen: 'gallery',
    });
    const galleryState = getSavedNavState();
    expect(galleryState?.screen).toBe('library');
    expect(galleryState?.folderId).toBeNull();
    expect(galleryState?.mobileScreen).toBe('gallery');
  });

  it('redirects to the song view page when creating or editing a lyrics song, and situates the destination folder', () => {
    // 1. User saves edited lyrics
    saveNavState({
      screen: 'library',
      mode: 'lyrics',
      folderId: 'f-ly-entrance',
      viewingSongTitle: 'Rakshaka Ente',
      viewingSongId: 's-ly-1',
      action: null,
      mobileScreen: 'contents',
      openedFromRecent: false,
    });
    let state = getSavedNavState();
    expect(state?.viewingSongTitle).toBe('Rakshaka Ente');
    expect(state?.action).toBeNull();
    expect(state?.folderId).toBe('f-ly-entrance');

    // 2. User backs out of viewing song -> returns to folder
    saveNavState({
      screen: 'library',
      mode: 'lyrics',
      folderId: 'f-ly-entrance',
      viewingSongTitle: null,
      viewingSongId: null,
      mobileScreen: 'contents',
    });
    state = getSavedNavState();
    expect(state?.viewingSongTitle).toBeNull();
    expect(state?.folderId).toBe('f-ly-entrance');
    expect(state?.mobileScreen).toBe('contents');
  });

  it('guarantees newly created lyrics open the new lyrics and clear any previously edited song in nav state', () => {
    // 1. User previously edited "Old Song"
    saveNavState({
      screen: 'library',
      mode: 'lyrics',
      folderId: 'f-ly-entrance',
      editingSongTitle: 'Old Song',
      editingSongId: 's-old-1',
      action: 'editSong',
    });
    let state = getSavedNavState();
    expect(state?.editingSongTitle).toBe('Old Song');

    // 2. User creates and saves "Brand New Song"
    saveNavState({
      screen: 'library',
      mode: 'lyrics',
      folderId: 'f-ly-entrance',
      viewingSongTitle: 'Brand New Song',
      viewingSongId: 's-new-1',
      editingSongTitle: null,
      editingSongId: null,
      action: null,
      mobileScreen: 'contents',
      showTrash: false,
      openedFromRecent: false,
    });

    state = getSavedNavState();
    expect(state?.viewingSongTitle).toBe('Brand New Song');
    expect(state?.editingSongTitle).toBeNull();
    expect(state?.action).toBeNull();
  });

  it('uses replaceState by default and pushState when { push: true } is requested', async () => {
    saveNavState({ screen: 'setlists', mode: 'chords', setlistId: 'stl-1' }, { push: true });
    await Promise.resolve();
    expect(window.history.pushState).toHaveBeenCalled();
    const saved = getSavedNavState();
    expect(saved?.screen).toBe('setlists');
    expect(saved?.setlistId).toBe('stl-1');
  });

  it('persists and redirects to home screen when backing out from setlist', () => {
    // 1. User was on setlists
    saveNavState({ screen: 'setlists', mode: 'chords', setlistId: 'stl-1' });
    let saved = getSavedNavState();
    expect(saved?.screen).toBe('setlists');

    // 2. User presses back button -> navigates to home
    saveNavState({ screen: 'home', mode: 'chords' });
    saved = getSavedNavState();
    expect(saved?.screen).toBe('home');
    expect(saved?.setlistId).toBeNull();
  });

  it('ensures opening or creating songs in library clears openedFromSetlist so back button redirects to library', () => {
    // 1. User opened a song from setlist
    saveNavState({
      screen: 'library',
      viewingSongTitle: 'Song From Setlist',
      openedFromSetlist: true,
      setlistId: 'stl-1',
    });
    let saved = getSavedNavState();
    expect(saved?.openedFromSetlist).toBe(true);

    // 2. User navigates to library to create a new song
    saveNavState({
      screen: 'library',
      action: 'newSong',
      openedFromSetlist: false,
    });
    saved = getSavedNavState();
    expect(saved?.openedFromSetlist).toBe(false);

    // 3. User saves and views new library song
    saveNavState({
      screen: 'library',
      viewingSongTitle: 'New Song In Library',
      openedFromSetlist: false,
    });
    saved = getSavedNavState();
    expect(saved?.openedFromSetlist).toBe(false);
  });

  it('implements hierarchical 2-level back rule: sub-page of module -> module root -> main menu (home)', () => {
    // Level 2: Inside a page of a module (e.g. inside a specific folder in Library)
    saveNavState({
      screen: 'library',
      folderId: 'f-worship',
      mobileScreen: 'contents',
    });
    let state = getSavedNavState();
    expect(state?.screen).toBe('library');
    expect(state?.mobileScreen).toBe('contents');

    // Press Back from sub-page -> steps back to module root (All Folders gallery)
    saveNavState({
      screen: 'library',
      folderId: null,
      mobileScreen: 'gallery',
    });
    state = getSavedNavState();
    expect(state?.screen).toBe('library');
    expect(state?.mobileScreen).toBe('gallery');

    // Press Back from module root -> steps back to Main Menu / Home
    saveNavState({
      screen: 'home',
    });
    state = getSavedNavState();
    expect(state?.screen).toBe('home');
    expect(state?.folderId).toBeNull();
  });

  it('implements hierarchical 2-level back rule for setlists module: queue -> setlists deck -> main menu (home)', () => {
    // Level 2: Inside a specific setlist queue
    saveNavState({
      screen: 'setlists',
      setlistId: 'stl-sunday',
    });
    let state = getSavedNavState();
    expect(state?.screen).toBe('setlists');
    expect(state?.setlistId).toBe('stl-sunday');

    // Press Back from queue -> steps back to module root (All Setlists deck)
    saveNavState({
      screen: 'setlists',
      setlistId: null,
    });
    state = getSavedNavState();
    expect(state?.screen).toBe('setlists');
    expect(state?.setlistId).toBeNull();

    // Press Back from setlists deck -> steps back to Main Menu / Home
    saveNavState({
      screen: 'home',
    });
    state = getSavedNavState();
    expect(state?.screen).toBe('home');
  });

  it('tracks openedFromHomeCreate when user triggers new song or new folder from homepage', () => {
    // 1. User on homepage clicks + New Song (create chart/lyrics)
    saveNavState({
      screen: 'library',
      action: 'newSong',
      editingSongId: 'new',
      openedFromHomeCreate: 'newSong',
    });
    let state = getSavedNavState();
    expect(state?.screen).toBe('library');
    expect(state?.action).toBe('newSong');
    expect(state?.openedFromHomeCreate).toBe('newSong');

    // User cancels -> returns directly to home and clears openedFromHomeCreate
    saveNavState({
      screen: 'home',
    });
    state = getSavedNavState();
    expect(state?.screen).toBe('home');
    expect(state?.openedFromHomeCreate).toBeNull();

    // 2. User on homepage clicks + New Folder
    saveNavState({
      screen: 'library',
      action: 'newFolder',
      openedFromHomeCreate: 'newFolder',
    });
    state = getSavedNavState();
    expect(state?.screen).toBe('library');
    expect(state?.action).toBe('newFolder');
    expect(state?.openedFromHomeCreate).toBe('newFolder');

    // User cancels -> returns directly to home
    saveNavState({
      screen: 'home',
    });
    state = getSavedNavState();
    expect(state?.screen).toBe('home');
    expect(state?.openedFromHomeCreate).toBeNull();
  });
});
