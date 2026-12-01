import { describe, expect, it, vi } from 'vitest';
import {
  canPrintArea,
  getAllowedPrintStudios,
  resolveDefaultPrintStudio,
} from '../src/features/print/print-permissions';
import {
  DEFAULT_PRINT_OPTIONS,
  loadScopedPrintState,
  saveScopedPrintState,
} from '../src/features/print/print-types';
import { parseStudioRoute } from '../src/features/shared/studio-routes';
import type { Workspace } from '../src/features/shared/types';

describe('Print Studio permissions, routing, and workspace queue isolation', () => {
  it('enforces band role and area edit permissions per workspace', () => {
    const personalWs: Workspace = {
      id: 'ws-personal',
      name: 'Personal',
      kind: 'personal',
      owner_id: 'u1',
    };
    expect(getAllowedPrintStudios(personalWs)).toEqual(['chords', 'lyrics']);

    const ownerBand: Workspace = {
      id: 'ws-band',
      name: 'Band',
      kind: 'band',
      owner_id: 'u1',
      member_role: 'owner',
      musical_role: 'instrument',
    };
    expect(getAllowedPrintStudios(ownerBand)).toEqual(['chords', 'lyrics']);

    const instEditorWithLyricsRead: Workspace = {
      id: 'ws-band',
      name: 'Band',
      kind: 'band',
      owner_id: 'u1',
      member_role: 'editor',
      musical_role: 'instrument',
      chords_access: true,
      lyrics_access: true,
    };
    expect(canPrintArea(instEditorWithLyricsRead, 'chords')).toBe(true);
    expect(canPrintArea(instEditorWithLyricsRead, 'lyrics')).toBe(false);
    expect(resolveDefaultPrintStudio(instEditorWithLyricsRead, 'lyrics')).toBe('chords');

    const singerEditorWithChordsRead: Workspace = {
      id: 'ws-band',
      name: 'Band',
      kind: 'band',
      owner_id: 'u1',
      member_role: 'editor',
      musical_role: 'singer',
      chords_access: true,
      lyrics_access: true,
    };
    expect(canPrintArea(singerEditorWithChordsRead, 'chords')).toBe(false);
    expect(canPrintArea(singerEditorWithChordsRead, 'lyrics')).toBe(true);
    expect(resolveDefaultPrintStudio(singerEditorWithChordsRead, 'chords')).toBe('lyrics');

    const bandViewer: Workspace = {
      id: 'ws-band',
      name: 'Band',
      kind: 'band',
      owner_id: 'u1',
      member_role: 'viewer',
      musical_role: 'instrument',
      chords_access: true,
      lyrics_access: true,
    };
    expect(getAllowedPrintStudios(bandViewer)).toEqual([]);
    expect(canPrintArea(ownerBand, 'chords', true)).toBe(false); // Live Sync guest
  });

  it('parses /print routes and query parameters', () => {
    expect(parseStudioRoute('/print')).toMatchObject({ screen: 'print' });
    expect(parseStudioRoute('/print', '?song=s-123')).toMatchObject({
      screen: 'print',
      songId: 's-123',
    });
    expect(parseStudioRoute('/', '?view=print&setlist=stl-1')).toMatchObject({
      screen: 'print',
      setlistId: 'stl-1',
    });
  });

  it('isolates print queues across workspaces and restores on return', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    };
    vi.stubGlobal('window', { localStorage: mockStorage });
    vi.stubGlobal('localStorage', mockStorage);
    try {
      saveScopedPrintState('u1', 'ws-band-a', 'chords', {
        queue: [
          {
            queueId: 'q1',
            songId: 's1',
            title: 'Song A1',
            sourceFolderName: 'Worship',
            transposeSteps: 2,
            selectedSectionIds: null,
          },
        ],
        options: { ...DEFAULT_PRINT_OPTIONS, orientation: 'landscape' },
      });

      // Switching to personal or Band B does not expose Band A's queue
      expect(loadScopedPrintState('u1', 'ws-personal', 'chords').queue).toEqual([]);
      expect(loadScopedPrintState('u1', 'ws-band-b', 'chords').queue).toEqual([]);

      // Returning to Band A restores queue and options
      const restored = loadScopedPrintState('u1', 'ws-band-a', 'chords');
      expect(restored.queue).toHaveLength(1);
      expect(restored.queue[0].title).toBe('Song A1');
      expect(restored.queue[0].transposeSteps).toBe(2);
      expect(restored.options.orientation).toBe('landscape');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
