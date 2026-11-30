/**
 * Run one job with the engine the settings choose, and turn the result into
 * reviewable text. The panel calls these; nothing here touches the script.
 */
import { t } from '@core/i18n';
import { AUDIO_EXTENSIONS, extensionOf, IMAGE_EXTENSIONS, PDF_EXTENSIONS, type ScribeTool } from './model';
import { type ScribeSettings, settingsProblems } from './settings';
import type { OcrResult, ProgressFn, TranscriptResult } from './jobs';
import { ocrText, transcriptText } from './output';

export interface PickedFile {
  name: string;
  bytes: ArrayBuffer;
}

/** The extensions each tool accepts, for the file dialog. */
export function acceptedExtensions(tool: ScribeTool): string[] {
  return tool === 'image' ? [...IMAGE_EXTENSIONS, ...PDF_EXTENSIONS] : AUDIO_EXTENSIONS;
}

/**
 * Null when the file suits the tool, else why not. Phone and tablet pickers
 * ignore the dialog's filters, so the check happens here too. A file with no
 * extension is let through for the engine to judge.
 */
export function fileProblem(tool: ScribeTool, file: PickedFile): string | null {
  if (file.bytes.byteLength === 0) return t('od-scribe:errors.emptyFile');
  const ext = extensionOf(file.name);
  if (ext && !acceptedExtensions(tool).includes(ext)) {
    return t(tool === 'image' ? 'od-scribe:errors.notImage' : 'od-scribe:errors.notAudio', { name: file.name });
  }
  return null;
}

/** Settings problems that matter to this tool, as messages. */
export function toolProblems(tool: ScribeTool, settings: ScribeSettings): string[] {
  const relevant =
    tool === 'image'
      ? ['tesseractLanguages', 'tesseractDataUrl', 'visionUrl', 'visionModel']
      : ['localModel', 'gpuDtype', 'serverUrl', 'serverModel'];
  return settingsProblems(settings)
    .filter((p) => relevant.includes(p))
    .map((p) => t(`od-scribe:settings.problems.${p}`));
}

/** Release functions of the engines loaded so far; an engine never used is never loaded to be released. */
const disposers = new Set<() => void>();

/** What a job found, kept as it came so the text can be rebuilt (with or without timestamps). */
export type JobResult = { tool: 'image'; ocr: OcrResult } | { tool: 'audio'; transcript: TranscriptResult };

export function resultText(result: JobResult, timestamps: boolean): string {
  return result.tool === 'image' ? ocrText(result.ocr) : transcriptText(result.transcript, timestamps);
}

export async function runJob(
  tool: ScribeTool,
  file: PickedFile,
  settings: ScribeSettings,
  signal: AbortSignal,
  onProgress: ProgressFn,
): Promise<JobResult> {
  if (tool === 'image') {
    if (settings.ocr.engine === 'vision') {
      const { recogniseWithVisionModel } = await import('./ocr/vision');
      return { tool, ocr: await recogniseWithVisionModel(file.name, file.bytes, settings.ocr, signal, onProgress) };
    }
    const { recogniseWithTesseract, disposeTesseract } = await import('./ocr/tesseract');
    disposers.add(disposeTesseract);
    return { tool, ocr: await recogniseWithTesseract(file.name, file.bytes, settings.ocr, signal, onProgress) };
  }
  if (settings.audio.engine === 'server') {
    const { transcribeOnServer } = await import('./audio/server');
    return { tool, transcript: await transcribeOnServer(file.bytes, file.name, settings.audio, signal, onProgress) };
  }
  const { transcribeLocally, disposeLocalTranscription } = await import('./audio/local');
  disposers.add(disposeLocalTranscription);
  return { tool, transcript: await transcribeLocally(file.bytes, settings.audio, signal, onProgress) };
}

/** Free models and workers (the add-on is turned off). */
export function disposeEngines(): void {
  for (const dispose of disposers) {
    try {
      dispose();
    } catch (err) {
      console.warn('[od-scribe] could not release an engine', err);
    }
  }
}

/** For the settings screen's Test: remember an engine it loaded, so turning off frees it too. */
export function trackEngine(dispose: () => void): void {
  disposers.add(dispose);
}
