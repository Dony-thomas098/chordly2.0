type SectionCue = {
  sectionId?: string | null;
  sectionLine?: number | null;
  chart?: { content?: { sections?: unknown[]; text?: string } } | null;
};

function normalizeHeading(text: string) {
  const trimmed = text.trim();
  const label = /^\[([^\]]+)\]$/.exec(trimmed)?.[1] ?? trimmed.replace(/:$/, '');
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

type ChartSection = { cue: string | number; label: string };

function chartSections(chart: SectionCue['chart']): ChartSection[] {
  const content = chart?.content;
  const structured = (content?.sections ?? []).flatMap((section) =>
    section && typeof section === 'object' && 'id' in section && typeof section.id === 'string'
      && 'name' in section && typeof section.name === 'string'
      ? [{ cue: section.id, label: section.name }] : []);
  const text = content?.text?.split(/\r?\n/).flatMap((line, index) => {
    const heading = /^\[([^\]]+)\]$/.exec(line.trim());
    return heading ? [{ cue: index + 1, label: heading[1] }] : [];
  }) ?? [];
  return [...structured, ...text];
}

export function liveLyricSections(chart: SectionCue['chart'], lyrics: string) {
  const sections = chartSections(chart);
  const names = new Set(sections.map(({ label }) => normalizeHeading(label)).filter(Boolean));
  const lines = lyrics.split(/\r?\n/);
  const headings = lines.flatMap((line, index) => {
    const name = normalizeHeading(line);
    return name && (names.has(name) || /^\[[^\]]+\]$/.test(line.trim()) || /:$/.test(line.trim()))
      ? [{ name, index }] : [];
  });
  return sections.flatMap(({ cue, label }) => {
    const headingIndex = headings.findIndex(({ name }) => name === normalizeHeading(label));
    if (headingIndex < 0) return [];
    const index = headings[headingIndex].index;
    const end = headings[headingIndex + 1]?.index ?? lines.length;
    return [{ cue, label, index, end }];
  });
}

export function liveLyricSection(cue: SectionCue, lyrics: string) {
  const { index, end, cue: matchedCue } = liveLyricSections(cue.chart, lyrics)
    .find((section) => section.cue === (cue.sectionId ?? cue.sectionLine)) ?? {};
  return index === undefined || end === undefined ? null : { cue: matchedCue, index, end };
}
