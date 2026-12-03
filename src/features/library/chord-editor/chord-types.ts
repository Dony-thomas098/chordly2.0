export type BarSeparator = '|' | '||' | '||:' | ':||' | ':||:' | '|:';

export interface BarChordEvent {
  id: string;
  chord: string;
  beat: number; // 1-based start beat within the bar
}

export interface ChartBar {
  id: string;
  chord: string;
  events?: BarChordEvent[];
  separator?: BarSeparator;
  cue?: string; // e.g. "Song...!" annotation or instrumental subsection cue
}

export function getBeatsPerBar(timeSignature?: string | null): number {
  const ts = (timeSignature || '4/4').trim();
  const num = parseInt(ts.split('/')[0] || '4', 10);
  if (!Number.isFinite(num) || num < 2) return 4;
  return Math.min(12, num);
}

export interface ChartLine {
  id: string;
  bars: ChartBar[];
  startSeparator?: BarSeparator; // e.g. '||', '||:', '|', '|:'
  subsectionCue?: string; // Instrumental or vocal subsection cue, e.g. "Violin", "Piano", "Chorus melody"
  subsectionColor?: string; // Optional custom badge color; defaults to parent section color
  lyricText?: string; // For Lyrics + Chords mode: e.g. "[Em]Uyiril [C]Thodum [D]Thalir..."
  isTextLine?: boolean; // Indicates this line is a freeform text line instead of chord bars (e.g. singing interlude)
  text?: string; // Content of the text line, e.g. "Singing interlude"
}

export interface LyricChordSegment {
  chord?: string;
  text: string;
}

/**
 * Parses a bracketed line (e.g. "[Em]Uyiril [C]Thodum") into segments for rendered display.
 */
export function parseBracketedLine(lineText: string): LyricChordSegment[] {
  if (!lineText) return [{ text: '' }];
  const segments: LyricChordSegment[] = [];
  const regex = /\[([^\]]+)\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(lineText)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: lineText.slice(lastIndex, match.index) });
    }
    const chord = match[1];
    lastIndex = regex.lastIndex;

    const nextBracket = lineText.indexOf('[', lastIndex);
    const textAfter = nextBracket === -1 ? lineText.slice(lastIndex) : lineText.slice(lastIndex, nextBracket);
    segments.push({ chord, text: textAfter });
    lastIndex += textAfter.length;
    regex.lastIndex = lastIndex;
  }

  if (lastIndex < lineText.length) {
    segments.push({ text: lineText.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ text: lineText }];
}

export interface BarGroup {
  id: string;
  bars: ChartBar[];
  isTwoBarRemainder: boolean;
}

/**
 * Chunks a list of bars into groups:
 * - 4-bar groups (starts with "||" and ends with "||")
 * - 2-bar remainder group (starts with "||" and ends with "||")
 */
export function chunkBarsIntoGroups(bars: ChartBar[]): BarGroup[] {
  const groups: BarGroup[] = [];
  let i = 0;
  while (i < bars.length) {
    const remaining = bars.length - i;
    const chunkSize = remaining === 2 ? 2 : Math.min(4, remaining);
    const chunk = bars.slice(i, i + chunkSize);
    groups.push({
      id: chunk[0]?.id || `group_${i}`,
      bars: chunk,
      isTwoBarRemainder: chunkSize === 2,
    });
    i += chunkSize;
  }
  return groups;
}

export interface ChartSection {
  id: string;
  name: string;
  color?: string;
  lines: ChartLine[];
  collapsed?: boolean;
}

export interface ChordChartData {
  id?: string;
  title: string;
  key: string;
  timeSignature: string; // e.g. "4/4", "3/4", "6/8"
  bpm: string; // e.g. "120" or "72 BPM"
  sections: ChartSection[];
  folderId?: string | null;
  revision?: number;
  chartType?: 'chords' | 'lyrics' | 'lyrics_chords';
  rawText?: string;
  lyrics?: string;
}

// Visual reference palette from 03-chord-editor.md:
// #E8C4F5, #E6BDF0, #BCEBB0, #F9C9D5, #FBD99F, #E5BDF4, #DDB6F4, #F8C9D3, #FCDD90
export const SECTION_PALETTE = [
  '#E8C4F5', // Soft lavender
  '#BCEBB0', // Mint green
  '#FBD99F', // Warm amber / peach
  '#BAE6FD', // Sky blue
  '#F9C9D5', // Rose pink
  '#FCDD90', // Golden yellow
  '#99F6E4', // Aqua teal
  '#C7D2FE', // Periwinkle indigo
  '#FED7AA', // Apricot coral
];

