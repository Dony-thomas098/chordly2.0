import { useState } from 'react';
import styles from '../shared/studio.module.css';

import { visualSections, type Section } from './visual-sheet';

export const chartKeys = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B']
  .flatMap((root) => [root, root + 'm']);

export function ChartFields({ text, sections, busy, musicalKey }: {
  text: string; sections: unknown[]; busy: boolean; musicalKey?: string | null;
}) {
  const [visual, setVisual] = useState<Section[]>(() => visualSections(sections) ? sections : []);
  const [enabled, setEnabled] = useState(visual.length > 0 && visual.length === sections.length);
  const [plain, setPlain] = useState(text);

  function updateCue(sectionId: string, barId: string, cue?: string) {
    setVisual((current) => current.map((section) => section.id === sectionId
      ? { ...section, bars: section.bars.map((bar) => bar.id === barId ? { ...bar, cue } : bar) }
      : section));
  }

  function addSection(position: number) {
    setVisual((current) => [
      ...current.slice(0, position), { id: crypto.randomUUID(), name: '', bars: [] }, ...current.slice(position),
    ]);
  }

  const keyField = <label>Key<input type="text" name="musicalKey" defaultValue={musicalKey ?? ''} placeholder="e.g. C, Am, G..." /></label>;

  if (!enabled) return <>
    {keyField}
    <label>Chord chart<textarea name="text" rows={12} readOnly={busy} value={plain}
      onChange={(event) => setPlain(event.target.value)} /></label>
    {sections.length === 0 && <button type="button" className={styles.secondary} disabled={busy || !!plain.trim()}
      onClick={() => { addSection(0); setEnabled(true); }}>Use visual editor</button>}
    {!!plain.trim() && sections.length === 0 && <small>Existing text charts can be edited here. Start a blank chart to use the visual editor.</small>}
  </>;

  const rendered = visual.map((section) => '[' + section.name.trim() + ']\n'
    + section.bars.map((bar) => bar.chord.trim()).join(' | ')).join('\n\n');

  return <>
    {keyField}
    <input type="hidden" name="text" value={rendered} />
    <input type="hidden" name="visualSections" value={JSON.stringify(visual)} />
    {visual.map((section, index) => <fieldset key={section.id} disabled={busy} className={styles.editorSection}>
      <legend>Section {index + 1}</legend>
      <label>Section name<input required maxLength={80} pattern="[^\[\]]+" value={section.name}
        onChange={(event) => setVisual((current) => current.map((item) => item.id === section.id
          ? { ...item, name: event.target.value } : item))} /></label>
      <div className={styles.actions}>{section.bars.map((bar, barIndex) => <div key={bar.id} className={styles.editorBar}>
        <label>Bar {barIndex + 1}
        <input size={6} maxLength={30} aria-label={'Bar ' + (barIndex + 1)} value={bar.chord}
          onChange={(event) => setVisual((current) => current.map((item) => item.id === section.id
            ? { ...item, bars: item.bars.map((entry) => entry.id === bar.id ? { ...entry, chord: event.target.value } : entry) } : item))} />
        </label>
        {bar.cue === undefined ? <button type="button" className={styles.secondary}
          onClick={() => updateCue(section.id, bar.id, '')}>Add subsection</button> : <>
          <label>Subsection starting at bar {barIndex + 1}<input maxLength={80} value={bar.cue} placeholder="Violin, Piano, Chorus melody"
            onChange={(event) => updateCue(section.id, bar.id, event.target.value)} /></label>
          <button type="button" className={styles.secondary} onClick={() => updateCue(section.id, bar.id)}>Remove subsection</button>
        </>}
        <button type="button" className={styles.secondary} onClick={() => setVisual((current) => current.map((item) =>
          item.id === section.id ? { ...item, bars: item.bars.filter((entry) => entry.id !== bar.id) } : item))}>Remove bar</button>
      </div>)}</div>
      <div className={styles.actions}>
        <button type="button" onClick={() => setVisual((current) => current.map((item) => item.id === section.id
          ? { ...item, bars: [...item.bars, { id: crypto.randomUUID(), chord: '' }] } : item))}>Add bar</button>
        <button type="button" className={styles.secondary} onClick={() => addSection(index + 1)}>Insert section below</button>
        {([-1, 1] as const).map((offset) => <button type="button" className={styles.secondary} key={offset}
          disabled={!visual[index + offset]} onClick={() => setVisual((current) => {
            const next = [...current];
            next.splice(index, 1);
            next.splice(index + offset, 0, section);
            return next;
          })}>{offset < 0 ? 'Move up' : 'Move down'}</button>)}
        <button type="button" className={styles.secondary} onClick={() => setVisual((current) => current.filter((item) => item.id !== section.id))}>Remove section</button>
      </div>
    </fieldset>)}
    <button type="button" className={styles.secondary} disabled={busy} onClick={() => addSection(visual.length)}>Add Section</button>
  </>;
}
