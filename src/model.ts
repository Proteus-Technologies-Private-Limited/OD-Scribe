/**
 * What OD Scribe knows about engines and models: ids, the model presets the
 * settings screen offers, and the file types each tool takes.
 *
 * Every preset is only a suggestion. Each engine also takes a model the writer
 * names themselves — any Whisper-architecture ONNX model on Hugging Face for
 * on-device transcription, any model a server offers for the server engines —
 * so a better or smaller model can be used the day it is published, without a
 * new release of the plugin.
 */

export const PLUGIN_ID = 'od-scribe';
export const PANEL_ID = 'od-scribe-panel';

/** The two tools the panel offers. */
export type ScribeTool = 'image' | 'audio';

// ── Transcription ──

export type AudioEngine = 'local' | 'server';
/** ONNX weight formats transformers.js can load; `q4f16` and `fp16` want WebGPU. */
export type LocalDtype = 'q4' | 'q8' | 'q4f16' | 'fp16' | 'fp32';
export type LocalDevice = 'auto' | 'wasm' | 'webgpu';

export interface WhisperPreset {
  /** Hugging Face repository id. */
  id: string;
  label: string;
  /** Download size in MB for each weight format offered, measured from the repository. */
  sizes: Partial<Record<LocalDtype, number>>;
  /** Large enough that a phone or tablet is likely to run out of memory. */
  desktopOnly?: boolean;
  /** Only understands English. */
  englishOnly?: boolean;
}

/**
 * Whisper models published in ONNX form by onnx-community. Sizes are the
 * encoder plus merged decoder, from the Hugging Face tree API (November 2026).
 */
export const WHISPER_PRESETS: readonly WhisperPreset[] = [
  { id: 'onnx-community/whisper-tiny', label: 'Whisper Tiny', sizes: { q8: 41, q4: 96, fp16: 76 } },
  { id: 'onnx-community/whisper-base', label: 'Whisper Base', sizes: { q8: 77, q4: 142, fp16: 146 } },
  { id: 'onnx-community/whisper-small', label: 'Whisper Small', sizes: { q8: 249, q4: 299, fp16: 485 }, desktopOnly: true },
  {
    id: 'onnx-community/whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo',
    sizes: { q4: 759, q4f16: 563, q8: 1085, fp16: 1619 },
    desktopOnly: true,
  },
  { id: 'onnx-community/whisper-tiny.en', label: 'Whisper Tiny (English)', sizes: { q8: 41, q4: 96, fp16: 76 }, englishOnly: true },
  { id: 'onnx-community/whisper-base.en', label: 'Whisper Base (English)', sizes: { q8: 77, q4: 142, fp16: 146 }, englishOnly: true },
];

export const LOCAL_DTYPES: readonly LocalDtype[] = ['q8', 'q4', 'q4f16', 'fp16', 'fp32'];

export function findWhisperPreset(id: string): WhisperPreset | undefined {
  return WHISPER_PRESETS.find((p) => p.id === id);
}

/** Server engine presets: where a transcription server usually listens. */
export const AUDIO_SERVER_EXAMPLES = [
  { label: 'OpenAI', url: 'https://api.openai.com/v1', model: 'whisper-1' },
  { label: 'Groq', url: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  { label: 'whisper.cpp server', url: 'http://127.0.0.1:8080/v1', model: 'whisper-1' },
  { label: 'Speaches (faster-whisper)', url: 'http://localhost:8000/v1', model: 'Systran/faster-whisper-small' },
] as const;

// ── OCR ──

export type OcrEngine = 'tesseract' | 'vision';
export type VisionProvider = 'ollama' | 'openai';

/** Tesseract language packs offered in the list; any other code can be typed in. */
export const TESSERACT_LANGUAGES: readonly { code: string; label: string }[] = [
  { code: 'eng', label: 'English' },
  { code: 'fra', label: 'Français' },
  { code: 'deu', label: 'Deutsch' },
  { code: 'spa', label: 'Español' },
  { code: 'ita', label: 'Italiano' },
  { code: 'por', label: 'Português' },
  { code: 'nld', label: 'Nederlands' },
  { code: 'pol', label: 'Polski' },
  { code: 'hin', label: 'हिन्दी' },
  { code: 'jpn', label: '日本語' },
];

/** Vision models known to read handwriting well; any other the server has can be typed in. */
export const VISION_MODEL_EXAMPLES: Record<VisionProvider, readonly string[]> = {
  ollama: ['qwen2.5vl:7b', 'qwen2.5vl:3b', 'llama3.2-vision', 'gemma3:12b', 'minicpm-v'],
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
};

export const DEFAULT_VISION_PROMPT =
  'Transcribe all of the text in this image exactly as written, including handwriting. ' +
  'Keep the original line breaks and paragraphs. Do not describe the image, add commentary, ' +
  'or correct spelling. If a word is illegible, write [illegible]. Output only the transcribed text.';

// ── Files ──

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'heif', 'tif', 'tiff'];
export const PDF_EXTENSIONS = ['pdf'];
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'webm', 'mp4'];

export function extensionOf(name: string): string {
  const match = /\.([^.\\/]+)$/.exec(name);
  return match ? match[1].toLowerCase() : '';
}

/** MIME type for an audio file, for the server upload. */
export function audioMimeType(name: string): string {
  switch (extensionOf(name)) {
    case 'mp3': return 'audio/mpeg';
    case 'wav': return 'audio/wav';
    case 'm4a': case 'mp4': return 'audio/mp4';
    case 'aac': return 'audio/aac';
    case 'ogg': case 'oga': return 'audio/ogg';
    case 'opus': return 'audio/opus';
    case 'flac': return 'audio/flac';
    case 'webm': return 'audio/webm';
    default: return 'application/octet-stream';
  }
}

/** MIME type for an image, for decoding and for a vision model's data URL. */
export function imageMimeType(name: string): string {
  switch (extensionOf(name)) {
    case 'png': return 'image/png';
    case 'jpg': case 'jpeg': return 'image/jpeg';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    case 'bmp': return 'image/bmp';
    case 'heic': return 'image/heic';
    case 'heif': return 'image/heif';
    case 'tif': case 'tiff': return 'image/tiff';
    default: return 'application/octet-stream';
  }
}
