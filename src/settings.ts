/**
 * The writer's engine and model choices.
 *
 * Kept on this device only (localStorage), never in the script: models and
 * servers belong to a machine, not to a screenplay, and an API key must never
 * travel with a script that is shared or exported. Turning the add-on off with
 * "forget settings" deletes them.
 */
import {
  type AudioEngine,
  DEFAULT_VISION_PROMPT,
  LOCAL_DTYPES,
  type LocalDevice,
  type LocalDtype,
  type OcrEngine,
  PLUGIN_ID,
  type VisionProvider,
} from './model';
import { runsOnGpu } from './audio/whisperModel';

export interface AudioSettings {
  engine: AudioEngine;
  /** Hugging Face repository id of a Whisper ONNX model. */
  localModel: string;
  /** A git revision (commit) to pin the model to; empty for the latest. */
  localRevision: string;
  localDtype: LocalDtype;
  localDevice: LocalDevice;
  /** Base URL of an OpenAI-compatible API, up to and including `/v1`. */
  serverUrl: string;
  serverKey: string;
  serverModel: string;
  /** ISO 639-1 code, or empty to let the model detect it. */
  language: string;
}

export interface OcrSettings {
  engine: OcrEngine;
  /** Tesseract language codes joined by `+`, e.g. `eng+fra`. */
  tesseractLanguages: string;
  /** Where Tesseract language data is downloaded from; empty for its default (jsDelivr). */
  tesseractDataUrl: string;
  visionProvider: VisionProvider;
  visionUrl: string;
  visionKey: string;
  visionModel: string;
  visionPrompt: string;
}

export type OutputFormat = 'fountain' | 'action';

export interface OutputSettings {
  /** `fountain`: headings, cues and dialogue become screenplay elements. `action`: every paragraph is Action. */
  format: OutputFormat;
  /** Prefix each transcript paragraph with the time it starts. */
  timestamps: boolean;
}

export interface ScribeSettings {
  audio: AudioSettings;
  ocr: OcrSettings;
  output: OutputSettings;
}

export const DEFAULT_SETTINGS: ScribeSettings = {
  audio: {
    engine: 'local',
    localModel: 'onnx-community/whisper-base',
    localRevision: '',
    localDtype: 'q8',
    localDevice: 'auto',
    serverUrl: 'https://api.openai.com/v1',
    serverKey: '',
    serverModel: 'whisper-1',
    language: '',
  },
  ocr: {
    engine: 'tesseract',
    tesseractLanguages: 'eng',
    tesseractDataUrl: '',
    visionProvider: 'ollama',
    visionUrl: 'http://localhost:11434',
    visionKey: '',
    visionModel: 'qwen2.5vl:7b',
    visionPrompt: DEFAULT_VISION_PROMPT,
  },
  output: { format: 'fountain', timestamps: false },
};

const STORAGE_KEY = `${PLUGIN_ID}:settings`;

type Listener = (settings: ScribeSettings) => void;
const listeners = new Set<Listener>();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // Storage blocked (private mode, a locked-down web view): defaults only.
    return null;
  }
}

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
const text = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback);

