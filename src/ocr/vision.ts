/**
 * OCR with a vision language model: the best option for handwriting. Runs on
 * the writer's own Ollama (nothing leaves the computer) or on any server with
 * an OpenAI-compatible chat API, with the model and the instruction the writer
 * chooses.
 */
import type { OcrSettings } from '../settings';
import { isCancelled, type OcrResult, type ProgressFn, throwIfCancelled } from '../jobs';
import { describeHttpError, networkError, normaliseBaseUrl } from '../http';
import { blobToBase64, forEachPage, pageAsJpeg } from './pages';

export function visionEndpoint(settings: Pick<OcrSettings, 'visionProvider' | 'visionUrl'>): string {
  const base = normaliseBaseUrl(settings.visionUrl);
  return settings.visionProvider === 'ollama' ? `${base}/api/chat` : `${base}/chat/completions`;
}

/** The request body for one page, in the shape the chosen server expects. */
export function visionRequest(settings: OcrSettings, base64Jpeg: string): Record<string, unknown> {
  if (settings.visionProvider === 'ollama') {
    return {
      model: settings.visionModel,
      stream: false,
      options: { temperature: 0 },
      messages: [{ role: 'user', content: settings.visionPrompt, images: [base64Jpeg] }],
    };
  }
  return {
    model: settings.visionModel,
    temperature: 0,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: settings.visionPrompt },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Jpeg}` } },
        ],
      },
    ],
  };
}

/** The text of the model's answer, with a code fence it may have wrapped it in removed. */
export function visionText(settings: Pick<OcrSettings, 'visionProvider'>, data: unknown): string {
  const record = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  let content: unknown;
  if (settings.visionProvider === 'ollama') {
    content = (record.message as Record<string, unknown> | undefined)?.content;
  } else {
    const choice = Array.isArray(record.choices) ? (record.choices[0] as Record<string, unknown> | undefined) : undefined;
    content = (choice?.message as Record<string, unknown> | undefined)?.content;
    // Some servers answer with content parts.
    if (Array.isArray(content)) {
      content = content.map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : '')).join('');
    }
  }
  const text = typeof content === 'string' ? content.trim() : '';
  const fenced = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(text);
  return (fenced ? fenced[1] : text).trim();
}

export async function recogniseWithVisionModel(
  name: string,
  bytes: ArrayBuffer,
  settings: OcrSettings,
  signal: AbortSignal,
  onProgress: ProgressFn,
): Promise<OcrResult> {
  const url = visionEndpoint(settings);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.visionKey.trim()) headers.Authorization = `Bearer ${settings.visionKey.trim()}`;
  const pages: string[] = [];
  onProgress({ stage: 'reading' });
  try {
    await forEachPage(name, bytes, signal, async (page, index, count) => {
      onProgress({ stage: 'waiting', part: index + 1, parts: count, fraction: index / count });
      const image = await blobToBase64(await pageAsJpeg(page));
      throwIfCancelled(signal);
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(visionRequest(settings, image)),
        signal,
      });
      if (!response.ok) throw new Error(await describeHttpError(response));
      pages.push(visionText(settings, await response.json()));
    });
    return { pages };
  } catch (err) {
    if (isCancelled(err)) throw err;
    throw networkError(err, url);
  }
}
