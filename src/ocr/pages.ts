/**
 * Turn the picked file into page images for an OCR engine: an image file is
 * one page; a PDF (a scan, usually) is drawn page by page with pdf.js, the
 * same library core's PDF import uses.
 */
import { t } from '@core/i18n';
import { extensionOf, imageMimeType } from '../model';
import { throwIfCancelled } from '../jobs';

/** Longest side, in pixels, a page is drawn at for OCR: about 300 dpi for a US Letter or A4 page. */
export const OCR_MAX_SIDE = 3300;

export interface PageImage {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export function isPdf(name: string, bytes: ArrayBuffer): boolean {
  if (extensionOf(name) === 'pdf') return true;
  const head = new Uint8Array(bytes, 0, Math.min(5, bytes.byteLength));
  return String.fromCharCode(...head) === '%PDF-';
}

/** The scale that fits `width × height` inside `maxSide` (never enlarging past 2×). */
export function fitScale(width: number, height: number, maxSide: number, maxScale = 2): number {
  const longest = Math.max(width, height);
  if (longest <= 0) return 1;
  return Math.min(maxScale, maxSide / longest);
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

async function imagePage(name: string, bytes: ArrayBuffer): Promise<PageImage> {
  const blob = new Blob([bytes], { type: imageMimeType(name) });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (err) {
    console.warn('[od-scribe] the image could not be decoded', err);
    const ext = extensionOf(name);
    throw new Error(
      ext === 'heic' || ext === 'heif' ? t('od-scribe:errors.heicUnsupported') : t('od-scribe:errors.imageUndecodable'),
    );
  }
  try {
    const scale = fitScale(bitmap.width, bitmap.height, OCR_MAX_SIDE);
    const canvas = canvasOf(bitmap.width * scale, bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('od-scribe:errors.noCanvas'));
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { canvas, width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

type Pdfjs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<Pdfjs> | null = null;

function loadPdfjs(): Promise<Pdfjs> {
  pdfjsPromise ??= (async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    if (!pdfjs.GlobalWorkerOptions.workerSrc) {
      const { default: workerUrl } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    }
    return pdfjs;
  })().catch((err) => {
    pdfjsPromise = null;
    throw err;
  });
  return pdfjsPromise;
}

/**
 * Draw each page of a PDF, handing it to `onPage` as soon as it is ready so a
 * long scan never holds every page in memory at once.
 */
export async function forEachPdfPage(
  bytes: ArrayBuffer,
  signal: AbortSignal,
  onPage: (page: PageImage, index: number, count: number) => Promise<void>,
): Promise<number> {
  const pdfjs = await loadPdfjs();
  let pdf;
  try {
    pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), isEvalSupported: false, verbosity: 0 }).promise;
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    console.warn('[od-scribe] the PDF could not be opened', err);
    throw new Error(name === 'PasswordException' ? t('od-scribe:errors.pdfPassword') : t('od-scribe:errors.pdfUnreadable'));
  }
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      throwIfCancelled(signal);
      const page = await pdf.getPage(i);
      try {
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: fitScale(base.width, base.height, OCR_MAX_SIDE, 300 / 72) });
        const canvas = canvasOf(viewport.width, viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error(t('od-scribe:errors.noCanvas'));
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        await onPage({ canvas, width: canvas.width, height: canvas.height }, i - 1, pdf.numPages);
        // Free the pixels before the next page is drawn.
        canvas.width = 0;
        canvas.height = 0;
      } finally {
        page.cleanup();
      }
    }
    return pdf.numPages;
  } finally {
    void pdf.destroy();
  }
}

/** One page for an image file, or every page of a PDF, each handed to `onPage` in turn. */
export async function forEachPage(
  name: string,
  bytes: ArrayBuffer,
  signal: AbortSignal,
  onPage: (page: PageImage, index: number, count: number) => Promise<void>,
): Promise<number> {
  if (isPdf(name, bytes)) return forEachPdfPage(bytes, signal, onPage);
  const page = await imagePage(name, bytes);
  throwIfCancelled(signal);
  await onPage(page, 0, 1);
  return 1;
}

/** A smaller JPEG of a page, for a vision model: fewer tokens, and well inside request size limits. */
export function pageAsJpeg(page: PageImage, maxSide = 2000, quality = 0.85): Promise<Blob> {
  const scale = Math.min(1, fitScale(page.width, page.height, maxSide, 1));
  const source = page.canvas;
  const canvas = scale < 1 ? canvasOf(page.width * scale, page.height * scale) : source;
  if (canvas !== source) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return Promise.reject(new Error(t('od-scribe:errors.noCanvas')));
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(t('od-scribe:errors.noCanvas')))), 'image/jpeg', quality);
  });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}
