const roots = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const sharps = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const flats = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const chord = /^([A-G])([#b♯♭]?)(?:(?:maj|min|dim|aug|sus|add|alt|omit|no|m|M|ø|°|Δ|[0-9+#b♯♭(),-])*)(?:\/([A-G])([#b♯♭]?))?$/;

function shiftChord(symbol: string, steps: number) {
  const match = chord.exec(symbol);
  if (!match || !steps) return symbol;
  const [, root, accidental, bass, bassAccidental] = match;
  const spellings = /[b♭]/.test(accidental + (bassAccidental ?? '')) ? flats : sharps;
  function note(letter: string, modifier: string) {
    const adjustment = /[#♯]/.test(modifier) ? 1 : /[b♭]/.test(modifier) ? -1 : 0;
    return spellings[((roots[letter as keyof typeof roots] + adjustment + steps) % 12 + 12) % 12];
  }
  const quality = symbol.slice(root.length + accidental.length, bass ? symbol.lastIndexOf('/') : undefined);
  return note(root, accidental) + quality + (bass ? '/' + note(bass, bassAccidental) : '');
}

export function transposeBars(value: string, steps: number) {
  return steps ? value.replace(/[^\s|:]+/g, (token) => shiftChord(token, steps)) : value;
}

export function transposeLine(line: string, steps: number) {
  if (!steps || /^\s*\[[^\]]+\]\s*$/.test(line)) return line;
  const tokens = line.match(/[^\s|:]+/g);
  if (tokens?.every((token) => chord.test(token) || /^[-–—%]+$/.test(token))) {
    return transposeBars(line, steps);
  }
  return line.replace(/\[([^\]]+)\]/g, (_, symbol: string) => '[' + shiftChord(symbol, steps) + ']');
}

export function transposeText(text: string, steps: number) {
  return text.replace(/[^\r\n]+/g, (line) => transposeLine(line, steps));
}

export function getSemitoneDistance(fromKey: string, toKey: string): number {
  if (!fromKey || !toKey) return 0;
  const parseKey = (k: string) => {
    const m = /^([A-G])([#b♯♭]?)/i.exec(k.trim());
    if (!m) return null;
    const letter = m[1].toUpperCase() as keyof typeof roots;
    const modifier = m[2];
    const base = roots[letter] ?? 0;
    const adjustment = /[#♯]/.test(modifier) ? 1 : /[b♭]/.test(modifier) ? -1 : 0;
    return (base + adjustment + 12) % 12;
  };
  const from = parseKey(fromKey);
  const to = parseKey(toKey);
  if (from === null || to === null) return 0;
  return ((to - from) % 12 + 12) % 12;
}
