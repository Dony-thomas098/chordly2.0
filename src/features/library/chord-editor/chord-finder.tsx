'use client';

import { useState } from 'react';
import { CHROMATIC_FLAT, CHROMATIC_SHARP } from './chord-types';
import { getChordNotes, GuitarDiagramSvg, PianoDiagram } from './chord-symbol';
import { getGuitarVoicings } from './guitar-chords';
import styles from '../../shared/metronome.module.css';

const roots = CHROMATIC_SHARP.flatMap((note, index) => (
  note === CHROMATIC_FLAT[index] ? [note] : [note, CHROMATIC_FLAT[index]]
));
const qualities = [
  ['', 'Major'], ['m', 'Minor'], ['7', 'Dominant 7th'], ['maj7', 'Major 7th'],
  ['m7', 'Minor 7th'], ['sus2', 'Suspended 2nd'], ['sus4', 'Suspended 4th'],
  ['dim', 'Diminished'], ['aug', 'Augmented'],
];

export function ChordFinder() {
  const [root, setRoot] = useState('C');
  const [quality, setQuality] = useState('');
  const [instrument, setInstrument] = useState<'guitar' | 'piano'>('guitar');
  const [index, setIndex] = useState(0);
  const chord = root + quality;
  const voicings = getGuitarVoicings(chord);
  const { noteNames, pianoIndices } = getChordNotes(chord);
  const voicing = voicings[index];

  return (
    <section className={styles.card} aria-labelledby="chord-finder-title">
      <div className={styles.header}>
        <h4 id="chord-finder-title">Chord Finder</h4>
        <strong>{chord}</strong>
      </div>
      <label className={styles.signature}>
        Root
        <select value={root} onChange={(event) => {
          setRoot(event.currentTarget.value);
          setIndex(0);
        }}>
          {roots.map((note) => <option key={note}>{note}</option>)}
        </select>
      </label>
      <label className={styles.signature}>
        Chord type
        <select value={quality} onChange={(event) => {
          setQuality(event.currentTarget.value);
          setIndex(0);
        }}>
          {qualities.map(([value, label]) => <option key={label} value={value}>{label}</option>)}
        </select>
      </label>
      <label className={styles.signature}>
        Instrument
        <select value={instrument} onChange={(event) => setInstrument(event.currentTarget.value === 'piano' ? 'piano' : 'guitar')}>
          <option value="guitar">Guitar</option>
          <option value="piano">Piano</option>
        </select>
      </label>
      {instrument === 'piano' ? (
        <>
          <p className={styles.pulse}>{noteNames.join(' · ')}</p>
          <PianoDiagram pianoIndices={pianoIndices} />
        </>
      ) : voicing ? (
        <>
          <GuitarDiagramSvg voicing={voicing} />
          <p className={styles.pulse}>Low E to high E · {voicing.frets.map((fret) => fret < 0 ? 'X' : fret).join(' · ')}</p>
          {voicings.length > 1 && (
            <label className={styles.signature}>
              Voicing
              <select value={index} onChange={(event) => setIndex(Number(event.currentTarget.value))}>
                {voicings.map((option, position) => (
                  <option key={position} value={position}>{position + 1} · {option.label || 'Voicing'}</option>
                ))}
              </select>
            </label>
          )}
        </>
      ) : <p className={styles.pulse}>Guitar fingering unavailable for {chord}.</p>}
    </section>
  );
}
