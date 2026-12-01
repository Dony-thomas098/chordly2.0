import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from '../shared/studio.module.css';

type Song = { id: string; title: string; lyrics: string };
type Page = { title: string; text: string; size: number };
const minAuto = 12;
const maxAuto = 24;
const lyricsFont = 'Arial, "Noto Sans Malayalam", "Nirmala UI", Kartika, sans-serif';

function layoutSongs(songs: Song[], width: number, height: number): Page[] {
  const measure = document.createElement('div');
  measure.className = styles.lyricPrintContent;
  Object.assign(measure.style, {
    position: 'fixed', visibility: 'hidden', pointerEvents: 'none', inset: '0 auto auto -10000px',
    width: width + 'mm', fontFamily: lyricsFont,
  });
  const title = document.createElement('h2');
  const text = document.createElement('pre');
  measure.append(title, text);
  document.body.append(measure);

  function fits(heading: string, content: string, size: number) {
    measure.style.fontSize = size + 'pt';
    title.hidden = !heading;
    title.textContent = heading;
    text.textContent = content;
    return measure.getBoundingClientRect().height <= height * 96 / 25.4 - 2;
  }

  function maxFit(low: number, high: number, test: (value: number) => boolean) {
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (test(middle)) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  try {
    return songs.map((song) => {
      const size = maxFit(minAuto, maxAuto, (pt) => fits(song.title, song.lyrics, pt));
      return { title: song.title, text: song.lyrics, size };
    });
  } finally {
    measure.remove();
  }
}

export function LyricsPrint({ songs, close, orientation }: {
  songs: Song[]; close: () => void; orientation: 'portrait' | 'landscape';
}) {
  const [pages, setPages] = useState<Page[]>();
  const [width, height] = orientation === 'landscape' ? [297, 210] : [210, 297];
  const margin = 20;

  useEffect(() => {
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) setPages(layoutSongs(songs, width - 2 * margin, height - 2 * margin));
    });
    return () => { active = false; };
  }, [songs, width, height]);

  useEffect(() => {
    if (!pages?.length) return;
    window.addEventListener('afterprint', close, { once: true });
    const frame = window.requestAnimationFrame(() => {
      try { window.print(); }
      catch { close(); }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('afterprint', close);
    };
  }, [pages, close]);

  if (!pages?.length) return null;
  return createPortal(<div className={styles.printDocument + ' ' + styles.lyricPrintDocument}
    style={{ fontFamily: lyricsFont, textAlign: 'left' }}>
    <style>{'@page { size: A4 ' + orientation + '; margin: ' + margin + 'mm; }'}</style>
    {pages.map((page, index) => <article className={styles.lyricPrintPage} key={index}>
      <div className={styles.lyricPrintContent} style={{ fontSize: page.size + 'pt' }}>
        {page.title && <h2>{page.title}</h2>}
        <pre>{page.text}</pre>
      </div>
    </article>)}
  </div>, document.body);
}
