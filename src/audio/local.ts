/**
 * Transcribe on the device: decode, cut at pauses, and send each piece to the
 * Whisper worker in turn, so progress is real and Cancel stops between pieces
 * (and, by ending the worker, in the middle of one).
 */
import { t } from '@core/i18n';
import type { AudioSettings } from '../settings';
import { isCancelled, JobCancelled, type ProgressFn, type TranscriptResult, throwIfCancelled } from '../jobs';
import { decodeAudio } from './decode';
import { SAMPLE_RATE, segmentAudio } from './segment';
import type { WorkerModel, WorkerReply, WorkerRequest } from './whisperWorker';

let worker: Worker | null = null;

/** End the worker and free the model. The next job starts a new one. */
export function disposeLocalTranscription(): void {
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  worker ??= new Worker(new URL('./whisperWorker.ts', import.meta.url), { type: 'module' });
  return worker;
}

/** Send one request and wait for its answer, reporting download progress on the way. */
function ask(request: WorkerRequest, signal: AbortSignal, onDownload: (fraction: number) => void): Promise<WorkerReply> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new JobCancelled());
      return;
    }
    const w = getWorker();
    const cleanup = () => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const onMessage = (event: MessageEvent<WorkerReply>) => {
      const message = event.data;
      if (message.id !== request.id) return;
      if (message.type === 'download') {
        onDownload(message.fraction);
        return;
      }
      cleanup();
      if (message.type === 'error') reject(new Error(message.message));
      else resolve(message);
    };
    const onError = (event: ErrorEvent) => {
      cleanup();
      disposeLocalTranscription();
      reject(new Error(event.message || 'the transcription worker stopped'));
    };
    const onAbort = () => {
      cleanup();
      // The model is mid-inference; ending the worker is the only way to stop it.
      disposeLocalTranscription();
      reject(new JobCancelled());
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    if (request.type === 'transcribe') {
      // Hand the samples over rather than copying them.
      w.postMessage(request, [request.audio.buffer]);
    } else {
      w.postMessage(request);
    }
  });
}

function workerModel(settings: AudioSettings): WorkerModel {
  return { id: settings.localModel, revision: settings.localRevision, dtype: settings.localDtype, device: settings.localDevice };
}

function modelError(settings: AudioSettings, err: unknown): Error {
  if (isCancelled(err)) return err as Error;
  const reason = err instanceof Error ? err.message : String(err);
  console.warn('[od-scribe] on-device transcription failed', err);
  return new Error(t('od-scribe:errors.localModel', { model: settings.localModel, reason }));
}

/** Download and load the model without transcribing (the settings screen's Test). */
export async function prepareLocalModel(settings: AudioSettings, signal: AbortSignal, onProgress: ProgressFn): Promise<'wasm' | 'webgpu'> {
  try {
    onProgress({ stage: 'loading' });
    const answer = await ask({ type: 'load', id: crypto.randomUUID(), model: workerModel(settings) }, signal, (fraction) =>
      onProgress({ stage: 'downloading', fraction }),
    );
    return answer.type === 'loaded' ? answer.device : 'wasm';
  } catch (err) {
    throw modelError(settings, err);
  }
}

export async function transcribeLocally(
  bytes: ArrayBuffer,
  settings: AudioSettings,
  signal: AbortSignal,
  onProgress: ProgressFn,
): Promise<TranscriptResult> {
  onProgress({ stage: 'reading' });
  const { samples, duration } = await decodeAudio(bytes, signal);
  const pieces = segmentAudio(samples);
  if (pieces.length === 0) return { segments: [], duration };

  const model = workerModel(settings);
  try {
    onProgress({ stage: 'loading' });
    await ask({ type: 'load', id: crypto.randomUUID(), model }, signal, (fraction) => onProgress({ stage: 'downloading', fraction }));

    const segments: TranscriptResult['segments'] = [];
    for (let i = 0; i < pieces.length; i++) {
      throwIfCancelled(signal);
      onProgress({ stage: 'working', part: i + 1, parts: pieces.length, fraction: i / pieces.length });
      const piece = pieces[i];
      // A copy, because the worker takes ownership of what it is sent.
      const audio = samples.slice(piece.start, piece.end);
      const answer = await ask(
        { type: 'transcribe', id: crypto.randomUUID(), model, audio, language: settings.language },
        signal,
        (fraction) => onProgress({ stage: 'downloading', fraction }),
      );
      const text = answer.type === 'result' ? answer.text.trim() : '';
      if (text) {
        segments.push({ start: piece.start / SAMPLE_RATE, end: piece.end / SAMPLE_RATE, text, pauseBefore: piece.pauseBefore });
      }
    }
    onProgress({ stage: 'working', fraction: 1, part: pieces.length, parts: pieces.length });
    return { segments, duration };
  } catch (err) {
    throw modelError(settings, err);
  }
}
