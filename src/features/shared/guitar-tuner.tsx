'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './metronome.module.css';

const noteNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

function detectFrequency(samples: Float32Array, sampleRate: number, differences: Float32Array) {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  if (energy / samples.length < 0.00001) return null;

  const maxLag = differences.length - 1;
  const minLag = Math.floor(sampleRate / 450);
  const windowSize = samples.length - maxLag;
  let sum = 0;
  let lag = 1;
  for (; lag <= maxLag; lag++) {
    let difference = 0;
    for (let i = 0; i < windowSize; i += 2) {
      const delta = samples[i] - samples[i + lag];
      difference += delta * delta;
    }
    sum += difference;
    differences[lag] = sum > 0 ? difference * lag / sum : 1;
    if (lag > minLag && differences[lag - 1] < 0.15 && differences[lag] >= differences[lag - 1]) {
      const center = differences[lag - 1];
      const left = differences[lag - 2];
      const right = differences[lag];
      const curvature = left - 2 * center + right;
      const offset = curvature > 0 ? (left - right) / (2 * curvature) : 0;
      return sampleRate / (lag - 1 + offset);
    }
  }
  return null;
}

type ListeningSession = {
  context?: AudioContext;
  stream?: MediaStream;
  timer?: number;
};

function release(session: ListeningSession) {
  window.clearInterval(session.timer);
  session.stream?.getTracks().forEach((track) => track.stop());
  void session.context?.close().catch(() => undefined);
}

export function GuitarTuner() {
  const session = useRef<ListeningSession | null>(null);
  const [status, setStatus] = useState<'idle' | 'requesting' | 'listening'>('idle');
  const [pitch, setPitch] = useState<{ note: string; cents: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => () => {
    if (session.current) release(session.current);
    session.current = null;
  }, []);

  async function toggleListening() {
    if (session.current) {
      release(session.current);
      session.current = null;
      setStatus('idle');
      setPitch(null);
      return;
    }

    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone access requires HTTPS or localhost and a supported browser.');
      return;
    }

    const current: ListeningSession = {};
    session.current = current;
    setStatus('requesting');
    try {
      const context = new AudioContext();
      current.context = context;
      const ready = context.resume();
      // Handle a canceled audio context even while the microphone prompt is open.
      void ready.catch(() => undefined);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (session.current !== current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      current.stream = stream;
      await ready;
      if (session.current !== current) return;

      const analyser = context.createAnalyser();
      const maxLag = Math.ceil(context.sampleRate / 65);
      analyser.fftSize = Math.max(4096, 2 ** Math.ceil(Math.log2(maxLag * 2)));
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const differences = new Float32Array(maxLag + 1);
      current.timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        const frequency = detectFrequency(samples, context.sampleRate, differences);
        if (!frequency) {
          setPitch(null);
          return;
        }
        const midi = 69 + 12 * Math.log2(frequency / 440);
        const nearest = Math.round(midi);
        setPitch({
          note: noteNames[nearest % 12] + (Math.floor(nearest / 12) - 1),
          cents: Math.round((midi - nearest) * 100),
        });
      }, 120);
      setStatus('listening');
    } catch (cause) {
      if (session.current !== current) return;
      release(current);
      session.current = null;
      setStatus('idle');
      setError(cause instanceof DOMException && cause.name === 'NotAllowedError'
        ? 'Microphone access was denied. Allow access in your browser and try again.'
        : 'Could not start the microphone. Check that a microphone is available and try again.');
    }
  }

  const tuning = pitch && (Math.abs(pitch.cents) <= 5 ? 'In tune' : pitch.cents < 0 ? 'Flat' : 'Sharp');

  return (
    <section className={styles.card} aria-label="Guitar Tuner">
      <div className={styles.header}>
        <h4>Guitar Tuner</h4>
        <strong className={tuning === 'In tune' ? styles.inTune : undefined}>
          {pitch ? `${pitch.note} · ${tuning} (${pitch.cents > 0 ? '+' : ''}${pitch.cents} cents)` : '—'}
        </strong>
      </div>
      <p className={styles.pulse} role="status">
        {status === 'requesting' ? 'Waiting for microphone access…' :
          status === 'listening' ? 'Pluck one string at a time. Standard tuning is E A D G B E.' :
          'Use your microphone to tune. Reference pitch A4 is 440 Hz.'}
      </p>
      <div className={styles.actions}>
        <button type="button" onClick={() => void toggleListening()}>
          {status === 'idle' ? 'Start tuner' : status === 'requesting' ? 'Cancel' : 'Stop tuner'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
