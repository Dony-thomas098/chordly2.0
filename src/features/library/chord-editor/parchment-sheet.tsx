'use client';

import { capitalizeName } from '../../shared/display-name';
import React from 'react';
import styles from './chord-editor.module.css';
import { ChordSymbol, transposeChordString, splitBarChords } from './chord-symbol';
import { useChartDisplay } from './chart-display-context';
import {
  type ChordChartData,
  type ChartSection,
  type ChartLine,
  type ChartBar,
  chunkBarsIntoGroups,
  getBeatsPerBar,
  isChordToken,
} from './chord-types';

export const SECTION_JUMP_HIGHLIGHT_MS = 1600;

const VOCAL_SECTION_REGEX =
  /(^|\b)(song|chorus|verse|bridge|charanam|pallavi|anupallavi|pre[-\s]?chorus|refrain|hook|v\d+|c\d+)(\b|$)/i;

function isVocalSectionName(name?: string): boolean {
  if (!name) return false;
  return VOCAL_SECTION_REGEX.test(name.trim());
}

export function findSectionByCue(sections: ChartSection[], cueText?: string): ChartSection | undefined {
  if (!cueText) return undefined;
  const cleaned = cueText.replace(/[!?.()]/g, '').replace(/^to\s+/i, '').trim().toLowerCase();
  if (!cleaned) return undefined;

  const namedSections = sections
    .map((section) => ({ section, sName: section.name.trim().toLowerCase() }))
    .filter((entry) => entry.sName.length > 0);

  return (
    namedSections.find((entry) => entry.sName === cleaned)?.section ??
    namedSections.find((entry) => entry.sName.startsWith(cleaned) || cleaned.startsWith(entry.sName))?.section ??
    namedSections.find((entry) => cleaned.includes(entry.sName) || entry.sName.includes(cleaned))?.section
  );
}

export interface SelectedBarPos {
  sectionId: string;
  lineId: string;
  barId: string;
}

export interface HeaderUpdates {
  title?: string;
  timeSignature?: string;
  bpm?: string;
  key?: string;
}

interface ParchmentSheetProps {
  chart: ChordChartData;
  selectedBar?: SelectedBarPos | null;
  onSelectBar?: (pos: SelectedBarPos) => void;
  onToggleLineStartRepeat?: (sectionId: string, lineId: string) => void;
  onCycleBarSeparator?: (sectionId: string, lineId: string, barId: string) => void;
  onDeleteLine?: (sectionId: string, lineId: string) => void;
  onAddLine?: (sectionId: string) => void;
  onAddTextLine?: (sectionId: string) => void;
  onUpdateLineText?: (sectionId: string, lineId: string, text: string) => void;
  onConvertLineToBars?: (sectionId: string, lineId: string) => void;
  onStartSectionAtLine?: (sectionId: string, lineId: string) => void;
  onConvertLineToText?: (sectionId: string, lineId: string, text?: string) => void;
  onUpdateHeader?: (updates: HeaderUpdates) => void;
  onUpdateSectionName?: (sectionId: string, name: string) => void;
  onUpdateSubsectionCue?: (sectionId: string, lineId: string, cue: string) => void;
  onEditLineCue?: (sectionId: string, lineId: string, currentCue?: string) => void;
  isEditing?: boolean;
  transposeSteps?: number;
  printMode?: 'styled' | 'clean' | null;
  zoom?: number; // percentage (e.g. 100)
  fullScreen?: boolean;
  fitContent?: boolean;
  className?: string;
  activeSectionId?: string | null;
  sectionIdPrefix?: string;
  onSelectSection?: (sectionId: string, sectionName: string) => void;
  highlightRepeats?: boolean;
}

/**
 * Ornate Gold Filigree Corner Vector for authentic parchment chart styling.
 */
