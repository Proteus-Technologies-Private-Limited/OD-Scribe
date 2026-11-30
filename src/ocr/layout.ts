/**
 * Rebuild paragraphs from where lines sit on the page.
 *
 * Tesseract's own paragraph grouping is unreliable on script pages: it glued a
 * character cue onto the Action line above it and split the cue from its
 * dialogue. The vertical gap between lines is a better guide — a gap clearly
 * wider than the page's usual line spacing is a blank line — so OD Scribe
 * groups lines by their boxes and ignores Tesseract's paragraphs.
 */

export interface PageLine {
  text: string;
  /** Top and bottom of the line's box, in pixels. */
  top: number;
  bottom: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Lines in reading order joined into text, with a blank line wherever the page has one. */
export function linesToText(lines: PageLine[]): string {
  const kept = lines
    .map((line) => ({ ...line, text: line.text.replace(/\s+/g, ' ').trim() }))
    .filter((line) => line.text)
    .sort((a, b) => a.top - b.top);
  if (kept.length === 0) return '';
  // The page's line pitch: the usual distance from one line's top to the next.
  // On a short page blank lines can be most of the gaps, so the estimate is
  // capped by the line height — single spacing is rarely more than 1.8 lines.
  const pitches = kept.slice(1).map((line, i) => line.top - kept[i].top).filter((p) => p > 0);
  const height = median(kept.map((line) => line.bottom - line.top).filter((h) => h > 0));
  const fromHeight = height > 0 ? height * 1.8 : Infinity;
  const pitch = Math.min(median(pitches) || fromHeight, fromHeight);
  let out = kept[0].text;
  for (let i = 1; i < kept.length; i++) {
    const gap = kept[i].top - kept[i - 1].top;
    out += gap > pitch * 1.6 ? `\n\n${kept[i].text}` : `\n${kept[i].text}`;
  }
  return out;
}
