/**
 * What every engine reports while it works and hands back when it is done,
 * so the panel can show one progress bar whatever runs underneath.
 */

export type JobStage =
  /** Reading or decoding the file. */
  | 'reading'
  /** Fetching model weights or language data (first use only). */
  | 'downloading'
  /** Loading the model into memory. */
  | 'loading'
  /** Recognising: OCR on a page, or transcription of a stretch of audio. */
  | 'working'
  /** Waiting for a server's answer. */
  | 'waiting';

export interface JobProgress {
  stage: JobStage;
  /** 0–1 when known. */
  fraction?: number;
  /** "Page 2 of 5" style counters, when there is more than one part. */
  part?: number;
  parts?: number;
}

export type ProgressFn = (progress: JobProgress) => void;

/** One stretch of a transcript. Times in seconds from the start of the file. */
export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  /** A long pause came before it: start a new paragraph here. */
  pauseBefore?: boolean;
}

export interface TranscriptResult {
  segments: TranscriptSegment[];
  /** Length of the recording in seconds, when known. */
  duration?: number;
}

/** The text recognised on each page (one entry for a single image). */
export interface OcrResult {
  pages: string[];
}

/** Thrown when the writer cancels; the panel shows nothing for it. */
export class JobCancelled extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'JobCancelled';
  }
}

export function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new JobCancelled();
}

export function isCancelled(err: unknown): boolean {
  return (
    err instanceof JobCancelled ||
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}
