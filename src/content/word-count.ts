function words(value: string): string[] {
  const segments = new Intl.Segmenter(undefined, { granularity: "word" }).segment(value);
  return Array.from(segments).filter((part) => part.isWordLike).map((part) => part.segment);
}

/** Measure affected words, excluding punctuation and unchanged words inside a larger suggestion. */
export function wordsCorrected(original: string, replacement: string): number {
  const before = words(original);
  const after = words(replacement);
  const matches = new Uint16Array(after.length + 1);
  for (const word of before) {
    let diagonal = 0;
    for (let j = 1; j <= after.length; j++) {
      const previous = matches[j];
      matches[j] = word === after[j - 1] ? diagonal + 1 : Math.max(previous, matches[j - 1]);
      diagonal = previous;
    }
  }
  return Math.max(before.length, after.length) - matches[after.length];
}
