import { describe, expect, it } from 'vitest';
import { canLinkLyricsToChordChartRule } from '../src/lib/area-access-rules';
import { normalizeLinkedChartIds, upsertWorkspaceChart } from '../src/server/workspace-store';

describe('lyrics-to-chord linking permissions', () => {
  it('allows both specialized admin roles to link a lyrics sheet to a chord chart', () => {
    const chordsAdmin = {
      kind: 'band' as const,
      role: 'viewer' as const,
      chords_access: true,
      chords_admin: true,
      lyrics_access: false,
      lyrics_admin: false,
    };
    const lyricsAdmin = {
      kind: 'band' as const,
      role: 'viewer' as const,
      chords_access: false,
      chords_admin: false,
      lyrics_access: true,
      lyrics_admin: true,
    };

    expect(canLinkLyricsToChordChartRule(chordsAdmin)).toBe(true);
    expect(canLinkLyricsToChordChartRule(lyricsAdmin)).toBe(true);
  });

  it('does not grant linking to a lyrics viewer', () => {
    expect(
      canLinkLyricsToChordChartRule({
        kind: 'band',
        role: 'viewer',
        lyrics_access: true,
        lyrics_admin: false,
      }),
    ).toBe(false);
  });

  it('links multiple chord chart orchestrations to a single lyrics sheet', () => {
    expect(normalizeLinkedChartIds('c1', undefined)).toEqual(['c1']);
    expect(normalizeLinkedChartIds('c1', ['c1', 'c2', 'c1'])).toEqual(['c1', 'c2']);
    expect(normalizeLinkedChartIds('c1', [])).toEqual(['c1']);

    const wsId = `test-multi-link-${Date.now()}`;
    const sheet = upsertWorkspaceChart(wsId, {
      id: 'lyrics-1',
      title: 'Shared Song',
      mode: 'lyrics',
      lyrics: 'Verse 1\nHallelujah',
      chart_ids: ['chart-acoustic', 'chart-full-band'],
    });
    expect(sheet.chart_ids).toEqual(['chart-acoustic', 'chart-full-band']);
    expect(sheet.chart_id).toBe('chart-acoustic');

    // Reassigning chart-full-band to another sheet removes it from the first without dropping chart-acoustic
    const sheet2 = upsertWorkspaceChart(wsId, {
      id: 'lyrics-2',
      title: 'Other Song',
      mode: 'lyrics',
      lyrics: 'Other lyrics',
      chart_ids: ['chart-full-band'],
    });
    expect(sheet2.chart_ids).toEqual(['chart-full-band']);

    const updatedSheet1 = upsertWorkspaceChart(wsId, {
      id: 'lyrics-1',
      title: 'Shared Song',
      mode: 'lyrics',
      expectedRevision: sheet.revision,
    });
    expect(updatedSheet1.chart_ids).toEqual(['chart-acoustic']);
    expect(updatedSheet1.chart_id).toBe('chart-acoustic');
  });
});
