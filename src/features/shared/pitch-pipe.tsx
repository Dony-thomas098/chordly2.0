'use client';

import { useEffect, useRef, useState } from 'react';
import { CHROMATIC_SHARP } from '../library/chord-editor/chord-types';
import styles from './metronome.module.css';

export function PitchPipe() {
  const [note, setNote] = useState(69);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const audio = useRef<AudioContext | null>(null);

  useEffect(() => () => {
    const context = audio.current;
    audio.current = null;
    void context?.close().catch(() => undefined);
  }, []);

  function stop() {
    const context = audio.current;
    audio.current = null;
    void context?.close().catch(() => undefined);
    setPlaying(false);
  }

  async function toggle() {
    if (audio.current) {
      stop();
      return;
    }

    setError('');
    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      audio.current = context;
      setPlaying(true);
      await context.resume();
      if (audio.current !== context) return;

      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime;
      oscillator.frequency.value = 440 * 2 ** ((note - 69) / 12);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.25, start + 0.03);
      gain.gain.setValueAtTime(0.25, start + 1.85);
      gain.gain.linearRampToValueAtTime(0, start + 2);
      oscillator.connect(gain).connect(context.destination);
      oscillator.onended = () => {
        if (audio.current === context) stop();
      };
      oscillator.start(start);
      oscillator.stop(start + 2);
    } catch {
      if (context && audio.current !== context) return;
      stop();
      setError('Unable to play the reference note.');
    }
  }

  return (
    <section className={styles.card} aria-labelledby="pitch-pipe-title">
      <div className={styles.header}><h4 id="pitch-pipe-title">Pitch Pipe</h4></div>
      <label className={styles.signature}>
        Reference note
        <select value={note} onChange={(event) => {
          stop();
          setNote(Number(event.currentTarget.value));
        }}>
          {[3, 4, 5].map((octave) => (
            <optgroup key={octave} label={`Octave ${octave}`}>
              {CHROMATIC_SHARP.map((pitch, index) => (
                <option key={pitch} value={(octave + 1) * 12 + index}>{pitch}{octave}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <p className={styles.pulse}>{(440 * 2 ** ((note - 69) / 12)).toFixed(1)} Hz</p>
      <div className={styles.actions}>
        <button type="button" onClick={() => void toggle()}>{playing ? 'Stop note' : 'Play note'}</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
