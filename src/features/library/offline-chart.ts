import type { Section } from './visual-sheet';

type Song = { title: string; text: string; sections?: Section[] };

export function downloadOfflineCharts(name: string, songs: Song[]) {
  const data = JSON.stringify({ name, songs }).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Chordly offline charts</title>
<style>
  body {
    background: #14151a;
    color: #f3efea;
    font: 1rem system-ui, -apple-system, sans-serif;
    margin: 0;
    padding: clamp(1rem, 4vw, 3rem);
    display: flex;
    flex-direction: column;
    align-items: center;
    min-height: 100vh;
    box-sizing: border-box;
  }
  .page-wrap {
    width: 100%;
    max-width: 900px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  header {
    margin-bottom: 1.5rem;
    width: 100%;
    text-align: center;
  }
  #position {
    margin: 0 0 0.5rem;
    color: #a89f91;
    font-size: 0.95rem;
    text-align: center;
  }
  #song {
    margin: 0;
    font-size: clamp(1.75rem, 5vw, 2.5rem);
    font-weight: 750;
    color: #fef3c7;
    text-align: center;
  }
  nav {
    display: flex;
    justify-content: center;
    gap: 0.75rem;
    margin-bottom: 1.5rem;
  }
  button {
    background: #e5bd90;
    color: #21160f;
    border: 0;
    border-radius: .4rem;
    font: inherit;
    font-weight: 600;
    padding: .65rem 1.25rem;
    cursor: pointer;
  }
  button:disabled { opacity: .4; cursor: not-allowed; }
  #chart {
    width: 100%;
    margin-top: 1rem;
    overflow-x: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  pre {
    background: #202127;
    padding: 1.5rem 2rem;
    border-radius: 8px;
    overflow: auto;
    font: 1.1rem/1.6 monospace;
    display: inline-block;
    text-align: left;
    margin: 0 auto;
    max-width: 100%;
    box-sizing: border-box;
    border: 1px solid rgba(255, 255, 255, 0.08);
  }
  .row {
    display: grid;
    grid-template-columns: 5.5rem repeat(8, minmax(2.75rem, 1fr));
    gap: 0;
    margin: 0 auto 6pt;
    min-width: 27rem;
    text-align: left;
  }
  .label { text-align: end; padding-inline-end: .5rem; font-weight: 650; overflow-wrap: anywhere; color: #f59e0b; }
  .bar { text-align: center; padding: .2rem; border-inline-start: 1px solid rgba(255,255,255,0.2); overflow-wrap: anywhere; }
  .bar:first-of-type, .bar:nth-child(6) { border-inline-start: 4px double #d4af37; }
  .bar:last-child { border-inline-end: 4px double #d4af37; }
</style>
<div class="page-wrap">
  <header>
    <p id="position" role="status"></p>
    <h1 id="song"></h1>
  </header>
  <nav id="nav-bar" aria-label="Song navigation">
    <button id="prev">Previous song</button>
    <button id="next">Next song</button>
  </nav>
  <div id="chart" tabindex="0" aria-label="Chord chart"></div>
</div>
<script type="application/json" id="data">${data}</script>
<script>
  const { name, songs } = JSON.parse(document.getElementById('data').textContent);
  let index = 0;
  const prev = document.getElementById('prev');
  const next = document.getElementById('next');
  const navBar = document.getElementById('nav-bar');
  if (songs.length <= 1 && navBar) {
    navBar.remove();
  }
  function render() {
    const song = songs[index];
    const posElem = document.getElementById('position');
    if (songs.length > 1) {
      posElem.textContent = name + ' · Song ' + (index + 1) + ' of ' + songs.length;
    } else {
      posElem.textContent = name;
    }
    document.getElementById('song').textContent = song.title;
    const chart = document.getElementById('chart');
    chart.replaceChildren();
    if (song.sections) {
      function row(label) {
        const line = document.createElement('div');
        line.className = 'row';
        const heading = document.createElement('strong');
        heading.className = 'label';
        heading.textContent = label;
        line.append(heading);
        chart.append(line);
        return line;
      }
      for (const section of song.sections) {
        let line = row(section.name);
        for (const bar of section.bars) {
          const cue = bar.cue?.trim();
          if (cue || line.childElementCount === 9) line = row(cue || '');
          const cell = document.createElement('span');
          cell.className = 'bar';
          cell.textContent = bar.chord || '–';
          line.append(cell);
        }
      }
    } else {
      const text = document.createElement('pre');
      text.textContent = song.text || 'This chart is empty.';
      chart.append(text);
    }
    chart.scrollLeft = 0;
    if (prev && next) {
      prev.disabled = index === 0;
      next.disabled = index === songs.length - 1;
    }
    window.scrollTo(0, 0);
  }
  if (prev && next) {
    prev.onclick = () => { if (index > 0) { index--; render(); } };
    next.onclick = () => { if (index + 1 < songs.length) { index++; render(); } };
  }
  render();
</script></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = (name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 100) || 'Chordly') + ' - offline.html';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export interface OfflineSetlistEntry {
  position: number;
  songId: string;
  title: string;
  folderLabel?: string;
  available: boolean;
  song?: any;
  keyOverride?: string;
  bpmOverride?: string;
}

export interface OfflineSetlistSnapshot {
  accountId?: string;
  workspaceId: string;
  mode: 'chords' | 'lyrics';
  setlistId: string;
  setlistName: string;
  revision: number;
  savedAt: number;
  entries: OfflineSetlistEntry[];
}

const OFFLINE_SETLIST_PREFIX = 'chordly_offline_setlist_';

export function saveOfflineSetlistSnapshot(snapshot: OfflineSetlistSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    const key = `${OFFLINE_SETLIST_PREFIX}${snapshot.workspaceId}_${snapshot.mode}_${snapshot.setlistId}`;
    localStorage.setItem(key, JSON.stringify(snapshot));
  } catch (err) {
    console.error('Failed to save offline setlist snapshot:', err);
  }
}

export function getOfflineSetlistSnapshot(
  workspaceId: string,
  mode: string,
  setlistId: string
): OfflineSetlistSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const key = `${OFFLINE_SETLIST_PREFIX}${workspaceId}_${mode}_${setlistId}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function removeOfflineSetlistSnapshot(
  workspaceId: string,
  mode: string,
  setlistId: string
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = `${OFFLINE_SETLIST_PREFIX}${workspaceId}_${mode}_${setlistId}`;
    localStorage.removeItem(key);
  } catch {}
}

export function isSetlistPreparedOffline(
  workspaceId: string,
  mode: string,
  setlistId: string
): boolean {
  return Boolean(getOfflineSetlistSnapshot(workspaceId, mode, setlistId));
}