export function pickNextSectionColor(existingSections: Array<{ color?: string }>): string {
  const used = new Set(
    existingSections.map((s) => (s.color || '').trim().toUpperCase()).filter(Boolean)
  );
  const unused = SECTION_PALETTE.find((c) => !used.has(c.toUpperCase()));
  if (unused) return unused;
  const lastColor = existingSections[existingSections.length - 1]?.color?.trim().toUpperCase();
  const nextDiff = SECTION_PALETTE.find((c) => c.toUpperCase() !== lastColor);
  return nextDiff || SECTION_PALETTE[existingSections.length % SECTION_PALETTE.length];
}

export const TIME_SIGNATURES = ['4/4', '3/4', '6/8', '2/4', '12/8'];

export const CHROMATIC_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const CHROMATIC_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export function generateId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'id_' + Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
}

export function createEmptyBar(chord = '', separator: BarSeparator = '|', cue?: string): ChartBar {
  return {
    id: generateId(),
    chord,
    separator,
    cue,
  };
}

/**
 * Creates a line with 8, 4, 2 or custom number of bars.
 * Automatically inserts double bar separators at 4-bar group boundaries as a default.
 */
export function createLine(barCount: 8 | 4 | 2 | number = 8, startSeparator: BarSeparator = '||'): ChartLine {
  const bars: ChartBar[] = [];
  for (let i = 0; i < barCount; i++) {
    // Default musical grouping: double bar line at the end of groups of 4 or line end
    const isGroupEnd = (i + 1) % 4 === 0 || i === barCount - 1;
    bars.push(createEmptyBar('', isGroupEnd ? '||' : '|'));
  }
  return {
    id: generateId(),
    bars,
    startSeparator,
  };
}

/**
 * Creates a line for Lyrics + Chords mode (normal line without barlines, containing bracketed chords [G]).
 */
export function createLyricLine(lyricText = ''): ChartLine {
  return {
    id: generateId(),
    bars: [],
    lyricText,
  };
}

/**
 * Creates a dedicated text line instead of chord bars (e.g. "Singing interlude", vocal cue, solo).
 */
export function createTextLine(text = 'Singing interlude'): ChartLine {
  return {
    id: generateId(),
    bars: [],
    isTextLine: true,
    text,
  };
}

