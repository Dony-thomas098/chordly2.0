/**
 * Verified guitar chord voicings and fretboard helpers.
 *
 * String order: [low E (6th), A (5th), D (4th), G (3rd), B (2nd), high E (1st)].
 * Fret values: -1 = muted (X), 0 = open (O), 1+ = fret number (absolute).
 * baseFret: 1 for open-position shapes; > 1 for shapes higher up the neck.
 */

export interface GuitarVoicing {
  /** Absolute frets for [E2, A2, D3, G3, B3, E4]. -1 = muted, 0 = open. */
  frets: [number, number, number, number, number, number];
  /** Optional finger numbers (1=index, 2=middle, 3=ring, 4=pinky, 0=open/muted). */
  fingers?: [number, number, number, number, number, number];
  /** Starting fret shown at top of diagram (1 for open position). */
  baseFret: number;
  /** Optional barre indicators (string indices 0..5 from low E to high E). */
  barres?: { fret: number; fromString: number; toString: number }[];
  /** Short label, e.g. "Open", "Barre", "Alt". */
  label?: string;
}

// Standard tuning pitch classes (C=0 .. B=11): E2, A2, D3, G3, B3, E4
export const STANDARD_GUITAR_TUNING = [4, 9, 2, 7, 11, 4] as const;

const PITCH_CLASS_MAP: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1,
  D: 2, 'D#': 3, Eb: 3,
  E: 4, Fb: 4, 'E#': 5,
  F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8,
  A: 9, 'A#': 10, Bb: 10,
  B: 11, Cb: 11, 'B#': 0,
};

const ENHARMONIC_CANONICAL: Record<string, string> = {
  'C#': 'Db', Db: 'C#',
  'D#': 'Eb', Eb: 'D#',
  'F#': 'Gb', Gb: 'F#',
  'G#': 'Ab', Ab: 'G#',
  'A#': 'Bb', Bb: 'A#',
};

export function noteToPitchClass(note: string): number | null {
  const normalized = note.trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  return PITCH_CLASS_MAP[normalized] ?? null;
}

/**
 * Returns the pitch class (0-11) of the lowest sounding string in a voicing,
 * or null if all strings are muted.
 */
export function getLowestSoundingPitchClass(frets: readonly number[]): number | null {
  for (let i = 0; i < 6; i++) {
    const f = frets[i];
    if (f >= 0) {
      return (STANDARD_GUITAR_TUNING[i] + f) % 12;
    }
  }
  return null;
}

/**
 * Verified guitar voicings keyed by canonical chord symbol (ASCII # / b).
 */
