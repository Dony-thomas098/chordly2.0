'use client';

import React from 'react';

export type LyricsContrastMode = 'parchment' | 'high-contrast' | 'stage-dark';

export interface ParsedLyricSection {
  tag: string | null;
  lines: string[];
}

const SECTION_TAG_REGEX = /^\[([^\]]+)\]\s*$/;

/**
 * Splits raw vocal lyrics into sections delimited by `[Section Tag]` lines.
 */
export function parseLyricsSections(rawLyrics: string): ParsedLyricSection[] {
  const lines = (rawLyrics || '').split(/\r?\n/);
  const sections: ParsedLyricSection[] = [];
  let current: ParsedLyricSection = { tag: null, lines: [] };

  for (const line of lines) {
    const match = line.trim().match(SECTION_TAG_REGEX);
    if (match) {
      if (current.tag !== null || current.lines.length > 0) {
        sections.push(current);
      }
      current = { tag: match[1].trim(), lines: [] };
    } else {
      current.lines.push(line);
    }
  }

  if (current.tag !== null || current.lines.length > 0) {
    sections.push(current);
  }

  return sections;
}

export function getSectionTagStyle(rawTag: string, mode: LyricsContrastMode): {
  bg: string;
  color: string;
  border: string;
} {
  const norm = rawTag.trim().toLowerCase().replace(/\s+/g, '');
  if (mode === 'stage-dark') {
    if (norm.startsWith('song')) return { bg: 'rgba(192, 132, 252, 0.2)', color: '#d8b4fe', border: 'rgba(192, 132, 252, 0.5)' };
    if (norm.startsWith('chorus')) return { bg: 'rgba(167, 139, 250, 0.2)', color: '#c4b5fd', border: 'rgba(167, 139, 250, 0.5)' };
    if (norm.startsWith('bg')) return { bg: 'rgba(74, 222, 128, 0.2)', color: '#86efac', border: 'rgba(74, 222, 128, 0.5)' };
    if (norm.startsWith('ap')) return { bg: 'rgba(244, 114, 182, 0.2)', color: '#f472b6', border: 'rgba(244, 114, 182, 0.5)' };
    if (norm.startsWith('charan')) return { bg: 'rgba(251, 146, 60, 0.2)', color: '#fdba74', border: 'rgba(251, 146, 60, 0.5)' };
    return { bg: 'rgba(251, 191, 36, 0.16)', color: '#fbbf24', border: 'rgba(251, 191, 36, 0.45)' };
  }
  if (mode === 'high-contrast') {
    return { bg: '#18181b', color: '#fbbf24', border: '#18181b' };
  }
  // Parchment palette matching Chordly's song & chord parchment tags
  if (norm.startsWith('song')) return { bg: 'rgba(168, 85, 247, 0.14)', color: '#7e22ce', border: 'rgba(168, 85, 247, 0.32)' };
  if (norm.startsWith('chorus')) return { bg: 'rgba(139, 92, 246, 0.14)', color: '#6d28d9', border: 'rgba(139, 92, 246, 0.32)' };
  if (norm.startsWith('bg')) return { bg: 'rgba(34, 197, 94, 0.14)', color: '#15803d', border: 'rgba(34, 197, 94, 0.32)' };
  if (norm.startsWith('ap')) return { bg: 'rgba(236, 72, 153, 0.14)', color: '#be185d', border: 'rgba(236, 72, 153, 0.32)' };
  if (norm.startsWith('charan')) return { bg: 'rgba(249, 115, 22, 0.14)', color: '#c2410c', border: 'rgba(249, 115, 22, 0.32)' };
  if (norm.startsWith('intro') || norm.startsWith('outro') || norm.startsWith('link') || norm.startsWith('bridge')) {
    return { bg: 'rgba(59, 130, 246, 0.14)', color: '#1d4ed8', border: 'rgba(59, 130, 246, 0.32)' };
  }
  return { bg: 'rgba(180, 130, 30, 0.14)', color: '#92400e', border: 'rgba(180, 130, 30, 0.35)' };
}

