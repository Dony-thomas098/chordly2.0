import type { PrintStudioType } from './print-permissions';

export type PaperSize = 'A4' | 'A5' | 'Letter' | 'Legal';
export type PageOrientation = 'portrait' | 'landscape';
export type PrintMarginPreset = 'compact' | 'standard' | 'wide';

export interface PrintOptions {
  paperSize: PaperSize;
  orientation: PageOrientation;
  margins: PrintMarginPreset;
  scalePercent: number; // 85 to 115
  showPageNumbers: boolean;
  repeatTitleOnContinuation: boolean;
}

export const DEFAULT_PRINT_OPTIONS: PrintOptions = {
  paperSize: 'A4',
  orientation: 'portrait',
  margins: 'standard',
  scalePercent: 100,
  showPageNumbers: true,
  repeatTitleOnContinuation: false,
};

export interface PrintQueueItem {
  queueId: string;
  songId: string;
  title: string;
  sourceFolderName: string;
  key?: string;
  revision?: number;
  transposeSteps: number; // print-only override, 0 by default
  selectedSectionIds: string[] | null; // null = all sections
}

export interface ScopedPrintState {
  queue: PrintQueueItem[];
  options: PrintOptions;
}

export function getPrintMarginMm(preset: PrintMarginPreset): string {
  if (preset === 'compact') return '10mm';
  if (preset === 'wide') return '20mm';
  return '14mm';
}

export function getPaperDimensionsMm(
  size: PaperSize,
  orientation: PageOrientation
): { widthMm: number; heightMm: number } {
  const base: Record<PaperSize, { w: number; h: number }> = {
    A4: { w: 210, h: 297 },
    A5: { w: 148, h: 210 },
    Letter: { w: 216, h: 279 },
    Legal: { w: 216, h: 356 },
  };
  const dim = base[size] || base.A4;
  return orientation === 'landscape'
    ? { widthMm: dim.h, heightMm: dim.w }
    : { widthMm: dim.w, heightMm: dim.h };
}

export function getPrintStorageKey(
  userId: string | null | undefined,
  workspaceId: string | null | undefined,
  studioType: PrintStudioType
): string {
  return `chordly_print_queue_${userId || 'anon'}_${workspaceId || 'ws'}_${studioType}`;
}

export function loadScopedPrintState(
  userId: string | null | undefined,
  workspaceId: string | null | undefined,
  studioType: PrintStudioType
): ScopedPrintState {
  if (typeof window === 'undefined') {
    return { queue: [], options: { ...DEFAULT_PRINT_OPTIONS } };
  }
  try {
    const raw = localStorage.getItem(getPrintStorageKey(userId, workspaceId, studioType));
    if (!raw) return { queue: [], options: { ...DEFAULT_PRINT_OPTIONS } };
    const parsed = JSON.parse(raw) as Partial<ScopedPrintState>;
    return {
      queue: Array.isArray(parsed.queue) ? parsed.queue : [],
      options: { ...DEFAULT_PRINT_OPTIONS, ...(parsed.options || {}) },
    };
  } catch {
    return { queue: [], options: { ...DEFAULT_PRINT_OPTIONS } };
  }
}

export function saveScopedPrintState(
  userId: string | null | undefined,
  workspaceId: string | null | undefined,
  studioType: PrintStudioType,
  state: ScopedPrintState
): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getPrintStorageKey(userId, workspaceId, studioType), JSON.stringify(state));
  } catch {}
}
