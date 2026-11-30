/**
 * From an engine's result to the text the writer reviews, and from that text
 * to the script.
 *
 * The preview is plain text the writer can edit. Inserting goes through core's
 * `insertFountain` (the same path as Edit → Paste as Fountain), so it is one
 * ordinary edit: undo takes it back in one step, and revision marks,
 * suggestions and collaboration treat it like typing.
 */
import { insertFountain } from '@core/plugins/host';
import type { OcrResult, TranscriptResult } from './jobs';
import type { OutputFormat } from './settings';

/** `1:02:03` past an hour, `02:03` below one. */
export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

/**
 * A transcript as paragraphs. With timestamps every stretch is its own
 * paragraph, opening with `[mm:ss]`; without, stretches run together until a
 * long pause starts a new paragraph.
 */
export function transcriptText(result: TranscriptResult, timestamps: boolean): string {
  if (timestamps) {
    return result.segments.map((s) => `[${formatTimestamp(s.start)}] ${s.text.trim()}`).join('\n\n');
  }
  const paragraphs: string[] = [];
  for (const segment of result.segments) {
    const text = segment.text.trim();
    if (!text) continue;
    if (paragraphs.length === 0 || segment.pauseBefore) paragraphs.push(text);
    else paragraphs[paragraphs.length - 1] += ` ${text}`;
  }
  return paragraphs.join('\n\n');
}

/** A line in capitals with letters in it, short enough to be a heading or a cue. */
function isCapitalsLine(line: string): boolean {
  return line.length <= 60 && /\p{Lu}/u.test(line) && line === line.toUpperCase();
}

/**
 * Join the lines of a paragraph that were only wrapped by the page edge, so a
 * paragraph of notes arrives as one element rather than one per line.
 *
 * A line in capitals — a scene heading, or a character cue — keeps its own
 * line, and the lines after it keep their breaks (dialogue under a cue). One
 * that turns up after ordinary text starts a new paragraph, because OCR often
 * loses the blank line before a cue.
 */
export function unwrapParagraph(paragraph: string): string {
  const lines = paragraph.split('\n').map((line) => line.trim()).filter(Boolean);
  const out: string[] = [];
  let current = '';
  let underCapitals = false;
  const flush = () => {
    if (current) out.push(current);
    current = '';
  };
  for (const line of lines) {
    if (isCapitalsLine(line)) {
      flush();
      current = line;
      underCapitals = true;
    } else if (!current) {
      current = line;
      underCapitals = false;
    } else if (underCapitals) {
      current += `\n${line}`;
    } else if (current.endsWith('-') && /^\p{Ll}/u.test(line)) {
      // A hyphen at a line end joins the halves of a split word.
      current = current.slice(0, -1) + line;
    } else {
      current += ` ${line}`;
    }
  }
  flush();
  return out.join('\n\n');
}

/** Recognised pages, separated by a blank line, with wrapped lines joined. */
export function ocrText(result: OcrResult): string {
  return result.pages
    .map((page) =>
      page
        .replace(/\r\n?/g, '\n')
        .split(/\n\s*\n/)
        .map(unwrapParagraph)
        .filter(Boolean)
        .join('\n\n'),
    )
    .filter(Boolean)
    .join('\n\n');
}

/**
 * The Fountain to insert for the reviewed text.
 *
 * `fountain`: as written — a line such as `INT. KITCHEN - NIGHT` becomes a
 * scene heading, a name in capitals over a line becomes a cue and dialogue.
 * `action`: each paragraph becomes one Action element (Fountain's `!` forces
 * it), its wrapped lines joined, so nothing is read as a heading or a cue.
 */
export function fountainFor(text: string, format: OutputFormat): string {
  const normalised = text.replace(/\r\n?/g, '\n').trim();
  if (format === 'fountain') return normalised;
  return normalised
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.split('\n').map((line) => line.trim()).filter(Boolean).join(' '))
    .filter(Boolean)
    .map((paragraph) => `!${paragraph}`)
    .join('\n\n');
}

/** Put the reviewed text into the open script at the cursor. False when there was nowhere, or nothing, to insert. */
export function insertIntoScript(text: string, format: OutputFormat): boolean {
  const fountain = fountainFor(text, format);
  if (!fountain) return false;
  return insertFountain(fountain);
}