export function GoldFiligreeCorner({ position }: { position: 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight' }) {
  const transform =
    position === 'topRight'
      ? 'scale(-1, 1)'
      : position === 'bottomLeft'
      ? 'scale(1, -1)'
      : position === 'bottomRight'
      ? 'scale(-1, -1)'
      : 'none';

  return (
    <svg
      className={`${styles.filigreeCorner} ${styles[position]}`}
      style={{ transform }}
      viewBox="0 0 54 54"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M3 51V12C3 7.02944 7.02944 3 12 3H51"
        stroke="#c49a45"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M7 47V14C7 10.134 10.134 7 14 7H47"
        stroke="#deb868"
        strokeWidth="0.8"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="3.5" fill="#c49a45" />
      <circle cx="12" cy="12" r="1.5" fill="#fcf8f0" />
      <path
        d="M12 18C15 21 21 21 24 18C27 15 27 9 24 6"
        stroke="#c49a45"
        strokeWidth="1"
        strokeLinecap="round"
      />
      <path
        d="M18 12C21 15 21 21 18 24C15 27 9 27 6 24"
        stroke="#c49a45"
        strokeWidth="1"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Musical Repeat Sign: Renders authentic, high-visibility music engraving repeat barlines.
 * Highlights start/end repeats with bold heavy lines, prominent square bracket wings
 * enclosing repeated measures, thin inner barlines, and distinct circular dots.
 */
export function MusicalRepeatSign({ separator }: { separator: string }) {
  if (separator === '||:' || separator === '|:') {
    return (
      <span className={styles.repeatSignWrapper} title="Start Repeat (||:)">
        <svg className={styles.repeatSvg} viewBox="0 0 22 32" aria-hidden="true">
          {/* Square bracket enclosing music to the right: top wing, heavy vertical spine, bottom wing */}
          <path
            d="M 14 2.5 L 2.5 2.5 L 2.5 29.5 L 14 29.5"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="square"
            strokeLinejoin="miter"
            fill="none"
          />
          {/* Thin inner barline */}
          <line x1="10" y1="2.5" x2="10" y2="29.5" stroke="currentColor" strokeWidth="1.6" />
          {/* Two prominent solid repeat dots */}
          <circle cx="17" cy="11.5" r="2.3" fill="currentColor" />
          <circle cx="17" cy="20.5" r="2.3" fill="currentColor" />
        </svg>
      </span>
    );
  }

  if (separator === ':||' || separator === ':|') {
    return (
      <span className={styles.repeatSignWrapper} title="End Repeat (:||)">
        <svg className={styles.repeatSvg} viewBox="0 0 22 32" aria-hidden="true">
          {/* Two prominent solid repeat dots */}
          <circle cx="5" cy="11.5" r="2.3" fill="currentColor" />
          <circle cx="5" cy="20.5" r="2.3" fill="currentColor" />
          {/* Thin inner barline */}
          <line x1="12" y1="2.5" x2="12" y2="29.5" stroke="currentColor" strokeWidth="1.6" />
          {/* Square bracket enclosing music to the left: top wing, heavy vertical spine, bottom wing */}
          <path
            d="M 8 2.5 L 19.5 2.5 L 19.5 29.5 L 8 29.5"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="square"
            strokeLinejoin="miter"
            fill="none"
          />
        </svg>
      </span>
    );
  }

  if (separator === ':||:' || separator === ':|:') {
    return (
      <span className={styles.repeatSignWrapper} title="End & Start Repeat (:||:)">
        <svg className={styles.repeatSvg} viewBox="0 0 34 32" aria-hidden="true">
          {/* Left dots */}
          <circle cx="5" cy="11.5" r="2.3" fill="currentColor" />
          <circle cx="5" cy="20.5" r="2.3" fill="currentColor" />
          {/* Left thin barline */}
          <line x1="11" y1="2.5" x2="11" y2="29.5" stroke="currentColor" strokeWidth="1.6" />
          {/* Center heavy bar with top and bottom wings spanning both sides (T-bracket) */}
          <path
            d="M 8 2.5 L 26 2.5 M 17 2.5 L 17 29.5 M 8 29.5 L 26 29.5"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="square"
            strokeLinejoin="miter"
            fill="none"
          />
          {/* Right thin barline */}
          <line x1="23" y1="2.5" x2="23" y2="29.5" stroke="currentColor" strokeWidth="1.6" />
          {/* Right dots */}
          <circle cx="29" cy="11.5" r="2.3" fill="currentColor" />
          <circle cx="29" cy="20.5" r="2.3" fill="currentColor" />
        </svg>
      </span>
    );
  }

  // Fallback to plain text for standard single '|' and double '||'
  return <>{separator}</>;
}

/**
 * Parchment Sheet: Center piece of the Chordly Studio Chord Editor & Viewer.
 * Preserves dark brown/cream/gold aesthetic, pastel badges, and exact musical structure.
 */
const REPEAT_HIGHLIGHT_PALETTE = [
  { bg: 'rgba(220, 38, 38, 0.065)', border: 'rgba(220, 38, 38, 0.35)' },   // Warm rose
  { bg: 'rgba(37, 99, 235, 0.065)', border: 'rgba(37, 99, 235, 0.35)' },   // Soft indigo
  { bg: 'rgba(5, 150, 105, 0.065)', border: 'rgba(5, 150, 105, 0.35)' },   // Sage emerald
  { bg: 'rgba(217, 119, 6, 0.075)', border: 'rgba(217, 119, 6, 0.38)' },   // Warm amber
  { bg: 'rgba(124, 58, 237, 0.065)', border: 'rgba(124, 58, 237, 0.35)' }, // Soft violet
  { bg: 'rgba(13, 148, 136, 0.065)', border: 'rgba(13, 148, 136, 0.35)' }, // Deep teal
] as const;

export function ParchmentSheet({
  chart,
  selectedBar,
  onSelectBar,
  onToggleLineStartRepeat,
  onCycleBarSeparator,
  onDeleteLine,
  onAddLine,
  onAddTextLine,
  onUpdateLineText,
  onConvertLineToBars,
  onStartSectionAtLine,
  onConvertLineToText,
  onUpdateHeader,
  onUpdateSectionName,
  onUpdateSubsectionCue,
  onEditLineCue,
  isEditing = Boolean(onSelectBar),
  transposeSteps = 0,
  printMode = null,
  zoom = 100,
  fullScreen = false,
  fitContent = false,
  className = '',
  activeSectionId = null,
  sectionIdPrefix = 'chart-section-',
  onSelectSection,
  highlightRepeats = true,
}: ParchmentSheetProps) {
  const isCleanPrint = printMode === 'clean';
  const sheetRef = React.useRef<HTMLDivElement>(null);
  const { preferFlats } = useChartDisplay();
  const [jumpedSectionId, setJumpedSectionId] = React.useState<string | null>(null);
  const jumpTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current);
    };
  }, []);

  const namedSectionsForJump = React.useMemo(
    () => chart.sections.filter((s) => s.name && s.name.trim().length > 0),
    [chart.sections]
  );

  const handleJumpToSection = (sectionId: string, sectionName: string) => {
    setJumpedSectionId(sectionId);
    if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current);
    jumpTimerRef.current = setTimeout(() => setJumpedSectionId(null), SECTION_JUMP_HIGHLIGHT_MS);
    if (typeof document !== 'undefined') {
      const el = document.getElementById(`${sectionIdPrefix}${sectionId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (onSelectSection) onSelectSection(sectionId, sectionName);
  };

  function displayLineText(line: ChartLine) {
    if (line.text) return line.text;
    if (!line.lyricText) return 'Singing interlude';
    if (!transposeSteps) return line.lyricText;
    return line.lyricText.replace(/\[([^\]]+)\]/g, (token, chord: string) => (
      isChordToken(chord) ? `[${transposeChordString(chord, transposeSteps, preferFlats)}]` : token
    ));
  }

  // Determine max bars across all lines in the chart (minimum 8 for standard line width)
  const maxBarsAcrossChart = React.useMemo(() => {
    let maxB = 8;
    for (const s of chart.sections) {
      for (const l of s.lines) {
        if (l.bars.length > maxB) {
          maxB = l.bars.length;
        }
      }
    }
    return maxB;
  }, [chart.sections]);

  // Check if any section has a badge and determine max badge character length
  const { hasBadges, maxBadgeChars } = React.useMemo(() => {
    let has = false;
    let max = 0;
    for (const s of chart.sections) {
      const sName = s.name ? s.name.trim() : '';
      if (sName) {
        has = true;
        max = Math.max(max, sName.length + 1);
      }
      for (const l of s.lines) {
        const cue = l.subsectionCue ? l.subsectionCue.trim() : '';
        if (cue) {
          has = true;
          max = Math.max(max, cue.length + 1);
        }
      }
    }
    return { hasBadges: has, maxBadgeChars: max };
  }, [chart.sections]);

  const [measuredBadgeWidth, setMeasuredBadgeWidth] = React.useState<number | null>(null);

  // Measure widest section badge across all lines in the DOM to keep all line starting bars perfectly aligned
  React.useEffect(() => {
    if (!sheetRef.current || !hasBadges) {
      if (!hasBadges) setMeasuredBadgeWidth(0);
      return;
    }

    const measure = () => {
      if (!sheetRef.current) return;
      const badges = sheetRef.current.querySelectorAll<HTMLElement>(`.${styles.sectionBadge}`);
      if (badges.length === 0) {
        setMeasuredBadgeWidth(0);
        return;
      }
      let maxW = 0;
      badges.forEach((b) => {
        // Measure unconstrained natural scrollWidth to avoid circular truncation
        const w = b.scrollWidth || b.offsetWidth || b.getBoundingClientRect().width;
        if (w > maxW) maxW = w;
      });
      if (maxW > 0) {
        const isDesktop = typeof window !== 'undefined' ? window.innerWidth >= 769 : true;
        const minW = isDesktop ? 105 : 54;
        setMeasuredBadgeWidth(Math.max(Math.ceil(maxW + 12), minW));
      }
    };

    measure();

    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [chart.sections, hasBadges, zoom]);

  const fallbackWidth = !hasBadges
    ? 0
    : Math.max(Math.round(maxBadgeChars * 9 + 20), 105);

  const effectiveBadgeWidth = measuredBadgeWidth !== null ? measuredBadgeWidth : fallbackWidth;

  function scrollToSection(cueText?: string) {
    if (!cueText || typeof document === 'undefined') return;
    const match = findSectionByCue(chart.sections, cueText);
    if (!match) return;

    const scopedEl = sheetRef.current
      ? Array.from(sheetRef.current.querySelectorAll<HTMLElement>('[data-section-id]')).find(
          (node) => node.dataset.sectionId === match.id
        )
      : null;
    const el = scopedEl ?? document.getElementById(`${sectionIdPrefix}${match.id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove(styles.sectionHighlighted);
      void el.offsetWidth;
      el.classList.add(styles.sectionHighlighted);
      setTimeout(() => {
        el.classList.remove(styles.sectionHighlighted);
      }, SECTION_JUMP_HIGHLIGHT_MS);
    }
  }

  return (
    <div
      ref={sheetRef}
      className={`${styles.parchmentContainer} ${isCleanPrint ? styles.cleanPrintSheet : styles.styledParchment} ${!isEditing && !printMode ? styles.readingSheet : ''} ${className}`}
      style={{
        ...(fullScreen
          ? {
              minHeight: fitContent ? 'auto' : '100%',
              height: fitContent ? 'fit-content' : 'auto',
              flex: '0 0 auto',
              marginBottom: 0,
            }
          : fitContent
          ? {
              minHeight: 'auto',
              height: 'fit-content',
            }
          : {}),
      }}
      aria-label="Parchment chord sheet"
    >
      {/* Ornate Gold Filigree Corners */}
      {!isCleanPrint && (
        <>
          <GoldFiligreeCorner position="topLeft" />
          <GoldFiligreeCorner position="topRight" />
          <GoldFiligreeCorner position="bottomLeft" />
          <GoldFiligreeCorner position="bottomRight" />
        </>
      )}

      {/* Decorative inner border frame */}
      {!isCleanPrint && <div className={styles.decorativeFrame} />}

      {/* Chart Header: Title with Time Signature next to it, and Tempo */}
      <div className={styles.chartHeader}>
        <div className={styles.chartHeaderMain}>
          {isEditing && onUpdateHeader ? (
            <div className={styles.editableChartHeader}>
              {/* For Print: Plain Text Header matching Full Screen */}
              <h1 className={`${styles.chartTitle} ${styles.printOnlySectionText}`}>
                <span className={styles.chartTitleText}>{capitalizeName(chart.title || 'Untitled Song')}</span>
                {chart.timeSignature && (
                  <span className={styles.inlineTimeSig}>{chart.timeSignature}</span>
                )}
                {chart.bpm && (
                  <span className={styles.inlineBpm}>
                    t={chart.bpm.replace(/[^0-9]/g, '') || chart.bpm}
                  </span>
                )}
              </h1>

              {/* For Screen: Interactive Inputs */}
              <div className={styles.screenOnlyInputGroup} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem' }}>
                <input
                  type="text"
                  className={styles.editableChartTitle}
                  value={capitalizeName(chart.title)}
                  placeholder="Song Title"
                  onChange={(e) => onUpdateHeader({ title: e.target.value })}
                  aria-label="Song Title"
                />
                <div className={styles.editableHeaderMetaGroup}>
                  <span className={styles.editableInlineKeyWrapper} title="Type Key (e.g. G, Am, F#m)">
                    Key:
                    <input
                      type="text"
                      className={styles.editableInlineKeyInput}
                      value={chart.key || ''}
                      placeholder="G"
                      onChange={(e) => onUpdateHeader({ key: e.target.value })}
                      aria-label="Musical Key"
                    />
                  </span>
                  <input
                    type="text"
                    className={styles.editableInlineTimeSigInput}
                    value={chart.timeSignature || ''}
                    placeholder="4/4"
                    onChange={(e) => onUpdateHeader({ timeSignature: e.target.value })}
                    aria-label="Time Signature"
                    title="Type Time Signature (e.g. 4/4, 6/8)"
                  />
                  <span className={styles.editableInlineBpmWrapper} title="Change Tempo (BPM)">
                    <span className={styles.tempoNoteIcon}>♪</span> t=
                    <input
                      type="text"
                      className={styles.editableBpmInput}
                      value={(chart.bpm || '').replace(/[^0-9]/g, '')}
                      placeholder="120"
                      onChange={(e) => {
                        const val = e.target.value.replace(/[^0-9]/g, '');
                        onUpdateHeader({ bpm: val ? `${val} BPM` : '' });
                      }}
                      aria-label="Tempo (BPM)"
                    />
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <h1 className={styles.chartTitle}>
              <span className={styles.chartTitleText}>{capitalizeName(chart.title || 'Untitled Song')}</span>
              {chart.timeSignature && (
                <span className={styles.inlineTimeSig}>{chart.timeSignature}</span>
              )}
              {chart.bpm && (
                <span className={styles.inlineBpm}>
                  t={chart.bpm.replace(/[^0-9]/g, '') || chart.bpm}
                </span>
              )}
            </h1>
          )}
        </div>
      </div>

      {/* Quick Section Jump Strip (Tap-to-Scroll) */}
      {!isEditing && !isCleanPrint && namedSectionsForJump.length >= 2 && (
        <nav className={styles.sectionJumpStrip} aria-label="Jump to section">
          {namedSectionsForJump.map((sec) => {
            const isVocal = isVocalSectionName(sec.name);
            const isCurrent = jumpedSectionId === sec.id || activeSectionId === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                className={`${styles.sectionJumpPill} ${isVocal ? styles.sectionJumpPillVocal : ''} ${
                  isCurrent ? styles.sectionJumpPillActive : ''
                }`}
                style={{ backgroundColor: sec.color || '#E8C4F5' }}
                onClick={() => handleJumpToSection(sec.id, sec.name)}
                title={`Jump to ${capitalizeName(sec.name)}`}
              >
                {capitalizeName(sec.name)}
              </button>
            );
          })}
        </nav>
      )}

      {/* Chart Body: Continuous rows with pastel badges on the left */}
      <div
        className={styles.chartBody}
        data-has-badges={hasBadges}
        data-zoomed={zoom !== 100 ? 'true' : undefined}
        style={{
          '--badge-col-width': `${effectiveBadgeWidth}px`,
          '--chord-zoom': `${zoom / 100}`,
        } as React.CSSProperties}
      >
        {(() => {
          let chartRepeatIdx = -1;
          return chart.sections.map((section, sIdx) => {
          // Track repeat status and distinct repeat block index across lines and bars in this section:
          let inSectionRepeat = false;
          type BarRepeatMeta = {
            barTheme: (typeof REPEAT_HIGHLIGHT_PALETTE)[number] | null;
            sepTheme: (typeof REPEAT_HIGHLIGHT_PALETTE)[number] | null;
            isBlockStartSep: boolean;
            isBlockEndSep: boolean;
            isFirstBarInLineRepeat: boolean;
            isLastBarInLineRepeat: boolean;
          };
          const repeatLineMap = new Map<
            string,
            {
              isStart: boolean;
              isEnd: boolean;
              startTheme: (typeof REPEAT_HIGHLIGHT_PALETTE)[number] | null;
              bars: BarRepeatMeta[];
            }
          >();
          section.lines.forEach((l) => {
            const isStart = l.startSeparator === '||:' || l.startSeparator === '|:';
            if (isStart) {
              inSectionRepeat = true;
              chartRepeatIdx += 1;
            }
            const getTheme = (idx: number) =>
              highlightRepeats && !isCleanPrint && idx >= 0
                ? REPEAT_HIGHLIGHT_PALETTE[idx % REPEAT_HIGHLIGHT_PALETTE.length]
                : null;
            const startTheme = inSectionRepeat ? getTheme(chartRepeatIdx < 0 ? 0 : chartRepeatIdx) : null;
            let hasAnyEnd = false;
            const barMetas: BarRepeatMeta[] = l.bars.map((b, bIdx) => {
              const isLastBarInLine = bIdx === l.bars.length - 1;
              const isMiddleSeparator = (bIdx + 1) % 4 === 0;
              let sep = b.separator;
              if (isLastBarInLine) {
                if (!sep || sep === '|') sep = '||';
              } else if (isMiddleSeparator) {
                if (!sep || sep === '|') sep = '||';
              } else if (!sep) {
                sep = '|';
              }

              const barInRepeat = inSectionRepeat;
              const barTheme = barInRepeat ? getTheme(chartRepeatIdx < 0 ? 0 : chartRepeatIdx) : null;
              const closesRepeat = sep === ':||' || sep === ':||:';
              const opensRepeat = sep === '||:' || sep === '|:' || sep === ':||:';
              if (closesRepeat) {
                hasAnyEnd = true;
              }
              const sepInRepeat = barInRepeat || opensRepeat;
              const isFirstBarInLineRepeat = barInRepeat && bIdx === 0 && !isStart;
              if (closesRepeat) {
                inSectionRepeat = false;
              }
              if (opensRepeat) {
                inSectionRepeat = true;
                chartRepeatIdx += 1;
              }
              const sepTheme = sepInRepeat
                ? getTheme(
                    opensRepeat && !barInRepeat
                      ? chartRepeatIdx
                      : (chartRepeatIdx < 0 ? 0 : chartRepeatIdx)
                  )
                : null;
              return {
                barTheme,
                sepTheme,
                isBlockStartSep: opensRepeat,
                isBlockEndSep: closesRepeat,
                isFirstBarInLineRepeat,
                isLastBarInLineRepeat: isLastBarInLine && barInRepeat && !closesRepeat,
              };
            });
            repeatLineMap.set(l.id, {
              isStart,
              isEnd: hasAnyEnd,
              startTheme,
              bars: barMetas,
            });
          });

          const isActiveSec = Boolean(
            (activeSectionId && activeSectionId === section.id) ||
            (jumpedSectionId && jumpedSectionId === section.id)
          );
          const isVocalSection = isVocalSectionName(section.name);
          const hasSectionName = Boolean(section.name && section.name.trim());
          const railColor = isVocalSection
            ? '#171717'
            : (section.color || '#d8b4fe');
          return (
            <div
              key={section.id}
              id={`${sectionIdPrefix}${section.id}`}
              data-section-id={section.id}
              className={`${styles.sectionRowGroup} ${!isCleanPrint && sIdx > 0 ? styles.sectionDividerTop : ''} ${
                isActiveSec ? styles.sectionHighlighted : ''
              }`}
              style={
                !isCleanPrint && hasSectionName
                  ? {
                      borderLeft: `3px solid ${railColor}`,
                      paddingLeft: '8px',
                    }
                  : undefined
              }
            >
              {section.lines.map((line, lIdx) => {
                const isFirstLine = lIdx === 0;
                const rInfo = repeatLineMap.get(line.id) || { isStart: false, isEnd: false, startTheme: null, bars: [] };
                const isRepeatStart = rInfo.isStart;
                const isRepeatEnd = rInfo.isEnd;
                const repeatTheme = rInfo.startTheme;
                const repeatTopRadius = isRepeatStart ? '8px' : '0px';
                const repeatBottomRadius = isRepeatEnd ? '8px' : '0px';

                return (
                  <div key={line.id} className={styles.musicalLineRow}>
                    {/* Left Column: Pastel Badge (Only if section has a name) */}
                    <div
                      className={styles.lineBadgeCol}
                      style={isFirstLine && section.name.trim() && line.subsectionCue
                        ? { flexDirection: 'column', alignItems: 'flex-end', gap: '0.25rem' }
                        : undefined}
                    >
                      {isFirstLine && section.name && section.name.trim() ? (
                        isEditing && onUpdateSectionName ? (
                          <div
                            className={styles.sectionBadge}
                            data-parchment-section={section.name.trim().toLowerCase()}
                            style={
                              !isCleanPrint
                                ? {
                                    backgroundColor: section.color || '#E8C4F5',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 8px',
                                    borderRadius: '6px',
                                  }
                                : undefined
                            }
                          >
                            <span className={styles.printOnlySectionText}>{capitalizeName(section.name)} :</span>
                            <span className={styles.screenOnlyInputGroup} style={{ display: 'inline-flex', alignItems: 'center' }}>
                              <input
                                type="text"
                                value={capitalizeName(section.name)}
                                onChange={(e) => onUpdateSectionName(section.id, e.target.value)}
                                aria-label="Section name"
                                style={{
                                  background: 'transparent',
                                  border: 'none',
                                  color: '#291402',
                                  fontWeight: 750,
                                  fontFamily: 'inherit',
                                  fontSize: 'inherit',
                                  padding: 0,
                                  margin: 0,
                                  width: `${Math.max(4, section.name.length + 1)}ch`,
                                  minWidth: '3ch',
                                  outline: 'none',
                                }}
                                onClick={(e) => e.stopPropagation()}
                              />
                              <span style={{ marginLeft: '3px', userSelect: 'none' }}>:</span>
                            </span>
                          </div>
                        ) : (
                          <span
                            className={`${styles.sectionBadge} ${isVocalSection && !isCleanPrint ? styles.sectionBadgeVocal : ''}`}
                            data-parchment-section={section.name.trim().toLowerCase()}
                            style={
                              !isCleanPrint
                                ? {
                                    backgroundColor: section.color || '#E8C4F5',
                                    cursor: isEditing || onSelectSection ? 'pointer' : undefined,
                                    borderRadius: '6px',
                                    padding: '2px 8px',
                                  }
                                : undefined
                            }
                            onClick={() => {
                              if (isEditing && onSelectBar) {
                                const b0 = line.bars?.[0];
                                if (b0) onSelectBar({ sectionId: section.id, lineId: line.id, barId: b0.id });
                              } else if (!isEditing && onSelectSection) {
                                onSelectSection(section.id, section.name);
                              }
                            }}
                            title={isEditing ? 'Click to select and rename this section' : onSelectSection ? `Click to cue ${capitalizeName(section.name)} for the band` : undefined}
                          >
                            {capitalizeName(section.name)} :
                          </span>
                        )
                      ) : null}
                      {line.subsectionCue ? (
                        isEditing && onUpdateSubsectionCue ? (
                          <div
                            className={styles.sectionBadge}
                            style={
                              !isCleanPrint
                                ? {
                                    backgroundColor: line.subsectionColor || section.color || '#E8C4F5',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 8px',
                                    borderRadius: '6px',
                                  }
                                : undefined
                            }
                          >
                            <span className={styles.printOnlySectionText}>{capitalizeName(line.subsectionCue)} :</span>
                            <span className={styles.screenOnlyInputGroup} style={{ display: 'inline-flex', alignItems: 'center' }}>
                              <input
                                type="text"
                                value={capitalizeName(line.subsectionCue)}
                                onChange={(e) => onUpdateSubsectionCue(section.id, line.id, e.target.value)}
                                aria-label="Subsection cue"
                                style={{
                                  background: 'transparent',
                                  border: 'none',
                                  color: '#291402',
                                  fontWeight: 750,
                                  fontFamily: 'inherit',
                                  fontSize: 'inherit',
                                  padding: 0,
                                  margin: 0,
                                  width: `${Math.max(4, line.subsectionCue.length + 1)}ch`,
                                  minWidth: '3ch',
                                  outline: 'none',
                                }}
                                onClick={(e) => e.stopPropagation()}
                              />
                              <span style={{ marginLeft: '3px', userSelect: 'none' }}>:</span>
                            </span>
                          </div>
                        ) : (
                          <span
                            className={styles.sectionBadge}
                            style={
                              !isCleanPrint
                                ? {
                                    backgroundColor: line.subsectionColor || section.color || '#E8C4F5',
                                    cursor: isEditing ? 'pointer' : undefined,
                                    borderRadius: '6px',
                                    padding: '2px 8px',
                                  }
                                : undefined
                            }
                            onClick={() => {
                              if (isEditing && onSelectBar) {
                                const b0 = line.bars?.[0];
                                if (b0) onSelectBar({ sectionId: section.id, lineId: line.id, barId: b0.id });
                              }
                            }}
                            title={isEditing ? 'Click to select and edit this subsection' : undefined}
                          >
                            {capitalizeName(line.subsectionCue)} :
                          </span>
                        )
                      ) : isEditing && !isFirstLine && !line.isTextLine && onUpdateSubsectionCue ? (
                        <button
                          type="button"
                          className={`${styles.convertLineBtn} ${styles.screenOnlyInputGroup}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            const cue = window.prompt('Enter subsection name (e.g., Verse, Chorus, 1 Time):');
                            if (cue && cue.trim()) {
                              onUpdateSubsectionCue(section.id, line.id, cue.trim());
                            }
                          }}
                          title="Add a subsection label to this existing line"
                          aria-label="Add subsection name to this line"
                          style={{
                            fontSize: '0.68rem',
                            padding: '2px 7px',
                            borderStyle: 'dashed',
                            opacity: 0.72,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          + Sub
                        </button>
                      ) : null}
                    </div>

                    {/* Right Column: Bars OR Dedicated Text Line (e.g. Singing interlude) */}
                    {line.isTextLine || (!line.bars?.length && (line.text !== undefined || line.lyricText !== undefined)) ? (
                      <div
                        className={styles.lineTextCol}
                        onClick={() => {
                          if (isEditing && onSelectBar) {
                            onSelectBar({ sectionId: section.id, lineId: line.id, barId: '' });
                          }
                        }}
                      >
                        <div className={styles.lineTextRow}>
                          <div className={styles.lineTextBody}>
                            {isEditing ? (
                              <div className={styles.lineTextInputWrapper}>
                                <input
                                  type="text"
                                  className={styles.lineTextInput}
                                  value={line.text ?? line.lyricText ?? ''}
                                  onFocus={() => {
                                    if (onSelectBar) {
                                      onSelectBar({ sectionId: section.id, lineId: line.id, barId: '' });
                                    }
                                  }}
                                  onClick={() => {
                                    if (onSelectBar) {
                                      onSelectBar({ sectionId: section.id, lineId: line.id, barId: '' });
                                    }
                                  }}
                                  onChange={(e) => {
                                    if (onUpdateLineText) {
                                      onUpdateLineText(section.id, line.id, e.target.value);
                                    }
                                  }}
                                  placeholder="e.g. Singing interlude, Guitar solo, Vocal ad-lib..."
                                  aria-label="Text line content"
                                />
                              </div>
                            ) : (
                              <div className={styles.lineTextDisplay}>
                                <span className={styles.lineTextContent}>
                                  {displayLineText(line)}
                                </span>
                              </div>
                            )}
                          </div>

                        </div>

                          {isEditing && (
                            <div className={styles.lineEndActions}>
                              {lIdx > 0 && onStartSectionAtLine && (
                                <button type="button" className={styles.convertLineBtn}
                                  onClick={() => onStartSectionAtLine(section.id, line.id)}>
                                  + Section
                                </button>
                              )}
                              {!line.subsectionCue && onUpdateSubsectionCue && (
                                <button type="button" className={styles.convertLineBtn}
                                  onClick={() => onUpdateSubsectionCue(section.id, line.id, 'Subsection')}>
                                  + Subsection
                                </button>
                              )}
                              {onConvertLineToBars && (
                                <button
                                  type="button"
                                  className={styles.convertLineBtn}
                                  onClick={() => onConvertLineToBars(section.id, line.id)}
                                  title="Convert this text line to chord bars"
                                  aria-label="Convert to chord bars"
                                >
                                  + Chords
                                </button>
                              )}
                              {onDeleteLine && (
                                <button
                                  type="button"
                                  className={styles.deleteLineBtn}
                                  onClick={() => onDeleteLine(section.id, line.id)}
                                  title="Delete line"
                                  aria-label="Delete line"
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          )}
                      </div>
                    ) : (
                      <div className={styles.lineBarsCol}>
                        <div className={styles.lineBarsRow}>
                        {/* Line start separator: defaults to "||", or "||:" / "|:" if repeat starts from line start */}
                        <span
                          className={`${styles.lineStartSeparator} ${
                            isRepeatStart ? styles.repeatLineStart : ''
                          } ${isEditing ? styles.clickableSeparator : ''}`}
                          style={repeatTheme ? {
                            background: repeatTheme.bg,
                            borderLeft: `2px solid ${repeatTheme.border}`,
                            padding: '2px clamp(4px, 0.6vw, 8px) 2px 6px',
                            marginRight: 0,
                            alignSelf: 'stretch',
                            borderTopLeftRadius: repeatTopRadius,
                            borderBottomLeftRadius: repeatBottomRadius,
                          } : undefined}
                          onClick={() => {
                            if (isEditing && onToggleLineStartRepeat) {
                              onToggleLineStartRepeat(section.id, line.id);
                            }
                          }}
                          title={isEditing ? 'Click to toggle repeat start (||: / ||)' : undefined}
                        >
                          <MusicalRepeatSign separator={line.startSeparator || '||'} />
                        </span>

                        {/* Flex wrapper that occupies 100% of the remaining space inside lineBarsRow */}
                        <div
                          className={styles.lineBarsTrackWrapper}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            flex: '1 1 0px',
                            minWidth: 0,
                            boxSizing: 'border-box',
                          }}
                        >
                          {/* Bar track: flex container that occupies proportional width (e.g. 25% for 2 bars, 50% for 4 bars, 100% for 8 bars) with NO unwanted gap */}
                          <div
                            className={`${styles.lineBarsTrack} ${isRepeatEnd ? styles.repeatTrackEndCol : ''} ${
                              maxBarsAcrossChart >= 8
                                ? styles.denseEightBarTrack
                                : maxBarsAcrossChart >= 6
                                ? styles.denseSixBarTrack
                                : ''
                            }`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              flex: '0 0 auto',
                              width: `${Math.min(100, (line.bars.length / maxBarsAcrossChart) * 100)}%`,
                              minWidth: 'fit-content',
                              maxWidth: '100%',
                              boxSizing: 'border-box',
                            }}
                          >
                            {line.bars.map((bar, bIdx) => {
                              const isSelected =
                                isEditing &&
                                selectedBar?.sectionId === section.id &&
                                selectedBar?.lineId === line.id &&
                                selectedBar?.barId === bar.id;

                              const isLastBarInLine = bIdx === line.bars.length - 1;
                              const isMiddleSeparator = (bIdx + 1) % 4 === 0;

                              // Always ensure the line ends with a double bar '||' (or repeat ':||' / ':||:')
                              let sep = bar.separator;
                              if (isLastBarInLine) {
                                if (!sep || sep === '|') sep = '||';
                              } else if (isMiddleSeparator) {
                                if (!sep || sep === '|') sep = '||';
                              } else if (!sep) {
                                sep = '|';
                              }

                              const barPartsCount = (bar.events && bar.events.length >= 2)
                                ? bar.events.length
                                : (bar.chord ? splitBarChords(bar.chord).parts.length : 1);

                              const isMultiChordBar = Boolean(
                                barPartsCount >= 2 ||
                                (bar.chord && (bar.chord.includes(' ') || (bar.chord.includes('/') && !/^[A-Ga-g][#b♯♭]?\/[A-Ga-g][#b♯♭]?$/.test(bar.chord.trim()))))
                              );
                              const isDenseMultiChordBar = barPartsCount >= 3;

                              // Keep equal baseline column widths so vertical bar lines align across rows;
                              // minWidth: 'max-content' still expands any bar whose chord text needs more room.
                              const barFlexGrow = 1;

                              const barMeta = rInfo.bars[bIdx];
                              const barBg = barMeta?.barTheme?.bg;
                              const sepBg = barMeta?.sepTheme?.bg;

                              return (
                                <React.Fragment key={bar.id}>
                                  <div
                                    data-bar-id={bar.id}
                                    className={`${styles.barCell} ${isEditing ? styles.editableBar : ''} ${
                                      isSelected ? styles.selectedBarCell : ''
                                    } ${isMultiChordBar ? styles.multiChordBarCell : ''} ${
                                      isDenseMultiChordBar ? styles.denseMultiChordBarCell : ''
                                    } ${
                                      !isEditing && ((bar.events && bar.events.length >= 2) || (bar.chord && bar.chord !== '–' && bar.chord !== '-' && bar.chord !== '%'))
                                        ? styles.interactiveBarCell
                                        : ''
                                    }`}
                                    style={{
                                      flex: `${barFlexGrow} 1 0px`,
                                      width: 'auto',
                                      minWidth: 'max-content',
                                      boxSizing: 'border-box',
                                      ...(barBg ? {
                                        background: barBg,
                                        paddingTop: '2px',
                                        paddingBottom: '2px',
                                        borderTopLeftRadius: barMeta.isFirstBarInLineRepeat ? '8px' : undefined,
                                        borderBottomLeftRadius: barMeta.isFirstBarInLineRepeat ? '8px' : undefined,
                                      } : {}),
                                    }}
                                    onClick={() => {
                                      if (isEditing && onSelectBar) {
                                        onSelectBar({
                                          sectionId: section.id,
                                          lineId: line.id,
                                          barId: bar.id,
                                        });
                                      }
                                    }}
                                    role={isEditing ? 'button' : undefined}
                                    tabIndex={isEditing ? 0 : undefined}
                                    aria-label={
                                      isEditing
                                        ? `Bar: ${bar.chord || 'empty'}`
                                        : `Bar: ${bar.chord || 'empty'}. Press chord to view notes & diagram`
                                    }
                                  >
                                    {bar.events && bar.events.length >= 2 ? (() => {
                                      const totalBeats = getBeatsPerBar(chart.timeSignature);
                                      const sortedEvents = [...bar.events].sort((a, b) => a.beat - b.beat);
                                      const weights = sortedEvents.map((ev, eIdx) => {
                                        const nextBeat = sortedEvents[eIdx + 1]?.beat ?? (totalBeats + 1);
                                        return Math.max(1, nextBeat - ev.beat);
                                      });
                                      return (
                                        <div
                                          className={styles.barEventsRow}
                                          style={{ gridTemplateColumns: weights.map((w) => `${w}fr`).join(' ') }}
                                        >
                                          {sortedEvents.map((ev) => (
                                            <span key={ev.id} className={styles.barEventCell}>
                                              <ChordSymbol
                                                chord={ev.chord || '–'}
                                                steps={transposeSteps}
                                                interactive={!isEditing}
                                              />
                                              <span className={styles.barEventBeatTag} title={`Beat ${ev.beat}`}>
                                                b{ev.beat}
                                              </span>
                                            </span>
                                          ))}
                                        </div>
                                      );
                                    })() : (
                                      <ChordSymbol
                                        chord={bar.chord || '–'}
                                        steps={transposeSteps}
                                        interactive={!isEditing}
                                      />
                                    )}
                                  </div>

                                  {/* Between bars use "|", 4th bar midpoint and line end have "||" or explicit repeat symbol :|| / ||: */}
                                  <span
                                    className={`${styles.barSeparatorSymbol} ${
                                      sep === ':||' || sep === '||:' || sep === ':||:' || sep === '|:' ? styles.repeatBarSeparator : ''
                                    } ${isEditing ? styles.clickableSeparator : ''}`}
                                    style={sepBg ? {
                                      background: sepBg,
                                      paddingTop: '2px',
                                      paddingBottom: '2px',
                                      borderTopLeftRadius: barMeta?.isBlockStartSep ? '8px' : undefined,
                                      borderBottomLeftRadius: barMeta?.isBlockStartSep ? '8px' : undefined,
                                      borderTopRightRadius: barMeta?.isBlockEndSep ? '8px' : undefined,
                                      borderBottomRightRadius: barMeta?.isBlockEndSep ? '8px' : undefined,
                                      paddingRight: barMeta?.isBlockEndSep ? '6px' : undefined,
                                      paddingLeft: barMeta?.isBlockStartSep ? '6px' : undefined,
                                    } : undefined}
                                    onClick={() => {
                                      if (isEditing && onCycleBarSeparator) {
                                        onCycleBarSeparator(section.id, line.id, bar.id);
                                      }
                                    }}
                                    title={isEditing ? 'Click to cycle barline / repeat (| / || / :|| / ||:)' : undefined}
                                  >
                                    <MusicalRepeatSign separator={sep} />
                                  </span>
                                </React.Fragment>
                              );
                            })}
                          </div>
                        </div>

                        </div>

                        {/* Editor actions sit below the chord track. */}
                        {isEditing && (
                          <div className={styles.lineEndActions}>
                            {(() => {
                              const lastBar = line.bars.length > 0 ? line.bars[line.bars.length - 1] : null;
                              if (lastBar && lastBar.cue) {
                                return (
                                  <span
                                    className={`${styles.lineCueAnnotation} ${styles.clickableCue}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (onEditLineCue) {
                                        onEditLineCue(section.id, line.id, lastBar.cue);
                                      } else {
                                        scrollToSection(lastBar.cue);
                                      }
                                    }}
                                    title="Click to edit or remove navigation cue"
                                    role="button"
                                    tabIndex={0}
                                  >
                                    <span>{capitalizeName(lastBar.cue)}</span>
                                    <span style={{ fontSize: '0.65rem', opacity: 0.7, marginLeft: '3px' }}>✏️</span>
                                  </span>
                                );
                              }
                              if (onEditLineCue) {
                                return (
                                  <button
                                    type="button"
                                    className={styles.addLineCueBtn}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onEditLineCue(section.id, line.id);
                                    }}
                                    title="Add navigation text to section (e.g. Song...!, to Chorus)"
                                    aria-label="Add section navigation text"
                                  >
                                    + Txt
                                  </button>
                                );
                              }
                              return null;
                            })()}

                            {onConvertLineToText && (
                              <button
                                type="button"
                                className={styles.convertLineBtn}
                                onClick={() => onConvertLineToText(section.id, line.id)}
                                title="Convert this line to a text line (e.g. Singing interlude)"
                                aria-label="Convert to text line"
                              >
                                Txt Line
                              </button>
                            )}

                            {onDeleteLine && (
                              <button
                                type="button"
                                className={styles.deleteLineBtn}
                                onClick={() => onDeleteLine(section.id, line.id)}
                                title="Delete line"
                                aria-label="Delete line"
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        )}

                      {/* In non-editing / viewer mode: render cue annotation aligned to the end of the last barline */}
                      {!isEditing && (() => {
                        const lastBar = line.bars.length > 0 ? line.bars[line.bars.length - 1] : null;
                        if (lastBar && lastBar.cue) {
                          const trackPct = Math.min(100, (line.bars.length / maxBarsAcrossChart) * 100);
                          return (
                            <div
                              className={styles.lineCueRow}
                              style={{
                                width: `${trackPct}%`,
                                maxWidth: `${trackPct}%`,
                                paddingLeft: '14px',
                                boxSizing: 'border-box',
                              }}
                            >
                              <span
                                className={`${styles.lineCueAnnotation} ${styles.clickableCue}`}
                                style={trackPct < 100 ? { transform: 'translateX(calc(100% + 6px))' } : undefined}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  scrollToSection(lastBar.cue);
                                }}
                                title={`Click to jump to ${lastBar.cue}`}
                                role="button"
                                tabIndex={0}
                              >
                                {capitalizeName(lastBar.cue)}
                              </span>
                            </div>
                          );
                        }
                        return null;
                      })()}
                    </div>
                    )}
                  </div>
                );
              })}

              {/* Add Line button at the end of section in editor mode */}
              {isEditing && (onAddLine || onAddTextLine) && (
                <div className={styles.sectionAddLineRow}>
                  {onAddLine && (
                    <button
                      type="button"
                      className={styles.sheetAddLineBtn}
                      onClick={() => onAddLine(section.id)}
                      title="Add new line of bars to this section"
                      aria-label="Add new line"
                    >
                      + Add Line
                    </button>
                  )}
                  {onAddTextLine && (
                    <button
                      type="button"
                      className={styles.sheetAddTextLineBtn}
                      onClick={() => onAddTextLine(section.id)}
                      title="Add a text line instead of chords (e.g. Singing interlude, solo, vocal cue)"
                      aria-label="Add text line"
                    >
                      + Add Text
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        });
        })()}
      </div>
    </div>
  );
}
