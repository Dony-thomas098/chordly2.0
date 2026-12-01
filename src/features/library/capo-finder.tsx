'use client';

import { useState } from 'react';
import { getSemitoneDistance } from './transpose';
import styles from './capo-finder.module.css';

const concertNotes = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const shapeNotes = ['C', 'G', 'D', 'A', 'E', 'F', 'B', 'Db', 'Eb', 'F#', 'Ab', 'Bb'];

export function CapoFinder({
  chartKey,
  onApply,
}: {
  chartKey?: string;
  onApply?: (fret: number) => void;
}) {
  const [selectedKey, setSelectedKey] = useState('Bb');
  const [shapeNote, setShapeNote] = useState('G');
  const key = chartKey ?? selectedKey;
  const [, concertNote, quality] = key.trim().match(
    /^([A-G][#b♯♭]?)\s*(m|min(?:or)?|M|maj(?:or)?)?$/i,
  ) ?? [];
  const minor = quality !== 'M' && /^(m|min(?:or)?)$/i.test(quality ?? '');
  const fret = concertNote ? getSemitoneDistance(shapeNote, concertNote) : null;

  return (
    <div className={styles.finder}>
      <div className={styles.fields}>
        <label>
          Concert key
          {chartKey === undefined ? (
            <select value={selectedKey} onChange={(event) => setSelectedKey(event.target.value)}>
              <optgroup label="Major">
                {concertNotes.map((note) => <option key={note}>{note}</option>)}
              </optgroup>
              <optgroup label="Minor">
                {concertNotes.map((note) => <option key={note}>{note}m</option>)}
              </optgroup>
            </select>
          ) : <strong>{chartKey || 'Unset'}</strong>}
        </label>
        <label>
          Guitar shapes
          <select value={shapeNote} onChange={(event) => setShapeNote(event.target.value)}>
            {shapeNotes.map((note) => (
              <option key={note} value={note}>{note}{minor ? 'm' : ''}</option>
            ))}
          </select>
        </label>
      </div>
      {fret === null ? (
        <p role="status">Set a valid chart key to find a capo position.</p>
      ) : (
        <div className={styles.result}>
          <strong role="status">{fret === 0 ? 'No capo needed' : `Capo fret ${fret}`}</strong>
          {onApply && <button type="button" onClick={() => onApply(fret)}>Apply to chart</button>}
        </div>
      )}
    </div>
  );
}
