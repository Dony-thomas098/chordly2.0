import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseStudioRoute } from '../src/features/shared/studio-routes';

describe('Real App Router routes & deep links (Step 15)', () => {
  it('defines Next.js App Router page.tsx files for all main views', () => {
    const appDir = path.resolve(__dirname, '../src/app');
    const expectedRoutes = [
      'page.tsx',
      'library/page.tsx',
      'library/[folderId]/page.tsx',
      'songs/[id]/page.tsx',
      'setlists/[id]/page.tsx',
      'live/[sessionId]/page.tsx',
    ];
    for (const rel of expectedRoutes) {
      expect(fs.existsSync(path.join(appDir, rel)), `Missing route: ${rel}`).toBe(true);
    }
  });

  it('parses deep-link routes accurately for library, folder, song, setlist, and live session', () => {
    expect(parseStudioRoute('/')).toEqual({
      screen: 'home',
      folderId: null,
      songId: null,
      setlistId: null,
      liveSessionId: null,
    });

    expect(parseStudioRoute('/library')).toEqual({
      screen: 'library',
      folderId: null,
      songId: null,
      setlistId: null,
      liveSessionId: null,
    });

    expect(parseStudioRoute('/library/f-worship')).toEqual({
      screen: 'library',
      folderId: 'f-worship',
      songId: null,
      setlistId: null,
      liveSessionId: null,
    });

    expect(parseStudioRoute('/songs/Amazing%20Grace')).toEqual({
      screen: 'library',
      folderId: null,
      songId: 'Amazing Grace',
      setlistId: null,
      liveSessionId: null,
    });

    expect(parseStudioRoute('/setlists/stl-sunday')).toEqual({
      screen: 'setlists',
      folderId: null,
      songId: null,
      setlistId: 'stl-sunday',
      liveSessionId: null,
    });

    expect(parseStudioRoute('/live/sess-123')).toEqual({
      screen: 'home',
      folderId: null,
      songId: null,
      setlistId: null,
      liveSessionId: 'sess-123',
    });
  });

  it('preserves query-based view/folder/song params on root route for backward compatibility', () => {
    expect(parseStudioRoute('/', '?view=library&folder=f-malayalam&song=Onnu')).toEqual({
      screen: 'library',
      folderId: 'f-malayalam',
      songId: 'Onnu',
      setlistId: null,
      liveSessionId: null,
    });
  });
});
