'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './metronome.module.css';

const minBpm = 30;
const maxBpm = 300;
const initialBpm = 74;
const signatures = {
  '2/4': { clicks: 2, subdivision: 1, pulse: 'quarter note' },
  '3/4': { clicks: 3, subdivision: 1, pulse: 'quarter note' },
  '4/4': { clicks: 4, subdivision: 1, pulse: 'quarter note' },
  '5/4': { clicks: 5, subdivision: 1, pulse: 'quarter note' },
  '6/8': { clicks: 6, subdivision: 3, pulse: 'dotted quarter note' },
  '7/8': { clicks: 7, subdivision: 1, pulse: 'eighth note' },
};
type TimeSignature = keyof typeof signatures;

function clampBpm(bpm: number) {
  return Math.min(maxBpm, Math.max(minBpm, Math.round(bpm)));
}

export function Metronome() {
  const [input, setInput] = useState(String(initialBpm));
  const [active, setActive] = useState(false);
  const [error, setError] = useState('');
  const [signature, setSignature] = useState<TimeSignature>('4/4');
  const meter = useRef<TimeSignature>('4/4');
  const bpm = useRef(initialBpm);
  const taps = useRef<number[]>([]);
  const audio = useRef<{ context: AudioContext; timer?: number } | null>(null);

  useEffect(() => () => {
    const playback = audio.current;
    audio.current = null;
    if (playback) {
      window.clearInterval(playback.timer);
      void playback.context.close().catch(() => undefined);
    }
  }, []);

  function commitBpm(value: number) {
    bpm.current = clampBpm(value);
    setInput(String(bpm.current));
  }

  function tapTempo() {
    const now = performance.now();
    const last = taps.current.at(-1);
    taps.current = last === undefined || now - last > 2500
      ? [now]
      : [...taps.current.slice(-4), now];
    if (taps.current.length >= 3) {
      commitBpm(60_000 * (taps.current.length - 1) / (now - taps.current[0]));
    }
  }

  async function togglePlayback() {
    const current = audio.current;
    if (current) {
      audio.current = null;
      window.clearInterval(current.timer);
      void current.context.close().catch(() => undefined);
      setActive(false);
      return;
    }

    setError('');
    let playback: { context: AudioContext; timer?: number } | undefined;
    try {
      playback = { context: new AudioContext() };
      audio.current = playback;
      setActive(true);
      const { context } = playback;
      await context.resume();
      if (audio.current !== playback) return;

      let nextBeat = context.currentTime + 0.01;
      let clickInBar = 0;
      let currentMeter = meter.current;
      function schedule() {
        nextBeat = Math.max(nextBeat, context.currentTime);
        while (nextBeat < context.currentTime + 0.1) {
          if (meter.current !== currentMeter) {
            currentMeter = meter.current;
            clickInBar = 0;
          }
          const { clicks, subdivision } = signatures[currentMeter];
          const downbeat = clickInBar === 0;
          const pulse = clickInBar % subdivision === 0;
          const click = context.createOscillator();
          const volume = context.createGain();
          click.frequency.value = downbeat ? 1500 : 1000;
          volume.gain.setValueAtTime(downbeat ? 0.4 : pulse ? 0.25 : 0.12, nextBeat);
          volume.gain.exponentialRampToValueAtTime(0.001, nextBeat + 0.035);
          click.connect(volume).connect(context.destination);
          click.start(nextBeat);
          click.stop(nextBeat + 0.04);
          nextBeat += 60 / (bpm.current * subdivision);
          clickInBar = (clickInBar + 1) % clicks;
        }
      }
      schedule();
      playback.timer = window.setInterval(schedule, 25);
    } catch {
      if (playback) {
        if (audio.current !== playback) return;
        audio.current = null;
        void playback.context.close().catch(() => undefined);
        setActive(false);
      }
      setError('Unable to start audio.');
    }
  }

  return (
    <section className={styles.card} aria-label="Metronome">
      <div className={styles.header}>
        <h4>Metronome</h4>
        <label className={styles.tempo}>
          <input
            type="number"
            aria-label="Tempo in beats per minute"
            min={minBpm}
            max={maxBpm}
            step={1}
            value={input}
            onChange={(event) => {
              const { value, valueAsNumber } = event.currentTarget;
              setInput(value);
              taps.current = [];
              if (valueAsNumber >= minBpm && valueAsNumber <= maxBpm) {
                bpm.current = clampBpm(valueAsNumber);
              }
            }}
            onBlur={() => commitBpm(input ? Number(input) : bpm.current)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
          BPM
        </label>
      </div>
      <label className={styles.signature}>
        Time signature
        <select
          value={signature}
          onChange={(event) => {
            const value = event.currentTarget.value as TimeSignature;
            meter.current = value;
            setSignature(value);
            taps.current = [];
          }}
        >
          {Object.keys(signatures).map((value) => <option key={value}>{value}</option>)}
        </select>
      </label>
      <p className={styles.pulse}>BPM and taps count each {signatures[signature].pulse}.</p>
      <div className={styles.actions}>
        <button type="button" onClick={tapTempo}>Tap Tempo</button>
        <button type="button" onClick={() => void togglePlayback()}>{active ? 'Stop' : 'Start'}</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
