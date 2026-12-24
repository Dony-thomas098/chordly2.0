import { z } from 'zod';

export const maxChartImageBytes = 4 * 1024 * 1024;
export const chartImageTypes = ['image/jpeg', 'image/png', 'image/webp'];

const separator = z.enum(['|', '||', '||:', ':||', ':||:', '|:']);
const identity = z.string().min(1).max(150);
const metadata = {
  title: z.string().trim().min(1).max(200),
  key: z.string().trim().max(24),
  bpm: z.string().trim().max(24),
  timeSignature: z.string().trim().max(24),
};

export const photoTranscription = z.strictObject({
  ...metadata,
  sections: z.array(z.strictObject({
    name: z.string().trim().min(1).max(100),
    lines: z.array(z.strictObject({
      startSeparator: separator,
      bars: z.array(z.strictObject({
        chord: z.string().max(100),
        separator,
      })).max(48),
      text: z.string().max(500),
    })).min(1).max(80),
  })).min(1).max(30),
  warnings: z.array(z.string().max(300)).max(20),
});

const VALID_SEPARATORS = new Set(['|', '||', '||:', ':||', ':||:', '|:']);

function newImportId(prefix: string, idx: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${idx}`;
}

function coerceSeparator(value: unknown): '|' | '||' | '||:' | ':||' | ':||:' | '|:' | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed === ':|') return ':||';
  if (VALID_SEPARATORS.has(trimmed)) {
    return trimmed as '|' | '||' | '||:' | ':||' | ':||:' | '|:';
  }
  return undefined;
}

function coerceMetaString(value: unknown, maxLen: number): string {
  if (typeof value === 'string') return value.trim().slice(0, maxLen);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).slice(0, maxLen);
  return '';
}

/**
 * Normalizes loosely formatted chord chart JSON (e.g. photo transcription exports
 * missing `id` fields, numeric `bpm`, wrapped `{ chart }` payloads, or string bars)
 * into the strict shape validated by `chartImportSchema`.
 */
export function normalizeImportedChartJson(raw: unknown, fallbackTitle = 'Imported Song'): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  let obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.sections)) {
    if (obj.chart && typeof obj.chart === 'object' && !Array.isArray(obj.chart)) {
      obj = obj.chart as Record<string, unknown>;
    } else if (obj.content && typeof obj.content === 'object' && !Array.isArray(obj.content)) {
      obj = obj.content as Record<string, unknown>;
    } else if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
      const inner = obj.data as Record<string, unknown>;
      obj = inner.chart && typeof inner.chart === 'object' && !Array.isArray(inner.chart)
        ? (inner.chart as Record<string, unknown>)
        : inner;
    }
  }
  if (!Array.isArray(obj.sections)) return raw;

  const title = coerceMetaString(obj.title, 200) || fallbackTitle.trim().slice(0, 200) || 'Imported Song';
  const sections = obj.sections.map((rawSec, sIdx) => {
    const sec = (rawSec && typeof rawSec === 'object' && !Array.isArray(rawSec)
      ? rawSec
      : {}) as Record<string, unknown>;
    const rawLines = Array.isArray(sec.lines) ? sec.lines : [];
    const lines = rawLines.map((rawLine, lIdx) => {
      const line = (rawLine && typeof rawLine === 'object' && !Array.isArray(rawLine)
        ? rawLine
        : {}) as Record<string, unknown>;
      const rawBars = Array.isArray(line.bars) ? line.bars : [];
      const bars = rawBars.map((rawBar, bIdx) => {
        if (typeof rawBar === 'string') {
          return { id: newImportId(`b-${sIdx}-${lIdx}`, bIdx), chord: rawBar.slice(0, 100) };
        }
        const bar = (rawBar && typeof rawBar === 'object' && !Array.isArray(rawBar)
          ? rawBar
          : {}) as Record<string, unknown>;
        const sep = coerceSeparator(bar.separator);
        const rawEvents = Array.isArray(bar.events) ? bar.events : undefined;
        const events = rawEvents
          ? rawEvents.map((rawEv, eIdx) => {
              const ev = (rawEv && typeof rawEv === 'object' && !Array.isArray(rawEv)
                ? rawEv
                : {}) as Record<string, unknown>;
              return {
                id: typeof ev.id === 'string' && ev.id.trim() ? ev.id.trim().slice(0, 150) : newImportId(`e-${sIdx}-${lIdx}-${bIdx}`, eIdx),
                chord: typeof ev.chord === 'string' ? ev.chord.slice(0, 100) : '',
                beat: typeof ev.beat === 'number' && Number.isFinite(ev.beat) ? Math.min(12, Math.max(1, Math.round(ev.beat))) : eIdx + 1,
              };
            })
          : undefined;
        return {
          id: typeof bar.id === 'string' && bar.id.trim() ? bar.id.trim().slice(0, 150) : newImportId(`b-${sIdx}-${lIdx}`, bIdx),
          chord: typeof bar.chord === 'string' ? bar.chord.slice(0, 100) : '',
          ...(sep ? { separator: sep } : {}),
          ...(typeof bar.cue === 'string' ? { cue: bar.cue.slice(0, 200) } : {}),
          ...(events ? { events } : {}),
        };
      });
      const startSep = coerceSeparator(line.startSeparator);
      const isTextLine = typeof line.isTextLine === 'boolean'
        ? line.isTextLine
        : bars.length === 0 && (typeof line.text === 'string' || typeof line.lyricText === 'string');
      return {
        id: typeof line.id === 'string' && line.id.trim() ? line.id.trim().slice(0, 150) : newImportId(`l-${sIdx}`, lIdx),
        ...(startSep ? { startSeparator: startSep } : {}),
        bars,
        ...(isTextLine ? { isTextLine: true } : {}),
        ...(typeof line.text === 'string' ? { text: line.text.slice(0, 500) } : {}),
        ...(typeof line.lyricText === 'string' ? { lyricText: line.lyricText.slice(0, 1000) } : {}),
        ...(typeof line.subsectionCue === 'string' ? { subsectionCue: line.subsectionCue.slice(0, 200) } : {}),
        ...(typeof line.subsectionColor === 'string' ? { subsectionColor: line.subsectionColor.slice(0, 40) } : {}),
      };
    });
    return {
      id: typeof sec.id === 'string' && sec.id.trim() ? sec.id.trim().slice(0, 150) : newImportId('s', sIdx),
      name: typeof sec.name === 'string' ? sec.name.slice(0, 100) : `Section ${sIdx + 1}`,
      ...(typeof sec.color === 'string' ? { color: sec.color.slice(0, 50) } : {}),
      lines,
    };
  });

  return {
    title,
    key: coerceMetaString(obj.key, 24),
    bpm: coerceMetaString(obj.bpm, 24),
    timeSignature: coerceMetaString(obj.timeSignature, 24),
    chartType: 'chords',
    sections,
  };
}

export const chartImportSchema = z.object({
  ...metadata,
  chartType: z.literal('chords').optional(),
  sections: z.array(z.object({
    id: identity,
    name: z.string().max(100),
    color: z.string().max(50).optional(),
    lines: z.array(z.object({
      id: identity,
      startSeparator: separator.optional(),
      bars: z.array(z.object({
        id: identity,
        chord: z.string().max(100),
        separator: separator.optional(),
        cue: z.string().max(200).optional(),
        events: z.array(z.object({
          id: identity, chord: z.string().max(100), beat: z.number().int().min(1).max(12),
        })).max(12).optional(),
      })).max(48),
      isTextLine: z.boolean().optional(),
      text: z.string().max(500).optional(),
      lyricText: z.string().max(1000).optional(),
      subsectionCue: z.string().max(200).optional(),
      subsectionColor: z.string().max(40).optional(),
    })).min(1).max(80),
  })).min(1).max(30),
}).refine((chart) => chart.sections.some((section) => (
  section.lines.some((line) => line.bars.some((bar) => bar.chord.trim() || bar.events?.length))
)), 'The chart contains no chords.');