const CHORD_TOKEN_REGEX = /^[A-Ga-g][#b♯♭]?(?:m|maj|min|dim|aug|sus[24]?|[0-9]+|M7|add[0-9]+)*(?:\/[A-Ga-g][#b♯♭]?)?$/;

export function isChordToken(token: string): boolean {
  const clean = token.replace(/[\(\)\[\],.]/g, '').trim();
  if (!clean) return false;
  return CHORD_TOKEN_REGEX.test(clean) || ['x2', 'x3', 'x4', 'N.C.', '%', '–', '-'].includes(clean);
}

export function isChordLine(line: string): boolean {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  // If common lyric words are present, it is not a pure chord line
  const lyricWords = ['the', 'you', 'and', 'me', 'i', 'in', 'to', 'is', 'we', 'our', 'my', 'your', 'with', 'on', 'all', 'for', 'of', 'a'];
  if (tokens.some((t) => lyricWords.includes(t.toLowerCase()))) {
    return false;
  }
  const chordCount = tokens.filter(isChordToken).length;
  return chordCount / tokens.length >= 0.6;
}

/**
 * Intelligent parser for tabs copied from websites like Ultimate Guitar.
 * Weaves 2-line chord/lyric tabs into bracketed ChordPro lines: [Em]Uyiril [C]Thodum...
 */
export function parseWebTabToSections(rawText: string): ChartSection[] {
  const rawLines = rawText.split(/\r?\n/);
  const sections: ChartSection[] = [];
  let currentSectionName = 'Verse 1';
  let currentLines: ChartLine[] = [];

  function flushSection() {
    if (currentLines.length > 0) {
      sections.push({
        id: generateId(),
        name: currentSectionName,
        color: SECTION_PALETTE[sections.length % SECTION_PALETTE.length],
        lines: currentLines,
      });
      currentLines = [];
    }
  }

  let i = 0;
  while (i < rawLines.length) {
    const rawLine = rawLines[i];
    const trimmed = rawLine.trim();

    // Skip empty lines between sections
    if (!trimmed) {
      i++;
      continue;
    }

    // Section header: [Intro], [Verse 1], Chorus:, Verse 1:, == Verse 1 ==
    const sectionMatch = trimmed.match(/^\[([^\]]+)\]$|^([A-Za-z0-9\s]+):$/);
    if (sectionMatch) {
      flushSection();
      currentSectionName = (sectionMatch[1] || sectionMatch[2]).trim();
      i++;
      continue;
    }

    // If line already contains bracketed chords [G], keep as is
    if (/\[[A-Ga-g][#b♯♭]?[^\]]*\]/.test(rawLine)) {
      currentLines.push(createLyricLine(rawLine));
      i++;
      continue;
    }

    // Check if current line is a chord line
    if (isChordLine(rawLine)) {
      // Find all chord positions
      const chordMatches: { chord: string; index: number }[] = [];
      const regex = /\S+/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(rawLine)) !== null) {
        if (isChordToken(match[0])) {
          chordMatches.push({ chord: match[0], index: match.index });
        }
      }

      // Check if next line is a lyric line
      const nextLine = rawLines[i + 1];
      const nextTrimmed = nextLine ? nextLine.trim() : '';
      const isNextSection = nextTrimmed.startsWith('[') && nextTrimmed.endsWith(']');
      const isNextLyric = nextTrimmed && !isNextSection && !isChordLine(nextLine);

      if (isNextLyric && nextLine) {
        // Weave chord line and lyric line together
        let woven = nextLine;
        // Sort descending so insertions don't alter earlier indices
        chordMatches.sort((a, b) => b.index - a.index);
        for (const cm of chordMatches) {
          let targetIndex = cm.index;
          if (targetIndex < woven.length) {
            // If the chord lands inside or over a word, snap to the word start
            let wordStart = targetIndex;
            while (wordStart > 0 && /\S/.test(woven[wordStart - 1])) {
              wordStart--;
            }
            targetIndex = wordStart;
            woven = woven.slice(0, targetIndex) + `[${cm.chord}]` + woven.slice(targetIndex);
          } else {
            woven = woven + ' '.repeat(Math.max(1, targetIndex - woven.length)) + `[${cm.chord}]`;
          }
        }
        currentLines.push(createLyricLine(woven));
        i += 2; // Consumed both chord line and lyric line
        continue;
      } else {
        // Just chord line without lyrics (e.g. Intro progression Em  C  D  Bm)
        const chordOnlyText = chordMatches.map((c) => `[${c.chord}]`).join('  ');
        currentLines.push(createLyricLine(chordOnlyText));
        i++;
        continue;
      }
    }

    // Normal lyric line without chords
    currentLines.push(createLyricLine(rawLine));
    i++;
  }

  flushSection();
  if (sections.length > 0) return sections;
  // If no content parsed, return a clean blank lyric line without forcing section badges
  return [
    {
      id: generateId(),
      name: '',
      color: '#E8C4F5',
      lines: [createLyricLine('')],
    },
  ];
}

/**
 * Creates a new section starting with one line of 8 empty bars, as per Module 03 specifications.
 */
export function createSection(name = 'Intro', barCount = 8, colorIndex = 0): ChartSection {
  return {
    id: generateId(),
    name,
    color: SECTION_PALETTE[colorIndex % SECTION_PALETTE.length],
    lines: [createLine(barCount)],
  };
}

export function createBlankLyricsSection(name = 'Intro', colorIndex = 0): ChartSection {
  return {
    id: generateId(),
    name,
    color: SECTION_PALETTE[colorIndex % SECTION_PALETTE.length],
    lines: [createLyricLine('')],
  };
}

/**
 * Serializes a structured chart into human-readable text with [Section] headers
 * and bar separator notation (e.g. || Dm | Dm || C | C ||).
 */
export function chartToPlainText(chart: ChordChartData): string {
  const lines: string[] = [];
  for (const section of chart.sections) {
    if (section.name.trim()) {
      lines.push(`[${section.name.trim()}]`);
    }
    for (const line of section.lines) {
      if (line.isTextLine || (line.bars.length === 0 && (line.text || line.lyricText))) {
        lines.push(line.text || line.lyricText || 'Singing interlude');
        continue;
      }
      if (line.bars.length === 0) continue;
      const barStrings: string[] = [];
      for (let i = 0; i < line.bars.length; i++) {
        const bar = line.bars[i];
        const chordStr = bar.chord.trim() || '–';
        const isLast = i === line.bars.length - 1;
        let sep = bar.separator;
        if (isLast && (!sep || sep === '|')) {
          sep = '||';
        } else if (!sep) {
          sep = (i + 1) % 4 === 0 ? '||' : '|';
        }
        barStrings.push(chordStr + ' ' + sep);
      }
      const startSep = line.startSeparator || '||';
      let lineText = `${startSep} ` + barStrings.join(' ');
      const lastBar = line.bars[line.bars.length - 1];
      if (lastBar?.cue) {
        lineText += ` ${lastBar.cue}`;
      }
      lines.push(lineText);
    }
    lines.push(''); // blank row between sections
  }
  return lines.join('\n').trim();
}

