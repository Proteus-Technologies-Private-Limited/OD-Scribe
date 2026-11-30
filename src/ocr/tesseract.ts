/**
 * On-device OCR with Tesseract (tesseract.js): good on printed and typed
 * pages, weak on handwriting — for that, the vision engine does far better.
 *
 * The engine itself (worker script and WASM core) is bundled with the app, so
 * nothing is fetched as code at run time. Only the language data is
 * downloaded on first use — from jsDelivr by default, or from the address the
 * writer sets — and cached by the browser.
 */
import Tesseract from 'tesseract.js/dist/tesseract.esm.min.js';
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreSimdUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import coreUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import { simd } from 'wasm-feature-detect';
import { t } from '@core/i18n';
import type { OcrSettings } from '../settings';
import { isCancelled, JobCancelled, type OcrResult, type ProgressFn, throwIfCancelled } from '../jobs';
import { forEachPage } from './pages';
import { linesToText, type PageLine } from './layout';

type TesseractWorker = Awaited<ReturnType<typeof Tesseract.createWorker>>;

let cached: { key: string; worker: Promise<TesseractWorker> } | null = null;
/** Set while a job runs, so worker log messages reach the right progress bar. */
let reportProgress: ((fraction: number, stage: 'downloading' | 'working') => void) | null = null;

export function disposeTesseract(): void {
  const current = cached;
  cached = null;
  void current?.worker.then((w) => w.terminate()).catch(() => undefined);
}

async function getWorker(settings: OcrSettings): Promise<TesseractWorker> {
  const key = `${settings.tesseractLanguages}|${settings.tesseractDataUrl}`;
  if (cached?.key === key) return cached.worker;
  disposeTesseract();
  const worker = (async () => {
    const corePath = new URL((await simd()) ? coreSimdUrl : coreUrl, location.href).href;
    return Tesseract.createWorker(settings.tesseractLanguages.split('+'), Tesseract.OEM.LSTM_ONLY, {
      workerPath: new URL(workerUrl, location.href).href,
      corePath,
      // A blob: worker could not load the core from the app's own origin.
      workerBlobURL: false,
      ...(settings.tesseractDataUrl ? { langPath: settings.tesseractDataUrl.replace(/\/+$/, '') } : {}),
      logger: (m: { status?: string; progress?: number }) => {
        if (!reportProgress || typeof m.progress !== 'number') return;
        if (m.status?.includes('loading language')) reportProgress(m.progress, 'downloading');
        else if (m.status === 'recognizing text') reportProgress(m.progress, 'working');
      },
      errorHandler: (err: unknown) => console.warn('[od-scribe] Tesseract reported an error', err),
    });
  })();
  cached = { key, worker };
  try {
    return await worker;
  } catch (err) {
    if (cached?.worker === worker) cached = null;
    throw err;
  }
}

/** Download the language data and start the engine (the settings screen's Test). */
export async function prepareTesseract(settings: OcrSettings, onProgress: ProgressFn): Promise<void> {
  reportProgress = (fraction, stage) => onProgress({ stage, fraction });
  try {
    onProgress({ stage: 'loading' });
    await getWorker(settings);
  } catch (err) {
    throw tesseractError(settings, err);
  } finally {
    reportProgress = null;
  }
}

function tesseractError(settings: OcrSettings, err: unknown): Error {
  if (isCancelled(err)) return err as Error;
  console.warn('[od-scribe] Tesseract failed', err);
  const reason = err instanceof Error ? err.message : String(err);
  return new Error(t('od-scribe:errors.tesseract', { languages: settings.tesseractLanguages, reason }));
}

export async function recogniseWithTesseract(
  name: string,
  bytes: ArrayBuffer,
  settings: OcrSettings,
  signal: AbortSignal,
  onProgress: ProgressFn,
): Promise<OcrResult> {
  const pages: string[] = [];
  let part = 0;
  let parts = 1;
  reportProgress = (fraction, stage) =>
    onProgress(stage === 'downloading' ? { stage, fraction } : { stage, part: part + 1, parts, fraction: (part + fraction) / parts });
  // Tesseract cannot be interrupted mid-page; ending its worker is how Cancel stops it.
  const onAbort = () => disposeTesseract();
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    onProgress({ stage: 'loading' });
    const worker = await getWorker(settings);
    onProgress({ stage: 'reading' });
    await forEachPage(name, bytes, signal, async (page, index, count) => {
      part = index;
      parts = count;
      onProgress({ stage: 'working', part: index + 1, parts: count, fraction: index / count });
      const { data } = await worker.recognize(page.canvas, {}, { text: true, blocks: true });
      throwIfCancelled(signal);
      const lines: PageLine[] = (data.blocks ?? []).flatMap((block) =>
        block.paragraphs.flatMap((paragraph) =>
          paragraph.lines.map((line) => ({ text: line.text, top: line.bbox.y0, bottom: line.bbox.y1 })),
        ),
      );
      // Without line boxes (an older engine), fall back to Tesseract's own text.
      pages.push(lines.length ? linesToText(lines) : (data.text ?? '').trim());
    });
    return { pages };
  } catch (err) {
    if (signal.aborted) throw new JobCancelled();
    throw tesseractError(settings, err);
  } finally {
    signal.removeEventListener('abort', onAbort);
    reportProgress = null;
  }
}
