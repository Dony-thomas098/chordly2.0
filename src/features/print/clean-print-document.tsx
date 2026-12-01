'use client';

import { capitalizeName } from '../shared/display-name';
import React, { useMemo } from 'react';
import { ParchmentSheet } from '../library/chord-editor/parchment-sheet';
import { normalizeChartData, type ChordChartData } from '../library/chord-editor/chord-types';
import { transposeChordString } from '../library/chord-editor/chord-symbol';
import { isFlatKey } from '../library/chord-editor/chart-display-context';
import { transposeBars, transposeLine } from '../library/transpose';
import type { LibrarySong } from '../library/library-view';
import type { PrintStudioType } from './print-permissions';
import {
  getPaperDimensionsMm,
  getPrintMarginMm,
  type PrintOptions,
  type PrintQueueItem,
} from './print-types';
import styles from './print-studio.module.css';

function cloneAndTransformChart(
  song: LibrarySong,
  transposeSteps: number,
  selectedSectionIds: string[] | null
): ChordChartData {
  const base = normalizeChartData(
    song.title,
    song.content,
    song.key || song.content?.key || 'C',
    String(song.bpm || song.content?.bpm || '120'),
    song.timeSignature || song.content?.timeSignature || '4/4'
  );

  const filteredSections =
    selectedSectionIds && selectedSectionIds.length > 0
      ? base.sections.filter((s) => selectedSectionIds.includes(s.id))
      : base.sections;

  if (!transposeSteps) {
    return {
      ...base,
      sections: filteredSections,
    };
  }

  const targetKey = transposeBars(base.key, transposeSteps);
  const preferFlats = isFlatKey(targetKey);

  return {
    ...base,
    key: targetKey,
    sections: filteredSections.map((sec) => ({
      ...sec,
      lines: sec.lines.map((line) => ({
        ...line,
        bars: line.bars.map((bar) => ({
          ...bar,
          chord: transposeChordString(bar.chord, transposeSteps, preferFlats),
          events: bar.events?.map((ev) => ({
            ...ev,
            chord: transposeChordString(ev.chord, transposeSteps, preferFlats),
          })),
        })),
        lyricText: line.lyricText ? transposeLine(line.lyricText, transposeSteps) : line.lyricText,
      })),
    })),
  };
}

function parseLyricSections(rawLyrics: string): { heading: string; lines: string[] }[] {
  const blocks = rawLyrics.split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.split('\n').filter((l) => l.trim().length > 0);
      if (lines.length === 0) return null;
      const first = lines[0].trim();
      const isHeading = /^\[.+\]$/.test(first) || /^[A-Za-z0-9\s]+:$/.test(first);
      if (isHeading && lines.length > 1) {
        return {
          heading: first.replace(/^\[|\]$/g, '').replace(/:$/, ''),
          lines: lines.slice(1),
        };
      }
      return { heading: '', lines };
    })
    .filter((b): b is { heading: string; lines: string[] } => Boolean(b));
}

export interface CleanPrintDocumentProps {
  studioType: PrintStudioType;
  queue: PrintQueueItem[];
  songMap: Map<string, LibrarySong>;
  options: PrintOptions;
  isPrintPortal?: boolean;
}