/**
 * Converts legacy or raw text into a structured chart with lines and bars.
 */
export function textToStructuredChart(
  title: string,
  text: string,
  key = 'C',
  timeSignature = '4/4',
  bpm = '120'
): ChordChartData {
  const rawLines = text.split(/\r?\n/);
  const sections: ChartSection[] = [];
  let currentSection: ChartSection | null = null;
  let colorIdx = 0;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Check for [Section Name] header
    const sectionMatch = trimmed.match(/^\[(.*?)\]$/);
    if (sectionMatch) {
      if (currentSection && currentSection.lines.length > 0) {
        sections.push(currentSection);
      }
      currentSection = {
        id: generateId(),
        name: sectionMatch[1].trim() || 'Section',
        color: SECTION_PALETTE[colorIdx++ % SECTION_PALETTE.length],
        lines: [],
      };
      continue;
    }

    if (!currentSection) {
      currentSection = {
        id: generateId(),
        name: 'Intro',
        color: SECTION_PALETTE[colorIdx++ % SECTION_PALETTE.length],
        lines: [],
      };
    }

    // Freeform text line without chord bar separators (e.g. "Singing interlude", vocal cue, instrumental line)
    if (!trimmed.includes('|')) {
      currentSection.lines.push(createTextLine(trimmed));
      continue;
    }

    // Parse bars from line: split by separators |, ||, ||:, :||
    // Tokens might look like: "|| Dm | Dm | Dm | Dm || C | C | Dm | Dm || Song...!"
    let lineWorking = trimmed;
    let cue: string | undefined;

    // Check for inline annotation at the end, e.g. "Song...!" or "(repeat 2x)"
    const cueMatch = lineWorking.match(/([A-Za-z0-9_\-!?. ]+?)$/);
    // If the line ends with non-separator text
    if (cueMatch && !cueMatch[1].includes('|') && lineWorking.includes('|')) {
      const parts = lineWorking.split(/(?:\|\|:|:\|\||\|\||\|)/);
      const lastToken = parts[parts.length - 1].trim();
      // If lastToken does not match a chord pattern (e.g. "Song...!")
      if (lastToken && !/^[A-G][b#]?(?:m|maj|dim|aug|sus|[0-9])?(?:\/[A-G][b#]?)?$/.test(lastToken)) {
        cue = lastToken;
        lineWorking = lineWorking.slice(0, lineWorking.lastIndexOf(lastToken)).trim();
      }
    }

    // Split into tokens preserving separators
    const tokens = lineWorking.split(/\s*(\|\|:|:\|\||:\|\|:|\|\||\|:|\|)\s*/).filter(Boolean);
    const bars: ChartBar[] = [];
    let startSeparator: BarSeparator = '||';

    let currentChord = '';
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i].trim();
      if (tok === '|' || tok === '||' || tok === '||:' || tok === ':||' || tok === ':||:' || tok === '|:') {
        if (bars.length === 0 && !currentChord) {
          // Separator at the very beginning of the line
          startSeparator = tok as BarSeparator;
        } else if (currentChord) {
          bars.push(createEmptyBar(currentChord === '–' || currentChord === '-' ? '' : currentChord, tok as BarSeparator));
          currentChord = '';
        } else if (bars.length > 0) {
          // Update separator of previous bar
          bars[bars.length - 1].separator = tok as BarSeparator;
        }
      } else {
        currentChord = tok;
      }
    }
    if (currentChord) {
      bars.push(createEmptyBar(currentChord === '–' || currentChord === '-' ? '' : currentChord, '||'));
    }

    if (bars.length > 0) {
      if (cue) {
        bars[bars.length - 1].cue = cue;
      }
      currentSection.lines.push({
        id: generateId(),
        bars,
        startSeparator,
      });
    }
  }

  if (currentSection && currentSection.lines.length > 0) {
    sections.push(currentSection);
  }

  // If nothing parsed, start with one 8-bar section as required
  if (sections.length === 0) {
    sections.push(createSection('Intro', 8, 0));
  }

  return {
    title,
    key,
    timeSignature,
    bpm,
    sections,
  };
}

/**
 * Normalizes backend sections format (which may be from legacy visualSections)
 * into the rich ChartSection format with lines and separators.
 */
