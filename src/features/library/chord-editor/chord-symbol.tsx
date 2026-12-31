'use client';

import React, { useState, useRef, useEffect, useLayoutEffect, useId } from 'react';
import styles from './chord-editor.module.css';
import { getGuitarVoicings, type GuitarVoicing } from './guitar-chords';
import { useChartDisplay, type DiagramInstrument } from './chart-display-context';

// Global coordinator for active piano chord voicing modal:
// Guarantees only one piano keyboard chart is open at any time,
// closes when clicking outside, and switches immediately when clicking another chord.
type VoicingSubscriber = (activeId: string | null) => void;
let globalActiveVoicingId: string | null = null;
const voicingSubscribers = new Set<VoicingSubscriber>();

export function closeActiveVoicing() {
  globalActiveVoicingId = null;
  voicingSubscribers.forEach((fn) => fn(null));
}

export function openVoicingFor(id: string) {
  globalActiveVoicingId = id;
  voicingSubscribers.forEach((fn) => fn(id));
}

interface ParsedChord {
  root: string;
  accidental: string;
  quality: string;
  extension: string;
  beats?: string;
  bass?: {
    root: string;
    accidental: string;
    extension?: string;
  };
  raw: string;
  isSpecial: boolean; // '%', '–', '-', '.'
}

/**
 * Parses chord string into root, accidental, quality, extension, and optional slash bass.
 * E.g. "Bbmaj7" -> root: "B", accidental: "b", quality: "maj", extension: "7"
 * "Dm/C" -> root: "D", quality: "m", bass: { root: "C", accidental: "" }
 * "F#m7" -> root: "F", accidental: "#", quality: "m", extension: "7"
 * "C°" -> root: "C", accidental: "", extension: "°"
 * "C+" -> root: "C", accidental: "", extension: "+"
 */
