/**
 * The server engines' requests and answers, against a fake fetch: the shapes
 * Ollama and OpenAI-compatible servers expect, and the messages a writer sees
 * when one says no.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerTranslations } from './i18n';
import { DEFAULT_SETTINGS, type OcrSettings } from './settings';
import { listServerModels, normaliseBaseUrl } from './http';
import { parseTranscription, transcribeOnServer, transcriptionEndpoint } from './audio/server';
import { visionEndpoint, visionRequest, visionText } from './ocr/vision';

interface Call {
  url: string;
  init?: RequestInit;
}
let calls: Call[] = [];
let answers: Response[] = [];

beforeEach(() => {
  registerTranslations();
  calls = [];
  answers = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = answers.shift();
    if (!next) throw new TypeError('Failed to fetch');
    return next;
  });
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const audioSettings = { ...DEFAULT_SETTINGS.audio, engine: 'server' as const, serverUrl: 'https://api.example.com/v1/', serverKey: ' sk-1 ', serverModel: 'whisper-1', language: 'fr' };
const run = () => transcribeOnServer(new Uint8Array([1, 2, 3]).buffer, 'take.m4a', audioSettings, new AbortController().signal, () => {});

describe('normaliseBaseUrl', () => {
  it('accepts an address with a trailing slash or a pasted endpoint', () => {
    expect(normaliseBaseUrl('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1');
    expect(normaliseBaseUrl('http://localhost:11434/api/chat')).toBe('http://localhost:11434');
    expect(normaliseBaseUrl(' https://x/v1/audio/transcriptions ')).toBe('https://x/v1');
  });
});

describe('transcription server', () => {
  it('posts the file, model, language and key, and reads segment times', async () => {
    answers.push(json({ text: 'ignored', duration: 30, segments: [{ start: 0, end: 4, text: ' Bonjour. ' }, { start: 6, end: 9, text: 'Ça va ?' }] }));
    const result = await run();
    expect(calls[0].url).toBe('https://api.example.com/v1/audio/transcriptions');
    const form = calls[0].init?.body as FormData;
    expect(form.get('model')).toBe('whisper-1');
    expect(form.get('language')).toBe('fr');
    expect(form.get('response_format')).toBe('verbose_json');
    expect((form.get('file') as File).name).toBe('take.m4a');
    expect((form.get('file') as File).type).toBe('audio/mp4');
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-1');
    expect(result.segments.map((s) => s.text)).toEqual(['Bonjour.', 'Ça va ?']);
    expect(result.segments[1].pauseBefore).toBe(true);
  });

  it('asks again for plain json when a server refuses verbose_json', async () => {
    answers.push(json({ error: { message: 'unsupported response_format' } }, 400), json({ text: 'Hello there.' }));
    const result = await run();
    expect(calls).toHaveLength(2);
    expect((calls[1].init?.body as FormData).get('response_format')).toBe('json');
    expect(result.segments).toEqual([{ start: 0, end: 0, text: 'Hello there.' }]);
  });

  it('explains a file that is too large', async () => {
    answers.push(new Response('too big', { status: 413 }));
    await expect(run()).rejects.toThrow(/too large/);
  });

  it('points at the key when the server refuses it', async () => {
    answers.push(json({ error: { message: 'Incorrect API key provided' } }, 401));
    await expect(run()).rejects.toThrow(/API key.*Incorrect API key provided/);
  });

  it('says the server could not be reached, naming it', async () => {
    await expect(run()).rejects.toThrow(/Could not reach api\.example\.com/);
  });

  it('reads a plain-text answer', () => {
    expect(parseTranscription({ text: '  Just text. ' }).segments).toEqual([{ start: 0, end: 0, text: 'Just text.' }]);
    expect(parseTranscription(null).segments).toEqual([]);
  });

  it('builds its endpoint from the base address', () => {
    expect(transcriptionEndpoint('http://127.0.0.1:8080/v1/')).toBe('http://127.0.0.1:8080/v1/audio/transcriptions');
  });
});

describe('vision server', () => {
  const ollama: OcrSettings = { ...DEFAULT_SETTINGS.ocr, engine: 'vision', visionProvider: 'ollama', visionUrl: 'http://localhost:11434/', visionModel: 'qwen2.5vl:7b' };
  const openai: OcrSettings = { ...ollama, visionProvider: 'openai', visionUrl: 'https://api.openai.com/v1', visionModel: 'gpt-4o-mini' };

  it('sends the image the way each kind of server expects', () => {
    expect(visionEndpoint(ollama)).toBe('http://localhost:11434/api/chat');
    expect(visionEndpoint(openai)).toBe('https://api.openai.com/v1/chat/completions');
    expect(visionRequest(ollama, 'AAAA')).toMatchObject({ model: 'qwen2.5vl:7b', stream: false, messages: [{ role: 'user', images: ['AAAA'] }] });
    const body = visionRequest(openai, 'AAAA') as { messages: { content: { type: string; image_url?: { url: string } }[] }[] };
    expect(body.messages[0].content[1].image_url?.url).toBe('data:image/jpeg;base64,AAAA');
    expect(body.messages[0].content[0]).toMatchObject({ type: 'text', text: openai.visionPrompt });
  });

  it('reads the answer, unwrapping a code fence', () => {
    expect(visionText(ollama, { message: { content: '```\nINT. BARN - DAY\n```' } })).toBe('INT. BARN - DAY');
    expect(visionText(openai, { choices: [{ message: { content: ' Hello ' } }] })).toBe('Hello');
    expect(visionText(openai, { choices: [{ message: { content: [{ type: 'text', text: 'Part ' }, { type: 'text', text: 'two' }] } }] })).toBe('Part two');
    expect(visionText(openai, {})).toBe('');
  });

  it('lists the models a server has', async () => {
    answers.push(json({ models: [{ name: 'qwen2.5vl:7b' }, { name: 'llama3.2-vision:latest' }] }));
    await expect(listServerModels('ollama', 'http://localhost:11434', '', new AbortController().signal)).resolves.toEqual(['qwen2.5vl:7b', 'llama3.2-vision:latest']);
    expect(calls[0].url).toBe('http://localhost:11434/api/tags');
    answers.push(json({ data: [{ id: 'whisper-1' }, { id: 7 }] }));
    await expect(listServerModels('openai', 'https://api.openai.com/v1', 'k', new AbortController().signal)).resolves.toEqual(['whisper-1']);
  });
});
