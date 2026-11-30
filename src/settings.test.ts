import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  forgetSettings,
  hostOf,
  isLoopback,
  loadSettings,
  normaliseSettings,
  saveSettings,
  settingsProblems,
  subscribeSettings,
} from './settings';

beforeEach(() => localStorage.clear());

describe('normaliseSettings', () => {
  it('gives the defaults for nothing, or for garbage', () => {
    expect(normaliseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normaliseSettings('nonsense')).toEqual(DEFAULT_SETTINGS);
    expect(normaliseSettings({ audio: 42, ocr: [] })).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps every valid choice, including a model of the writer’s own', () => {
    const chosen = normaliseSettings({
      audio: { engine: 'local', localModel: ' someone/whisper-medium-onnx ', localDtype: 'q4f16', localDevice: 'webgpu', language: 'FR' },
      ocr: { engine: 'vision', visionProvider: 'openai', visionModel: 'gpt-4o-mini' },
      output: { format: 'action', timestamps: true },
    });
    expect(chosen.audio).toMatchObject({ localModel: 'someone/whisper-medium-onnx', localDtype: 'q4f16', localDevice: 'webgpu', language: 'fr' });
    expect(chosen.ocr).toMatchObject({ engine: 'vision', visionProvider: 'openai', visionModel: 'gpt-4o-mini' });
    expect(chosen.output).toEqual({ format: 'action', timestamps: true });
  });

  it('replaces values that are not allowed with the default, one by one', () => {
    const odd = normaliseSettings({ audio: { engine: 'cloud', localDtype: 'int3' }, output: { format: 'pdf', timestamps: 'yes' } });
    expect(odd.audio.engine).toBe('local');
    expect(odd.audio.localDtype).toBe('q8');
    expect(odd.output).toEqual(DEFAULT_SETTINGS.output);
  });

  it('never leaves the prompt or the model empty', () => {
    const blank = normaliseSettings({ audio: { localModel: '  ' }, ocr: { visionPrompt: '' } });
    expect(blank.audio.localModel).toBe(DEFAULT_SETTINGS.audio.localModel);
    expect(blank.ocr.visionPrompt).toBe(DEFAULT_SETTINGS.ocr.visionPrompt);
  });
});

describe('saving', () => {
  it('round-trips through this device’s storage and tells listeners', () => {
    const heard: string[] = [];
    const stop = subscribeSettings((s) => heard.push(s.audio.serverModel));
    saveSettings({ ...DEFAULT_SETTINGS, audio: { ...DEFAULT_SETTINGS.audio, engine: 'server', serverModel: 'whisper-large-v3' } });
    expect(loadSettings().audio).toMatchObject({ engine: 'server', serverModel: 'whisper-large-v3' });
    forgetSettings();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    stop();
    expect(heard).toEqual(['whisper-large-v3', DEFAULT_SETTINGS.audio.serverModel]);
  });

  it('falls back to the defaults when what is stored cannot be read', () => {
    localStorage.setItem('od-scribe:settings', '{not json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('settingsProblems', () => {
  it('finds nothing wrong with the defaults', () => {
    expect(settingsProblems(DEFAULT_SETTINGS)).toEqual([]);
  });

  it('checks only the engine each tool uses', () => {
    const s = normaliseSettings({
      audio: { engine: 'server', serverUrl: 'not a url', serverModel: '' },
      ocr: { engine: 'vision', visionUrl: 'localhost:11434', visionModel: '' },
    });
    expect(settingsProblems(s)).toEqual(['serverUrl', 'serverModel', 'visionUrl', 'visionModel']);
  });

  it('wants a Hugging Face id and Tesseract codes in the right shape', () => {
    const s = normaliseSettings({ audio: { localModel: 'whisper' }, ocr: { tesseractLanguages: 'english, french', tesseractDataUrl: 'ftp://x' } });
    expect(settingsProblems(s)).toEqual(['localModel', 'tesseractLanguages', 'tesseractDataUrl']);
    expect(settingsProblems(normaliseSettings({ ocr: { tesseractLanguages: 'eng+fra+chi_sim' } }))).toEqual([]);
  });
});

describe('where files go', () => {
  it('treats only this computer as on the device', () => {
    expect(isLoopback('http://localhost:11434')).toBe(true);
    expect(isLoopback('http://127.0.0.1:8080/v1')).toBe(true);
    expect(isLoopback('http://[::1]:8000')).toBe(true);
    expect(isLoopback('http://192.168.1.20:11434')).toBe(false);
    expect(isLoopback('https://api.openai.com/v1')).toBe(false);
    expect(isLoopback('garbage')).toBe(false);
  });

  it('names the host', () => {
    expect(hostOf('https://api.groq.com/openai/v1')).toBe('api.groq.com');
    expect(hostOf('nonsense')).toBe('nonsense');
  });
});

describe('weights on the graphics processor', () => {
  it('refuses q8 with WebGPU chosen outright, which transcribes garbage', () => {
    const gpu = (localDtype: string) => normaliseSettings({ audio: { localDevice: 'webgpu', localDtype } });
    expect(settingsProblems(gpu('q8'))).toEqual(['gpuDtype']);
    expect(settingsProblems(gpu('q4'))).toEqual([]);
    expect(settingsProblems(gpu('fp16'))).toEqual([]);
    // Automatic simply keeps q8 on the CPU.
    expect(settingsProblems(normaliseSettings({ audio: { localDevice: 'auto', localDtype: 'q8' } }))).toEqual([]);
  });
});
