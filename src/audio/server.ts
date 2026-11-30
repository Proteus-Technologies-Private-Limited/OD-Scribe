/**
 * Transcribe on a server that speaks OpenAI's `/v1/audio/transcriptions`:
 * OpenAI, Groq, whisper.cpp's server, Speaches (faster-whisper), LocalAI and
 * others. The writer gives the address, the model name and, if needed, a key.
 */
import { t } from '@core/i18n';
import type { AudioSettings } from '../settings';
import { audioMimeType } from '../model';
import { isCancelled, type ProgressFn, type TranscriptResult, type TranscriptSegment } from '../jobs';
import { describeHttpError, normaliseBaseUrl, networkError } from '../http';

export function transcriptionEndpoint(baseUrl: string): string {
  return `${normaliseBaseUrl(baseUrl)}/audio/transcriptions`;
}

/** Read the server's answer: `verbose_json` segments when it sent them, else one block of text. */
export function parseTranscription(data: unknown): TranscriptResult {
  const record = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const duration = typeof record.duration === 'number' ? record.duration : undefined;
  const raw = Array.isArray(record.segments) ? record.segments : [];
  const segments: TranscriptSegment[] = [];
  let previousEnd = 0;
  for (const item of raw) {
    const s = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const text = typeof s.text === 'string' ? s.text.trim() : '';
    if (!text) continue;
    const start = typeof s.start === 'number' ? s.start : previousEnd;
    const end = typeof s.end === 'number' ? s.end : start;
    segments.push({ start, end, text, pauseBefore: segments.length > 0 && start - previousEnd >= 1.2 });
    previousEnd = end;
  }
  if (segments.length === 0 && typeof record.text === 'string' && record.text.trim()) {
    segments.push({ start: 0, end: duration ?? 0, text: record.text.trim() });
  }
  return { segments, duration };
}

export async function transcribeOnServer(
  bytes: ArrayBuffer,
  fileName: string,
  settings: AudioSettings,
  signal: AbortSignal,
  onProgress: ProgressFn,
): Promise<TranscriptResult> {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: audioMimeType(fileName) }), fileName);
  form.append('model', settings.serverModel);
  // verbose_json carries segment times; servers that lack it fall back to json below.
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');
  if (settings.language) form.append('language', settings.language);

  const headers: Record<string, string> = {};
  if (settings.serverKey.trim()) headers.Authorization = `Bearer ${settings.serverKey.trim()}`;
  const url = transcriptionEndpoint(settings.serverUrl);

  onProgress({ stage: 'waiting' });
  try {
    let response = await fetch(url, { method: 'POST', headers, body: form, signal });
    if (response.status === 400) {
      // Some servers reject verbose_json or the granularity field; ask for plain json.
      const retry = new FormData();
      retry.append('file', new Blob([bytes], { type: audioMimeType(fileName) }), fileName);
      retry.append('model', settings.serverModel);
      retry.append('response_format', 'json');
      if (settings.language) retry.append('language', settings.language);
      response = await fetch(url, { method: 'POST', headers, body: retry, signal });
    }
    if (!response.ok) {
      if (response.status === 413) throw new Error(t('od-scribe:errors.serverTooLarge'));
      throw new Error(await describeHttpError(response));
    }
    const contentType = response.headers.get('content-type') ?? '';
    const result = contentType.includes('json')
      ? parseTranscription(await response.json())
      : parseTranscription({ text: await response.text() });
    return result;
  } catch (err) {
    if (isCancelled(err)) throw err;
    throw networkError(err, url);
  }
}