export function parseChord(chordText: string): ParsedChord {
  const trimmed = chordText.trim();

  if (!trimmed || trimmed === '–' || trimmed === '-' || trimmed === '_' || trimmed === '%' || trimmed === '.' || trimmed === '...' || trimmed === '···') {
    return {
      root: trimmed || '–',
      accidental: '',
      quality: '',
      extension: '',
      raw: trimmed,
      isSpecial: true,
    };
  }

  let mainPart = trimmed;
  let bassPart = '';
  let beats = '';

  // Extract trailing beat rhythm dots (e.g. "C . . .", "Em ·· ·", "D ...")
  const beatMatch = mainPart.match(/^(.*?)(\s*[\.·•][\.·•\s]*)$/);
  if (beatMatch && beatMatch[1].trim()) {
    mainPart = beatMatch[1].trim();
    const rawDots = beatMatch[2];
    const dotCount = (rawDots.match(/[\.·•]/g) || []).length;
    beats = Array(dotCount).fill('·').join(' ');
  }

  if (mainPart.includes('/')) {
    const split = mainPart.split('/');
    mainPart = split[0].trim();
    bassPart = split[1]?.trim() || '';
  }

  // Parse root and accidental from mainPart
  const rootMatch = mainPart.match(/^([A-Ga-g])([#b♯♭]?)(.*)$/);
  if (!rootMatch) {
    // If not standard chord (e.g. text annotation), treat as is
    return {
      root: mainPart,
      accidental: '',
      quality: '',
      extension: '',
      beats: beats || undefined,
      raw: trimmed,
      isSpecial: false,
    };
  }

  const root = rootMatch[1].toUpperCase();
  const rawAcc = rootMatch[2];
  const accidental = rawAcc === '#' ? '♯' : rawAcc === 'b' ? '♭' : rawAcc;
  let rest = rootMatch[3] || '';

  // Safety: If rest contains a space followed by another chord root (e.g. " Fm", " Eb", " C#"),
  // strip it out so the second chord is never swallowed as an extension of the first chord!
  const spaceChordIdx = rest.search(/\s+[A-Ga-g]/);
  if (spaceChordIdx !== -1) {
    rest = rest.slice(0, spaceChordIdx).trim();
  }

  // Parse quality and extensions from rest
  // Qualities: maj, min, m, sus4, sus2, sus, dim, aug, add, 2, 4, 6, 7, 9, 11, 13, °, +
  let quality = '';
  let extension = '';

  // Clean ordinal suffixes like "6th" -> "6", "9th" -> "9"
  const cleanRest = rest.replace(/(\d+)(?:st|nd|rd|th)/i, '$1');

  // Check for common patterns
  if (cleanRest.startsWith('maj') || cleanRest.startsWith('Maj') || cleanRest.startsWith('Δ') || cleanRest.startsWith('△') || cleanRest.startsWith('^')) {
    quality = 'maj';
    extension = cleanRest.replace(/^(maj|Maj|Δ|△|\^)/, '') || '7';
  } else if (cleanRest.startsWith('M7')) {
    quality = 'M';
    extension = '7' + cleanRest.slice(2);
  } else if (cleanRest.startsWith('min') || cleanRest.startsWith('Min')) {
    quality = 'm';
    extension = cleanRest.slice(3);
  } else if (cleanRest.startsWith('m') && !cleanRest.startsWith('maj')) {
    quality = 'm';
    extension = cleanRest.slice(1);
  } else if (cleanRest.startsWith('sus') || cleanRest.startsWith('Sus')) {
    quality = 'sus';
    extension = cleanRest.slice(3) || '4';
  } else if (cleanRest.startsWith('dim') || cleanRest.startsWith('°')) {
    quality = 'dim';
    extension = cleanRest.startsWith('°') ? '°' : cleanRest.slice(3) || '°';
  } else if (cleanRest.startsWith('aug') || cleanRest.startsWith('+')) {
    quality = 'aug';
    extension = cleanRest.startsWith('+') ? '+' : cleanRest.slice(3) || '+';
  } else if (cleanRest.startsWith('ø')) {
    quality = 'ø';
    extension = cleanRest.slice(1);
  } else if (cleanRest.startsWith('add')) {
    quality = 'add';
    extension = cleanRest.slice(3);
  } else {
    extension = cleanRest;
  }

  // Handle bass note or slash chord if present
  let bass: { root: string; accidental: string; extension?: string } | undefined;
  if (bassPart) {
    const bassMatch = bassPart.match(/^([A-Ga-g])([#b♯♭]?)(.*)$/);
    if (bassMatch) {
      const bRoot = bassMatch[1].toUpperCase();
      const bAcc = bassMatch[2] === '#' ? '♯' : bassMatch[2] === 'b' ? '♭' : bassMatch[2];
      const bExt = bassMatch[3] || '';
      bass = { root: bRoot, accidental: bAcc, extension: bExt || undefined };
    } else {
      bass = { root: bassPart, accidental: '' };
    }
  }

  return {
    root,
    accidental,
    quality,
    extension,
    beats: beats || undefined,
    bass,
    raw: trimmed,
    isSpecial: false,
  };
}

const CHROMATIC_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const CHROMATIC_FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const NOTE_MAP: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, 'C♯': 1, 'D♭': 1,
  D: 2, 'D#': 3, Eb: 3, 'D♯': 3, 'E♭': 3,
  E: 4,
  F: 5, 'F#': 6, Gb: 6, 'F♯': 6, 'G♭': 6,
  G: 7, 'G#': 8, Ab: 8, 'G♯': 8, 'A♭': 8,
  A: 9, 'A#': 10, Bb: 10, 'A♯': 10, 'B♭': 10,
  B: 11,
};

/**
 * Transposes a single note string by a semitone offset.
 */
function transposeNote(note: string, acc: string, steps: number, preferFlats = false): { root: string; accidental: string } {
  if (steps === 0) return { root: note, accidental: acc };
  const rawKey = note + (acc === '♯' ? '#' : acc === '♭' ? 'b' : acc);
  const val = NOTE_MAP[rawKey];
  if (val === undefined) return { root: note, accidental: acc };

  const targetVal = (((val + steps) % 12) + 12) % 12;
  const scale = preferFlats ? CHROMATIC_FLATS : CHROMATIC_NOTES;
  const targetNote = scale[targetVal];
  if (targetNote.length === 2) {
    return { root: targetNote[0], accidental: targetNote[1] === 'b' ? '♭' : '♯' };
  }
  return { root: targetNote, accidental: '' };
}

function transposeSingleChord(chord: string, steps: number, preferFlats?: boolean): string {
  if (steps === 0 || !chord.trim()) return chord;
  const parsed = parseChord(chord);
  if (parsed.isSpecial) return chord;

  const useFlats = preferFlats ?? (chord.includes('b') || chord.includes('♭'));
  const newRoot = transposeNote(parsed.root, parsed.accidental, steps, useFlats);
  let res = newRoot.root + (newRoot.accidental === '♯' ? '#' : newRoot.accidental === '♭' ? 'b' : '');

  // Preserve symbol representation if originally written with symbols
  if (parsed.quality === 'dim' && (parsed.extension === '°' || chord.includes('°'))) {
    res += '°' + (parsed.extension && parsed.extension !== '°' ? parsed.extension : '');
  } else if (parsed.quality === 'aug' && (parsed.extension === '+' || chord.includes('+'))) {
    res += '+' + (parsed.extension && parsed.extension !== '+' ? parsed.extension : '');
  } else if (parsed.quality === 'maj' && (chord.includes('Δ') || chord.includes('△'))) {
    res += 'Δ' + (parsed.extension && parsed.extension !== '7' ? parsed.extension : '7');
  } else {
    if (parsed.quality) res += parsed.quality;
    if (parsed.extension) res += parsed.extension;
  }

  if (parsed.bass) {
    const newBass = transposeNote(parsed.bass.root, parsed.bass.accidental, steps, useFlats);
    res += '/' + newBass.root + (newBass.accidental === '♯' ? '#' : newBass.accidental === '♭' ? 'b' : '') + (parsed.bass.extension || '');
  }
  if (parsed.beats) {
    res += ' ' + parsed.beats;
  }
  return res;
}

/**
 * Splits a bar chord string into multiple sub-chords.
 * Standard slash chords (e.g. G/B, Bb/D, D/F#) stay a single chord.
 * Multi-chord slash chains (e.g. A/Bm, Dm/F#m/A/Gm) and space-separated chords are split.
 */
export interface ChordSplitResult {
  type: 'slash' | 'space' | 'single';
  parts: string[];
}

export function splitBarChords(chord: string): ChordSplitResult {
  const trimmed = chord.trim();
  if (!trimmed) return { type: 'single', parts: [trimmed] };

  if (
    trimmed === '–' ||
    trimmed === '-' ||
    trimmed === '_' ||
    trimmed === '%' ||
    trimmed === '.' ||
    trimmed === '...' ||
    trimmed === '···'
  ) {
    return { type: 'single', parts: [trimmed] };
  }

  // 1. A single chord with a slash bass note (e.g. "C/E", "D/F#", "Dm/C", "Bb/D"):
  // The root chord comes before '/', and ONLY a single bass note (root + accidental) comes after '/'!
  const isSingleBassChord =
    /^[A-Ga-g][#b♯♭]?(?:maj|min|m|dim|aug|sus[24]?|add[249]?|[0-9°+Δø^~-]|-(?=[0-9]))*\s*\/\s*[A-Ga-g][#b♯♭]?(?:\s*[\.·•]+)*$/.test(
      trimmed
    );
  if (isSingleBassChord) {
    return { type: 'single', parts: [trimmed] };
  }

  // 2. Tokenize chord items in the bar (matching slash chords or individual chords).
  // E.g. "Ab Eb / C7" -> ["Ab", "Eb / C7"]
  // "Ab / Eb Fm / Eb Fm" -> ["Ab / Eb", "Fm / Eb", "Fm"]
  // "Bb7 Fm / Eb Fm" -> ["Bb7", "Fm / Eb", "Fm"]
  // "Fm Ab / Eb C# / Eb Fm" -> ["Fm", "Ab / Eb", "C# / Eb", "Fm"]
  // "C G Am F" -> ["C", "G", "Am", "F"]
  // "D ··· Em ···" -> ["D ···", "Em ···"]
  const chordItemRegex =
    /(_|[A-Ga-g][#b♯♭]?(?:maj|min|m|dim|aug|sus[24]?|add[249]?|[0-9°+Δø^~-]|-(?=[0-9]))*(?:\s*[\.·•]+)*(?:\s*\/\s*(?:_|[A-Ga-g][#b♯♭]?(?:[a-zA-Z0-9°+Δø^~-]*)))?)/g;

  if (/\s/.test(trimmed)) {
    const matches = trimmed.match(chordItemRegex);
    if (matches && matches.length > 1) {
      return { type: 'space', parts: matches.map((m) => m.trim()) };
    }
  }

  // 3. Multi-chord slash chain without spaces (e.g. "A/Bm", "Dm/F#m/A/Gm", "Cmaj7/Am/F/G", "C°/C+")
  if (trimmed.includes('/')) {
    const rawParts = trimmed.split('/').map((p) => p.trim()).filter(Boolean);
    if (rawParts.length > 1) {
      return { type: 'slash', parts: rawParts };
    }
  }

  return { type: 'single', parts: [trimmed] };
}

/**
 * Strips trailing rhythm beat dots (e.g. "Em ···" -> "Em", "D ..." -> "D")
 * for clean chord title presentation and voicing calculation.
 */
export function cleanChordName(chordText: string): string {
  return chordText.replace(/[\.·•\s]+$/, '').trim();
}

/**
 * Transposes a chord string by semitones. Supports multi-chord bars (e.g. A/Bm or D ··· Em ···).
 */
export function transposeChordString(chord: string, steps: number, preferFlats?: boolean): string {
  if (steps === 0 || !chord.trim()) return chord;
  const split = splitBarChords(chord);
  if (split.type === 'slash') {
    return split.parts
      .map((p) => (p.trim() ? transposeSingleChord(p.trim(), steps, preferFlats) : ''))
      .join('/');
  }
  if (split.type === 'space') {
    return split.parts
      .map((p) => (p.trim() ? transposeSingleChord(p.trim(), steps, preferFlats) : ''))
      .join('  ');
  }
  return transposeSingleChord(chord, steps, preferFlats);
}

/**
 * Returns notes in the chord for voicing visualization (compact piano & guitar diagram).
 */
export function getChordNotes(chord: string): { noteNames: string[]; pianoIndices: number[] } {
  const hasSlash = chord.includes('/');
  const primaryChord = hasSlash ? chord.split('/')[0].trim() : chord;
  const bassPart = hasSlash ? chord.split('/')[1]?.trim() : '';
  const parsed = parseChord(primaryChord);
  if (parsed.isSpecial || !parsed.root) return { noteNames: [], pianoIndices: [] };

  const rawKey = parsed.root + (parsed.accidental === '♯' ? '#' : parsed.accidental === '♭' ? 'b' : '');
  const rootIndex = NOTE_MAP[rawKey] ?? 0;

  // Intervals relative to root
  let intervals = [0, 4, 7]; // Major triad default
  if (parsed.quality === 'm') {
    intervals = [0, 3, 7]; // Minor triad
  } else if (parsed.quality === 'dim') {
    intervals = [0, 3, 6]; // Diminished triad
  } else if (parsed.quality === 'aug') {
    intervals = [0, 4, 8]; // Augmented triad
  } else if (parsed.quality === 'sus') {
    if (parsed.extension.includes('2')) intervals = [0, 2, 7];
    else intervals = [0, 5, 7]; // sus4 default
  }

  // Extensions
  if (parsed.extension.includes('7') || parsed.quality === 'maj') {
    if (parsed.quality === 'maj' || parsed.extension.includes('maj7')) {
      intervals.push(11);
    } else {
      intervals.push(10);
    }
  } else if (parsed.quality === 'add' && parsed.extension === '9') {
    intervals.push(2);
  } else if (parsed.extension.includes('9')) {
    intervals.push(10, 14 % 12);
  } else if (parsed.extension.includes('6')) {
    intervals.push(9);
  } else if (parsed.extension.includes('4') && parsed.quality !== 'sus') {
    intervals.push(5);
  }

  const rawIndices = intervals.map((intv) => (rootIndex + intv) % 12);
  if (bassPart && /^[A-Ga-g][#b♯♭]?$/.test(bassPart)) {
    const bassKey = bassPart[0].toUpperCase() + (bassPart.slice(1) === '♯' ? '#' : bassPart.slice(1) === '♭' ? 'b' : bassPart.slice(1));
    const bassIdx = NOTE_MAP[bassKey];
    if (bassIdx !== undefined && !rawIndices.includes(bassIdx)) {
      rawIndices.push(bassIdx);
    }
  }

  const useFlats = chord.includes('b') || chord.includes('♭');
  const displayScale = useFlats
    ? ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B']
    : CHROMATIC_NOTES;
  const uniqueIndices = Array.from(new Set(rawIndices));
  const noteNames = uniqueIndices.map((idx) => displayScale[idx]);

  return { noteNames, pianoIndices: uniqueIndices };
}

/**
 * Compact Guitar Fretboard Diagram SVG
 * - 6 strings from low E (left) to high E (right)
 * - Fret lines, nut or starting fret label (e.g. 3fr), X muted, O open, dots for finger positions
 */
export function GuitarDiagramSvg({ voicing }: { voicing: GuitarVoicing }) {
  const stringCount = 6;
  const fretCount = 5;
  const leftPad = 30;
  const topPad = 24;
  const width = 180;
  const height = 140;
  const gridWidth = 125;
  const gridHeight = 90;
  const stringStep = gridWidth / (stringCount - 1);
  const fretStep = gridHeight / fretCount;
  const stringLabels = ['E', 'A', 'D', 'G', 'B', 'e'];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={styles.miniGuitarSvg} aria-label="Guitar chord diagram">
      {/* Starting fret label when higher up the neck, or thick nut at fret 1 */}
      {voicing.baseFret > 1 ? (
        <text x={leftPad - 8} y={topPad + fretStep * 0.65} textAnchor="end" fontSize="11" fontWeight="700" fill="var(--fretboard-accent, #fbbf24)">
          {voicing.baseFret}fr
        </text>
      ) : (
        <rect x={leftPad - 1} y={topPad - 3} width={gridWidth + 2} height={4} rx={1} fill="var(--fretboard-ink, #fef3c7)" />
      )}

      {/* Fret lines */}
      {Array.from({ length: fretCount + 1 }).map((_, fIdx) => {
        const y = topPad + fIdx * fretStep;
        return (
          <line
            key={`fret-${fIdx}`}
            x1={leftPad}
            y1={y}
            x2={leftPad + gridWidth}
            y2={y}
            stroke="var(--fretboard-grid, rgba(255, 255, 255, 0.25))"
            strokeWidth={fIdx === 0 ? 1.5 : 1}
          />
        );
      })}

      {/* 6 strings (low E to high E) */}
      {Array.from({ length: stringCount }).map((_, sIdx) => {
        const x = leftPad + sIdx * stringStep;
        return (
          <g key={`string-${sIdx}`}>
            <line
              x1={x}
              y1={topPad}
              x2={x}
              y2={topPad + gridHeight}
              stroke="var(--fretboard-grid, rgba(255, 255, 255, 0.4))"
              strokeWidth={1.2 + (5 - sIdx) * 0.14}
            />
            <text
              x={x}
              y={topPad + gridHeight + 16}
              textAnchor="middle"
              fontSize="10"
              fontWeight="600"
              fill="var(--fretboard-label, #a8a29e)"
            >
              {stringLabels[sIdx]}
            </text>
          </g>
        );
      })}

      {/* Barre indicators */}
      {voicing.barres?.map((barre, bIdx) => {
        const relFret = barre.fret - voicing.baseFret + 1;
        if (relFret < 1 || relFret > fretCount) return null;
        const y = topPad + (relFret - 0.5) * fretStep;
        const x1 = leftPad + barre.fromString * stringStep;
        const x2 = leftPad + barre.toString * stringStep;
        return (
          <rect
            key={`barre-${bIdx}`}
            x={x1 - 6}
            y={y - 6}
            width={x2 - x1 + 12}
            height={12}
            rx={6}
            fill="#d97706"
            opacity={0.9}
          />
        );
      })}

      {/* X (muted), O (open), and finger-position dots */}
      {voicing.frets.map((fret, sIdx) => {
        const x = leftPad + sIdx * stringStep;
        if (fret === -1) {
          return (
            <text
              key={`marker-${sIdx}`}
              x={x}
              y={topPad - 9}
              textAnchor="middle"
              fontSize="11"
              fontWeight="700"
              fill="var(--fretboard-label, #a8a29e)"
            >
              X
            </text>
          );
        }
        if (fret === 0) {
          return (
            <text
              key={`marker-${sIdx}`}
              x={x}
              y={topPad - 9}
              textAnchor="middle"
              fontSize="11"
              fontWeight="700"
              fill="var(--fretboard-ink, #fef3c7)"
            >
              O
            </text>
          );
        }
        const relFret = fret - voicing.baseFret + 1;
        if (relFret < 1 || relFret > fretCount) return null;
        const y = topPad + (relFret - 0.5) * fretStep;
        const finger = voicing.fingers?.[sIdx];
        return (
          <g key={`dot-${sIdx}`}>
            <circle cx={x} cy={y} r={7.5} fill="#f59e0b" stroke="var(--fretboard-ink, #fef3c7)" strokeWidth={1.2} />
            {finger ? (
              <text x={x} y={y + 3.5} textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#1c1917">
                {finger}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Compact keyboard highlighting the notes in a chord.
 */
export function PianoDiagram({ pianoIndices }: { pianoIndices: number[] }) {
  const whiteKeys = [
    { note: 'C', idx: 0 },
    { note: 'D', idx: 2 },
    { note: 'E', idx: 4 },
    { note: 'F', idx: 5 },
    { note: 'G', idx: 7 },
    { note: 'A', idx: 9 },
    { note: 'B', idx: 11 },
    { note: 'C', idx: 0 },
  ];

  const blackKeys = [
    { note: 'C#', idx: 1, left: 24 },
    { note: 'D#', idx: 3, left: 62 },
    { note: 'F#', idx: 6, left: 129 },
    { note: 'G#', idx: 8, left: 165 },
    { note: 'A#', idx: 10, left: 201 },
  ];

  return (
    <div className={styles.miniPianoContainer}>
      <svg viewBox="0 0 280 80" className={styles.miniPianoSvg}>
        {/* White keys */}
        {whiteKeys.map((k, i) => {
          const isPressed = pianoIndices.includes(k.idx);
          const x = i * 35;
          return (
            <g key={`white-${i}`}>
              <rect
                x={x + 1}
                y={2}
                width={33}
                height={76}
                rx={3}
                className={isPressed ? styles.pianoKeyActiveWhite : styles.pianoKeyWhite}
              />
              {isPressed && (
                <circle cx={x + 17.5} cy={64} r={4.5} fill="#b45309" />
              )}
              <text x={x + 17.5} y={75} textAnchor="middle" fontSize="9" fill={isPressed ? '#92400e' : '#78716c'}>
                {k.note}
              </text>
            </g>
          );
        })}

        {/* Black keys */}
        {blackKeys.map((k, i) => {
          const isPressed = pianoIndices.includes(k.idx);
          return (
            <g key={`black-${i}`}>
              <rect
                x={k.left}
                y={2}
                width={20}
                height={46}
                rx={2}
                className={isPressed ? styles.pianoKeyActiveBlack : styles.pianoKeyBlack}
              />
              {isPressed && (
                <circle cx={k.left + 10} cy={38} r={3.5} fill="#fef3c7" />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function PianoVoicingPopup({
  chord,
  concertChord,
  capoFret = 0,
  onClose,
}: {
  chord: string;
  concertChord?: string;
  capoFret?: number;
  onClose: () => void;
}) {
  const { defaultInstrument, isPersonalWorkspace, onChangePersonalInstrument } = useChartDisplay();
  const [instrument, setInstrument] = useState<DiagramInstrument>(defaultInstrument);
  const [voicingIdx, setVoicingIdx] = useState(0);

  useEffect(() => {
    setInstrument(defaultInstrument);
  }, [defaultInstrument]);

  useEffect(() => {
    setVoicingIdx(0);
  }, [chord]);

  const shapeTitle = cleanChordName(chord);
  const soundingTitle = cleanChordName(concertChord || chord);
  const hasCapoShift = capoFret > 0 && soundingTitle !== shapeTitle;

  // Piano shows the sounding concert chord when capo is active
  const pianoTargetTitle = hasCapoShift ? soundingTitle : shapeTitle;
  const { noteNames: pianoNoteNames, pianoIndices } = getChordNotes(pianoTargetTitle);
  const { noteNames: shapeNoteNames } = getChordNotes(shapeTitle);
  const guitarVoicings = getGuitarVoicings(shapeTitle);
  const activeGuitarVoicing = guitarVoicings[voicingIdx] || guitarVoicings[0] || null;
  const parsed = parseChord(instrument === 'piano' ? pianoTargetTitle : shapeTitle);

  const handleSwitchInstrument = (next: DiagramInstrument) => {
    setInstrument(next);
    if (isPersonalWorkspace && onChangePersonalInstrument) {
      onChangePersonalInstrument(next);
    }
  };

  const popupRef = useRef<HTMLDivElement>(null);
  const [adjustedStyle, setAdjustedStyle] = useState<React.CSSProperties>({
    visibility: 'hidden',
  });

  // Auto-dismiss on click outside the popup or pressing Escape
  useEffect(() => {
    function handlePointerDownOutside(e: PointerEvent | MouseEvent) {
      if (popupRef.current && !popupRef.current.contains(e.target as Node)) {
        onClose();
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }

    window.addEventListener('pointerdown', handlePointerDownOutside, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownOutside, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  // A scrollable chart pane can clip the popup even when it fits the window.
  useLayoutEffect(() => {
    const updatePosition = () => {
      const el = popupRef.current;
      const anchor = el?.parentElement;
      if (!el || !anchor) return;

      const margin = 12;
      let left = margin;
      let right = window.innerWidth - margin;
      let top = margin;
      let bottom = window.innerHeight - margin;

      for (let ancestor: HTMLElement | null = anchor; ancestor; ancestor = ancestor.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(ancestor);
        if (overflowX === 'visible' && overflowY === 'visible') continue;

        const bounds = ancestor.getBoundingClientRect();
        const scaleX = bounds.width / (ancestor.offsetWidth || 1);
        const scaleY = bounds.height / (ancestor.offsetHeight || 1);
        const innerLeft = bounds.left + ancestor.clientLeft * scaleX;
        const innerTop = bounds.top + ancestor.clientTop * scaleY;
        if (overflowX !== 'visible') {
          left = Math.max(left, innerLeft + margin);
          right = Math.min(right, innerLeft + ancestor.clientWidth * scaleX - margin);
        }
        if (overflowY !== 'visible') {
          top = Math.max(top, innerTop + margin);
          bottom = Math.min(bottom, innerTop + ancestor.clientHeight * scaleY - margin);
        }
      }

      const anchorRect = anchor.getBoundingClientRect();
      const scaleX = anchorRect.width / (anchor.offsetWidth || 1) || 1;
      const scaleY = anchorRect.height / (anchor.offsetHeight || 1) || 1;
      if (right <= left || bottom <= top) {
        setAdjustedStyle({ visibility: 'hidden' });
        return;
      }

      el.style.maxWidth = `${Math.min(296, (right - left) / scaleX)}px`;
      el.style.maxHeight = `${(bottom - top) / scaleY}px`;
      const rect = el.getBoundingClientRect();
      const naturalLeft = anchorRect.left + (anchorRect.width - rect.width) / 2;
      const gap = 8 * scaleY;
      const below = anchorRect.bottom + gap;
      const above = anchorRect.top - gap - rect.height;
      const preferredTop = below + rect.height > bottom && above >= top ? above : below;
      const x = (Math.max(left, Math.min(naturalLeft, right - rect.width)) - naturalLeft) / scaleX;
      const y = (Math.max(top, Math.min(preferredTop, bottom - rect.height)) - below) / scaleY;

      setAdjustedStyle({
        visibility: 'visible',
        transform: `translate(calc(-50% + ${x}px), ${y}px)`,
      });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [instrument, voicingIdx]);

  const headerTitle = instrument === 'piano' ? pianoTargetTitle : shapeTitle;
  const headerNotes = instrument === 'piano' ? pianoNoteNames : shapeNoteNames;

  return (
    <div
      ref={popupRef}
      className={styles.voicingModal}
      style={adjustedStyle}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={`${headerTitle} chord diagram`}
    >
      <div className={styles.voicingHeader}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.4rem', flexWrap: 'wrap' }}>
            <span className={styles.voicingChordTitle}>{headerTitle}</span>
            {headerNotes.length > 0 && (
              <span className={styles.voicingChordNotes}>({headerNotes.join('–')})</span>
            )}
          </div>
          {hasCapoShift && (
            <div className={styles.voicingCapoNote}>
              {instrument === 'guitar' ? (
                <>
                  <span>Sounds as <strong>{soundingTitle}</strong> · Capo {capoFret}</span>
                  {pianoNoteNames.length > 0 && (
                    <span className={styles.voicingConcertNotes}>
                      Concert notes: {pianoNoteNames.join('–')}
                    </span>
                  )}
                </>
              ) : (
                <span>Capo {capoFret} · Guitar shape: <strong>{shapeTitle}</strong></span>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          className={styles.voicingCloseBtn}
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Close voicing popup"
        >
          ✕
        </button>
      </div>

      {/* Guitar / Piano Switch */}
      <div className={styles.voicingInstrumentSwitch} role="tablist" aria-label="Chord diagram instrument">
        <button
          type="button"
          role="tab"
          aria-selected={instrument === 'guitar'}
          className={`${styles.voicingSwitchBtn} ${instrument === 'guitar' ? styles.voicingSwitchBtnActive : ''}`}
          onClick={() => handleSwitchInstrument('guitar')}
        >
          Guitar
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={instrument === 'piano'}
          className={`${styles.voicingSwitchBtn} ${instrument === 'piano' ? styles.voicingSwitchBtnActive : ''}`}
          onClick={() => handleSwitchInstrument('piano')}
        >
          Piano
        </button>
      </div>

      <div className={styles.voicingBody}>
        {instrument === 'guitar' ? (
          <div className={styles.miniGuitarContainer}>
            {activeGuitarVoicing ? (
              <>
                <GuitarDiagramSvg voicing={activeGuitarVoicing} />
                {guitarVoicings.length > 1 && (
                  <div className={styles.voicingAltRow}>
                    <button
                      type="button"
                      className={styles.voicingAltBtn}
                      onClick={() => setVoicingIdx((idx) => (idx - 1 + guitarVoicings.length) % guitarVoicings.length)}
                      aria-label="Previous guitar voicing"
                    >
                      ‹
                    </button>
                    <span className={styles.voicingAltLabel}>
                      {activeGuitarVoicing.label || 'Voicing'} ({voicingIdx + 1}/{guitarVoicings.length})
                    </span>
                    <button
                      type="button"
                      className={styles.voicingAltBtn}
                      onClick={() => setVoicingIdx((idx) => (idx + 1) % guitarVoicings.length)}
                      aria-label="Next guitar voicing"
                    >
                      ›
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className={styles.voicingUnavailable}>
                Guitar fingering unavailable.
              </div>
            )}
          </div>
        ) : (
          /* Interactive mini piano keyboard */
          <PianoDiagram pianoIndices={pianoIndices} />
        )}

        {/* Chord characteristics badge */}
        <div className={styles.voicingMetaRow}>
          <span>Root: <strong>{parsed.root}{parsed.accidental}</strong></span>
          {parsed.quality && <span>Type: <strong>{parsed.quality}</strong></span>}
          {parsed.extension && <span>Extension: <strong>{parsed.extension}</strong></span>}
          {parsed.bass && <span>Bass: <strong>/{parsed.bass.root}{parsed.bass.accidental}</strong></span>}
        </div>
      </div>
    </div>
  );
}

/**
 * Single chord item renderer:
 * - Root and accidental at baseline
 * - Minor (m) on NORMAL TEXT at baseline (Am, F#m, C#m, etc.)
 * - Symbols for Maj7 (Δ or Δ7), dim (° or °7), aug (+), etc.
 * - Superscript only for raised extensions/symbols (Δ7, °, +, 7, 9, sus4, etc.)
 */
function SingleChordView({ chordStr }: { chordStr: string }) {
  const parsed = parseChord(chordStr);
  if (parsed.isSpecial) {
    return <span className={styles.chordSpecial}>{parsed.root}</span>;
  }

  const isMinor = parsed.quality === 'm';
  let qualitySymbol = '';
  let extSymbol = parsed.extension;

  // Symbol replacements:
  // Maj7 -> triangle Δ (e.g. CΔ, CmΔ)
  // dim -> degree symbol ° (or °7)
  // aug -> plus +
  if (parsed.quality === 'maj' || parsed.quality === 'M') {
    qualitySymbol = 'Δ';
    if (extSymbol === '7' || !extSymbol) {
      extSymbol = '';
    }
  } else if (isMinor && /^(maj|Maj|Δ|△)/.test(extSymbol)) {
    const majTail = extSymbol.replace(/^(maj|Maj|Δ|△)/, '');
    qualitySymbol = 'Δ';
    extSymbol = majTail === '7' || !majTail ? '' : majTail;
  } else if (parsed.quality === 'dim') {
    qualitySymbol = '°';
    if (extSymbol === '°') extSymbol = '';
  } else if (parsed.quality === 'aug') {
    qualitySymbol = '+';
    if (extSymbol === '+') extSymbol = '';
  } else if (parsed.quality === 'ø') {
    qualitySymbol = 'ø';
  } else if (parsed.quality && !isMinor) {
    qualitySymbol = parsed.quality;
  }

  return (
    <span className={styles.chordSingleItem}>
      {/* Root Note at baseline */}
      <span className={styles.chordNote}>{parsed.root}</span>

      {/* Accidental (#/b/♯/♭) — flat raised as superscript */}
      {parsed.accidental && (
        <span className={`${styles.chordAccidental} ${parsed.accidental === '♭' ? styles.chordAccidentalFlat : ''}`}>
          {parsed.accidental}
        </span>
      )}

      {/* Minor (m) on NORMAL TEXT at baseline! e.g. Am, F#m */}
      {isMinor && (
        <span className={styles.chordMinor}>m</span>
      )}

      {/* Raised Extensions & Symbols (Δ7, °, +, 7, 9, sus4, etc.) */}
      {(qualitySymbol || extSymbol) && (
        <span className={styles.chordPowerGroup}>
          {qualitySymbol && (
            <span className={styles.chordQuality}>{qualitySymbol}</span>
          )}
          {extSymbol && (
            <span className={styles.chordExtension}>{extSymbol}</span>
          )}
        </span>
      )}

      {/* Slash bass if single sub-chord was parsed with bass note */}
      {parsed.bass && (
        <span className={styles.chordSlashGroup}>
          <span className={styles.chordSubSlash}>/</span>
          <span className={styles.chordBassNote}>{parsed.bass.root}</span>
          {parsed.bass.accidental && (
            <span className={`${styles.chordAccidental} ${parsed.bass.accidental === '♭' ? styles.chordAccidentalFlat : ''}`}>
              {parsed.bass.accidental}
            </span>
          )}
        </span>
      )}

      {/* Beat Dots indicator (e.g. · · ·) on baseline with breathing room */}
      {parsed.beats && (
        <span className={styles.chordBeats}>{parsed.beats}</span>
      )}
    </span>
  );
}

/**
 * Universal Chord Symbol Renderer.
 * Supports:
 * - Minor (m) on normal text baseline (Am, F#m, C#m, etc.)
 * - Symbols: Maj7 -> Δ7, dim -> °, aug -> +
 * - Multi-chord bars (e.g. A/Bm, Dm/F#m/A/Gm) with all slashes visible
 * - Interactive click / tap / right-click to show compact piano voicing diagram.
 * - Clicking another chord automatically closes the previous and shows the new chord's voicing.
 * - Clicking outside automatically closes the voicing diagram.
 */
export function ChordSymbol({
  chord,
  steps = 0,
  interactive = true,
  className = '',
  applyCapo = true,
}: {
  chord: string;
  steps?: number;
  interactive?: boolean;
  className?: string;
  applyCapo?: boolean;
}) {
  const symbolId = useId();
  const [activePartIdx, setActivePartIdx] = useState<number | null>(null);
  const { capoFret, preferFlats, capoDisplayMode } = useChartDisplay();
  const effectiveCapo = applyCapo ? capoFret : 0;

  const concertChord = steps !== 0 ? transposeChordString(chord, steps, preferFlats) : chord;
  const displayChord =
    effectiveCapo > 0
      ? transposeChordString(
          concertChord,
          -effectiveCapo,
          preferFlats ?? (concertChord.includes('b') || concertChord.includes('♭'))
        )
      : concertChord;
  const parsed = parseChord(displayChord);

  // Split by '/' or spaces to support multiple chords in a bar (e.g. "A/Bm" or "D ··· Em ···" or "D Em")
  const split = splitBarChords(displayChord);
  const concertSplit = splitBarChords(concertChord);
  const isMultiChord = split.parts.length > 1;
  const isDenseMulti = split.parts.length >= 3;

  // Subscribe to global active voicing coordinator
  useEffect(() => {
    const handleVoicingChange = (activeId: string | null) => {
      if (!activeId || !activeId.startsWith(symbolId)) {
        setActivePartIdx(null);
      } else {
        const suffix = activeId.slice(symbolId.length);
        const idx = suffix.startsWith(':') ? parseInt(suffix.slice(1), 10) : 0;
        setActivePartIdx(Number.isNaN(idx) ? 0 : idx);
      }
    };
    voicingSubscribers.add(handleVoicingChange);
    return () => {
      voicingSubscribers.delete(handleVoicingChange);
    };
  }, [symbolId]);

  const togglePartVoicing = (idx: number, e?: React.MouseEvent | React.PointerEvent) => {
    if (!interactive || parsed.isSpecial) return;
    if (e) {
      e.stopPropagation();
    }
    const targetId = `${symbolId}:${idx}`;
    if (globalActiveVoicingId === targetId) {
      closeActiveVoicing();
    } else {
      openVoicingFor(targetId);
    }
  };

  const handleRootClick = (e: React.MouseEvent) => {
    if (!interactive || parsed.isSpecial) return;
    // Default to opening the first chord if tapping outer area
    togglePartVoicing(0, e);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!interactive || parsed.isSpecial) return;
    e.preventDefault();
    e.stopPropagation();
    togglePartVoicing(0, e);
  };

  if (parsed.isSpecial) {
    return <span className={`${styles.chordSpecial} ${className}`}>{parsed.root}</span>;
  }

  const currentVoicingChord =
    activePartIdx !== null && split.parts[activePartIdx]?.trim()
      ? cleanChordName(split.parts[activePartIdx].trim())
      : cleanChordName(displayChord);

  const currentConcertChord =
    activePartIdx !== null && concertSplit.parts[activePartIdx]?.trim()
      ? cleanChordName(concertSplit.parts[activePartIdx].trim())
      : cleanChordName(concertChord);

  return (
    <span
      className={`${styles.chordSymbolRoot} ${isMultiChord ? styles.multiChordBar : ''} ${isDenseMulti ? styles.denseMultiChordBar : ''} ${className}`}
      onClick={handleRootClick}
      onContextMenu={handleContextMenu}
      style={{
        cursor: interactive && !parsed.isSpecial ? 'pointer' : undefined,
        zIndex: activePartIdx !== null ? 99999 : undefined,
      }}
      title={interactive ? `${displayChord} (Press chord to view notes & piano diagram)` : displayChord}
    >
      {split.type !== 'single' ? (
        split.parts.map((part, idx) => {
          const isLast = idx === split.parts.length - 1;
          const isPartActive = activePartIdx === idx;
          const partTrimmed = part.trim();
          return (
            <React.Fragment key={idx}>
              {partTrimmed ? (
                <span
                  className={`${styles.chordPartWrapper} ${interactive ? styles.interactiveChordPart : ''} ${isPartActive ? styles.activeChordItem : ''}`}
                  onClick={(e) => togglePartVoicing(idx, e)}
                  role={interactive ? 'button' : undefined}
                  tabIndex={interactive ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (interactive && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      togglePartVoicing(idx);
                    }
                  }}
                  title={interactive ? `Press ${cleanChordName(partTrimmed)} to view notes & piano diagram` : partTrimmed}
                >
                  <SingleChordView chordStr={partTrimmed} />
                </span>
              ) : null}
              {!isLast && (
                split.type === 'slash' ? (
                  <span className={styles.chordSubSlash}>/</span>
                ) : (
                  <span className={styles.chordSubSpace} />
                )
              )}
            </React.Fragment>
          );
        })
      ) : (
        <span
          className={`${styles.chordPartWrapper} ${interactive ? styles.interactiveChordPart : ''} ${activePartIdx !== null ? styles.activeChordItem : ''}`}
          onClick={(e) => togglePartVoicing(0, e)}
          role={interactive ? 'button' : undefined}
          tabIndex={interactive ? 0 : undefined}
          onKeyDown={(e) => {
            if (interactive && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              togglePartVoicing(0);
            }
          }}
          title={interactive ? `Press ${cleanChordName(displayChord)} to view notes & piano diagram` : displayChord}
        >
          <SingleChordView chordStr={displayChord} />
          {effectiveCapo > 0 && capoDisplayMode === 'shapes_and_concert' && cleanChordName(displayChord) !== cleanChordName(concertChord) && (
            <span style={{ fontSize: '0.62em', opacity: 0.7, marginLeft: '0.22rem', fontWeight: 500 }}>
              ({cleanChordName(concertChord)})
            </span>
          )}
        </span>
      )}

      {/* Optional Voicing Diagram Popup */}
      {activePartIdx !== null && (
        <PianoVoicingPopup
          chord={currentVoicingChord}
          concertChord={currentConcertChord}
          capoFret={effectiveCapo}
          onClose={closeActiveVoicing}
        />
      )}
    </span>
  );
}
