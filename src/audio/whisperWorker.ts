/// <reference lib="webworker" />
/**
 * On-device transcription: a Whisper model run by transformers.js, off the
 * main thread so the editor stays responsive while it works.
 *
 * The writer chooses the model (any Whisper ONNX repository on Hugging Face),
 * its weight format and the device. Model weights are the only thing fetched,
 * from huggingface.co, on first use, then cached by the browser. No audio
 * leaves the worker.
 *
 * Messages in:  { type: 'load', id, model }            → load (and download) only
 *               { type: 'transcribe', id, model, audio, language }
 * Messages out: { type: 'download', id, fraction }      weights arriving
 *               { type: 'loaded', id, device }
 *               { type: 'result', id, text }
 *               { type: 'error', id, message }
 */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { configureBundledOnnxWasm } from '@core/services/onnxWasm';
import { isEnglishOnly, runsOnGpu } from './whisperModel';

declare const self: DedicatedWorkerGlobalScope;

export interface WorkerModel {
  id: string;
  revision: string;
  dtype: string;
  device: 'auto' | 'wasm' | 'webgpu';
}

export type WorkerRequest =
  | { type: 'load'; id: string; model: WorkerModel }
  | { type: 'transcribe'; id: string; model: WorkerModel; audio: Float32Array; language: string };

export type WorkerReply =
  | { type: 'download'; id: string; fraction: number }
  | { type: 'loaded'; id: string; device: 'wasm' | 'webgpu' }
  | { type: 'result'; id: string; text: string }
  | { type: 'error'; id: string; message: string };

try {
  env.allowLocalModels = false;
  configureBundledOnnxWasm(env as unknown as Parameters<typeof configureBundledOnnxWasm>[0], self.location.href);
} catch (err) {
  console.warn('[od-scribe] could not configure the ONNX runtime', err);
}

const reply = (message: WorkerReply) => self.postMessage(message);
const createRecognizer = pipeline as unknown as (
  task: 'automatic-speech-recognition',
  model: string,
  options: Record<string, unknown>,
) => Promise<AutomaticSpeechRecognitionPipeline>;

let loaded: { key: string; recognizer: Promise<AutomaticSpeechRecognitionPipeline>; device: 'wasm' | 'webgpu' } | null = null;

const keyOf = (m: WorkerModel) => `${m.id}@${m.revision}#${m.dtype}/${m.device}`;
const hasWebGpu = () => typeof navigator !== 'undefined' && 'gpu' in navigator && !!(navigator as { gpu?: unknown }).gpu;

async function load(model: WorkerModel, id: string): Promise<{ recognizer: AutomaticSpeechRecognitionPipeline; device: 'wasm' | 'webgpu' }> {
  const key = keyOf(model);
  if (loaded?.key === key) return { recognizer: await loaded.recognizer, device: loaded.device };

  // Bytes per file, so progress covers every weight file, not the last one reported.
  const files = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (p: { status?: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status !== 'progress' || !p.file || !p.total) return;
    files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
    let done = 0;
    let total = 0;
    for (const f of files.values()) {
      done += f.loaded;
      total += f.total;
    }
    if (total > 0) reply({ type: 'download', id, fraction: done / total });
  };
  const attempt = (device: 'wasm' | 'webgpu') =>
    createRecognizer('automatic-speech-recognition', model.id, {
      device,
      dtype: model.dtype,
      ...(model.revision ? { revision: model.revision } : {}),
      progress_callback,
    });

  const devices: ('wasm' | 'webgpu')[] =
    model.device === 'auto' ? (hasWebGpu() && runsOnGpu(model.dtype) ? ['webgpu', 'wasm'] : ['wasm']) : [model.device];
  let lastError: unknown = null;
  for (const device of devices) {
    const recognizer = attempt(device);
    loaded = { key, recognizer, device };
    try {
      return { recognizer: await recognizer, device };
    } catch (err) {
      loaded = null;
      lastError = err;
      // "Auto" may fall back from the GPU to the CPU; a device the writer chose may not.
      if (devices.length > 1) console.warn(`[od-scribe] could not load ${model.id} on ${device}; trying the next device`, err);
    }
  }
  throw lastError ?? new Error('the model could not be loaded');
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  try {
    const { recognizer, device } = await load(request.model, request.id);
    if (request.type === 'load') {
      reply({ type: 'loaded', id: request.id, device });
      return;
    }
    const options: Record<string, unknown> = isEnglishOnly(request.model.id)
      ? {}
      : { task: 'transcribe', ...(request.language ? { language: request.language } : {}) };
    const output = await recognizer(request.audio, options);
    const first = Array.isArray(output) ? output[0] : output;
    reply({ type: 'result', id: request.id, text: typeof first?.text === 'string' ? first.text : '' });
  } catch (err) {
    reply({ type: 'error', id: request.id, message: err instanceof Error ? err.message : String(err) });
  }
};
