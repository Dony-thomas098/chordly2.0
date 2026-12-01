import { capitalizeName } from '../shared/display-name';
import type { RefObject } from 'react';
import styles from '../shared/studio.module.css';
import { transposeBars } from './transpose';

export type Section = { id: string; name: string; bars: { id: string; chord: string; cue?: string }[] };

export function visualSections(sections: unknown[]): sections is Section[] {
  return sections.length > 0 && sections.every((section) =>
    section && typeof section === 'object' && 'id' in section && typeof section.id === 'string'
    && 'name' in section && typeof section.name === 'string' && 'bars' in section && Array.isArray(section.bars)
    && section.bars.every((bar: unknown) => bar && typeof bar === 'object'
      && 'id' in bar && typeof bar.id === 'string' && 'chord' in bar && typeof bar.chord === 'string'
      && (!('cue' in bar) || typeof bar.cue === 'string')));
}

export function VisualSheet({ sections, activeLine, activeId, target, steps = 0 }: {
  sections: unknown[];
  activeLine?: number | null;
  activeId?: string | null;
  target?: RefObject<HTMLElement | null>;
  steps?: number;
}) {
  if (!visualSections(sections)) return null;
  return <div className={styles.visualSheet} aria-label="Chord chart">
    {sections.map((section, index) => {
      // The generated text has a heading, chord row, and separator per section.
      const active = activeId != null ? activeId === section.id : activeLine === index * 3 + 1;
      const groups: { cue?: string; bars: Section['bars'] }[] = [];
      for (const bar of section.bars) {
        const cue = bar.cue?.trim();
        if (cue || groups.length === 0) groups.push({ cue, bars: [] });
        groups[groups.length - 1].bars.push(bar);
      }
      return <section key={section.id} ref={active ? target : undefined}
        className={active ? styles.sectionHighlight : undefined}>
        <h4>{capitalizeName(section.name)}</h4>
          {groups.map(({ cue, bars }) => <div key={bars[0].id} className={styles.visualSubsection}>
            {cue && <span className={styles.barCue}>{cue}</span>}
            <div className={styles.visualBars}>
              {bars.map((bar) => <span key={bar.id}>{transposeBars(bar.chord, steps) || '–'}</span>)}
            </div>
          </div>)}
      </section>;
    })}
  </div>;
}
