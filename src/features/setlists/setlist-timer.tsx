'use client';

import { useEffect, useState } from 'react';
import styles from './setlist.module.css';

type Timing = Record<string, string>;

function parseDuration(value = '') {
  const match = /^(\d{1,3})(?::([0-5]\d))?$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2] ?? 0) : null;
}

function formatDuration(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function SetlistTimer({
  storageKey,
  songs,
}: {
  storageKey: string;
  songs: { id: string; title: string }[];
}) {
  const [timing, setTiming] = useState<Timing>({});

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
      if (saved && typeof saved === 'object') {
        setTiming(Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'string')));
      }
    } catch {
      // Timing remains editable if browser storage is unavailable.
    }
  }, [storageKey]);

  const durations = songs.map(({ id }) => parseDuration(timing[`song:${id}`]));
  const missing = durations.filter((duration) => duration === null).length;
  const total = durations.reduce<number>((sum, duration) => sum + (duration ?? 0), 0)
    + (parseDuration(timing.breaks) ?? 0)
    + (parseDuration(timing.transition) ?? 0) * Math.max(0, songs.length - 1);
  const slot = parseDuration(timing.slot);
  const invalidExtras = ['transition', 'breaks', 'slot'].some((field) => (
    Boolean(timing[field]?.trim()) && parseDuration(timing[field]) === null
  ));

  function durationField(field: string, label: string) {
    const value = timing[field] ?? '';
    return (
      <label className={styles.timerField} key={field}>
        <span>{label}</span>
        <input
          type="text"
          placeholder="m:ss"
          maxLength={6}
          aria-invalid={Boolean(value.trim()) && parseDuration(value) === null}
          value={value}
          onChange={(event) => {
            const next = { ...timing, [field]: event.currentTarget.value };
            setTiming(next);
            try {
              localStorage.setItem(storageKey, JSON.stringify(next));
            } catch {
              // Keep the edit usable for the current session.
            }
          }}
        />
      </label>
    );
  }

  return (
    <details className={styles.setlistTimer}>
      <summary>Setlist Timer · {formatDuration(total)} {missing || invalidExtras ? 'entered' : 'estimated'}</summary>
      <p>Enter minutes as m:ss or whole minutes. Timings are saved on this device.</p>
      <div className={styles.timerFields}>
        {durationField('slot', 'Performance slot')}
        {durationField('transition', 'Transition between songs')}
        {durationField('breaks', 'Total breaks')}
      </div>
      <div className={styles.timerFields}>
        {songs.map(({ id, title }) => durationField(`song:${id}`, title))}
      </div>
      <p role="status">
        {invalidExtras ? 'Check the slot, transition, and break durations.' :
          missing ? `Enter a valid duration for ${missing} more ${missing === 1 ? 'song' : 'songs'} to complete the estimate.` :
          slot === null ? `Estimated runtime ${formatDuration(total)}.` :
          slot === total ? 'The set exactly fills the slot.' :
          slot > total ? `${formatDuration(slot - total)} to spare.` :
          `${formatDuration(total - slot)} over the slot.`}
      </p>
    </details>
  );
}
