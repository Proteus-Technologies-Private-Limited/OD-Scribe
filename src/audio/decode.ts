/**
 * Turn an audio file into 16 kHz mono samples, the form Whisper takes.
 *
 * Decoding through an OfflineAudioContext running at 16 kHz makes the browser
 * resample while it decodes, so a long recording never exists in memory at
 * its original 44.1 or 48 kHz — an hour of stereo would be about 1.3 GB of
 * floats that way, against about 230 MB at 16 kHz mono.
 */
import { t } from '@core/i18n';
import { downmix, resample, SAMPLE_RATE } from './segment';
import { throwIfCancelled } from '../jobs';

/** Longest recording transcribed on the device; longer ones should use a server. */
export const MAX_LOCAL_SECONDS = 3 * 60 * 60;

export async function decodeAudio(bytes: ArrayBuffer, signal: AbortSignal): Promise<{ samples: Float32Array; duration: number }> {
  const Offline =
    (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext ??
    (globalThis as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Offline) throw new Error(t('od-scribe:errors.noAudioDecoder'));

  let context: OfflineAudioContext;
  try {
    context = new Offline(1, 1, SAMPLE_RATE);
  } catch (err) {
    // Some web views only run audio contexts at 22.05 kHz and up.
    console.info('[od-scribe] no 16 kHz audio context here; decoding at 48 kHz and resampling', err);
    context = new Offline(1, 1, 48_000);
  }
  let buffer: AudioBuffer;
  try {
    // decodeAudioData detaches the buffer it is given; the caller's copy stays usable.
    buffer = await context.decodeAudioData(bytes.slice(0));
  } catch (err) {
    console.warn('[od-scribe] audio decoding failed', err);
    throw new Error(t('od-scribe:errors.audioUndecodable'));
  }
  throwIfCancelled(signal);
  if (buffer.duration > MAX_LOCAL_SECONDS) {
    throw new Error(t('od-scribe:errors.audioTooLong', { hours: MAX_LOCAL_SECONDS / 3600 }));
  }
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  return { samples: resample(downmix(channels), buffer.sampleRate), duration: buffer.duration };
}
