import type { ChordChartData } from './chord-types';

export interface OcrParsedChart {
  title: string;
  key: string;
  timeSignature: string;
  bpm: string;
  chordsText: string;
}

const KNOWN_SECTIONS = [
  'intro',
  'song',
  'palavi',
  'pallavi',
  'a.palavi',
  'a.pallavi',
  'anupallavi',
  'ap',
  'ap2',
  'ap3',
  'chorus',
  'verse',
  'bg',
  'bg1',
  'bg2',
  'charanam',
  'charanm',
  'bridge',
  'link',
  'outro',
  'interlude',
];

const CHORD_TOKEN_RE = /^[A-G][#b]?(?:m|min|maj|dim|aug|sus[24]?|add[0-9]+|[0-9]+)*(?:\/[A-G][#b]?)?$/;

/**
 * Converts a structured ChordChartData object (e.g. from /api/chart-import)
 * into editable form text for PhotoJsonPage.
 */
export function structuredChartToFormText(chart: ChordChartData): OcrParsedChart {
  const sectionsText = (chart.sections ?? [])
    .map((section) => {
      const lines = (section.lines ?? []).map((line) => {
        if (line.isTextLine || !line.bars || line.bars.length === 0) {
          return (line.text ?? '').trim();
        }
        const start = line.startSeparator || '||';
        const bars = line.bars
          .map((bar) => `${bar.chord?.trim() || '-'} ${bar.separator || '|'}`)
          .join(' ');
        return `${start} ${bars}`.trim();
      }).filter(Boolean);
      return `[${section.name || 'Section'}]\n${lines.join('\n')}`;
    })
    .filter(Boolean)
    .join('\n\n');

  return {
    title: chart.title || 'Imported chart',
    key: chart.key || '',
    timeSignature: chart.timeSignature || '',
    bpm: chart.bpm || '',
    chordsText: sectionsText,
  };
}

/**
 * Enhances contrast and upscales a photo on an offscreen canvas for better OCR accuracy
 * on handwritten and photographed chord sheets.
 */
async function preprocessImageForOcr(file: File): Promise<HTMLCanvasElement> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
      el.src = bitmapUrl;
    });

    const minWidth = 1200;
    const scale = img.naturalWidth < minWidth ? Math.min(2.5, minWidth / Math.max(1, img.naturalWidth)) : 1;
    const width = Math.round(img.naturalWidth * scale);
    const height = Math.round(img.naturalHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    const contrast = 1.35;
    const intercept = 128 * (1 - contrast);

    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const boosted = Math.max(0, Math.min(255, gray * contrast + intercept));
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

function cleanFilenameTitle(filename?: string): string {
  if (!filename) return 'Photo Chart';
  const base = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  if (!base || /^image \d+/i.test(base) || /^img \d+/i.test(base)) {
    return 'Photo Chart';
  }
  return base.slice(0, 120);
}

function normalizeSectionName(raw: string): string | null {
  const cleaned = raw.replace(/[\[\]:]/g, '').trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  for (const sec of KNOWN_SECTIONS) {
    if (lower === sec || lower.startsWith(`${sec} `) || lower.startsWith(`${sec}:`)) {
      return cleaned.replace(/\s+/g, ' ');
    }
  }
  return null;
}

/**
 * Parses raw OCR text from a photographed chord sheet into structured form fields.
 */
export function parseOcrToChordChartText(rawText: string, filename?: string): OcrParsedChart {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let title = '';
  let key = '';
  let timeSignature = '';
  let bpm = '';
  const outputLines: string[] = [];
  let hasSection = false;
  let hasChords = false;

  function appendChordLine(line: string) {
    const tokens = line.split(/[\s|]+/).filter(Boolean);
    const firstChord = tokens.find((token) => CHORD_TOKEN_RE.test(token));
    if (!firstChord || tokens.some((token) => !CHORD_TOKEN_RE.test(token) && token !== '-' && token !== '%')) {
      return false;
    }
    if (!hasSection) {
      hasSection = true;
      outputLines.push('[Intro]');
    }
    outputLines.push(formatBarLine(line));
    hasChords = true;
    return true;
  }

  for (const rawLine of lines) {
    // Detect time signature like 3/4, 4/4, 6/8, 2/4
    if (!timeSignature) {
      const meterMatch = rawLine.match(/\b([2346]\/[48])\b/);
      if (meterMatch) {
        timeSignature = meterMatch[1];
      }
    }

    // Detect BPM like "bpm 120", "t=120", "tempo: 90"
    if (!bpm) {
      const bpmMatch = rawLine.match(/\b(?:bpm|tempo|t)\s*[:=]?\s*(\d{2,3})\b/i);
      if (bpmMatch) {
        bpm = bpmMatch[1];
      }
    }

    // Detect explicit Key like "Key: G"
    if (!key) {
      const keyMatch = rawLine.match(/\bkey\s*[:=]?\s*([A-G][#b]?m?)\b/i);
      if (keyMatch) {
        key = keyMatch[1];
      }
    }

    // Check if the line starts with a known section label (e.g. "Intro || G | F | C | G ||")
    const bracketSection = rawLine.match(/^\[([^\]]+)\](.*)$/);
    if (bracketSection) {
      hasSection = true;
      outputLines.push(`[${bracketSection[1].trim()}]`);
      const rest = bracketSection[2].trim();
      if (appendChordLine(rest) && !key) key = inferKeyFromText(rest);
      continue;
    }

    // Split leading section word if followed by chords/bars
    const leadingMatch = rawLine.match(/^([A-Za-z][A-Za-z0-9.\s]{0,18}?)(?:\s*[:|]\s*|\s+(?=\|))(.*)$/);
    if (leadingMatch) {
      const sectionCandidate = normalizeSectionName(leadingMatch[1]);
      if (sectionCandidate) {
        hasSection = true;
        outputLines.push(`[${sectionCandidate}]`);
        const rest = leadingMatch[2].trim();
        if (appendChordLine(rest) && !key) key = inferKeyFromText(rest);
        continue;
      }
    }

    const standaloneSection = normalizeSectionName(rawLine);
    if (standaloneSection) {
      hasSection = true;
      outputLines.push(`[${standaloneSection}]`);
      continue;
    }

    // Check if line looks like a chord/bar line
    const tokens = rawLine
      .split(/[\s|]+/)
      .filter(Boolean);
    const chordCount = tokens.filter((t) => CHORD_TOKEN_RE.test(t) || t === '-' || t === '%').length;

    if ((rawLine.includes('|') || chordCount >= 2) && appendChordLine(rawLine)) {
      if (!key) key = inferKeyFromText(rawLine);
      continue;
    }

    // Otherwise if we don't have a title yet and it's near the top, use as title
    if (!title && outputLines.length === 0 && !/^\d+[;,./\s]*$/.test(rawLine)) {
      title = rawLine.replace(/^[346]\/[48]\s*/, '').trim();
    }
  }

  return {
    title: title || cleanFilenameTitle(filename),
    key: key || 'C',
    timeSignature: timeSignature || '4/4',
    bpm: bpm || '',
    chordsText: hasChords ? outputLines.join('\n').trim() : '',
  };
}

function inferKeyFromText(text: string): string {
  const tokens = text
    .split(/[\s|]+/)
    .filter(Boolean);
  return tokens.find((t) => CHORD_TOKEN_RE.test(t)) ?? '';
}

function formatBarLine(raw: string): string {
  // Normalize common OCR bar artifacts
  let working = raw
    .replace(/\|\|+/g, '||')
    .replace(/\s+/g, ' ')
    .trim();

  if (!working.includes('|')) {
    // Turn space-separated chords into bars
    const chords = working.split(/\s+/).filter(Boolean);
    return `|| ${chords.join(' | ')} ||`;
  }

  // Ensure leading and trailing double bar lines if single/missing
  working = working.replace(/^\|(?!\|)/, '||').replace(/(?<!\|)\|$/, '||');
  if (!working.startsWith('|')) working = `|| ${working}`;
  if (!working.endsWith('|')) working = `${working} ||`;
  return working
    .replace(/\s*\|\|\s*/g, ' || ')
    .replace(/\s*(?<!\|)\|(?!\|)\s*/g, ' | ')
    .trim();
}

/**
 * Runs client-side OCR on a chord sheet photo using Tesseract.js.
 */
export async function extractChartFromPhotoLocal(
  file: File,
  onProgress?: (progress: number) => void,
): Promise<OcrParsedChart> {
  const { createWorker } = await import('tesseract.js');
  const canvas = await preprocessImageForOcr(file);
  const worker = await createWorker('eng', 1, {
    logger: (message) => {
      if (message.status === 'recognizing text' && typeof message.progress === 'number') {
        onProgress?.(Math.round(message.progress * 100));
      }
    },
  });

  try {
    const { data } = await worker.recognize(canvas);
    return parseOcrToChordChartText(data.text ?? '', file.name);
  } finally {
    await worker.terminate();
  }
}