export function getContrastTheme(mode: LyricsContrastMode): {
  background: string;
  color: string;
  badgeBg: string;
  badgeColor: string;
  badgeBorder: string;
} {
  if (mode === 'high-contrast') {
    return {
      background: '#ffffff',
      color: '#09090b',
      badgeBg: '#18181b',
      badgeColor: '#fbbf24',
      badgeBorder: '#18181b',
    };
  }
  if (mode === 'stage-dark') {
    return {
      background: '#09080f',
      color: '#f8fafc',
      badgeBg: 'rgba(251, 191, 36, 0.16)',
      badgeColor: '#fbbf24',
      badgeBorder: 'rgba(251, 191, 36, 0.45)',
    };
  }
  return {
    background: 'transparent',
    color: 'inherit',
    badgeBg: 'rgba(180, 130, 30, 0.14)',
    badgeColor: '#92400e',
    badgeBorder: 'rgba(180, 130, 30, 0.35)',
  };
}

export function VocalLeadSheet({
  lyrics,
  zoom = 100,
  contrast = 'parchment',
  className,
}: {
  lyrics: string;
  zoom?: number;
  contrast?: LyricsContrastMode;
  className?: string;
}) {
  const sections = parseLyricsSections(lyrics);
  const theme = getContrastTheme(contrast);

  return (
    <div
      className={className}
      data-contrast={contrast}
      style={{
        ['--lyrics-zoom' as any]: zoom / 100,
        background: theme.background,
        color: theme.color,
        fontSize: `calc(clamp(1rem, 2vw, 1.15rem) * ${zoom / 100})`,
        padding: contrast === 'parchment' ? undefined : '1.25rem 1.5rem',
        borderRadius: contrast === 'parchment' ? undefined : '12px',
        transition: 'background-color 150ms ease, color 150ms ease',
      }}
    >
      {sections.map((section, idx) => {
        const hasVocalLines = section.lines.some((l) => l.trim().length > 0);
        const tagStyle = section.tag ? getSectionTagStyle(section.tag, contrast) : null;

        // Render compact pill for instrumental sections without lyrics (e.g. Bg, Bg1, Bg2, Intro)
        if (!hasVocalLines && section.tag) {
          return (
            <div
              key={`${section.tag}-${idx}`}
              data-section-badge={section.tag}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                padding: '0.22rem 0.8rem',
                borderRadius: '999px',
                margin: '0.25rem 0 0.85rem',
                background: tagStyle?.bg || theme.badgeBg,
                color: tagStyle?.color || theme.badgeColor,
                border: `1px dashed ${tagStyle?.border || theme.badgeBorder}`,
                fontSize: '0.76em',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
              }}
            >
              <span style={{ fontSize: '0.85em' }}>🎸</span>
              <span>{section.tag} · Instrumental</span>
            </div>
          );
        }

        return (
          <section key={`${section.tag || 'body'}-${idx}`} style={{ marginBottom: '1.25rem' }}>
            {section.tag && (
              <span
                data-section-badge={section.tag}
                style={{
                  display: 'inline-block',
                  fontSize: '0.78em',
                  fontWeight: 700,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                  padding: '0.18rem 0.65rem',
                  borderRadius: '999px',
                  marginBottom: '0.45rem',
                  background: tagStyle?.bg || theme.badgeBg,
                  color: tagStyle?.color || theme.badgeColor,
                  border: `1px solid ${tagStyle?.border || theme.badgeBorder}`,
                }}
              >
                {section.tag} :
              </span>
            )}
            <pre
              style={{
                margin: 0,
                fontFamily: 'inherit',
                fontSize: 'inherit',
                lineHeight: 1.65,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                color: 'inherit',
              }}
            >
              {section.lines.join('\n')}
            </pre>
          </section>
        );
      })}
    </div>
  );
}