const VERIFIED_GUITAR_VOICINGS: Record<string, GuitarVoicing[]> = {
  // ── Major triads ──────────────────────────────────────────────────────────
  C: [
    { frets: [-1, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0], baseFret: 1, label: 'Open' },
    { frets: [-1, 3, 5, 5, 5, 3], fingers: [0, 1, 3, 3, 3, 1], baseFret: 3, barres: [{ fret: 3, fromString: 1, toString: 5 }], label: 'Barre (3fr)' },
  ],
  'C#': [
    { frets: [-1, 4, 6, 6, 6, 4], fingers: [0, 1, 3, 3, 3, 1], baseFret: 4, barres: [{ fret: 4, fromString: 1, toString: 5 }], label: 'Barre (4fr)' },
  ],
  Db: [
    { frets: [-1, 4, 6, 6, 6, 4], fingers: [0, 1, 3, 3, 3, 1], baseFret: 4, barres: [{ fret: 4, fromString: 1, toString: 5 }], label: 'Barre (4fr)' },
  ],
  D: [
    { frets: [-1, -1, 0, 2, 3, 2], fingers: [0, 0, 0, 1, 3, 2], baseFret: 1, label: 'Open' },
    { frets: [-1, 5, 7, 7, 7, 5], fingers: [0, 1, 3, 3, 3, 1], baseFret: 5, barres: [{ fret: 5, fromString: 1, toString: 5 }], label: 'Barre (5fr)' },
  ],
  Eb: [
    { frets: [-1, 6, 8, 8, 8, 6], fingers: [0, 1, 3, 3, 3, 1], baseFret: 6, barres: [{ fret: 6, fromString: 1, toString: 5 }], label: 'Barre (6fr)' },
    { frets: [-1, -1, 1, 3, 4, 3], fingers: [0, 0, 1, 2, 4, 3], baseFret: 1, label: 'Closed' },
  ],
  E: [
    { frets: [0, 2, 2, 1, 0, 0], fingers: [0, 2, 3, 1, 0, 0], baseFret: 1, label: 'Open' },
    { frets: [-1, 7, 9, 9, 9, 7], fingers: [0, 1, 3, 3, 3, 1], baseFret: 7, barres: [{ fret: 7, fromString: 1, toString: 5 }], label: 'Barre (7fr)' },
  ],
  F: [
    { frets: [1, 3, 3, 2, 1, 1], fingers: [1, 3, 4, 2, 1, 1], baseFret: 1, barres: [{ fret: 1, fromString: 0, toString: 5 }], label: 'Barre' },
    { frets: [-1, -1, 3, 2, 1, 1], fingers: [0, 0, 3, 2, 1, 1], baseFret: 1, barres: [{ fret: 1, fromString: 4, toString: 5 }], label: 'Compact' },
  ],
  'F#': [
    { frets: [2, 4, 4, 3, 2, 2], fingers: [1, 3, 4, 2, 1, 1], baseFret: 2, barres: [{ fret: 2, fromString: 0, toString: 5 }], label: 'Barre (2fr)' },
  ],
  Gb: [
    { frets: [2, 4, 4, 3, 2, 2], fingers: [1, 3, 4, 2, 1, 1], baseFret: 2, barres: [{ fret: 2, fromString: 0, toString: 5 }], label: 'Barre (2fr)' },
  ],
  G: [
    { frets: [3, 2, 0, 0, 0, 3], fingers: [2, 1, 0, 0, 0, 3], baseFret: 1, label: 'Open' },
    { frets: [3, 2, 0, 0, 3, 3], fingers: [2, 1, 0, 0, 3, 4], baseFret: 1, label: 'Open (D)' },
  ],
  Ab: [
    { frets: [4, 6, 6, 5, 4, 4], fingers: [1, 3, 4, 2, 1, 1], baseFret: 4, barres: [{ fret: 4, fromString: 0, toString: 5 }], label: 'Barre (4fr)' },
  ],
  A: [
    { frets: [-1, 0, 2, 2, 2, 0], fingers: [0, 0, 1, 2, 3, 0], baseFret: 1, label: 'Open' },
    { frets: [5, 7, 7, 6, 5, 5], fingers: [1, 3, 4, 2, 1, 1], baseFret: 5, barres: [{ fret: 5, fromString: 0, toString: 5 }], label: 'Barre (5fr)' },
  ],
  Bb: [
    { frets: [-1, 1, 3, 3, 3, 1], fingers: [0, 1, 2, 3, 4, 1], baseFret: 1, barres: [{ fret: 1, fromString: 1, toString: 5 }], label: 'Barre' },
    { frets: [6, 8, 8, 7, 6, 6], fingers: [1, 3, 4, 2, 1, 1], baseFret: 6, barres: [{ fret: 6, fromString: 0, toString: 5 }], label: 'Barre (6fr)' },
  ],
  B: [
    { frets: [-1, 2, 4, 4, 4, 2], fingers: [0, 1, 2, 3, 4, 1], baseFret: 2, barres: [{ fret: 2, fromString: 1, toString: 5 }], label: 'Barre (2fr)' },
    { frets: [7, 9, 9, 8, 7, 7], fingers: [1, 3, 4, 2, 1, 1], baseFret: 7, barres: [{ fret: 7, fromString: 0, toString: 5 }], label: 'Barre (7fr)' },
  ],

  // ── Minor triads ──────────────────────────────────────────────────────────
  Cm: [
    { frets: [-1, 3, 5, 5, 4, 3], fingers: [0, 1, 3, 4, 2, 1], baseFret: 3, barres: [{ fret: 3, fromString: 1, toString: 5 }], label: 'Barre (3fr)' },
  ],
  'C#m': [
    { frets: [-1, 4, 6, 6, 5, 4], fingers: [0, 1, 3, 4, 2, 1], baseFret: 4, barres: [{ fret: 4, fromString: 1, toString: 5 }], label: 'Barre (4fr)' },
  ],
  Dm: [
    { frets: [-1, -1, 0, 2, 3, 1], fingers: [0, 0, 0, 2, 3, 1], baseFret: 1, label: 'Open' },
    { frets: [-1, 5, 7, 7, 6, 5], fingers: [0, 1, 3, 4, 2, 1], baseFret: 5, barres: [{ fret: 5, fromString: 1, toString: 5 }], label: 'Barre (5fr)' },
  ],
  Ebm: [
    { frets: [-1, 6, 8, 8, 7, 6], fingers: [0, 1, 3, 4, 2, 1], baseFret: 6, barres: [{ fret: 6, fromString: 1, toString: 5 }], label: 'Barre (6fr)' },
  ],
  Em: [
    { frets: [0, 2, 2, 0, 0, 0], fingers: [0, 2, 3, 0, 0, 0], baseFret: 1, label: 'Open' },
    { frets: [-1, 7, 9, 9, 8, 7], fingers: [0, 1, 3, 4, 2, 1], baseFret: 7, barres: [{ fret: 7, fromString: 1, toString: 5 }], label: 'Barre (7fr)' },
  ],
  Fm: [
    { frets: [1, 3, 3, 1, 1, 1], fingers: [1, 3, 4, 1, 1, 1], baseFret: 1, barres: [{ fret: 1, fromString: 0, toString: 5 }], label: 'Barre' },
  ],
  'F#m': [
    { frets: [2, 4, 4, 2, 2, 2], fingers: [1, 3, 4, 1, 1, 1], baseFret: 2, barres: [{ fret: 2, fromString: 0, toString: 5 }], label: 'Barre (2fr)' },
  ],
  Gm: [
    { frets: [3, 5, 5, 3, 3, 3], fingers: [1, 3, 4, 1, 1, 1], baseFret: 3, barres: [{ fret: 3, fromString: 0, toString: 5 }], label: 'Barre (3fr)' },
  ],
  'G#m': [
    { frets: [4, 6, 6, 4, 4, 4], fingers: [1, 3, 4, 1, 1, 1], baseFret: 4, barres: [{ fret: 4, fromString: 0, toString: 5 }], label: 'Barre (4fr)' },
  ],
  Am: [
    { frets: [-1, 0, 2, 2, 1, 0], fingers: [0, 0, 2, 3, 1, 0], baseFret: 1, label: 'Open' },
    { frets: [5, 7, 7, 5, 5, 5], fingers: [1, 3, 4, 1, 1, 1], baseFret: 5, barres: [{ fret: 5, fromString: 0, toString: 5 }], label: 'Barre (5fr)' },
  ],
  Bbm: [
    { frets: [-1, 1, 3, 3, 2, 1], fingers: [0, 1, 3, 4, 2, 1], baseFret: 1, barres: [{ fret: 1, fromString: 1, toString: 5 }], label: 'Barre' },
  ],
  Bm: [
    { frets: [-1, 2, 4, 4, 3, 2], fingers: [0, 1, 3, 4, 2, 1], baseFret: 2, barres: [{ fret: 2, fromString: 1, toString: 5 }], label: 'Barre (2fr)' },
  ],

  // ── Dominant 7th ──────────────────────────────────────────────────────────
  C7: [{ frets: [-1, 3, 2, 3, 1, 0], fingers: [0, 3, 2, 4, 1, 0], baseFret: 1, label: 'Open' }],
  D7: [{ frets: [-1, -1, 0, 2, 1, 2], fingers: [0, 0, 0, 2, 1, 3], baseFret: 1, label: 'Open' }],
  E7: [{ frets: [0, 2, 0, 1, 0, 0], fingers: [0, 2, 0, 1, 0, 0], baseFret: 1, label: 'Open' }],
  F7: [{ frets: [1, 3, 1, 2, 1, 1], fingers: [1, 3, 1, 2, 1, 1], baseFret: 1, barres: [{ fret: 1, fromString: 0, toString: 5 }], label: 'Barre' }],
  G7: [{ frets: [3, 2, 0, 0, 0, 1], fingers: [3, 2, 0, 0, 0, 1], baseFret: 1, label: 'Open' }],
  A7: [{ frets: [-1, 0, 2, 0, 2, 0], fingers: [0, 0, 1, 0, 2, 0], baseFret: 1, label: 'Open' }],
  Bb7: [{ frets: [-1, 1, 3, 1, 3, 1], fingers: [0, 1, 3, 1, 4, 1], baseFret: 1, barres: [{ fret: 1, fromString: 1, toString: 5 }], label: 'Barre' }],
  B7: [{ frets: [-1, 2, 1, 2, 0, 2], fingers: [0, 2, 1, 3, 0, 4], baseFret: 1, label: 'Open' }],

  // ── Major 7th ─────────────────────────────────────────────────────────────
  Cmaj7: [{ frets: [-1, 3, 2, 0, 0, 0], fingers: [0, 3, 2, 0, 0, 0], baseFret: 1, label: 'Open' }],
  Dmaj7: [{ frets: [-1, -1, 0, 2, 2, 2], fingers: [0, 0, 0, 1, 1, 1], baseFret: 1, label: 'Open' }],
  Emaj7: [{ frets: [0, 2, 1, 1, 0, 0], fingers: [0, 3, 1, 2, 0, 0], baseFret: 1, label: 'Open' }],
  Fmaj7: [{ frets: [-1, -1, 3, 2, 1, 0], fingers: [0, 0, 3, 2, 1, 0], baseFret: 1, label: 'Open' }],
  Gmaj7: [{ frets: [3, 2, 0, 0, 0, 2], fingers: [3, 2, 0, 0, 0, 1], baseFret: 1, label: 'Open' }],
  Amaj7: [{ frets: [-1, 0, 2, 1, 2, 0], fingers: [0, 0, 2, 1, 3, 0], baseFret: 1, label: 'Open' }],
  Bbmaj7: [{ frets: [-1, 1, 3, 2, 3, 1], fingers: [0, 1, 3, 2, 4, 1], baseFret: 1, barres: [{ fret: 1, fromString: 1, toString: 5 }], label: 'Barre' }],

  // ── Minor 7th ─────────────────────────────────────────────────────────────
  Cm7: [{ frets: [-1, 3, 5, 3, 4, 3], fingers: [0, 1, 3, 1, 2, 1], baseFret: 3, barres: [{ fret: 3, fromString: 1, toString: 5 }], label: 'Barre (3fr)' }],
  'C#m7': [{ frets: [-1, 4, 6, 4, 5, 4], fingers: [0, 1, 3, 1, 2, 1], baseFret: 4, barres: [{ fret: 4, fromString: 1, toString: 5 }], label: 'Barre (4fr)' }],
  Dm7: [{ frets: [-1, -1, 0, 2, 1, 1], fingers: [0, 0, 0, 2, 1, 1], baseFret: 1, label: 'Open' }],
  Em7: [{ frets: [0, 2, 2, 0, 3, 0], fingers: [0, 1, 2, 0, 3, 0], baseFret: 1, label: 'Open' }],
  'F#m7': [{ frets: [2, 4, 2, 2, 2, 2], fingers: [1, 3, 1, 1, 1, 1], baseFret: 2, barres: [{ fret: 2, fromString: 0, toString: 5 }], label: 'Barre (2fr)' }],
  Gm7: [{ frets: [3, 5, 3, 3, 3, 3], fingers: [1, 3, 1, 1, 1, 1], baseFret: 3, barres: [{ fret: 3, fromString: 0, toString: 5 }], label: 'Barre (3fr)' }],
  Am7: [{ frets: [-1, 0, 2, 0, 1, 0], fingers: [0, 0, 2, 0, 1, 0], baseFret: 1, label: 'Open' }],
  Bm7: [{ frets: [-1, 2, 4, 2, 3, 2], fingers: [0, 1, 3, 1, 2, 1], baseFret: 2, barres: [{ fret: 2, fromString: 1, toString: 5 }], label: 'Barre (2fr)' }],

  // ── Sus4 / Sus2 / Add9 ────────────────────────────────────────────────────
  Csus4: [{ frets: [-1, 3, 3, 0, 1, 1], fingers: [0, 3, 4, 0, 1, 1], baseFret: 1, label: 'Open' }],
  Dsus4: [{ frets: [-1, -1, 0, 2, 3, 3], fingers: [0, 0, 0, 1, 2, 3], baseFret: 1, label: 'Open' }],
  Dsus2: [{ frets: [-1, -1, 0, 2, 3, 0], fingers: [0, 0, 0, 1, 3, 0], baseFret: 1, label: 'Open' }],
  Esus4: [{ frets: [0, 2, 2, 2, 0, 0], fingers: [0, 2, 3, 4, 0, 0], baseFret: 1, label: 'Open' }],
  Gsus4: [{ frets: [3, 3, 0, 0, 1, 3], fingers: [2, 3, 0, 0, 1, 4], baseFret: 1, label: 'Open' }],
  Asus4: [{ frets: [-1, 0, 2, 2, 3, 0], fingers: [0, 0, 1, 2, 3, 0], baseFret: 1, label: 'Open' }],
  Asus2: [{ frets: [-1, 0, 2, 2, 0, 0], fingers: [0, 0, 1, 2, 0, 0], baseFret: 1, label: 'Open' }],
  Cadd9: [{ frets: [-1, 3, 2, 0, 3, 3], fingers: [0, 2, 1, 0, 3, 4], baseFret: 1, label: 'Open' }],
  Gadd9: [{ frets: [3, 2, 0, 2, 0, 3], fingers: [2, 1, 0, 3, 0, 4], baseFret: 1, label: 'Open' }],

  // ── Standard Slash Chords (verified lowest sounding note = bass note) ───────
  'G/B': [
    { frets: [-1, 2, 0, 0, 0, 3], fingers: [0, 1, 0, 0, 0, 3], baseFret: 1, label: 'Open (B bass)' },
    { frets: [-1, 2, 0, 0, 3, 3], fingers: [0, 1, 0, 0, 3, 4], baseFret: 1, label: 'Open (D+G)' },
  ],
  'G/D': [{ frets: [-1, -1, 0, 0, 0, 3], fingers: [0, 0, 0, 0, 0, 3], baseFret: 1, label: 'D bass' }],
  'C/G': [{ frets: [3, 3, 2, 0, 1, 0], fingers: [3, 4, 2, 0, 1, 0], baseFret: 1, label: 'G bass' }],
  'C/E': [{ frets: [0, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0], baseFret: 1, label: 'E bass' }],
  'C/B': [{ frets: [-1, 2, 2, 0, 1, 0], fingers: [0, 2, 3, 0, 1, 0], baseFret: 1, label: 'B bass' }],
  'D/F#': [
    { frets: [2, 0, 0, 2, 3, 2], fingers: [1, 0, 0, 2, 4, 3], baseFret: 1, label: 'F# bass' },
    { frets: [2, -1, 0, 2, 3, 2], fingers: [1, 0, 0, 2, 4, 3], baseFret: 1, label: 'F# bass (muted A)' },
  ],
  'D/A': [{ frets: [-1, 0, 0, 2, 3, 2], fingers: [0, 0, 0, 1, 3, 2], baseFret: 1, label: 'A bass' }],
  'Am/G': [{ frets: [3, 0, 2, 2, 1, 0], fingers: [3, 0, 2, 3, 1, 0], baseFret: 1, label: 'G bass' }],
  'Am/E': [{ frets: [0, 0, 2, 2, 1, 0], fingers: [0, 0, 2, 3, 1, 0], baseFret: 1, label: 'E bass' }],
  'Am/C': [{ frets: [-1, 3, 2, 2, 1, 0], fingers: [0, 4, 2, 3, 1, 0], baseFret: 1, label: 'C bass' }],
  'F/C': [{ frets: [-1, 3, 3, 2, 1, 1], fingers: [0, 3, 4, 2, 1, 1], baseFret: 1, barres: [{ fret: 1, fromString: 4, toString: 5 }], label: 'C bass' }],
  'F/A': [{ frets: [-1, 0, 3, 2, 1, 1], fingers: [0, 0, 3, 2, 1, 1], baseFret: 1, barres: [{ fret: 1, fromString: 4, toString: 5 }], label: 'A bass' }],
  'Em/G': [{ frets: [3, 2, 2, 0, 0, 0], fingers: [3, 1, 2, 0, 0, 0], baseFret: 1, label: 'G bass' }],
  'Em/B': [{ frets: [-1, 2, 2, 0, 0, 0], fingers: [0, 1, 2, 0, 0, 0], baseFret: 1, label: 'B bass' }],
  'E/G#': [{ frets: [4, 2, 2, 1, 0, 0], fingers: [4, 2, 3, 1, 0, 0], baseFret: 1, label: 'G# bass' }],
  'A/C#': [{ frets: [-1, 4, 2, 2, 2, 0], fingers: [0, 4, 1, 1, 1, 0], baseFret: 1, barres: [{ fret: 2, fromString: 2, toString: 4 }], label: 'C# bass' }],
  'A/E': [{ frets: [0, 0, 2, 2, 2, 0], fingers: [0, 0, 1, 2, 3, 0], baseFret: 1, label: 'E bass' }],
  'Bb/D': [{ frets: [-1, -1, 0, 3, 3, 1], fingers: [0, 0, 0, 2, 3, 1], baseFret: 1, label: 'D bass' }],
  'Bb/F': [{ frets: [1, 1, 3, 3, 3, 1], fingers: [1, 1, 2, 3, 4, 1], baseFret: 1, barres: [{ fret: 1, fromString: 0, toString: 5 }], label: 'F bass' }],
  'Eb/G': [{ frets: [3, -1, 1, 3, 4, 3], fingers: [2, 0, 1, 3, 4, 3], baseFret: 1, label: 'G bass' }],
};

