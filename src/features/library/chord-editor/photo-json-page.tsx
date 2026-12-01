'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { chartImageTypes, chartImportSchema } from './chart-import';
import { textToStructuredChart, type ChordChartData } from './chord-types';
import { extractChartFromPhotoLocal, structuredChartToFormText } from './photo-ocr';
import styles from './chart-import.module.css';
import { ChartFilePicker } from './chart-file-picker';

export function PhotoJsonPage({ workspaceId, onBack, onImportFile, onOpenChart }: {
  workspaceId?: string;
  onBack: () => void;
  onImportFile: () => void;
  onOpenChart: (chart: ChordChartData) => void;
}) {
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [downloaded, setDownloaded] = useState(false);
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);

  const [title, setTitle] = useState('');
  const [keySignature, setKeySignature] = useState('');
  const [meter, setMeter] = useState('');
  const [bpm, setBpm] = useState('');
  const [chords, setChords] = useState('');

  const cameraInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!photo) return;
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function selectPhoto(selected?: File) {
    if (!selected) return;
    if (!chartImageTypes.includes(selected.type)) {
      setError('Choose a JPEG, PNG, or WebP photo.');
      return;
    }
    setError('');
    setStatusMessage('');
    setDownloaded(false);
    setPhoto(selected);
  }

  async function handleConvertPhoto() {
    if (!photo || converting) return;
    setError('');
    setStatusMessage('');
    setDownloaded(false);
    setConverting(true);
    setProgress(0);

    let serverUnavailable = false;
    try {
      let extracted = null;

      if (workspaceId) {
        try {
          const response = await fetch(`/api/chart-import?workspace=${encodeURIComponent(workspaceId)}`, {
            method: 'POST',
            headers: { 'Content-Type': photo.type },
            body: photo,
          });
          const payload = await response.json().catch(() => null);
          serverUnavailable = payload?.error?.code === 'chart_import_not_configured';
          if (response.ok) {
            const parsed = chartImportSchema.safeParse(payload?.data?.chart);
            if (parsed.success && parsed.data.sections.some((section) =>
              section.lines.some((line) => line.bars.some((bar) => bar.chord.trim() && bar.chord.trim() !== '%')),
            )) {
              extracted = structuredChartToFormText({ ...parsed.data, chartType: 'chords' });
            }
          }
        } catch {
          // Fall back to local browser OCR
        }
      }

      const usedBrowser = !extracted;
      if (!extracted) {
        extracted = await extractChartFromPhotoLocal(photo, (pct) => setProgress(pct));
      }

      if (!extracted.chordsText) {
        setStatusMessage(serverUnavailable
          ? 'Handwriting recognition is not configured on this server. The browser could not read the chords reliably. Enter them manually to download JSON.'
          : 'No chords could be read reliably. Enter them manually to download JSON.');
        return;
      }

      if (extracted.title) setTitle(extracted.title);
      if (extracted.key) setKeySignature(extracted.key);
      if (extracted.timeSignature) setMeter(extracted.timeSignature);
      if (extracted.bpm) setBpm(extracted.bpm);
      if (extracted.chordsText) setChords(extracted.chordsText);

      setStatusMessage(usedBrowser
        ? 'Browser scan complete. Compare the draft with the photo and fill in any missing chords before downloading.'
        : 'Photo transcribed. Review the chords before downloading JSON.');
    } catch {
      setError('Could not read text from this photo. You can still type the chords on the right and click Download JSON.');
    } finally {
      setConverting(false);
      setProgress(null);
    }
  }

  function convert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setDownloaded(false);
    const chart = textToStructuredChart(
      title.trim(),
      chords.trim(),
      keySignature.trim(),
      meter.trim(),
      bpm.trim(),
    );
    const parsed = chartImportSchema.safeParse(chart);
    if (!parsed.success) {
      setError('Enter a title and at least one chord between bar lines. Check the section names and chord lengths.');
      return;
    }

    const draft = { ...parsed.data, chartType: 'chords' as const };
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter?.getAttribute('value') === 'editor') {
      onOpenChart({ ...draft, id: crypto.randomUUID() });
      return;
    }

    const filename = draft.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 100);
    const json = JSON.stringify({ schemaVersion: 1, ...draft }, null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.chart.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloaded(true);
  }

  return (
    <main className={styles.photoPage}>
      <header className={styles.header}>
        <h1>Photo to JSON</h1>
        <button type="button" onClick={onBack}>Back to Home</button>
      </header>
      <p>Upload a chord sheet photo and click Convert Photo, or type its chords beside it.</p>
      <div className={styles.review}>
        <section aria-label="Source photo">
          <ChartFilePicker
            label="Drop a chord photo anywhere on the page, or choose an existing photo"
            accept={chartImageTypes.join(',')}
            filename={photo?.name}
            disabled={converting}
            onSelect={selectPhoto}
            onMultiple={() => setError('Choose one photo at a time.')}
          />
          <input
            ref={cameraInput}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(event) => {
              selectPhoto(event.currentTarget.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
          <div className={styles.photoControls}>
            <button
              className={styles.convertPhotoBtn}
              type="button"
              disabled={!photo || converting}
              onClick={handleConvertPhoto}
            >
              {converting
                ? `Converting${progress !== null ? ` (${progress}%)` : '...'}`
                : 'Convert Photo'}
            </button>
            <button
              className={styles.takePhoto}
              type="button"
              disabled={converting}
              onClick={() => cameraInput.current?.click()}
            >
              Take photo
            </button>
          </div>
          {statusMessage && <p role="status" className={styles.status}>{statusMessage}</p>}
          {preview && <img className={styles.photo} src={preview} alt="Source chord sheet" />}
        </section>
        <form className={styles.transcription} onSubmit={convert}>
          <label>
            Title
            <input
              name="title"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className={styles.chartMetadata}>
            <label>
              Key
              <input
                name="key"
                maxLength={24}
                placeholder="F"
                value={keySignature}
                onChange={(e) => setKeySignature(e.target.value)}
              />
            </label>
            <label>
              Time signature
              <input
                name="meter"
                maxLength={24}
                placeholder="4/4"
                value={meter}
                onChange={(e) => setMeter(e.target.value)}
              />
            </label>
            <label>
              BPM
              <input
                name="bpm"
                maxLength={24}
                placeholder="74"
                value={bpm}
                onChange={(e) => setBpm(e.target.value)}
              />
            </label>
          </div>
          <label>
            Chords
            <textarea
              name="chords"
              required
              maxLength={60000}
              rows={12}
              value={chords}
              onChange={(e) => setChords(e.target.value)}
              placeholder={'[Intro]\n|| F | Bb | C7 | F ||\n\n[Verse]\n|| F | - | Bb | % ||'}
              aria-describedby="photo-json-format"
            />
          </label>
          <small id="photo-json-format">Use [Section] for headings, | for bar lines, - for an empty bar, and % to repeat the previous bar.</small>
          <div className={styles.actions}>
            <button type="submit" value="download">Download JSON</button>
            <button type="submit" value="editor">Open in chart editor</button>
          </div>
        </form>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {downloaded && (
        <p role="status">JSON download started. <button type="button" onClick={onImportFile}>Import a JSON file</button></p>
      )}
    </main>
  );
}
