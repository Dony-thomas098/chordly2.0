import { describe, expect, it } from 'vitest';
import { liveLyricSection } from '../src/server/live-lyric-section';

describe('live lyric section matching', () => {
  it('matches a structured chart section to a whole lyric heading', () => {
    const cue = { sectionId: 'chorus', chart: { content: { sections: [{ id: 'chorus', name: 'Chorus' }] } } };
    expect(liveLyricSection(cue, '[Chorus]\nLine one\nLine two\n[Bridge]\nNext')).toEqual({ cue: 'chorus', index: 0, end: 3 });
    expect(liveLyricSection(cue, 'Sing the chorus\r\n\r\n[ CHORUS ]\r\nLyrics')).toEqual({ cue: 'chorus', index: 2, end: 4 });
    expect(liveLyricSection(cue, 'Sing the chorus\nChorus 2')).toBeNull();
  });

  it('matches a bracketed chord-chart heading to an unbracketed lyric heading', () => {
    const cue = { sectionLine: 2, chart: { content: { text: 'Song\n[Verse 2]' } } };
    expect(liveLyricSection(cue, 'Verse 1:\nLyrics\nverse  2:\nLyrics')).toEqual({ cue: 2, index: 2, end: 4 });
    expect(liveLyricSection({ ...cue, sectionLine: 1 }, 'Song')).toBeNull();
  });
});
