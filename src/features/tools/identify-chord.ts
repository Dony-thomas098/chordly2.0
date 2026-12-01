const chordFormulas = [
  { suffix: ' major', intervals: [0, 4, 7] },
  { suffix: ' minor', intervals: [0, 3, 7] },
  { suffix: 'dim', intervals: [0, 3, 6] },
  { suffix: 'aug', intervals: [0, 4, 8] },
  { suffix: 'sus2', intervals: [0, 2, 7] },
  { suffix: 'sus4', intervals: [0, 5, 7] },
  { suffix: '7', intervals: [0, 4, 7, 10] },
  { suffix: '7(no3)', intervals: [0, 7, 10] },
  { suffix: 'maj7', intervals: [0, 4, 7, 11] },
  { suffix: 'm7', intervals: [0, 3, 7, 10] },
  { suffix: 'dim7', intervals: [0, 3, 6, 9] },
  { suffix: 'm7♭5', intervals: [0, 3, 6, 10] },
  { suffix: 'm(maj7)', intervals: [0, 3, 7, 11] },
  { suffix: '6', intervals: [0, 4, 7, 9] },
  { suffix: 'm6', intervals: [0, 3, 7, 9] },
  { suffix: '7sus4', intervals: [0, 5, 7, 10] },
  { suffix: '7♭5', intervals: [0, 4, 6, 10] },
  { suffix: '7♯5', intervals: [0, 4, 8, 10] },
  { suffix: 'add9', intervals: [0, 2, 4, 7] },
  { suffix: 'm(add9)', intervals: [0, 2, 3, 7] },
  { suffix: 'add11', intervals: [0, 4, 5, 7] },
  { suffix: 'm(add11)', intervals: [0, 3, 5, 7] },
  { suffix: '6/9', intervals: [0, 2, 4, 7, 9] },
  { suffix: '9', intervals: [0, 2, 4, 7, 10] },
  { suffix: 'maj9', intervals: [0, 2, 4, 7, 11] },
  { suffix: 'm9', intervals: [0, 2, 3, 7, 10] },
  { suffix: '7♭9', intervals: [0, 1, 4, 7, 10] },
  { suffix: '7♯9', intervals: [0, 3, 4, 7, 10] },
  { suffix: '11', intervals: [0, 2, 4, 5, 7, 10] },
  { suffix: '11(no3)', intervals: [0, 2, 5, 7, 10] },
  { suffix: 'maj11', intervals: [0, 2, 4, 5, 7, 11] },
  { suffix: 'maj9♯11', intervals: [0, 2, 4, 6, 7, 11] },
  { suffix: 'm11', intervals: [0, 2, 3, 5, 7, 10] },
  { suffix: '13', intervals: [0, 2, 4, 5, 7, 9, 10] },
  { suffix: '13(no11)', intervals: [0, 2, 4, 7, 9, 10] },
  { suffix: 'maj13', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { suffix: 'm13', intervals: [0, 2, 3, 5, 7, 9, 10] },
];

export const supportedChordTypes = chordFormulas.map(({ suffix }) => suffix.trim());

export function identifyChord(pitchClasses: readonly number[]) {
  const selected = new Set(pitchClasses);
  const matches: { root: number; suffix: string }[] = [];

  for (const root of [...selected].sort((a, b) => a - b)) {
    for (const { suffix, intervals } of chordFormulas) {
      if (intervals.length === selected.size && intervals.every((interval) => selected.has((root + interval) % 12))) {
        matches.push({ root, suffix });
      }
    }
  }
  return matches;
}