function normalizeLookupChord(chord: string): string {
  let s = chord
    .trim()
    .replace(/[\.·•\s]+$/, '')
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/Δ7?/g, 'maj7')
    .replace(/△7?/g, 'maj7');
  if (!s) return s;

  // Uppercase root and optional slash bass
  const slashIdx = s.indexOf('/');
  if (slashIdx > 0) {
    const main = s.slice(0, slashIdx);
    const bass = s.slice(slashIdx + 1);
    const mainNorm = main[0].toUpperCase() + main.slice(1);
    const bassNorm = bass ? bass[0].toUpperCase() + bass.slice(1) : '';
    return `${mainNorm}/${bassNorm}`;
  }
  return s[0].toUpperCase() + s.slice(1);
}

type MovableShape = {
  stringBase: 'E' | 'A';
  offsets: [number | null, number | null, number | null, number | null, number | null, number | null];
  minRootFret?: number;
  label: string;
};

const MOVABLE_SHAPES: Record<string, MovableShape[]> = {
  m9: [
    { stringBase: 'E', offsets: [0, null, 0, 0, 0, 2], label: 'E-shape m9' },
    { stringBase: 'A', offsets: [null, 0, -2, 0, 0, null], minRootFret: 2, label: 'A-shape m9' },
  ],
  '9': [
    { stringBase: 'A', offsets: [null, 0, -1, 0, 0, 0], minRootFret: 1, label: 'A-shape 9' },
    { stringBase: 'E', offsets: [0, null, 0, 1, 0, 2], label: 'E-shape 9' },
  ],
  maj9: [
    { stringBase: 'A', offsets: [null, 0, -1, 1, 0, null], minRootFret: 1, label: 'A-shape maj9' },
    { stringBase: 'E', offsets: [0, null, 1, 1, 0, 2], label: 'E-shape maj9' },
  ],
  add9: [
    { stringBase: 'E', offsets: [0, 2, 2, 1, 0, 2], label: 'Movable add9' },
  ],
  madd9: [
    { stringBase: 'E', offsets: [0, 2, 2, 0, 0, 2], label: 'Movable madd9' },
  ],
  '6': [
    { stringBase: 'E', offsets: [0, null, -1, 1, 0, null], minRootFret: 1, label: 'E-shape 6' },
  ],
  m6: [
    { stringBase: 'E', offsets: [0, null, -1, 0, 0, null], minRootFret: 1, label: 'E-shape m6' },
  ],
  '7sus4': [
    { stringBase: 'E', offsets: [0, 2, 0, 2, 0, 0], label: 'E-shape 7sus4' },
    { stringBase: 'A', offsets: [null, 0, 2, 0, 3, 0], label: 'A-shape 7sus4' },
  ],
  '9sus4': [
    { stringBase: 'E', offsets: [0, 2, 0, 2, 0, 2], label: 'E-shape 9sus4' },
  ],
  '11': [
    { stringBase: 'E', offsets: [0, null, 0, 2, 0, 0], label: 'E-shape 11' },
  ],
  m11: [
    { stringBase: 'E', offsets: [0, null, 0, 0, -2, null], minRootFret: 2, label: 'E-shape m11' },
  ],
  '13': [
    { stringBase: 'E', offsets: [0, null, 0, 1, 2, null], label: 'E-shape 13' },
  ],
  dim7: [
    { stringBase: 'E', offsets: [0, null, -1, 0, -1, null], minRootFret: 1, label: 'E-shape dim7' },
    { stringBase: 'A', offsets: [null, 0, 1, -1, 1, null], minRootFret: 1, label: 'A-shape dim7' },
  ],
  m7b5: [
    { stringBase: 'E', offsets: [0, null, 0, 0, -1, null], minRootFret: 1, label: 'E-shape m7♭5' },
    { stringBase: 'A', offsets: [null, 0, 1, 0, 1, null], label: 'A-shape m7♭5' },
  ],
};

