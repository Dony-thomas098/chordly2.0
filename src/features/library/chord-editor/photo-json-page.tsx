'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { chartImageTypes, chartImportSchema } from './chart-import';
import { textToStructuredChart, type ChordChartData } from './chord-types';
import { extractChartFromPhotoLocal, structuredChartToFormText } from './photo-ocr';
import styles from './chart-import.module.css';
import { ChartFilePicker } from './chart-file-picker';

export type PhotoProcessingMode = 'local' | 'cloud';

/**
 * Re-encodes an image onto an offscreen canvas so EXIF, GPS, camera, and
 * embedded file metadata are stripped before any opted-in cloud upload.
 */
export async function stripImageMetadataForUpload(file: File): Promise<{ blob: Blob; contentType: string }> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return { blob: file, contentType: file.type || 'image/png' };
  }
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return { blob: file, contentType: file.type || 'image/png' };
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const targetType = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((result) => resolve(result), targetType, 0.92)
    );
    if (!blob) {
      return { blob: file, contentType: file.type || 'image/png' };
    }
    return { blob, contentType: targetType };
  } catch {
    return { blob: file, contentType: file.type || 'image/png' };
  }
}

export async function runPhotoConversion(params: {
  photo: File;
  mode: PhotoProcessingMode;
  cloudConsent: boolean;
  workspaceId?: string;
  onProgress?: (pct: number) => void;
  fetchFn?: typeof fetch;
  localOcrFn?: typeof extractChartFromPhotoLocal;
  stripMetadataFn?: typeof stripImageMetadataForUpload;
}) {
  const {
    photo,
    mode,
    cloudConsent,
    workspaceId,
    onProgress,
    fetchFn = fetch,
    localOcrFn = extractChartFromPhotoLocal,
    stripMetadataFn = stripImageMetadataForUpload,
  } = params;

  if (mode === 'cloud') {
    if (!cloudConsent) {
      throw new Error('cloud_consent_required');
    }
    if (!workspaceId) {
      throw new Error('workspace_required');
    }
    const prepared = await stripMetadataFn(photo);
    const response = await fetchFn(`/api/chart-import?workspace=${encodeURIComponent(workspaceId)}`, {
      method: 'POST',
      headers: {
        'Content-Type': prepared.contentType,
        'X-Chart-Import-Consent': 'true',
      },
      body: prepared.blob,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(payload?.error?.code || 'cloud_transcription_failed');
    }
    const parsed = chartImportSchema.safeParse(payload?.data?.chart);
    if (
      !parsed.success ||
      !parsed.data.sections.some((section) =>
        section.lines.some((line) => line.bars.some((bar) => bar.chord.trim() && bar.chord.trim() !== '%')),
      )
    ) {
      return { extracted: null, usedBrowser: false, serverUnavailable: false };
    }
    return {
      extracted: structuredChartToFormText({ ...parsed.data, chartType: 'chords' }),
      usedBrowser: false,
      serverUnavailable: false,
    };
  }

  // Default: local on-device OCR — zero network image bytes are sent
  const extracted = await localOcrFn(photo, onProgress);
  return { extracted, usedBrowser: true, serverUnavailable: false };
}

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
  const [processingMode, setProcessingMode] = useState<PhotoProcessingMode>('local');
  const [cloudConsent, setCloudConsent] = useState(false);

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
    if (processingMode === 'cloud' && !cloudConsent) {
      setError('Please review the cloud disclosure and confirm consent before uploading your photo.');
      return;
    }
    setError('');
    setStatusMessage('');
    setDownloaded(false);
    setConverting(true);
    setProgress(0);

    try {
      const { extracted, usedBrowser } = await runPhotoConversion({
        photo,
        mode: processingMode,
        cloudConsent,
        workspaceId,
        onProgress: (pct) => setProgress(pct),
      });

      if (!extracted || !extracted.chordsText) {
        setStatusMessage('No chords could be read reliably. Enter them manually to download JSON.');
        return;
      }

      if (extracted.title) setTitle(extracted.title);
      if (extracted.key) setKeySignature(extracted.key);
      if (extracted.timeSignature) setMeter(extracted.timeSignature);
      if (extracted.bpm) setBpm(extracted.bpm);
      if (extracted.chordsText) setChords(extracted.chordsText);

      setStatusMessage(usedBrowser
        ? 'Local browser scan complete (no image uploaded). Compare the draft with the photo and fill in any missing chords before downloading.'
        : 'Cloud transcription complete. Review the chords before downloading JSON.');
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'chart_import_not_configured') {
        setError('Cloud AI transcription is not configured on this server. Switch to Local Browser OCR to scan on-device.');
      } else if (code === 'rate_limited' || code === 'quota_exceeded') {
        setError('Cloud transcription quota or concurrency limit reached. Please wait or use Local Browser OCR.');
      } else {
        setError('Could not read text from this photo. You can still type the chords on the right and click Download JSON.');
      }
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
      <p>
        Upload a chord sheet photo and click Convert Photo, or type its chords beside it.
        Photos are scanned <strong>locally in your browser by default</strong> with zero image bytes sent over the network.
      </p>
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
          <div style={{ marginTop: '0.75rem', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid rgba(255,255,255,0.14)', fontSize: '0.84rem' }}>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.4rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="photoProcessingMode"
                  value="local"
                  checked={processingMode === 'local'}
                  onChange={() => {
                    setProcessingMode('local');
                    setCloudConsent(false);
                    setError('');
                  }}
                />
                Local Browser OCR (Private, on-device)
              </label>
              {workspaceId && (
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="photoProcessingMode"
                    value="cloud"
                    checked={processingMode === 'cloud'}
                    onChange={() => {
                      setProcessingMode('cloud');
                      setError('');
                    }}
                  />
                  Cloud AI Transcription (OpenAI)
                </label>
              )}
            </div>
            {processingMode === 'cloud' && (
              <div style={{ marginTop: '0.45rem', color: '#cbd5e1', lineHeight: 1.45 }}>
                <p style={{ margin: '0 0 0.45rem 0' }}>
                  Cloud mode strips EXIF/file metadata on your device and sends only the prepared image to Chordly&apos;s server and OpenAI&apos;s Responses API (<code>store: false</code>; not stored by Chordly). See our <a href="/privacy" target="_blank" rel="noreferrer" style={{ color: '#93c5fd' }}>Privacy Policy</a>.
                </p>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.45rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={cloudConsent}
                    onChange={(e) => setCloudConsent(e.target.checked)}
                  />
                  <span>I understand and consent to sending this prepared photo to OpenAI for chord transcription.</span>
                </label>
              </div>
            )}
          </div>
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