export function CleanPrintDocument({
  studioType,
  queue,
  songMap,
  options,
  isPrintPortal = false,
}: CleanPrintDocumentProps) {
  const paper = getPaperDimensionsMm(options.paperSize, options.orientation);
  const marginMm = getPrintMarginMm(options.margins);

  const renderedEntries = useMemo(() => {
    return queue.map((item, idx) => {
      const song = songMap.get(item.songId) || null;
      if (!song) {
        return { item, song: null, chart: null, lyricBlocks: [], idx };
      }
      if (studioType === 'lyrics') {
        const rawLyrics = song.lyrics || song.content?.text || '';
        return {
          item,
          song,
          chart: null,
          lyricBlocks: parseLyricSections(rawLyrics),
          idx,
        };
      }
      const chart = cloneAndTransformChart(song, item.transposeSteps, item.selectedSectionIds);
      return { item, song, chart, lyricBlocks: [], idx };
    });
  }, [queue, songMap, studioType]);

  return (
    <div
      className={isPrintPortal ? styles.printPortalContainer : styles.previewPagesStack}
      style={
        !isPrintPortal
          ? ({
              '--preview-aspect': `${paper.widthMm} / ${paper.heightMm}`,
              '--preview-padding': marginMm,
            } as React.CSSProperties)
          : undefined
      }
    >
      {isPrintPortal && (
        <style>{`
          @media print {
            @page {
              size: ${options.paperSize} ${options.orientation};
              margin: ${marginMm};
            }
          }
        `}</style>
      )}

      {renderedEntries.map(({ item, song, chart, lyricBlocks, idx }) => {
        const pageBreakClass = idx > 0 ? styles.cleanSongPageBreak : '';
        if (!song) {
          return (
            <article
              key={item.queueId}
              className={`${styles.cleanPrintPage} ${pageBreakClass}`}
            >
              <div className={styles.cleanMissingSong}>
                <h2 className={styles.cleanLyricTitle}>{capitalizeName(item.title)}</h2>
                <p>Unavailable or missing chart. Remove this entry or refresh the queue before printing.</p>
              </div>
            </article>
          );
        }

        if (studioType === 'lyrics') {
          return (
            <article
              key={item.queueId}
              className={`${styles.cleanPrintPage} ${pageBreakClass}`}
              style={{ fontSize: `${options.scalePercent}%` }}
            >
              <header className={styles.cleanLyricHeader}>
                <h1 className={styles.cleanLyricTitle}>{capitalizeName(song.title)}</h1>
                <div className={styles.cleanLyricMeta}>
                  {song.key && <span>Key: {song.key}</span>}
                  {song.bpm && <span>Tempo: {song.bpm} BPM</span>}
                </div>
              </header>
              <div className={styles.cleanLyricBody}>
                {lyricBlocks.length === 0 ? (
                  <p className={styles.cleanEmptyMsg}>No lyrics recorded for this sheet.</p>
                ) : (
                  lyricBlocks.map((block, bIdx) => (
                    <section key={bIdx} className={styles.cleanLyricSection}>
                      {block.heading && (
                        <h2 className={styles.cleanLyricSectionHeading}>{capitalizeName(block.heading)}</h2>
                      )}
                      {block.lines.map((line, lIdx) => (
                        <p key={lIdx} className={styles.cleanLyricLine}>
                          {line}
                        </p>
                      ))}
                    </section>
                  ))
                )}
              </div>
              {options.showPageNumbers && (
                <footer className={styles.cleanPageFooter}>
                  Song {idx + 1} of {renderedEntries.length}
                </footer>
              )}
            </article>
          );
        }

        const hasStructured =
          chart && Array.isArray(chart.sections) && chart.sections.length > 0;
        const rawText = song.content?.text;

        return (
          <article
            key={item.queueId}
            className={`${styles.cleanPrintPage} ${pageBreakClass}`}
          >
            {item.transposeSteps !== 0 && chart && (
              <div className={styles.cleanTransposeBanner}>
                Print Transpose: {item.transposeSteps > 0 ? `+${item.transposeSteps}` : item.transposeSteps} semitones (Key: {chart.key})
              </div>
            )}

            {hasStructured && chart ? (
              <ParchmentSheet
                chart={chart}
                isEditing={false}
                zoom={options.scalePercent}
                printMode="clean"
              />
            ) : rawText ? (
              <div className={styles.cleanTextFallback} style={{ fontSize: `${options.scalePercent}%` }}>
                <h1 className={styles.cleanLyricTitle}>{capitalizeName(song.title)}</h1>
                <pre className={styles.cleanPre}>
                  {item.transposeSteps !== 0 ? transposeLine(rawText, item.transposeSteps) : rawText}
                </pre>
              </div>
            ) : (
              <div className={styles.cleanMissingSong}>
                <h2 className={styles.cleanLyricTitle}>{capitalizeName(song.title)}</h2>
                <p>This chord chart is empty.</p>
              </div>
            )}

            {options.showPageNumbers && (
              <footer className={styles.cleanPageFooter}>
                Song {idx + 1} of {renderedEntries.length}
              </footer>
            )}
          </article>
        );
      })}
    </div>
  );
}
