export function capitalizeName(name: string | null | undefined) {
  return (name ?? '').replace(/\p{L}/u, (letter) => letter.toUpperCase());
}

export function capitalizeLyricHeadings(lyrics: string) {
  return lyrics.replace(/^([ \t]*\[)([^\]\r\n]+)(\][ \t]*)(?=\r?$)/gm, (_, start: string, name: string, end: string) => (
    start + capitalizeName(name) + end
  ));
}
