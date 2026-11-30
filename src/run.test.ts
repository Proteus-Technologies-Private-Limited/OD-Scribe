import { beforeEach, describe, expect, it } from 'vitest';
import { registerTranslations } from './i18n';
import { acceptedExtensions, fileProblem, resultText, toolProblems } from './run';
import { DEFAULT_SETTINGS, normaliseSettings } from './settings';
import { audioMimeType, findWhisperPreset, imageMimeType, WHISPER_PRESETS } from './model';
import { fitScale, isPdf } from './ocr/pages';
import { isEnglishOnly } from './audio/whisperModel';

beforeEach(() => registerTranslations());

const file = (name: string, bytes = [1]) => ({ name, bytes: new Uint8Array(bytes).buffer });

describe('fileProblem', () => {
  it('accepts what each tool reads', () => {
    expect(fileProblem('image', file('notes.JPG'))).toBeNull();
    expect(fileProblem('image', file('scan.pdf'))).toBeNull();
    expect(fileProblem('audio', file('interview.m4a'))).toBeNull();
    // No extension: let the engine judge.
    expect(fileProblem('audio', file('recording'))).toBeNull();
  });

  it('turns away the wrong kind of file, since phone pickers ignore filters', () => {
    expect(fileProblem('audio', file('notes.png'))).toBe('“notes.png” is not an audio file.');
    expect(fileProblem('image', file('take.wav'))).toBe('“take.wav” is not an image or a PDF.');
    expect(fileProblem('image', file('empty.png', []))).toBe('The file is empty.');
  });

  it('offers the dialog every extension it accepts', () => {
    expect(acceptedExtensions('image')).toEqual(expect.arrayContaining(['png', 'jpg', 'pdf', 'heic']));
    expect(acceptedExtensions('audio')).toEqual(expect.arrayContaining(['mp3', 'wav', 'm4a']));
  });
});

describe('toolProblems', () => {
  it('reports only the settings the tool uses', () => {
    const s = normaliseSettings({ audio: { engine: 'server', serverUrl: '' }, ocr: { engine: 'vision', visionModel: '' } });
    expect(toolProblems('audio', s)).toEqual([expect.stringContaining('transcription server’s address')]);
    expect(toolProblems('image', s)).toEqual([expect.stringContaining('vision model')]);
    expect(toolProblems('image', DEFAULT_SETTINGS)).toEqual([]);
  });
});

describe('resultText', () => {
  it('rebuilds a transcript with or without times', () => {
    const result = { tool: 'audio' as const, transcript: { segments: [{ start: 65, end: 70, text: 'Cut.' }] } };
    expect(resultText(result, true)).toBe('[01:05] Cut.');
    expect(resultText(result, false)).toBe('Cut.');
    expect(resultText({ tool: 'image', ocr: { pages: ['A', 'B'] } }, true)).toBe('A\n\nB');
  });
});

describe('files and models', () => {
  it('knows a PDF by its name or its first bytes', () => {
    expect(isPdf('scan.PDF', new ArrayBuffer(0))).toBe(true);
    expect(isPdf('download', new TextEncoder().encode('%PDF-1.7').buffer)).toBe(true);
    expect(isPdf('photo.png', new Uint8Array([0x89, 0x50]).buffer)).toBe(false);
  });

  it('fits pages inside the OCR size without enlarging small ones too far', () => {
    expect(fitScale(1000, 500, 3300)).toBe(2);
    expect(fitScale(6600, 3000, 3300)).toBe(0.5);
    expect(fitScale(612, 792, 3300, 300 / 72)).toBeCloseTo(300 / 72);
  });

  it('has MIME types for the upload and the image decoder', () => {
    expect(audioMimeType('a.MP3')).toBe('audio/mpeg');
    expect(audioMimeType('a.xyz')).toBe('application/octet-stream');
    expect(imageMimeType('a.jpeg')).toBe('image/jpeg');
  });

  it('offers presets whose ids look like Hugging Face repositories, each with a size', () => {
    for (const preset of WHISPER_PRESETS) {
      expect(preset.id).toMatch(/^[\w.-]+\/[\w.-]+$/);
      expect(Object.keys(preset.sizes).length).toBeGreaterThan(0);
    }
    expect(findWhisperPreset(DEFAULT_SETTINGS.audio.localModel)).toBeDefined();
  });

  it('spots English-only checkpoints, which refuse a language argument', () => {
    expect(isEnglishOnly('onnx-community/whisper-base.en')).toBe(true);
    expect(isEnglishOnly('onnx-community/whisper-base')).toBe(false);
  });
});