function buildMovableVoicings(chord: string): GuitarVoicing[] {
  const match = chord.match(/^([A-G][#b]?)(.+)$/);
  if (!match) return [];
  const rootPc = noteToPitchClass(match[1]);
  if (rootPc === null) return [];
  const rawSuffix = match[2]
    .replace(/^min/, 'm')
    .replace(/^M(?=7|9)/, 'maj')
    .replace(/ø7?/, 'm7b5')
    .replace(/°7/, 'dim7')
    .replace(/9\+4/, '9sus4');
  const shapes = MOVABLE_SHAPES[rawSuffix];
  if (!shapes) return [];

  const voicings: GuitarVoicing[] = [];
  for (const shape of shapes) {
    const baseOpenPc = shape.stringBase === 'E' ? 4 : 9;
    let r = (rootPc - baseOpenPc + 12) % 12;
    if (shape.minRootFret && r < shape.minRootFret) {
      r += 12;
    }
    const frets = shape.offsets.map((off) => (off === null ? -1 : r + off)) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    if (frets.some((f) => f < -1 || f > 15)) continue;
    const positive = frets.filter((f) => f > 0);
    const minFret = positive.length > 0 ? Math.min(...positive) : 1;
    const maxFret = positive.length > 0 ? Math.max(...positive) : 1;
    const baseFret = maxFret <= 4 ? 1 : minFret;
    voicings.push({ frets, baseFret, label: shape.label });
  }
  return voicings;
}

/**
 * Looks up verified guitar voicings for a chord symbol.
 * Returns an empty array when no verified shape is available.
 * For standard slash chords, verifies the lowest sounding note matches the bass note.
 */
export function getGuitarVoicings(chord: string): GuitarVoicing[] {
  const norm = normalizeLookupChord(chord);
  if (!norm) return [];

  const candidates = [norm];

  // Try enharmonic equivalents for root and/or slash bass
  const slashIdx = norm.indexOf('/');
  if (slashIdx > 0) {
    const main = norm.slice(0, slashIdx);
    const bass = norm.slice(slashIdx + 1);
    const mainRootMatch = main.match(/^([A-G][#b]?)(.*)$/);
    if (mainRootMatch) {
      const altRoot = ENHARMONIC_CANONICAL[mainRootMatch[1]] ?? mainRootMatch[1];
      const altBass = ENHARMONIC_CANONICAL[bass] ?? bass;
      candidates.push(`${altRoot}${mainRootMatch[2]}/${bass}`);
      candidates.push(`${mainRootMatch[1]}${mainRootMatch[2]}/${altBass}`);
      candidates.push(`${altRoot}${mainRootMatch[2]}/${altBass}`);
    }
  } else {
    const rootMatch = norm.match(/^([A-G][#b]?)(.*)$/);
    if (rootMatch) {
      const altRoot = ENHARMONIC_CANONICAL[rootMatch[1]];
      if (altRoot) {
        candidates.push(`${altRoot}${rootMatch[2]}`);
      }
    }
  }

  let found: GuitarVoicing[] = [];
  for (const key of candidates) {
    if (VERIFIED_GUITAR_VOICINGS[key]) {
      found = VERIFIED_GUITAR_VOICINGS[key];
      break;
    }
  }

  if (found.length === 0 && slashIdx < 0) {
    found = buildMovableVoicings(norm);
  }

  if (found.length === 0) return [];

  // Enforce lowest sounding note for standard slash chords
  if (slashIdx > 0) {
    const bassNote = norm.slice(slashIdx + 1);
    const expectedPitch = noteToPitchClass(bassNote);
    if (expectedPitch !== null) {
      return found.filter((v) => getLowestSoundingPitchClass(v.frets) === expectedPitch);
    }
  }

  return found;
}
