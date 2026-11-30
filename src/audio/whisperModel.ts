/** Facts about Whisper checkpoints, shared by the worker and the main thread. */

/** English-only checkpoints (`*.en`) refuse a language or task argument. */
export function isEnglishOnly(modelId: string): boolean {
  return /\.en$/i.test(modelId);
}

/**
 * Weight formats that give correct results on the graphics processor. int8
 * (`q8`) runs there but transcribes garbage — seen with Whisper Tiny in
 * Chrome — so "Automatic" keeps q8 on the CPU, and the settings refuse q8 with
 * WebGPU chosen outright.
 */
export const GPU_DTYPES: readonly string[] = ['fp32', 'fp16', 'q4f16', 'q4'];

export function runsOnGpu(dtype: string): boolean {
  return GPU_DTYPES.includes(dtype);
}
