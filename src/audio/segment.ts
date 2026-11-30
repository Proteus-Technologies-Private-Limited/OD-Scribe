/**
 * Cut a recording into pieces Whisper can take — it hears at most 30 seconds
 * at a time — at the quietest moment near each limit, so a word is not sliced
 * in half at the seam the way fixed 30-second windows would.
 *
 * Pure functions over 16 kHz mono samples, so they are tested without audio.
 */

export const SAMPLE_RATE = 16_000;
/** Whisper's window. */
export const MAX_SEGMENT_SECONDS = 30;
/** How far back from the limit to look for a pause. */
const SEARCH_SECONDS = 6;
/** Energy is measured over windows this long. */
const FRAME_SECONDS = 0.02;
/** A pause at least this long at the cut starts a new paragraph. */
export const PARAGRAPH_PAUSE_SECONDS = 1.2;
/** A frame this quiet (RMS) counts as silence. */
const SILENCE_RMS = 0.01;

export interface AudioSegment {
  /** First sample (inclusive). */
  start: number;
  /** Last sample (exclusive). */
  end: number;
  /** The cut before it fell in a pause long enough to start a paragraph. */
  pauseBefore: boolean;
}

function rms(samples: Float32Array, from: number, to: number): number {
  let sum = 0;
  const end = Math.min(to, samples.length);
  for (let i = from; i < end; i++) sum += samples[i] * samples[i];
  const n = end - from;
  return n > 0 ? Math.sqrt(sum / n) : 0;
}

/**
 * Where to cut between `from` and `limit`: the middle of the quietest stretch
 * in the last few seconds before `limit`. Returns the cut and how long the
 * silence there lasts, in seconds.
 */
export function findCut(samples: Float32Array, from: number, limit: number, rate = SAMPLE_RATE): { at: number; silence: number } {
  const frame = Math.max(1, Math.round(FRAME_SECONDS * rate));
  const searchFrom = Math.max(from + frame, limit - Math.round(SEARCH_SECONDS * rate));
  let best = limit;
  let bestEnergy = Infinity;
  for (let at = searchFrom; at + frame <= limit; at += frame) {
    const energy = rms(samples, at, at + frame);
    if (energy < bestEnergy) {
      bestEnergy = energy;
      best = at + Math.floor(frame / 2);
    }
  }
  // Measure the run of silent frames around the cut.
  let silentFrames = 0;
  if (bestEnergy <= SILENCE_RMS) {
    for (let at = best - Math.floor(frame / 2); at >= from && rms(samples, at, at + frame) <= SILENCE_RMS; at -= frame) silentFrames++;
    for (let at = best + Math.ceil(frame / 2); at + frame <= samples.length && rms(samples, at, at + frame) <= SILENCE_RMS; at += frame) silentFrames++;
  }
  return { at: best, silence: (silentFrames * frame) / rate };
}

/** Split the whole recording into pieces of at most 30 seconds. */
export function segmentAudio(samples: Float32Array, rate = SAMPLE_RATE): AudioSegment[] {
  const max = Math.round(MAX_SEGMENT_SECONDS * rate);
  const segments: AudioSegment[] = [];
  let start = 0;
  let pauseBefore = false;
  while (start < samples.length) {
    const limit = start + max;
    if (limit >= samples.length) {
      segments.push({ start, end: samples.length, pauseBefore });
      break;
    }
    const cut = findCut(samples, start, limit, rate);
    const end = Math.max(start + 1, cut.at);
    segments.push({ start, end, pauseBefore });
    pauseBefore = cut.silence >= PARAGRAPH_PAUSE_SECONDS;
    start = end;
  }
  // A piece that is all silence would only make Whisper invent words.
  return segments.filter((s) => rms(samples, s.start, s.end) > SILENCE_RMS / 4);
}

/** Average channels into one, as Whisper expects. */
export function downmix(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const length = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(length);
  for (const channel of channels) {
    for (let i = 0; i < length; i++) out[i] += channel[i];
  }
  for (let i = 0; i < length; i++) out[i] /= channels.length;
  return out;
}

/**
 * Resample by averaging each output sample's span of input (a box filter),
 * for web views that refuse to decode straight to 16 kHz. Good enough for
 * speech, which Whisper hears band-limited to 8 kHz anyway.
 */
export function resample(samples: Float32Array, fromRate: number, toRate = SAMPLE_RATE): Float32Array {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const length = Math.floor(samples.length / ratio);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const from = Math.floor(i * ratio);
    const to = Math.min(samples.length, Math.max(from + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = from; j < to; j++) sum += samples[j];
    out[i] = sum / (to - from);
  }
  return out;
}