/** Saved settings laid over the defaults; anything missing or malformed falls back to its default. */
export function normaliseSettings(raw: unknown): ScribeSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ScribeSettings, Record<string, unknown>>>;
  const a = src.audio ?? {};
  const o = src.ocr ?? {};
  const out = src.output ?? {};
  const d = DEFAULT_SETTINGS;
  return {
    audio: {
      engine: pick(a.engine, ['local', 'server'] as const, d.audio.engine),
      localModel: text(a.localModel, d.audio.localModel).trim() || d.audio.localModel,
      localRevision: text(a.localRevision, '').trim(),
      localDtype: pick(a.localDtype, LOCAL_DTYPES, d.audio.localDtype),
      localDevice: pick(a.localDevice, ['auto', 'wasm', 'webgpu'] as const, d.audio.localDevice),
      serverUrl: text(a.serverUrl, d.audio.serverUrl).trim(),
      serverKey: text(a.serverKey, ''),
      serverModel: text(a.serverModel, d.audio.serverModel).trim(),
      language: text(a.language, '').trim().toLowerCase(),
    },
    ocr: {
      engine: pick(o.engine, ['tesseract', 'vision'] as const, d.ocr.engine),
      tesseractLanguages: text(o.tesseractLanguages, d.ocr.tesseractLanguages).trim() || d.ocr.tesseractLanguages,
      tesseractDataUrl: text(o.tesseractDataUrl, '').trim(),
      visionProvider: pick(o.visionProvider, ['ollama', 'openai'] as const, d.ocr.visionProvider),
      visionUrl: text(o.visionUrl, d.ocr.visionUrl).trim(),
      visionKey: text(o.visionKey, ''),
      visionModel: text(o.visionModel, d.ocr.visionModel).trim(),
      visionPrompt: text(o.visionPrompt, d.ocr.visionPrompt).trim() || d.ocr.visionPrompt,
    },
    output: {
      format: pick(out.format, ['fountain', 'action'] as const, d.output.format),
      timestamps: typeof out.timestamps === 'boolean' ? out.timestamps : d.output.timestamps,
    },
  };
}

export function loadSettings(): ScribeSettings {
  const store = storage();
  if (!store) return normaliseSettings(null);
  try {
    const saved = store.getItem(STORAGE_KEY);
    return normaliseSettings(saved ? JSON.parse(saved) : null);
  } catch (err) {
    console.warn('[od-scribe] saved settings could not be read; using the defaults', err);
    return normaliseSettings(null);
  }
}

/** Store the settings. Throws, with the reason, when the device will not keep them. */
export function saveSettings(settings: ScribeSettings): void {
  const store = storage();
  if (!store) throw new Error('this device does not allow settings to be stored');
  const clean = normaliseSettings(settings);
  store.setItem(STORAGE_KEY, JSON.stringify(clean));
  for (const listener of listeners) {
    try {
      listener(clean);
    } catch (err) {
      console.warn('[od-scribe] a settings listener failed', err);
    }
  }
}

export function forgetSettings(): void {
  try {
    storage()?.removeItem(STORAGE_KEY);
  } catch (err) {
    console.warn('[od-scribe] could not delete the saved settings', err);
  }
  for (const listener of listeners) {
    try {
      listener(normaliseSettings(null));
    } catch (err) {
      console.warn('[od-scribe] a settings listener failed', err);
    }
  }
}

/** Hear about saved changes (the panel follows the settings screen). Returns the unsubscribe. */
export function subscribeSettings(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Problems that would stop a job, as translation keys under `settings.problems`, or empty. */
export function settingsProblems(settings: ScribeSettings): string[] {
  const problems: string[] = [];
  const isUrl = (value: string) => /^https?:\/\/[^\s/]+/i.test(value);
  if (settings.audio.engine === 'local' && !/^[\w.-]+\/[\w.-]+$/.test(settings.audio.localModel)) {
    problems.push('localModel');
  }
  if (settings.audio.engine === 'local' && settings.audio.localDevice === 'webgpu' && !runsOnGpu(settings.audio.localDtype)) {
    problems.push('gpuDtype');
  }
  if (settings.audio.engine === 'server') {
    if (!isUrl(settings.audio.serverUrl)) problems.push('serverUrl');
    if (!settings.audio.serverModel) problems.push('serverModel');
  }
  if (settings.ocr.engine === 'tesseract') {
    if (!/^[a-z_]{3,}(\+[a-z_]{3,})*$/i.test(settings.ocr.tesseractLanguages)) problems.push('tesseractLanguages');
    if (settings.ocr.tesseractDataUrl && !isUrl(settings.ocr.tesseractDataUrl)) problems.push('tesseractDataUrl');
  }
  if (settings.ocr.engine === 'vision') {
    if (!isUrl(settings.ocr.visionUrl)) problems.push('visionUrl');
    if (!settings.ocr.visionModel) problems.push('visionModel');
  }
  return problems;
}

/** The host part of a URL, for privacy wording ("goes to api.openai.com"). */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** True for a server on this machine, where nothing leaves the device. */
export function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /^127\./.test(host);
  } catch {
    return false;
  }
}
