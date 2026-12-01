import { describe, expect, it } from 'vitest';
import { type AreaAccessSubject, canManageAreaRule } from '../src/lib/area-access-rules';

describe('Live section permissions and synchronization', () => {
  it('grants section cue permissions to both chords admin and lyrics admin', () => {
    const bandOwner = { role: 'owner', chords_access: true, chords_admin: true, lyrics_access: true, lyrics_admin: true } satisfies AreaAccessSubject;
    const chordsAdmin = { role: 'viewer', chords_access: true, chords_admin: true, lyrics_access: true, lyrics_admin: false } satisfies AreaAccessSubject;
    const lyricsAdmin = { role: 'viewer', chords_access: true, chords_admin: false, lyrics_access: true, lyrics_admin: true } satisfies AreaAccessSubject;
    const singerViewer = { role: 'viewer', chords_access: false, chords_admin: false, lyrics_access: true, lyrics_admin: false } satisfies AreaAccessSubject;

    // Check area manager permissions
    expect(canManageAreaRule(bandOwner, 'chords')).toBe(true);
    expect(canManageAreaRule(bandOwner, 'lyrics')).toBe(true);

    expect(canManageAreaRule(chordsAdmin, 'chords')).toBe(true);
    expect(canManageAreaRule(chordsAdmin, 'lyrics')).toBe(false);

    expect(canManageAreaRule(lyricsAdmin, 'lyrics')).toBe(true);
    expect(canManageAreaRule(lyricsAdmin, 'chords')).toBe(false);

    expect(canManageAreaRule(singerViewer, 'lyrics')).toBe(false);
    expect(canManageAreaRule(singerViewer, 'chords')).toBe(false);

    // Section lead condition: isHost || canManageChords || canManageLyrics
    const canLead = (m: any) => m.role === 'owner' || canManageAreaRule(m, 'chords') || canManageAreaRule(m, 'lyrics');
    expect(canLead(bandOwner)).toBe(true);
    expect(canLead(chordsAdmin)).toBe(true);
    expect(canLead(lyricsAdmin)).toBe(true);
    expect(canLead(singerViewer)).toBe(false);
  });

  it('correctly maps and preserves master chord chart sections including instrumental interludes', () => {
    const chordSections = [
      { id: 'sec-1', name: 'Song' },
      { id: 'sec-2', name: 'Chorus' },
      { id: 'sec-3', name: 'Bg1' },
      { id: 'sec-4', name: 'Ap' },
      { id: 'sec-5', name: 'Bg2' },
      { id: 'sec-6', name: 'Charanam' },
    ];

    const lyricsText = '[Song]\nLyric line 1\n[Chorus]\nRefrain line\n[Ap]\nAnupallavi line\n[Charanam]\nStanza line';

    // Parse lyrics sections
    const parsedLyrics = lyricsText.split(/\n(?=\[)/).map((block, idx) => {
      const match = block.match(/^\[([^\]]+)\]/);
      return { id: `ly-${idx}`, name: match ? match[1] : 'Intro' };
    });

    // Master list anchored on chord chart
    const masterSections = [...chordSections];
    for (const ls of parsedLyrics) {
      const norm = ls.name.toLowerCase().trim();
      if (!masterSections.some((cs) => cs.name.toLowerCase().trim() === norm)) {
        masterSections.push(ls);
      }
    }

    // Both Bg1 and Bg2 must be present in the master section list even though they are absent from lyrics!
    expect(masterSections.map((s) => s.name)).toEqual(['Song', 'Chorus', 'Bg1', 'Ap', 'Bg2', 'Charanam']);
    expect(masterSections.some((s) => s.name === 'Bg1')).toBe(true);
    expect(masterSections.some((s) => s.name === 'Bg2')).toBe(true);
  });
});
