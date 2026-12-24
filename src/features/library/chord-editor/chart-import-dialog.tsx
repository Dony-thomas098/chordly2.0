'use client';

import { capitalizeName } from '../../shared/display-name';
import { useEffect, useRef, useState } from 'react';
import type { ChordChartData } from './chord-types';
import { chartImageTypes, chartImportSchema, maxChartImageBytes, normalizeImportedChartJson } from './chart-import';
import styles from './chart-import.module.css';
import { ChartFilePicker } from './chart-file-picker';

const messages: Record<string, string> = {
  chart_import_not_configured: 'Photo conversion needs to be enabled on the server. You can still open a Chordly chart JSON file.',
  chart_transcription_unreadable: 'Could not read a chord chart from this photo. Try a sharper image taken straight on.',
  chart_transcription_unavailable: 'Photo conversion is temporarily unavailable. Please try again.',
  chords_access_required: 'You need permission to edit chords in this workspace.',
};

export function ChartImportDialog({ workspaceId, onClose, onOpenChart, onCreateJson }: {
  workspaceId: string;
  onClose: () => void;
  onOpenChart: (chart: ChordChartData) => void;
  onCreateJson: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [chart, setChart] = useState<ChordChartData | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isJson = file?.name.toLowerCase().endsWith('.json');

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      pending.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!file || !chartImageTypes.includes(file.type)) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function convert() {
    if (!file || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      let draft: unknown;
      let notes: string[] = [];
      if (isJson) {
        const rawParsed = JSON.parse(await file.text());
        const fallbackTitle = file.name.replace(/\.json$/i, '').replace(/[_-]+/g, ' ').trim();
        draft = normalizeImportedChartJson(rawParsed, fallbackTitle || 'Imported Song');
        if (rawParsed && typeof rawParsed === 'object' && Array.isArray((rawParsed as { warnings?: unknown }).warnings)) {
          notes = ((rawParsed as { warnings: unknown[] }).warnings).filter((w): w is string => typeof w === 'string');
        }
      } else {
        const response = await fetch(`/api/chart-import?workspace=${encodeURIComponent(workspaceId)}`, {
          method: 'POST',
          headers: { 'Content-Type': file.type },
          body: file,
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) throw new Error(messages[payload?.error?.code] || 'Could not convert this photo. Check your connection and try again.');
        draft = payload?.data?.chart;
        notes = payload?.data?.warnings ?? [];
      }
      if (controller.signal.aborted) return;
      const parsed = chartImportSchema.safeParse(draft);
      if (!parsed.success) throw new Error('This file does not contain a valid Chordly chord chart.');
      setChart({ ...parsed.data, chartType: 'chords' });
      setWarnings(notes);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof SyntaxError ? 'This file is not valid JSON.' :
          cause instanceof Error ? cause.message : 'Could not open this file.');
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-label="Import chord chart"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className={styles.header}>
        <h2>Import chord chart</h2>
        <button type="button" onClick={onClose}>Close</button>
      </header>
      <button type="button" className={styles.localImportButton} onClick={onCreateJson}>
        Photo to JSON (free)
      </button>
      <ChartFilePicker
        label="Drop a chord photo or Chordly JSON anywhere on the page, or choose a file"
        accept={`${chartImageTypes.join(',')},.json`}
        filename={file?.name}
        disabled={busy}
        onMultiple={() => setError('Choose one file at a time.')}
        onSelect={(selected) => {
          setFile(null);
          setPreview('');
          setChart(null);
          setWarnings([]);
          setError('');
          if (!chartImageTypes.includes(selected.type) && !selected.name.toLowerCase().endsWith('.json')) {
            setError('Choose a JPEG, PNG, WebP, or Chordly JSON file.');
          } else if (selected.size > maxChartImageBytes || selected.size === 0) {
            setError('Choose a nonempty file up to 4 MB.');
          } else setFile(selected);
        }}
      />
      {file && !isJson && !chart && <p>Your photo is sent to OpenAI to transcribe the chart.</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.review}>
        {preview && <img className={styles.photo} src={preview} alt="Uploaded chord chart" />}
        {chart && (
          <section className={styles.draft} aria-label="Chart draft">
            <h3>{capitalizeName(chart.title)}</h3>
            {warnings.length > 0 && <ul>{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
            {chart.sections.map((section, index) => (
              <div key={index}>
                <h4>{capitalizeName(section.name)}</h4>
                {section.lines.map((line, row) => (
                  <div className={styles.line} key={row}>
                    {line.text || line.lyricText || `${line.startSeparator ?? '||'} ${line.bars.map((bar) => (
                      `${bar.events?.map((event) => event.chord).join(' ') || bar.chord} ${bar.separator ?? '|'}`
                    )).join(' ')}`}
                  </div>
                ))}
              </div>
            ))}
          </section>
        )}
      </div>
      <footer className={styles.actions}>
        {chart ? (
          <button type="button" onClick={() => onOpenChart({ ...chart, id: crypto.randomUUID() })}>Open in chart editor</button>
        ) : (
          <button type="button" onClick={() => void convert()} disabled={!file || busy}>
            {busy ? 'Reading chart…' : isJson ? 'Review JSON' : 'Convert photo'}
          </button>
        )}
      </footer>
    </dialog>
  );
}
