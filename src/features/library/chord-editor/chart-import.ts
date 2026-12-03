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
