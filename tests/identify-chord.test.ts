import { describe, expect, it } from 'vitest';
import { identifyChord } from '../src/features/tools/identify-chord';

describe('reverse chord matching', () => {
  it('finds major, minor, and dominant seventh chords regardless of selection order', () => {
    expect(identifyChord([7, 0, 4])).toEqual([{ root: 0, suffix: ' major' }]);
    expect(identifyChord([7, 3, 0])).toEqual([{ root: 0, suffix: ' minor' }]);
    expect(identifyChord([10, 4, 0, 7])).toEqual([{ root: 0, suffix: '7' }]);
    expect(identifyChord([2, 7, 11])).toEqual([{ root: 7, suffix: ' major' }]);
  });

  it('requires exact matches and returns all matching names', () => {
    expect(identifyChord([0, 1, 5])).toEqual([]);
    expect(identifyChord([0, 4])).toEqual([]);
    expect(identifyChord([0, 2, 7])).toEqual([
      { root: 0, suffix: 'sus2' },
      { root: 7, suffix: 'sus4' },
    ]);
  });

  it('recognizes extended chords from different roots and labels supported omissions', () => {
    expect(identifyChord([7, 9, 11, 2, 5])).toContainEqual({ root: 7, suffix: '9' });
    expect(identifyChord([0, 2, 3, 5, 7, 10])).toContainEqual({ root: 0, suffix: 'm11' });
    expect(identifyChord([0, 2, 5, 7, 10])).toContainEqual({ root: 0, suffix: '11(no3)' });
    expect(identifyChord([0, 2, 4, 5, 7, 9, 10])).toContainEqual({ root: 0, suffix: '13' });
    expect(identifyChord([0, 2, 4, 7])).toContainEqual({ root: 0, suffix: 'add9' });
  });

  it('identifies the F7 voicing with its third omitted', () => {
    expect(identifyChord([0, 3, 5])).toEqual([{ root: 5, suffix: '7(no3)' }]);
    expect(identifyChord([0, 3, 5, 9])).toEqual([{ root: 5, suffix: '7' }]);
  });

  it('distinguishes added elevenths from full eleventh chords', () => {
    const screenshotNotes = [4, 1, 8, 6];
    expect(identifyChord(screenshotNotes)).toContainEqual({ root: 1, suffix: 'm(add11)' });
    expect(identifyChord(screenshotNotes)).not.toContainEqual({ root: 1, suffix: 'm11' });
    expect(identifyChord([0, 4, 5, 7])).toContainEqual({ root: 0, suffix: 'add11' });
  });
});
