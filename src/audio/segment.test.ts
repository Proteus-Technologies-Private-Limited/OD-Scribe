import { describe, expect, it } from 'vitest';
import { downmix, MAX_SEGMENT_SECONDS, resample, SAMPLE_RATE, segmentAudio } from './segment';

/** Speech-like noise, with silent gaps at the given seconds (start, length). */
function recording(seconds: number, gaps: [number, number][] = []): Float32Array {
  const samples = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  let seed = 7;
  for (let i = 0; i < samples.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    samples[i] = ((seed / 0x7fffffff) * 2 - 1) * 0.3;
  }
  for (const [start, length] of gaps) samples.fill(0, Math.round(start * SAMPLE_RATE), Math.round((start + length) * SAMPLE_RATE));
  return samples;
}

const seconds = (samples: number) => samples / SAMPLE_RATE;

describe('segmentAudio', () => {
  it('keeps a short recording whole', () => {
    const audio = recording(12);
    expect(segmentAudio(audio)).toEqual([{ start: 0, end: audio.length, pauseBefore: false }]);
  });

  it('never makes a piece longer than Whisper can hear', () => {
    const pieces = segmentAudio(recording(125));
    expect(pieces.length).toBeGreaterThanOrEqual(5);
    for (const piece of pieces) expect(seconds(piece.end - piece.start)).toBeLessThanOrEqual(MAX_SEGMENT_SECONDS);
    // Contiguous: nothing is lost between pieces.
    for (let i = 1; i < pieces.length; i++) expect(pieces[i].start).toBe(pieces[i - 1].end);
    expect(pieces.at(-1)?.end).toBe(Math.round(125 * SAMPLE_RATE));
  });

  it('cuts in a pause near the limit rather than mid-word', () => {
    const [first, second] = segmentAudio(recording(50, [[26, 0.8]]));
    expect(seconds(first.end)).toBeGreaterThanOrEqual(26);
    expect(seconds(first.end)).toBeLessThanOrEqual(26.8);
    expect(second.pauseBefore).toBe(false);
  });

  it('starts a paragraph after a long pause', () => {
    const [, second] = segmentAudio(recording(50, [[25, 2]]));
    expect(second.pauseBefore).toBe(true);
  });

  it('drops pieces that are only silence, which Whisper would fill with invented words', () => {
    const audio = recording(70, [[28, 33]]);
    const pieces = segmentAudio(audio);
    for (const piece of pieces) {
      const slice = audio.subarray(piece.start, piece.end);
      expect(slice.some((v) => v !== 0)).toBe(true);
    }
  });

  it('gives nothing for silence', () => {
    expect(segmentAudio(new Float32Array(SAMPLE_RATE * 40))).toEqual([]);
  });
});

describe('downmix and resample', () => {
  it('averages channels', () => {
    expect([...downmix([new Float32Array([1, 0.5]), new Float32Array([0, 0.5])])]).toEqual([0.5, 0.5]);
    const mono = new Float32Array([0.1]);
    expect(downmix([mono])).toBe(mono);
  });

  it('resamples 48 kHz to 16 kHz by averaging', () => {
    const out = resample(new Float32Array([0, 0.3, 0.6, 0.9, 0.9, 0.9]), 48_000);
    expect(out).toHaveLength(2);
    expect(out[0]).toBeCloseTo(0.3);
    expect(out[1]).toBeCloseTo(0.9);
    const same = new Float32Array([1]);
    expect(resample(same, SAMPLE_RATE)).toBe(same);
  });
});
