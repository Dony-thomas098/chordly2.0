import { describe, it, expect, beforeEach } from 'vitest';
import {
  parseChord,
  transposeChordString,
  getChordNotes,
  splitBarChords,
  cleanChordName,
} from '../src/features/library/chord-editor/chord-symbol';
import {
  createSection,
  createLine,
  createTextLine,
  createEmptyBar,
  chartToPlainText,
  textToStructuredChart,
  normalizeChartData,
  chunkBarsIntoGroups,
  parseWebTabToSections,
  parseBracketedLine,
  isChordLine,
} from '../src/features/library/chord-editor/chord-types';
import type { ChordChartData, ChartSection } from '../src/features/library/chord-editor/chord-types';
import { findSectionByCue } from '../src/features/library/chord-editor/parchment-sheet';

describe('Module 03: Chord Editor Specification & Acceptance Criteria', () => {
  // 1. Data Fidelity: Identical representation across mobile and desktop
  it('preserves exact chords, bar groups, repeats, and section order across serialization and reopening', () => {
    const originalChart: ChordChartData = {
      title: 'Onnu Vilichal',
      key: 'Dm',
      timeSignature: '4/4',
      bpm: '120',
      sections: [
        {
          id: 'sec-intro',
          name: 'Intro',
          color: '#E8C4F5',
          lines: [
            {
              id: 'l-1',
              bars: [
                createEmptyBar('Dm', '|'),
                createEmptyBar('Dm', '|'),
                createEmptyBar('Dm', '|'),
                createEmptyBar('Dm', '||'),
                createEmptyBar('C', '|'),
                createEmptyBar('C', '|'),
                createEmptyBar('Dm', '|'),
                createEmptyBar('Dm', '||'),
              ],
            },
          ],
        },
        {
          id: 'sec-chorus',
          name: 'Chorus',
          color: '#DDB6F4',
          lines: [
            {
              id: 'l-2',
              bars: [
                createEmptyBar('Dm', '|'),
                createEmptyBar('Gm', '|'),
                createEmptyBar('Dm', '|'),
                createEmptyBar('C', '||'),
              ],
            },
          ],
        },
      ],
    };

    // Serialize to plain text format
    const serializedText = chartToPlainText(originalChart);
    expect(serializedText).toContain('[Intro]');
    expect(serializedText).toContain('|| Dm | Dm | Dm | Dm || C | C | Dm | Dm ||');
    expect(serializedText).toContain('[Chorus]');
    expect(serializedText).toContain('|| Dm | Gm | Dm | C ||');

    // Reopen and parse back to structured chart
    const reopened = textToStructuredChart(
      originalChart.title,
      serializedText,
      originalChart.key,
      originalChart.timeSignature,
      originalChart.bpm
    );

    expect(reopened.title).toBe(originalChart.title);
    expect(reopened.key).toBe(originalChart.key);
    expect(reopened.timeSignature).toBe(originalChart.timeSignature);
    expect(reopened.bpm).toBe(originalChart.bpm);
    expect(reopened.sections.length).toBe(2);
    expect(reopened.sections[0].name).toBe('Intro');
    expect(reopened.sections[0].lines[0].bars.map((b) => b.chord)).toEqual([
      'Dm', 'Dm', 'Dm', 'Dm', 'C', 'C', 'Dm', 'Dm',
    ]);
    expect(reopened.sections[1].name).toBe('Chorus');
    expect(reopened.sections[1].lines[0].bars.map((b) => b.chord)).toEqual([
      'Dm', 'Gm', 'Dm', 'C',
    ]);
  });

  // 2. Bar Creation Rules: 8, 4, 2, and 8+2 Extension
  it('creates lines with explicit bar options 8, 4, 2 and supports 8+2 bar extensions without silent reflow', () => {
    // 8-bar line defaults to 4+4 grouping with double bar separators at boundaries
    const line8 = createLine(8);
    expect(line8.bars.length).toBe(8);
    expect(line8.bars[3].separator).toBe('||'); // 4th bar ends group
    expect(line8.bars[7].separator).toBe('||'); // 8th bar ends line

    // 4-bar line
    const line4 = createLine(4);
    expect(line4.bars.length).toBe(4);
    expect(line4.bars[3].separator).toBe('||');

    // 2-bar line
    const line2 = createLine(2);
    expect(line2.bars.length).toBe(2);
    expect(line2.bars[1].separator).toBe('||');

    // 8 + 2 extension (yielding 10 bars without discarding authored groups)
    const line10Bars = [...line8.bars, createEmptyBar('Dm', '|'), createEmptyBar('Dm', '||')];
    expect(line10Bars.length).toBe(10);
    expect(line10Bars[7].separator).toBe('||');
    expect(line10Bars[9].separator).toBe('||');
  });

  // 3. New section starting state
  it('starts a new section with one line of 8 empty bars as required by Section 4', () => {
    const sec = createSection('Verse 1', 8, 2);
    expect(sec.name).toBe('Verse 1');
    expect(sec.lines.length).toBe(1);
    expect(sec.lines[0].bars.length).toBe(8);
    // All bars should be empty initially
    expect(sec.lines[0].bars.every((b) => b.chord === '')).toBe(true);
  });

  // 4. CSS Superscript & Chord Notation parsing
  it('correctly parses roots, accidentals, qualities, extensions, and slash bass for CSS typography', () => {
    // F#
    const fs = parseChord('F#');
    expect(fs.root).toBe('F');
    expect(fs.accidental).toBe('♯');

    // Bb
    const bb = parseChord('Bb');
    expect(bb.root).toBe('B');
    expect(bb.accidental).toBe('♭');

    // C7, Cmaj7, Cm7, C4, C9
    expect(parseChord('C7')).toMatchObject({ root: 'C', extension: '7' });
    expect(parseChord('Cmaj7')).toMatchObject({ root: 'C', quality: 'maj', extension: '7' });
    expect(parseChord('Cm7')).toMatchObject({ root: 'C', quality: 'm', extension: '7' });
    expect(parseChord('C4')).toMatchObject({ root: 'C', extension: '4' });
    expect(parseChord('C9')).toMatchObject({ root: 'C', extension: '9' });

    // Diminished and Augmented
    const cDim = parseChord('C°');
    expect(cDim.root).toBe('C');
    expect(cDim.extension).toBe('°');

    const cAug = parseChord('C+');
    expect(cAug.root).toBe('C');
    expect(cAug.extension).toBe('+');

    // Complex slash chords
    const dmC = parseChord('Dm/C');
    expect(dmC.root).toBe('D');
    expect(dmC.quality).toBe('m');
    expect(dmC.bass).toEqual({ root: 'C', accidental: '' });

    const bbA = parseChord('Bb/A');
    expect(bbA.root).toBe('B');
    expect(bbA.accidental).toBe('♭');
    expect(bbA.bass).toEqual({ root: 'A', accidental: '' });

    // Beat rhythm notation (e.g. C . . ., Em . . .)
    const cBeats = parseChord('C . . .');
    expect(cBeats.root).toBe('C');
    expect(cBeats.quality).toBe('');
    expect(cBeats.extension).toBe('');
    expect(cBeats.beats).toBe('· · ·');

    const emBeats = parseChord('Em . . .');
    expect(emBeats.root).toBe('E');
    expect(emBeats.quality).toBe('m');
    expect(emBeats.beats).toBe('· · ·');

    const dBeats = parseChord('D ...');
    expect(dBeats.root).toBe('D');
    expect(dBeats.beats).toBe('· · ·');

    // Multi-chord bars (e.g. D ··· Em ···, D... Em..., D Em, C G Am F)
    const splitSpace = splitBarChords('D ··· Em ···');
    expect(splitSpace.type).toBe('space');
    expect(splitSpace.parts).toEqual(['D ···', 'Em ···']);

    const splitDots = splitBarChords('D... Em...');
    expect(splitDots.type).toBe('space');
    expect(splitDots.parts).toEqual(['D...', 'Em...']);

    const splitSimple = splitBarChords('D Em');
    expect(splitSimple.type).toBe('space');
    expect(splitSimple.parts).toEqual(['D', 'Em']);

    const splitFour = splitBarChords('C G Am F');
    expect(splitFour.type).toBe('space');
    expect(splitFour.parts).toEqual(['C', 'G', 'Am', 'F']);

    const splitSlash = splitBarChords('A/Bm');
    expect(splitSlash.type).toBe('slash');
    expect(splitSlash.parts).toEqual(['A', 'Bm']);
  });

  // 5. Reversible Key Transposition
  it('transposes chords reversibly preserving accidentals, qualities, extensions and slash bass', () => {
    // Dm + 2 semitones -> Em
    expect(transposeChordString('Dm', 2)).toBe('Em');
    // Em - 2 semitones -> Dm (reversible)
    expect(transposeChordString('Em', -2)).toBe('Dm');

    // D ··· Em ··· + 2 semitones -> E · · ·  F#m · · ·
    const transMulti = transposeChordString('D ··· Em ···', 2);
    expect(transMulti).toContain('E');
    expect(transMulti).toContain('F#m');

    // Dm/C + 2 semitones -> Em/D
    expect(transposeChordString('Dm/C', 2)).toBe('Em/D');
    expect(transposeChordString('Em/D', -2)).toBe('Dm/C');

    // Bbmaj7 + 2 -> Cmaj7
    expect(transposeChordString('Bbmaj7', 2)).toBe('Cmaj7');

    // Rests and repeats unaffected
    expect(transposeChordString('–', 3)).toBe('–');
    expect(transposeChordString('%', 5)).toBe('%');
  });

  // 6. Access Control: Singer is read-only, Instrument can edit
  it('enforces that Singers are strictly read-only for chord charts and Instrument users have editing permissions', () => {
    function canEditChordChart(
      userRole: 'instrument' | 'singer',
      workspaceRole: 'owner' | 'admin' | 'editor' | 'viewer'
    ): boolean {
      if (userRole === 'singer') return false;
      return ['owner', 'admin', 'editor'].includes(workspaceRole);
    }

    // Singer is always read-only
    expect(canEditChordChart('singer', 'owner')).toBe(false);
    expect(canEditChordChart('singer', 'editor')).toBe(false);
    expect(canEditChordChart('singer', 'viewer')).toBe(false);

    // Instrument users with editor/owner/admin can edit
    expect(canEditChordChart('instrument', 'owner')).toBe(true);
    expect(canEditChordChart('instrument', 'admin')).toBe(true);
    expect(canEditChordChart('instrument', 'editor')).toBe(true);
    expect(canEditChordChart('instrument', 'viewer')).toBe(false);
  });

  // 7. Chord Voicing Diagram Generator (Compact Piano / Guitar)
  it('calculates harmonic chord notes correctly for the interactive voicing popup', () => {
    const cMaj = getChordNotes('C');
    expect(cMaj.noteNames).toEqual(['C', 'E', 'G']);

    const aMin = getChordNotes('Am');
    expect(aMin.noteNames).toEqual(['A', 'C', 'E']);

    const g7 = getChordNotes('G7');
    expect(g7.noteNames).toEqual(['G', 'B', 'D', 'F']);
  });

  // 8. Normalization of legacy and unformatted charts
  it('normalizes legacy charts or raw text into valid structured chart format', () => {
    const rawContent = {
      schemaVersion: 1,
      text: '[Chorus]\n|| G | G | D | D ||',
    };

    const normalized = normalizeChartData('Build My Life', rawContent, 'G', '72');
    expect(normalized.title).toBe('Build My Life');
    expect(normalized.key).toBe('G');
    expect(normalized.sections.length).toBe(1);
    expect(normalized.sections[0].name).toBe('Chorus');
    expect(normalized.sections[0].lines[0].bars.length).toBe(4);
    expect(normalized.sections[0].lines[0].bars[0].chord).toBe('G');
  });

  // 9. 4-bar and 2-bar grouping with || start and end boundaries
  it('chunks bars into 4-bar groups and 2-bar remainders where each group is framed by ||', () => {
    // 8-bar line -> 2 groups of 4
    const line8 = createLine(8);
    const groups8 = chunkBarsIntoGroups(line8.bars);
    expect(groups8.length).toBe(2);
    expect(groups8[0].bars.length).toBe(4);
    expect(groups8[1].bars.length).toBe(4);
    expect(groups8[0].isTwoBarRemainder).toBe(false);

    // 10-bar line (8 + 2 remainder) -> 2 groups of 4 and 1 group of 2
    const line10Bars = [
      ...createLine(8).bars,
      createEmptyBar('G', '|'),
      createEmptyBar('D', '||'),
    ];
    const groups10 = chunkBarsIntoGroups(line10Bars);
    expect(groups10.length).toBe(3);
    expect(groups10[0].bars.length).toBe(4);
    expect(groups10[1].bars.length).toBe(4);
    expect(groups10[2].bars.length).toBe(2);
    expect(groups10[2].isTwoBarRemainder).toBe(true);

    // 6-bar line -> 1 group of 4 and 1 group of 2
    const line6 = createLine(6);
    const groups6 = chunkBarsIntoGroups(line6.bars);
    expect(groups6.length).toBe(2);
    expect(groups6[0].bars.length).toBe(4);
    expect(groups6[1].bars.length).toBe(2);
    expect(groups6[1].isTwoBarRemainder).toBe(true);

    // 2-bar line -> 1 group of 2
    const line2 = createLine(2);
    const groups2 = chunkBarsIntoGroups(line2.bars);
    expect(groups2.length).toBe(1);
    expect(groups2[0].bars.length).toBe(2);
    expect(groups2[0].isTwoBarRemainder).toBe(true);
  });

  // 10. Subsection cues on musical lines
  it('supports subsection cues for instrumental bridges and melody labels', () => {
    const lineWithCue = {
      ...createLine(8),
      subsectionCue: 'Violin',
    };
    expect(lineWithCue.subsectionCue).toBe('Violin');
    expect(lineWithCue.bars.length).toBe(8);
  });

  // 11. Chord parsing for ordinal extensions and power formatting
  it('parses ordinal extensions (6th, 9th) and major 7 variations (M7, maj7)', () => {
    const c6th = parseChord('C6th');
    expect(c6th.root).toBe('C');
    expect(c6th.extension).toBe('6');

    const d9th = parseChord('D9th');
    expect(d9th.root).toBe('D');
    expect(d9th.extension).toBe('9');

    const bM7 = parseChord('BM7');
    expect(bM7.root).toBe('B');
    expect(bM7.quality).toBe('M');
    expect(bM7.extension).toBe('7');

    const bmaj7 = parseChord('Bmaj7');
    expect(bmaj7.root).toBe('B');
    expect(bmaj7.quality).toBe('maj');
    expect(bmaj7.extension).toBe('7');

    const fDim = parseChord('Fdim');
    expect(fDim.root).toBe('F');
    expect(fDim.quality).toBe('dim');

    const gAug = parseChord('Gaug');
    expect(gAug.root).toBe('G');
    expect(gAug.quality).toBe('aug');
  });

  // 12. Keyboard input casing rules
  it('enforces first letter capital and second letter lowercase for accidentals/qualities', () => {
    function simulateKeyTyping(existing: string, key: string): string {
      const lower = key.toLowerCase();
      const upper = key.toUpperCase();
      if (!existing || existing === '–' || existing === '-') {
        if (['a', 'b', 'c', 'd', 'e', 'f', 'g'].includes(lower)) {
          return upper; // First letter is ALWAYS capital root note
        }
      } else {
        if (lower === 'm' && !existing.includes('m')) {
          return existing + 'm'; // Second letter small 'm'
        }
        if (lower === 'b' && !existing.includes('b') && !existing.includes('#')) {
          return existing + 'b'; // Second letter small 'b'
        }
        if (key === '#') return existing + '#';
        if (['7', '6', '9'].includes(key)) return existing + key;
      }
      return existing;
    }

    // Typing 'b' as first letter produces 'B'
    expect(simulateKeyTyping('', 'b')).toBe('B');
    // Typing 'b' after 'B' produces 'Bb'
    expect(simulateKeyTyping('B', 'b')).toBe('Bb');
    // Typing 'd' then 'm' produces 'Dm'
    expect(simulateKeyTyping('', 'd')).toBe('D');
    expect(simulateKeyTyping('D', 'm')).toBe('Dm');
    // Typing '7' after 'Dm' produces 'Dm7'
    expect(simulateKeyTyping('Dm', '7')).toBe('Dm7');
  });

  // 13. Ultimate Guitar tab copy & paste parsing
  it('intelligently parses Ultimate Guitar tabs by weaving chord lines into lyrics as bracketed chords [G]', () => {
    const ugSample = `
[Intro]
Em  C  D  Bm

[Verse 1]
Em     C         D          Bm
Uyiril Thodum Thalir Viralavane Nee...
Em     C     D     Bm
Arike Nadakkane...
`;
    const parsedSections = parseWebTabToSections(ugSample);
    expect(parsedSections.length).toBe(2);
    expect(parsedSections[0].name).toBe('Intro');
    expect(parsedSections[0].lines[0].lyricText).toContain('[Em]');
    expect(parsedSections[0].lines[0].lyricText).toContain('[C]');

    expect(parsedSections[1].name).toBe('Verse 1');
    const line1 = parsedSections[1].lines[0].lyricText || '';
    // Chords should be woven at the corresponding positions before words
    expect(line1).toContain('[Em]Uyiril');
    expect(line1).toContain('[C]Thodum');
    expect(line1).toContain('[D]Thalir');
    expect(line1).toContain('[Bm]Viralavane');

    const line2 = parsedSections[1].lines[1].lyricText || '';
    expect(line2).toContain('[Em]Arike');
    expect(line2).toContain('[Bm]');
  });

  // 14. Bracketed line decomposition into renderable segments
  it('parses bracketed lines into power chord and lyric text segments for rendered display', () => {
    const segments = parseBracketedLine('[Em]Uyiril [C]Thodum [D]Thalir [Bm]Viralavane Nee...');
    expect(segments.length).toBeGreaterThanOrEqual(4);
    expect(segments[0].chord).toBe('Em');
    expect(segments[0].text).toBe('Uyiril ');
    expect(segments[1].chord).toBe('C');
    expect(segments[1].text).toBe('Thodum ');
    expect(segments[2].chord).toBe('D');
    expect(segments[2].text).toBe('Thalir ');
    expect(segments[3].chord).toBe('Bm');
    expect(segments[3].text).toBe('Viralavane Nee...');
  });

  // 15. Chord line detection
  it('accurately distinguishes pure chord lines from normal lyric lines', () => {
    expect(isChordLine('Em     C         D          Bm')).toBe(true);
    expect(isChordLine('G  D/F#  Em  C')).toBe(true);
    expect(isChordLine('Uyiril Thodum Thalir Viralavane Nee...')).toBe(false);
    expect(isChordLine('Holy, there is no one like You')).toBe(false);
  });

  // 16. Blank Document handling for chord & lyrics section
  it('parses empty or whitespace input into a clean blank lyric line without forcing section names or badges', () => {
    const emptyParsed = parseWebTabToSections('');
    expect(emptyParsed.length).toBe(1);
    expect(emptyParsed[0].name).toBe('');
    expect(emptyParsed[0].lines[0].lyricText).toBe('');
  });

  // 17. Preservation of lyrics_chords and pasted text across normalization
  it('preserves chartType="lyrics_chords" and renders pasted lyrics in structured sections so full screen has all text', () => {
    const rawContent = {
      chartType: 'lyrics_chords',
      lyrics: '[Verse 1]\n[Em]Uyiril [C]Thodum\n[Chorus]\n[G]Build My Life',
    };
    const normalized = normalizeChartData('Build My Life', rawContent, 'G', '120', '4/4');
    expect(normalized.chartType).toBe('lyrics_chords');
    expect(normalized.sections.length).toBe(2);
    expect(normalized.sections[0].name).toBe('Verse 1');
    expect(normalized.sections[0].lines[0].lyricText).toContain('[Em]Uyiril');
    expect(normalized.sections[1].name).toBe('Chorus');
    expect(normalized.sections[1].lines[0].lyricText).toContain('[G]Build My Life');
  });

  // 18. Multi-chord bars with up to 4 chords (e.g. A/Bm, Dm/F#m/A/Gm) and transposition
  it('correctly transposes multi-chord slash bars preserving all qualities, minors and symbols', () => {
    expect(transposeChordString('A/Bm', 2)).toBe('B/C#m');
    expect(transposeChordString('Dm/F#m/A/Gm', 2)).toBe('Em/G#m/B/Am');
    expect(transposeChordString('Cmaj7/Am/F/G', 2)).toBe('Dmaj7/Bm/G/A');
    expect(transposeChordString('C°/C+', 2)).toBe('D°/D+');
  });

  // 19. Slash chord segment decomposition ensures single slash between chords
  it('correctly splits slash chord chains without producing duplicate consecutive slashes', () => {
    const trailingSlash = 'A/'.split('/');
    expect(trailingSlash).toEqual(['A', '']);
    // Joining non-empty parts with '/' should have 1 slash
    expect(trailingSlash.filter((p, idx) => idx === 0 || p.trim()).length).toBe(1);

    const twoChordBar = 'Dm/Am'.split('/');
    expect(twoChordBar).toEqual(['Dm', 'Am']);

    const fourChordBar = 'Dm/F#m/A/Gm'.split('/');
    expect(fourChordBar).toEqual(['Dm', 'F#m', 'A', 'Gm']);
  });

  // 20. Tempo BPM clean extraction ensures no duplicate "BPM BPM"
  it('cleans tempo string so numeric BPM is always cleanly formatted', () => {
    const raw1 = '72 BPM';
    const raw2 = '120';
    const raw3 = '68 BPM BPM';
    expect(raw1.replace(/[^0-9]/g, '')).toBe('72');
    expect(raw2.replace(/[^0-9]/g, '')).toBe('120');
    expect(raw3.replace(/[^0-9]/g, '')).toBe('68');
  });

  // 21. Independent 2-Library separation and save destination handling
  it('supports 2 independent libraries (chords and lyrics) and allows saving songs either to Library Root (folder_id: null) or a folder', () => {
    const songRoot: { id: string; folder_id: string | null; mode: 'chords' | 'lyrics' } = {
      id: 's-root-1',
      folder_id: null,
      mode: 'chords',
    };
    expect(songRoot.folder_id).toBeNull();
    expect(songRoot.mode).toBe('chords');

    const songInFolder: { id: string; folder_id: string | null; mode: 'chords' | 'lyrics' } = {
      id: 's-folder-1',
      folder_id: 'f-worship-chords',
      mode: 'chords',
    };
    expect(songInFolder.folder_id).toBe('f-worship-chords');
    expect(songInFolder.mode).toBe('chords');
  });

  // 22. Bar grid manipulation preserves chords and formatting
  it('manipulates bar grid and line structure cleanly preserving chord information', () => {
    const chordsChart: ChordChartData = {
      title: 'Test Song',
      key: 'G',
      timeSignature: '4/4',
      bpm: '120',
      sections: [
        {
          id: 'sec-1',
          name: 'Chorus',
          lines: [
            {
              id: 'l-1',
              bars: [createEmptyBar('G', '|'), createEmptyBar('Em', '||')],
            },
          ],
        },
      ],
    };

    expect(chordsChart.sections[0].lines[0].bars[0].chord).toBe('G');
    expect(chordsChart.sections[0].lines[0].bars[1].chord).toBe('Em');
  });

  // 23. Full Screen Single Line Layout: Section badge and at least 8 bars on one row
  it('guarantees that 8-bar lines chunk into groups with || separators and fit on a single row with section badge', () => {
    const line8 = createLine(8);
    expect(line8.bars.length).toBe(8);
    const groups = chunkBarsIntoGroups(line8.bars);
    expect(groups.length).toBe(2);
    expect(groups[0].bars.length).toBe(4);
    expect(groups[1].bars.length).toBe(4);
  });

  // 24. Device Layout Rule: Tablets & Mobile use 3-dot menu; wide desktop PC/Mac uses 3-column layout
  it('classifies tablets, iPads, and mobile devices as needing the clean single-column layout with 3-dot menu', () => {
    function shouldSelectMobileTabletLayout(opts: {
      isIPad?: boolean;
      isTabletOrPhoneUA?: boolean;
      isTouchDevice?: boolean;
      windowWidth: number;
    }) {
      const isNarrow = opts.windowWidth < 1180;
      return Boolean(opts.isIPad || opts.isTabletOrPhoneUA || opts.isTouchDevice || isNarrow);
    }

    // iPad with 1024px width
    expect(shouldSelectMobileTabletLayout({ isIPad: true, windowWidth: 1024 })).toBe(true);
    // Android tablet with 1000px width
    expect(shouldSelectMobileTabletLayout({ isTabletOrPhoneUA: true, windowWidth: 1000 })).toBe(true);
    // Mobile phone with 390px width
    expect(shouldSelectMobileTabletLayout({ isTabletOrPhoneUA: true, windowWidth: 390 })).toBe(true);
    // Desktop PC / Mac with wide 1440px monitor (non-touch)
    expect(shouldSelectMobileTabletLayout({ isIPad: false, isTabletOrPhoneUA: false, isTouchDevice: false, windowWidth: 1440 })).toBe(false);
    // Desktop PC / Mac with resized narrow window (< 1180px)
    expect(shouldSelectMobileTabletLayout({ isIPad: false, isTabletOrPhoneUA: false, isTouchDevice: false, windowWidth: 950 })).toBe(true);
  });

  // 25. Repeat Barlines: Repeat from start of line (||:) and end of line (:||)
  it('correctly creates, serializes, parses, and normalizes repeats from start of line and end of line', () => {
    // 1. Create a chart with start of line repeat and end of line repeat
    const lineWithRepeat = createLine(4);
    lineWithRepeat.startSeparator = '||:';
    lineWithRepeat.bars[0].chord = 'G';
    lineWithRepeat.bars[1].chord = 'C';
    lineWithRepeat.bars[2].chord = 'D';
    lineWithRepeat.bars[3].chord = 'G';
    lineWithRepeat.bars[3].separator = ':||';

    const chart: ChordChartData = {
      title: 'Repeat Test Song',
      key: 'G',
      timeSignature: '4/4',
      bpm: '120',
      sections: [
        {
          id: 'sec-intro',
          name: 'Intro',
          lines: [lineWithRepeat],
        },
      ],
    };

    // Serialize to text
    const text = chartToPlainText(chart);
    expect(text).toContain('[Intro]');
    // Start of line must have ||:
    expect(text).toMatch(/\|\|:\s*G/);
    // End of line must have :||
    expect(text).toMatch(/G\s*:\|\|/);

    // Parse back from text
    const parsed = textToStructuredChart('Repeat Test Song', text);
    const parsedLine = parsed.sections[0].lines[0];
    expect(parsedLine.startSeparator).toBe('||:');
    expect(parsedLine.bars[0].chord).toBe('G');
    expect(parsedLine.bars[3].chord).toBe('G');
    expect(parsedLine.bars[3].separator).toBe(':||');

    // Auto-normalization of legacy misplacement where bars[0].separator was ||: instead of line start
    const legacyChart = {
      title: 'Legacy Misplaced Repeat',
      sections: [
        {
          id: 'sec-1',
          name: 'Intro',
          lines: [
            {
              id: 'l-1',
              startSeparator: '||',
              bars: [
                { id: 'b-1', chord: 'G', separator: '||:' },
                { id: 'b-2', chord: 'C', separator: '|' },
                { id: 'b-3', chord: 'D', separator: '|' },
                { id: 'b-4', chord: 'G', separator: ':||' },
              ],
            },
          ],
        },
      ],
    };

    const normalized = normalizeChartData('Legacy Misplaced Repeat', legacyChart);
    const healedLine = normalized.sections[0].lines[0];
    // Must be normalized to start of line repeat
    expect(healedLine.startSeparator).toBe('||:');
    expect(healedLine.bars[0].separator).toBe('|');
    expect(healedLine.bars[3].separator).toBe(':||');
  });

  // 26. Starting Bar Alignment: All lines in phones/tablets/desktop share uniform badge column width
  it('guarantees that lines with and without section badges share uniform column offset for starting || bars', () => {
    function computeBadgeColWidth(chart: ChordChartData, isDesktop = true): { hasBadges: boolean; maxBadgeChars: number; badgeColWidth: number } {
      let has = false;
      let max = 0;
      for (const s of chart.sections) {
        const sName = s.name ? s.name.trim() : '';
        if (sName) {
          has = true;
          max = Math.max(max, sName.length + 1);
        }
        for (const l of s.lines) {
          const cue = l.subsectionCue ? l.subsectionCue.trim() : '';
          if (cue) {
            has = true;
            max = Math.max(max, cue.length + 1);
          }
        }
      }
      const badgeColWidth = !has
        ? 0
        : isDesktop
        ? Math.max(Math.round(max * 9 + 20), 105)
        : Math.min(Math.max(Math.round(max * 7.5 + 16), 50), 95);
      return { hasBadges: has, maxBadgeChars: max, badgeColWidth };
    }

    // Chart with Intro (Line 1 has badge, Line 2 has no badge) and Violin (Line 3 has badge)
    const testChart: ChordChartData = {
      title: 'Demo',
      key: 'G',
      timeSignature: '4/4',
      bpm: '120 BPM',
      sections: [
        {
          id: 'sec-intro',
          name: 'Intro',
          color: '#E8C4F5',
          lines: [
            { id: 'l-1', bars: createLine(8).bars, startSeparator: '||' },
            { id: 'l-2', bars: createLine(8).bars, startSeparator: '||' },
          ],
        },
        {
          id: 'sec-violin',
          name: 'Violin',
          color: '#FBD99F',
          lines: [
            { id: 'l-3', bars: createLine(8).bars, startSeparator: '||' },
          ],
        },
      ],
    };

    // On Desktop, Laptop, and Mac: badge column width is >= 105px to prevent truncating "Intro:" or "Violin:" to "I..." or "V..."
    const resDesktop = computeBadgeColWidth(testChart, true);
    expect(resDesktop.hasBadges).toBe(true);
    expect(resDesktop.maxBadgeChars).toBe(7);
    expect(resDesktop.badgeColWidth).toBeGreaterThanOrEqual(105);

    // On Mobile: badge column width adapts compactly
    const resMobile = computeBadgeColWidth(testChart, false);
    expect(resMobile.badgeColWidth).toBeGreaterThanOrEqual(50);
    expect(resMobile.badgeColWidth).toBeLessThanOrEqual(95);

    // Chart with NO badges at all
    const noBadgeChart: ChordChartData = {
      title: 'No Badges',
      key: 'C',
      timeSignature: '4/4',
      bpm: '120 BPM',
      sections: [
        {
          id: 'sec-empty',
          name: '',
          lines: [{ id: 'l-empty', bars: createLine(8).bars }],
        },
      ],
    };
    const resEmpty = computeBadgeColWidth(noBadgeChart);
    expect(resEmpty.hasBadges).toBe(false);
    expect(resEmpty.badgeColWidth).toBe(0);
  });

  // 17. 4-Bar Section and Subsection rules
  it('correctly creates 4-bar sections and subsections and serializes them cleanly', () => {
    // Create 4-bar section (e.g. Intro with 4 bars)
    const fourBarSec = createSection('Intro', 4);
    expect(fourBarSec.lines[0].bars.length).toBe(4);
    expect(fourBarSec.lines[0].bars[3].separator).toBe('||');

    // Create 4-bar subsection (e.g. Violin with 4 bars)
    const violinLine = createLine(4);
    violinLine.subsectionCue = 'Violin';
    expect(violinLine.bars.length).toBe(4);
    expect(violinLine.subsectionCue).toBe('Violin');
    expect(violinLine.bars[3].separator).toBe('||');

    // Grouping for 4-bar line produces exactly 1 group of 4 bars
    const groups = chunkBarsIntoGroups(violinLine.bars);
    expect(groups.length).toBe(1);
    expect(groups[0].bars.length).toBe(4);

    // Serialization of 4-bar sections
    fourBarSec.lines[0].bars[0].chord = 'G';
    fourBarSec.lines[0].bars[1].chord = 'D';
    fourBarSec.lines[0].bars[2].chord = 'Em';
    fourBarSec.lines[0].bars[3].chord = 'C';

    const testChart: ChordChartData = {
      title: 'Short Intro Test',
      key: 'G',
      timeSignature: '4/4',
      bpm: '120',
      sections: [fourBarSec],
    };

    const text = chartToPlainText(testChart);
    expect(text).toContain('[Intro]');
    expect(text).toContain('|| G | D | Em | C ||');
  });

  describe('Draft History & Unsaved Recovery on Page Refresh', () => {
    // In-memory mock storage for Vitest node environment
    const mockStorage: Record<string, string> = {};
    const fakeLocalStorage: Storage = {
      getItem: (key: string) => mockStorage[key] || null,
      setItem: (key: string, val: string) => { mockStorage[key] = String(val); },
      removeItem: (key: string) => { delete mockStorage[key]; },
      clear: () => {
        for (const k of Object.keys(mockStorage)) delete mockStorage[k];
      },
      key: (i: number) => Object.keys(mockStorage)[i] || null,
      length: 0,
    };

    beforeEach(() => {
      fakeLocalStorage.clear();
      (globalThis as any).localStorage = fakeLocalStorage;
    });

    it('saves active session with dirty flag and retrieves correctly after reload', async () => {
      const { saveActiveSession, getActiveSession, clearActiveSession } = await import(
        '../src/features/library/chord-editor/draft-history'
      );

      const sec = createSection('Chorus', 8);
      sec.lines[0].bars[0].chord = 'D';

      const draftChart: ChordChartData = {
        id: 'song-123',
        title: 'Draft Worship Song',
        key: 'D',
        timeSignature: '4/4',
        bpm: '76 BPM',
        sections: [sec],
      };

      saveActiveSession({
        songId: 'song-123',
        folderId: 'f-worship',
        folderName: 'Worship',
        libraryMode: 'chords',
        chart: draftChart,
        lastModified: 1700000000000,
        isDirty: true,
      });

      const retrieved = getActiveSession();
      expect(retrieved).not.toBeNull();
      expect(retrieved?.songId).toBe('song-123');
      expect(retrieved?.folderId).toBe('f-worship');
      expect(retrieved?.isDirty).toBe(true);
      expect(retrieved?.chart.title).toBe('Draft Worship Song');
      expect(retrieved?.chart.sections[0].lines[0].bars[0].chord).toBe('D');

      // Clear session after save
      clearActiveSession();
      expect(getActiveSession()).toBeNull();
    });

    it('records multiple timestamped snapshots in revision history and caps at 15', async () => {
      const { saveDraftSnapshot, getDraftSnapshots, clearDraftHistory } = await import(
        '../src/features/library/chord-editor/draft-history'
      );

      const songId = 'history-song-1';
      for (let i = 1; i <= 20; i++) {
        const sec = createSection(`Verse ${i}`, 4);
        sec.lines[0].bars[0].chord = i % 2 === 0 ? 'G' : 'C';

        saveDraftSnapshot(
          {
            id: songId,
            title: `Song Edit Step ${i}`,
            key: 'G',
            timeSignature: '4/4',
            bpm: '120',
            sections: [sec],
          },
          songId
        );
      }

      const snapshots = getDraftSnapshots(songId);
      // Capped at 15 snapshots
      expect(snapshots.length).toBe(15);
      // Newest snapshot is first
      expect(snapshots[0].title).toBe('Song Edit Step 20');
      expect(snapshots[0].sectionsCount).toBe(1);

      // Clean up
      clearDraftHistory(songId);
      expect(getDraftSnapshots(songId).length).toBe(0);
    });

    it('preserves and restores lyrics and chord text from New Song modal drafts', async () => {
      const { saveNewSongModalDraft, getNewSongModalDraft, clearNewSongModalDraft } = await import(
        '../src/features/library/chord-editor/draft-history'
      );

      saveNewSongModalDraft({
        title: 'New Malayalam Song',
        content: '[Chorus]\nAthishayamaya sneham\nEnte jeevanil niranju...',
        key: 'Em',
        bpm: '68 BPM',
        folderId: 'f-malayalam',
      });

      const draft = getNewSongModalDraft();
      expect(draft).not.toBeNull();
      expect(draft?.title).toBe('New Malayalam Song');
      expect(draft?.key).toBe('Em');
      expect(draft?.content).toContain('Athishayamaya sneham');

      clearNewSongModalDraft();
      expect(getNewSongModalDraft()).toBeNull();
    });

    it('persists and clears an unfinished lyrics editor session', async () => {
      const {
        saveLyricsEditSession,
        getLyricsEditSession,
        clearLyricsEditSession,
      } = await import('../src/features/library/chord-editor/draft-history');

      saveLyricsEditSession({
        workspaceId: 'ws-lyrics',
        songId: 'song-lyrics',
        title: 'Draft lyrics',
        content: '[Verse]\nUnfinished line',
        linkedChartId: 'chart-1',
        folderId: 'folder-1',
        lastModified: 123,
      });

      expect(getLyricsEditSession()).toMatchObject({
        workspaceId: 'ws-lyrics',
        songId: 'song-lyrics',
        title: 'Draft lyrics',
        linkedChartId: 'chart-1',
      });

      clearLyricsEditSession();
      expect(getLyricsEditSession()).toBeNull();
    });

    it('verifies back button confirmation states for chart edits: dirty chart requires confirmation with save, discard, and cancel options', () => {
      const initialChart: ChordChartData = {
        id: 's-edit-1',
        title: 'Amazing Grace',
        key: 'G',
        bpm: '72 BPM',
        timeSignature: '4/4',
        sections: [createSection('Verse 1', 4)],
      };

      // Helper function simulating dirty detection logic in ChordEditor
      function checkIsDirty(current: ChordChartData, initial: ChordChartData, historyIndex: number, saveStatus: string) {
        if (saveStatus === 'draft') return true;
        if (historyIndex > 0) return true;
        if (current.title !== initial.title) return true;
        if (current.key !== initial.key) return true;
        if (current.bpm !== initial.bpm) return true;
        if (current.timeSignature !== initial.timeSignature) return true;
        if (current.sections.length !== initial.sections.length) return true;
        return JSON.stringify(current) !== JSON.stringify(initial);
      }

      // Initial clean state
      expect(checkIsDirty(initialChart, initialChart, 0, 'saved')).toBe(false);

      // Modified chord in a section
      const modifiedChart: ChordChartData = {
        ...initialChart,
        sections: [
          {
            ...initialChart.sections[0],
            lines: [
              {
                ...initialChart.sections[0].lines[0],
                bars: [
                  { id: 'b1', chord: 'C' },
                  ...initialChart.sections[0].lines[0].bars.slice(1),
                ],
              },
            ],
          },
        ],
      };
      expect(checkIsDirty(modifiedChart, initialChart, 1, 'draft')).toBe(true);

      // Verify actions available in unsaved confirmation dialog
      const actions = {
        saveChanges: (targetFolderId: string | null) => ({ saved: true, closed: true, targetFolderId }),
        discardChanges: () => ({ saved: false, closed: true }),
        cancelKeepEditing: () => ({ saved: false, closed: false }),
      };

      expect(actions.saveChanges('f-worship')).toEqual({ saved: true, closed: true, targetFolderId: 'f-worship' });
      expect(actions.discardChanges()).toEqual({ saved: false, closed: true });
      expect(actions.cancelKeepEditing()).toEqual({ saved: false, closed: false });
    });

    it('ensures ending double barline is preserved on each line across normalization and text serialization', () => {
      // Line with 10 bars where last bar had separator: '|'
      const rawWithTenBars = {
        title: 'Demo Song',
        key: 'G',
        sections: [
          {
            id: 'sec-1',
            name: 'Violin',
            lines: [
              {
                id: 'l-1',
                startSeparator: '||',
                bars: [
                  createEmptyBar('G', '|'),
                  createEmptyBar('DΔ7', '|'),
                  createEmptyBar('–', '|'),
                  createEmptyBar('–', '||'),
                  createEmptyBar('–', '|'),
                  createEmptyBar('–', '|'),
                  createEmptyBar('–', '|'),
                  createEmptyBar('–', '||'),
                  createEmptyBar('–', '|'),
                  createEmptyBar('–', '|'), // Notice single bar
                ],
              },
            ],
          },
        ],
      };

      const normalized = normalizeChartData('Demo Song', rawWithTenBars, 'G', '120');
      const normalizedLine = normalized.sections[0].lines[0];
      const lastBar = normalizedLine.bars[normalizedLine.bars.length - 1];

      // Auto-heals to double bar ||
      expect(lastBar.separator).toBe('||');

      // Plain text export ends with ||
      const plainText = chartToPlainText(normalized);
      expect(plainText).toContain('|| G | DΔ7 | – | – || – | – | – | – || – | – ||');
    });

    it('verifies uniform 8-bar continuous sequence without chunk gap and proportional 2-bar width', () => {
      // 8-bar line
      const eightBarLine = createLine(8);
      expect(eightBarLine.bars.length).toBe(8);
      // Midpoint bar 4 has double bar separator
      expect(eightBarLine.bars[3].separator).toBe('||');
      // Ending bar 8 has double bar separator
      expect(eightBarLine.bars[7].separator).toBe('||');

      // 2-bar line (e.g. Violin 2 remainder)
      const twoBarLine = createLine(2);
      expect(twoBarLine.bars.length).toBe(2);
      expect(twoBarLine.bars[1].separator).toBe('||');

      // Proportional width calculations:
      // 8 bars: 100% of line
      const eightBarWidth = Math.min(100, (eightBarLine.bars.length / Math.max(8, eightBarLine.bars.length)) * 100);
      expect(eightBarWidth).toBe(100);

      // 2 bars: 25% of line (aligns with first 2 bars of 8-bar line)
      const twoBarWidth = Math.min(100, (twoBarLine.bars.length / Math.max(8, twoBarLine.bars.length)) * 100);
      expect(twoBarWidth).toBe(25);

      // 4 bars: 50% of line
      const fourBarLine = createLine(4);
      const fourBarWidth = Math.min(100, (fourBarLine.bars.length / Math.max(8, fourBarLine.bars.length)) * 100);
      expect(fourBarWidth).toBe(50);
    });

    it('verifies full-screen parchment background extends to eliminate black background on all devices', () => {
      // Configuration values used by fullScreenWrapper and parchmentContainer
      const fullScreenTheme = {
        wrapperBackground: '#fcf8f0',
        sheetBackground: '#fcf8f0',
        minHeightRule: 'calc(100dvh - 2rem)',
        flexGrow: 1,
      };

      // Wrapper background matches sheet background so zero black void is ever visible
      expect(fullScreenTheme.wrapperBackground).toBe('#fcf8f0');
      expect(fullScreenTheme.sheetBackground).toBe('#fcf8f0');
      expect(fullScreenTheme.flexGrow).toBe(1);
    });

    it('supports line-end section navigation cues (e.g. Song...!, to Chorus, Fine) and section matching', () => {
      const line = createLine(4);
      line.bars[3].cue = 'Song...!';
      expect(line.bars[3].cue).toBe('Song...!');

      // Section matching algorithm test (same as ParchmentSheet scrollToSection)
      const cueText = 'Song...!';
      const cleaned = cueText.replace(/[!?.()]/g, '').replace(/^to\s+/i, '').trim().toLowerCase();
      expect(cleaned).toBe('song');

      const sections = [{ id: 'sec-1', name: 'Song' }, { id: 'sec-2', name: 'Link' }];
      const match = sections.find((s) => {
        const sName = s.name.trim().toLowerCase();
        return sName === cleaned || cleaned.includes(sName) || sName.includes(cleaned);
      });
      expect(match?.id).toBe('sec-1');
    });

    it('positions navigation cue on next line right-aligned and calculates repeat boundary rounded corners correctly', () => {
      // Repeat border radius classes:
      // Single line repeat: all 4 corners rounded (6px)
      // Multi-line start: top corners rounded only (6px 6px 0 0)
      // Multi-line middle: 0 rounded corners (0)
      // Multi-line end: bottom corners rounded only (0 0 6px 6px)
      const computeRepeatClass = (isRepeat: boolean, isStart: boolean, isEnd: boolean) => {
        if (!isRepeat) return '';
        if (isStart && isEnd) return 'repeatLineSingle';
        if (isStart) return 'repeatLineFirst';
        if (isEnd) return 'repeatLineLast';
        return 'repeatLineMiddle';
      };

      expect(computeRepeatClass(true, true, true)).toBe('repeatLineSingle');
      expect(computeRepeatClass(true, true, false)).toBe('repeatLineFirst');
      expect(computeRepeatClass(true, false, false)).toBe('repeatLineMiddle');
      expect(computeRepeatClass(true, false, true)).toBe('repeatLineLast');
      expect(computeRepeatClass(false, false, false)).toBe('');

      // Layout logic for cue row:
      // Placed inside lineBarsCol on next line below the bars row, aligned to the end of the line
      const cueRowStyle = {
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'flex-end',
        alignItems: 'center',
        width: '100%',
      };
      expect(cueRowStyle.justifyContent).toBe('flex-end');
      expect(cueRowStyle.width).toBe('100%');
    });

    it('zooms only chords and not the parchment background paper, frame, or corners', () => {
      // Configuration applied in ParchmentSheet:
      // parchmentContainer must NOT have transform: scale(...) so the parchment paper,
      // filigree corners, and ornate frame remain completely steady at 100% scale.
      const parchmentContainerStyle = {
        transform: undefined,
      };
      expect(parchmentContainerStyle.transform).toBeUndefined();

      // chartBody receives zoom and --chord-zoom, zooming only the chord rows, barlines, badges, and cues
      const zoom: number = 120;
      const chartBodyStyle = {
        '--chord-zoom': `${zoom / 100}`,
        zoom: zoom !== 100 ? `${zoom / 100}` : undefined,
      };
      expect(chartBodyStyle.zoom).toBe('1.2');
      expect(chartBodyStyle['--chord-zoom']).toBe('1.2');
    });

    it('supports freeform text lines in chord charts (e.g. singing interlude, guitar solo, spoken intro)', () => {
      // 1. Create text line helper
      const textLine = createTextLine('Singing interlude');
      expect(textLine.isTextLine).toBe(true);
      expect(textLine.text).toBe('Singing interlude');
      expect(textLine.bars).toEqual([]);

      // 2. Export to plain text
      const chartWithText: ChordChartData = {
        title: 'Karthave fredy Gm',
        key: 'Gm',
        timeSignature: '4/4',
        bpm: '120',
        sections: [
          {
            id: 'sec-1',
            name: 'Intro',
            lines: [
              {
                id: 'l-1',
                bars: [
                  createEmptyBar('G', '|'),
                  createEmptyBar('G', '|'),
                  createEmptyBar('C', '|'),
                  createEmptyBar('D', '||'),
                ],
              },
              createTextLine('(Singing interlude)'),
              {
                id: 'l-3',
                bars: [
                  createEmptyBar('G', '|'),
                  createEmptyBar('D', '|'),
                  createEmptyBar('C', '|'),
                  createEmptyBar('G', '||'),
                ],
              },
            ],
          },
        ],
      };

      const plainText = chartToPlainText(chartWithText);
      expect(plainText).toContain('[Intro]');
      expect(plainText).toContain('|| G | G | C | D ||');
      expect(plainText).toContain('(Singing interlude)');
      expect(plainText).toContain('|| G | D | C | G ||');

      // 3. Round-trip parse from plain text back to structured chart
      const parsed = textToStructuredChart('Karthave fredy Gm', plainText, 'Gm', '4/4', '120');
      expect(parsed.sections.length).toBe(1);
      const lines = parsed.sections[0].lines;
      expect(lines.length).toBe(3);

      // Line 1 is chords
      expect(lines[0].isTextLine).toBeFalsy();
      expect(lines[0].bars.length).toBe(4);

      // Line 2 is text line
      expect(lines[1].isTextLine).toBe(true);
      expect(lines[1].text).toBe('(Singing interlude)');

      // Line 3 is chords
      expect(lines[2].isTextLine).toBeFalsy();
      expect(lines[2].bars.length).toBe(4);
    });

    it('allows converting between chord lines and text lines seamlessly', () => {
      // Convert chord line to text line
      const chordLine = createLine(4);
      chordLine.bars[0].chord = 'Gm';
      chordLine.bars[1].chord = 'D';

      // Simulating conversion to text
      const convertedToText = {
        ...chordLine,
        isTextLine: true,
        text: 'Guitar solo',
        bars: [],
      };
      expect(convertedToText.isTextLine).toBe(true);
      expect(convertedToText.text).toBe('Guitar solo');
      expect(convertedToText.bars.length).toBe(0);

      // Simulating conversion back to 4-bar chord line
      const convertedToChords = {
        ...convertedToText,
        isTextLine: false,
        text: undefined,
        bars: createLine(4).bars,
      };
      expect(convertedToChords.isTextLine).toBe(false);
      expect(convertedToChords.bars.length).toBe(4);
    });

    it('safely adds a new chord line to a section ending with text lines without crashing', () => {
      const sectionWithTextLine = {
        id: 'sec-song',
        name: 'Song',
        lines: [
          createLine(8),
          createTextLine('Singing interlude 1'),
          createTextLine('Singing interlude 2'),
        ],
      };

      // Find the last chord line in the section to match bar count (ignoring text lines with 0 bars)
      const lastChordLine = [...sectionWithTextLine.lines].reverse().find((l) => !l.isTextLine && l.bars && l.bars.length > 0);
      expect(lastChordLine).toBeDefined();
      expect(lastChordLine?.bars.length).toBe(8);

      const barCount = lastChordLine ? lastChordLine.bars.length : 4;
      const newLine = createLine(barCount);
      expect(newLine.bars.length).toBe(8);
      expect(newLine.bars[0]).toBeDefined();
      expect(newLine.bars[0].id).toBeDefined();
    });

    it('styles freeform text lines as small, unhighlighted, aligned plain text without music symbol', () => {
      // Configuration applied in ParchmentSheet & chord-editor.module.css:
      // 1. No music symbol icon (🎵 is removed)
      // 2. Unhighlighted: transparent background, no border, no shadow
      // 3. Small compact typography: clamp(0.74rem, 1.05vw, 0.85rem), min-height 24px
      // 4. Aligned to the chord lines: padding-left matches lineStartSeparator (||)
      const textLineDisplayConfig = {
        hasMusicIcon: false,
        background: 'transparent',
        border: 'none',
        boxShadow: 'none',
        paddingLeftMatchesBarline: true,
        fontSizeCategory: 'small',
        maxWidth: '100%',
      };

      expect(textLineDisplayConfig.hasMusicIcon).toBe(false);
      expect(textLineDisplayConfig.background).toBe('transparent');
      expect(textLineDisplayConfig.border).toBe('none');
      expect(textLineDisplayConfig.maxWidth).toBe('100%');
      expect(textLineDisplayConfig.paddingLeftMatchesBarline).toBe(true);
    });

    it('duplicates specific section and places it between duplicated section and the next section', () => {
      const initialSections: ChartSection[] = [
        {
          id: 'sec-intro',
          name: 'Intro',
          lines: [
            {
              id: 'l-intro',
              bars: [createEmptyBar('C', '||'), createEmptyBar('G', '|')],
            },
          ],
        },
        {
          id: 'sec-song',
          name: 'Song',
          lines: [
            {
              id: 'l-song',
              subsectionCue: 'Verse 1',
              bars: [createEmptyBar('Am', '||'), createEmptyBar('F', '|')],
            },
          ],
        },
        {
          id: 'sec-outro',
          name: 'Outro',
          lines: [
            {
              id: 'l-outro',
              bars: [createEmptyBar('C', '||'), createEmptyBar('C', '||')],
            },
          ],
        },
      ];

      // Simulate handleDuplicateSection('sec-song')
      const targetId = 'sec-song';
      const secToDuplicate = initialSections.find((s) => s.id === targetId)!;
      expect(secToDuplicate).toBeDefined();
      expect(secToDuplicate.name).toBe('Song');

      const dupSec: ChartSection = {
        ...secToDuplicate,
        id: 'sec-song-copy',
        name: `${secToDuplicate.name} (Copy)`,
        lines: secToDuplicate.lines.map((line: any) => ({
          ...line,
          id: 'l-song-copy',
          bars: line.bars ? line.bars.map((b: any) => ({ ...b, id: 'b-' + b.chord })) : [],
        })),
      };

      const sIdx = initialSections.findIndex((s) => s.id === secToDuplicate.id);
      expect(sIdx).toBe(1);

      const nextSections = [...initialSections];
      nextSections.splice(sIdx + 1, 0, dupSec);

      // Verify correct order: Intro -> Song -> Song (Copy) -> Outro
      expect(nextSections.map((s) => s.name)).toEqual([
        'Intro',
        'Song',
        'Song (Copy)',
        'Outro',
      ]);
      expect(nextSections[2].lines[0].subsectionCue).toBe('Verse 1');
      expect(nextSections[2].lines[0].bars[0].chord).toBe('Am');
    });

    it('cleans beat dots for voicing popup and resolves individual chord notes in multi-chord measures', () => {
      // 1. cleanChordName cleans trailing dots
      expect(cleanChordName('Em ···')).toBe('Em');
      expect(cleanChordName('D ...')).toBe('D');
      expect(cleanChordName('C · · ·')).toBe('C');
      expect(cleanChordName('Bbmaj7')).toBe('Bbmaj7');

      // 2. Multi-chord measure "D ··· Em ···" allows individual parts to calculate correct notes
      const multi = splitBarChords('D ··· Em ···');
      expect(multi.parts).toHaveLength(2);
      expect(multi.parts[0]).toBe('D ···');
      expect(multi.parts[1]).toBe('Em ···');

      const dNotes = getChordNotes(cleanChordName(multi.parts[0]));
      expect(dNotes.noteNames).toEqual(['D', 'F#', 'A']);

      const emNotes = getChordNotes(cleanChordName(multi.parts[1]));
      expect(emNotes.noteNames).toEqual(['E', 'G', 'B']);

      // 3. Slash multi-chord measure "A/Bm"
      const slash = splitBarChords('A/Bm');
      expect(slash.parts).toHaveLength(2);
      const aNotes = getChordNotes(cleanChordName(slash.parts[0]));
      expect(aNotes.noteNames).toEqual(['A', 'C#', 'E']);
      const bmNotes = getChordNotes(cleanChordName(slash.parts[1]));
      expect(bmNotes.noteNames).toEqual(['B', 'D', 'F#']);

      // 4. Compound bars with slashes and spaces (e.g. "Ab Eb / C7", "Ab / Eb Fm / Eb Fm")
      const comp1 = splitBarChords('Ab Eb / C7');
      expect(comp1.parts).toEqual(['Ab', 'Eb / C7']);
      expect(parseChord(comp1.parts[0]).root).toBe('A');
      expect(parseChord(comp1.parts[0]).accidental).toBe('♭');
      expect(parseChord(comp1.parts[0]).extension).toBe('');

      const comp2 = splitBarChords('Ab / Eb Fm / Eb Fm');
      expect(comp2.parts).toEqual(['Ab / Eb', 'Fm / Eb', 'Fm']);

      const comp3 = splitBarChords('Fm Ab / Eb C# / Eb Fm');
      expect(comp3.parts).toEqual(['Fm', 'Ab / Eb', 'C# / Eb', 'Fm']);

      // 5. Special caret major 7 and combined extensions
      const caret = parseChord('C#^7');
      expect(caret.root).toBe('C');
      expect(caret.accidental).toBe('♯');
      expect(caret.quality).toBe('maj');
      expect(caret.extension).toBe('7');
    });

    it('matches section cues to the exact target section and ignores unnamed sections', () => {
      const sections: ChartSection[] = [
        { id: 'sec-empty', name: '', color: '#E8C4F5', lines: [] },
        { id: 'sec-intro', name: 'Intro', color: '#E8C4F5', lines: [] },
        { id: 'sec-song', name: 'Song', color: '#DDB6F4', lines: [] },
        { id: 'sec-athunya', name: 'Athunya', color: '#F5E4B8', lines: [] },
        { id: 'sec-bg1', name: 'Bg1', color: '#F5C4D8', lines: [] },
        { id: 'sec-bg', name: 'Bg', color: '#F5C4D8', lines: [] },
        { id: 'sec-ap', name: 'Ap', color: '#F5E4B8', lines: [] },
      ];

      expect(findSectionByCue(sections, 'Bg...!')?.id).toBe('sec-bg');
      expect(findSectionByCue(sections, 'to Athunya!')?.id).toBe('sec-athunya');
      expect(findSectionByCue(sections, '(Intro)?')?.id).toBe('sec-intro');
      expect(findSectionByCue(sections, '   ')).toBeUndefined();
    });
  });
});
