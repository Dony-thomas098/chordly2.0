'use client';

import { useRef, useState } from 'react';
import { getSemitoneDistance } from '../transpose';
import dialogStyles from '../capo-finder.module.css';
import styles from './chord-editor.module.css';
import { ChartDisplayProvider, isFlatKey, useChartDisplay } from './chart-display-context';
import type { ChordChartData } from './chord-types';
import { ParchmentSheet } from './parchment-sheet';

const roots = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export function KeyChangePreview({
  chart,
  currentKey,
  currentSteps,
  onApply,
}: {
  chart: ChordChartData;
  currentKey: string;
  currentSteps: number;
  onApply: (steps: number, key: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const display = useChartDisplay();
  const [open, setOpen] = useState(false);
  const [targetRoot, setTargetRoot] = useState('C');
  const original = chart.key.trim().match(/^([A-G][#b♯♭]?)\s*(m|min(?:or)?|M|maj(?:or)?)?$/i);
  if (!original) return null;
  const minor = original[2] !== 'M' && /^(m|min(?:or)?)$/i.test(original[2] ?? '');
  const suffix = minor ? 'm' : '';
  const currentRoot = currentKey.match(/^[A-G][#b♯♭]?/i)?.[0] ?? original[1];
  const currentPitch = getSemitoneDistance('C', currentRoot);
  const targetPitch = getSemitoneDistance('C', targetRoot);
  const targetKey = targetPitch === currentPitch ? currentKey : targetRoot + suffix;
  const upward = getSemitoneDistance(original[1], targetRoot);
  const targetSteps = targetPitch === currentPitch ? currentSteps : upward > 6 ? upward - 12 : upward;

  return (
    <>
      <button type="button" className={styles.fitBtn} onClick={() => {
        setTargetRoot(roots[currentPitch]);
        setOpen(true);
        dialog.current?.showModal();
      }}>
        Key Change Preview
      </button>
      <dialog
        ref={dialog}
        className={`${dialogStyles.dialog} ${styles.keyPreviewDialog}`}
        aria-label="Key Change Preview"
        onClose={() => setOpen(false)}
      >
        <header className={dialogStyles.dialogHeader}>
          <h2>Key Change Preview</h2>
          <form method="dialog">
            <button type="submit" className={styles.fitBtn}>Close</button>
          </form>
        </header>
        {open && (
          <>
            <div className={styles.keyPreviewControls}>
              <label>
                Target key
                <select value={targetRoot} onChange={(event) => setTargetRoot(event.currentTarget.value)}>
                  {roots.map((root, pitch) => (
                    <option key={root} value={root}>{pitch === currentPitch ? currentKey : root + suffix}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className={styles.fitBtn}
                disabled={targetSteps === currentSteps && targetKey === currentKey}
                onClick={() => {
                  onApply(targetSteps, targetKey);
                  dialog.current?.close();
                }}
              >
                Apply to view
              </button>
            </div>
            <div className={styles.keyPreviewColumns}>
              <section aria-label={`Current key ${currentKey}`}>
                <h3>Current · {currentKey}</h3>
                <ChartDisplayProvider value={{ ...display, preferFlats: isFlatKey(currentKey), capoFret: 0 }}>
                  <ParchmentSheet chart={chart} transposeSteps={currentSteps} zoom={75} sectionIdPrefix="key-preview-current-" />
                </ChartDisplayProvider>
              </section>
              <section aria-label={`Preview key ${targetKey}`}>
                <h3>Preview · {targetKey}</h3>
                <ChartDisplayProvider value={{ ...display, preferFlats: isFlatKey(targetKey), capoFret: 0 }}>
                  <ParchmentSheet chart={chart} transposeSteps={targetSteps} zoom={75} sectionIdPrefix="key-preview-target-" />
                </ChartDisplayProvider>
              </section>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