export function normalizeChartData(
  title: string,
  rawContent: any,
  key = 'C',
  bpm = '120',
  timeSignature = '4/4'
): ChordChartData {
  if (!rawContent) {
    return {
      title,
      key,
      timeSignature,
      bpm,
      sections: [createSection('Intro', 8, 0)],
    };
  }

  // If already contains structured sections with lines
  if (
    Array.isArray(rawContent.sections) &&
    rawContent.sections.length > 0 &&
    rawContent.sections[0].lines &&
    Array.isArray(rawContent.sections[0].lines)
  ) {
    const sanitizedSections = rawContent.sections.map((sec: any) => ({
      ...sec,
      lines: (sec.lines || []).map((line: any) => {
        let startSep = line.startSeparator || '||';
        let bars = line.bars || [];
        // Auto-heal: If first bar was set to '||:' while line was '||', the user wanted line start repeat
        if (bars.length > 0 && bars[0]?.separator === '||:' && startSep === '||') {
          startSep = '||:';
          bars = bars.map((b: any, idx: number) => (idx === 0 ? { ...b, separator: '|' } : b));
        }
        // Auto-heal: Ensure the ending bar of the line has a double bar separator '||' (or repeat ':||' / ':||:')
        if (bars.length > 0) {
          const lastIdx = bars.length - 1;
          const lastBar = bars[lastIdx];
          if (!lastBar.separator || lastBar.separator === '|') {
            bars = bars.map((b: any, idx: number) => (idx === lastIdx ? { ...b, separator: '||' } : b));
          }
        }
        return {
          ...line,
          startSeparator: startSep,
          bars,
        };
      }),
    }));

    return {
      title,
      key: rawContent.key || key,
      timeSignature: rawContent.timeSignature || timeSignature,
      bpm: rawContent.bpm || bpm,
      sections: sanitizedSections,
      rawText: rawContent.rawText || rawContent.text,
    };
  }

  // If legacy visualSections format: [{ id, name, bars: [{ id, chord, cue }] }]
  if (
    Array.isArray(rawContent.sections) &&
    rawContent.sections.length > 0 &&
    Array.isArray(rawContent.sections[0].bars)
  ) {
    const convertedSections: ChartSection[] = rawContent.sections.map((sec: any, sIdx: number) => {
      const bars: ChartBar[] = (sec.bars || []).map((b: any, bIdx: number) => ({
        id: b.id || generateId(),
        chord: b.chord || '',
        separator: (bIdx + 1) % 4 === 0 || bIdx === (sec.bars.length - 1) ? '||' : '|',
        cue: b.cue,
      }));

      // Group into lines of up to 8 bars
      const lines: ChartLine[] = [];
      for (let i = 0; i < bars.length; i += 8) {
        lines.push({
          id: generateId(),
          bars: bars.slice(i, i + 8),
        });
      }
      if (lines.length === 0) {
        lines.push(createLine(8));
      }

      return {
        id: sec.id || generateId(),
        name: sec.name || 'Section',
        color: SECTION_PALETTE[sIdx % SECTION_PALETTE.length],
        lines,
      };
    });

    return {
      title,
      key: rawContent.key || key,
      timeSignature: rawContent.timeSignature || timeSignature,
      bpm: rawContent.bpm || bpm,
      sections: convertedSections,
      chartType: rawContent.chartType || 'chords',
    };
  }

  // If text or lyrics exists (e.g. from pasted lyrics_chords or plain tab)
  const textContent =
    typeof rawContent.lyrics === 'string' && rawContent.lyrics.trim()
      ? rawContent.lyrics
      : typeof rawContent.rawText === 'string' && rawContent.rawText.trim()
      ? rawContent.rawText
      : typeof rawContent.text === 'string' && rawContent.text.trim()
      ? rawContent.text
      : '';

  if (textContent) {
    if (rawContent.chartType === 'lyrics_chords') {
      const parsedSections = parseWebTabToSections(textContent);
      return {
        title,
        key: rawContent.key || key,
        timeSignature: rawContent.timeSignature || timeSignature,
        bpm: rawContent.bpm || bpm,
        chartType: 'lyrics_chords',
        rawText: textContent,
        sections: parsedSections.length ? parsedSections : [createBlankLyricsSection('Intro', 0)],
      };
    }
    const parsed = textToStructuredChart(title, textContent, key, timeSignature, bpm);
    parsed.chartType = rawContent.chartType || 'chords';
    return parsed;
  }

  return {
    title,
    key,
    timeSignature,
    bpm,
    sections: [createSection('Intro', 8, 0)],
    chartType: rawContent.chartType || 'chords',
  };
}
