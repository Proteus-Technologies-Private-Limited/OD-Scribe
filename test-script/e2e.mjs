#!/usr/bin/env node
/**
 * End-to-end check of OD Scribe in the real web app, in Google Chrome.
 *
 *   npm run build && node test-script/e2e.mjs [--headed] [--only=tesseract,pdf,vision,whisper,server,settings,phone]
 *                                [--device=auto|wasm|webgpu] [--dtype=q8|q4|fp16…]
 *
 * No server of our own: the built app in ./dist is served through request
 * interception on http://scribe.localhost, /api answers 503 (the editor works
 * on an unsaved script without a backend), and the two "servers" Scribe can
 * talk to — Ollama and a transcription API — are answered by the test, which
 * also checks what Scribe sent them. The on-device engines run for real:
 * Tesseract fetches its English data from cdn.jsdelivr.net and Whisper Tiny
 * its weights from huggingface.co (about 45 MB the first time), so this needs
 * the network.
 *
 * Checks, each in a fresh profile with its own settings:
 *   tesseract  a printed page (PNG) → text → inserted as screenplay elements,
 *              undone in one step
 *   pdf        a scanned PDF (an image-only page) → text, as Action paragraphs
 *   vision     Ollama: the page is sent as an image with the prompt; the answer
 *              is reviewed, edited and inserted
 *   whisper    a spoken WAV → Whisper Tiny on the device → transcript with times
 *   server     an OpenAI-compatible transcription server: the upload, the
 *              answer's segments, and an error shown to the writer
 *   settings   turning it on: the privacy statement, choosing servers and models,
 *              a refused combination, and what is saved
 *   phone      the panel fits a 390 px wide screen
 *
 * Fixtures and screenshots go to test-script/output/. Exits non-zero on the
 * first failure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'test-script', 'output', 'e2e');
const FIXTURES = path.join(ROOT, 'test-script', 'output', 'fixtures');
const ORIGIN = 'http://scribe.localhost';
const HEADED = process.argv.includes('--headed');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice('--only='.length).split(',').filter(Boolean);
const wanted = (name) => ONLY.length === 0 || ONLY.includes(name);
/** --device=wasm|webgpu|auto for the Whisper check (default auto). */
const DEVICE = (process.argv.find((a) => a.startsWith('--device=')) ?? '--device=auto').slice('--device='.length);
/** --dtype=q8|q4|fp16… for the Whisper check (default q8). */
const DTYPE = (process.argv.find((a) => a.startsWith('--dtype=')) ?? '--dtype=q8').slice('--dtype='.length);

/** Hosts the on-device engines download models and language data from. */
const DOWNLOAD_HOSTS = [/(^|\.)huggingface\.co$/, /(^|\.)hf\.co$/, /^cdn\.jsdelivr\.net$/];

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.txt': 'text/plain', '.dic': 'text/plain', '.aff': 'text/plain' };

const PAGE_LINES = ['INT. LIGHTHOUSE - NIGHT', '', 'The lamp turns slowly over the black sea.', '', 'MARA', 'Is anyone up there?'];

let step = 0;
function check(condition, message) {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`  ok ${++step} — ${message}`);
}

const SETTINGS = (patch) => ({
  audio: { engine: 'local', localModel: 'onnx-community/whisper-tiny', localRevision: '', localDtype: 'q8', localDevice: 'auto', serverUrl: 'https://transcribe.test/v1', serverKey: '', serverModel: 'whisper-1', language: 'en', ...patch.audio },
  ocr: { engine: 'tesseract', tesseractLanguages: 'eng', tesseractDataUrl: '', visionProvider: 'ollama', visionUrl: 'http://localhost:11434', visionKey: '', visionModel: 'qwen2.5vl:7b', visionPrompt: 'Transcribe this page exactly.', ...patch.ocr },
  output: { format: 'fountain', timestamps: false, ...patch.output },
});

/**
 * A fresh browser profile with the add-on turned on and `settings` saved, the
 * app served from ./dist, and `mocks` answering their URLs.
 */
async function newApp(browser, settings, { mocks = {}, viewport = { width: 1440, height: 900 }, mobile = false, turnedOn = true, openScript = true } = {}) {
  const context = await browser.newContext(mobile ? { viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport });
  if (turnedOn) {
    await context.addInitScript((saved) => {
      localStorage.setItem('opendraft:addons:preference:od-scribe', 'true');
      localStorage.setItem('od-scribe:settings', saved);
    }, JSON.stringify(settings));
  }
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    for (const [prefix, handler] of Object.entries(mocks)) {
      if (url.href.startsWith(prefix)) return handler(route);
    }
    if (url.origin === ORIGIN) {
      if (url.pathname.startsWith('/api/') || url.pathname === '/health') {
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"no backend in this test"}' });
      }
      let file = path.join(DIST, decodeURIComponent(url.pathname));
      if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
      return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] ?? 'application/octet-stream', body: fs.readFileSync(file) });
    }
    if (DOWNLOAD_HOSTS.some((host) => host.test(url.hostname))) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.text().includes('[od-scribe]')) console.log(`    (console ${msg.type()}: ${msg.text().slice(0, 300)})`);
  });
  if (!openScript) return { context, page, errors };
  await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded' });
  await page.locator('.welcome-choice-sample').click({ timeout: 30_000 });
  await page.locator('.ProseMirror .dialogue').first().waitFor({ timeout: 30_000 });
  // The cursor at the end of the script, where the text will go.
  await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.focus('end'));
  return { context, page, errors };
}

async function menu(page, ...labels) {
  await page.locator('.menu-item', { hasText: labels[0] }).first().click();
  await page.locator('.menu-dropdown-item', { hasText: labels[labels.length - 1] }).last().click();
}

/** Open a tool from the Tools menu, choose `file`, and wait for the review (or an error). */
async function runTool(page, menuLabel, buttonLabel, file, timeout = 360_000) {
  await menu(page, 'Tools', menuLabel);
  await page.locator('.od-scribe-panel').waitFor({ timeout: 10_000 });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: buttonLabel }).click();
  await (await chooser).setFiles(file);
  const done = page.locator('#od-scribe-text').or(page.locator('.od-scribe-panel .od-scribe-error')).or(page.locator('.od-scribe-review .od-scribe-hint'));
  await done.first().waitFor({ timeout });
  const error = page.locator('.od-scribe-panel .od-scribe-error');
  if (await error.count()) throw new Error(`FAILED: the panel showed an error: ${await error.first().innerText()}`);
  return page.locator('#od-scribe-text').inputValue();
}

const elements = (page, cls) =>
  page.evaluate((cls) => [...document.querySelectorAll(`.page .ProseMirror .${cls}`)].map((el) => el.textContent.trim()), cls);

/** A printed page, drawn in the browser, as PNG and JPEG bytes. */
async function makePageImages(browser) {
  const page = await browser.newPage();
  const images = await page.evaluate(async (lines) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1275;
    canvas.height = 1650;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#111';
    ctx.font = '40px "Courier New", monospace';
    lines.forEach((line, i) => ctx.fillText(line, 150, 220 + i * 60));
    const encode = (type) => canvas.toDataURL(type, 0.92).split(',')[1];
    return { png: encode('image/png'), jpeg: encode('image/jpeg'), width: canvas.width, height: canvas.height };
  }, PAGE_LINES);
  await page.close();
  return { png: Buffer.from(images.png, 'base64'), jpeg: Buffer.from(images.jpeg, 'base64'), width: images.width, height: images.height };
}

/** A one-page PDF holding nothing but a JPEG — what a scanner produces. */
function scannedPdf(jpeg, width, height) {
  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (chunk) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'latin1');
    parts.push(buffer);
    length += buffer.length;
  };
  const object = (n, body, stream) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\n`);
    if (stream) {
      push('stream\n');
      push(stream);
      push('\nendstream\n');
    }
    push('endobj\n');
  };
  const content = 'q 612 0 0 792 0 0 cm /Im0 Do Q';
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
  object(4, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  object(5, `<< /Length ${content.length} >>`, content);
  const xref = length;
  push(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

function spokenWav() {
  const file = path.join(FIXTURES, 'scene.wav');
  if (!fs.existsSync(file)) {
    execFileSync('say', ['-o', file, '--file-format=WAVE', '--data-format=LEI16@22050', 'Interior lighthouse, night. The lamp turns slowly. Mara climbs the stairs with a lantern.']);
  }
  return file;
}

const normalise = (text) => text.toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ');

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('No dist/: run npm run build first.');
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(FIXTURES, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: !HEADED });
  const allErrors = [];
  try {
    const images = await makePageImages(browser);
    const pngFile = path.join(FIXTURES, 'notes.png');
    const pdfFile = path.join(FIXTURES, 'scan.pdf');
    fs.writeFileSync(pngFile, images.png);
    fs.writeFileSync(pdfFile, scannedPdf(images.jpeg, images.width, images.height));

    // ── Tesseract on a printed page, as screenplay elements ──
    if (wanted('tesseract')) {
      console.log('tesseract');
      const { context, page, errors } = await newApp(browser, SETTINGS({}));
      const headingsBefore = await elements(page, 'scene-heading');
      const text = await runTool(page, 'Text from Image…', 'Choose image or PDF…', pngFile);
      console.log(`    recognised: ${JSON.stringify(text)}`);
      check(/LIGHTHOUSE/.test(text) && /lamp turns slowly/i.test(text), 'Tesseract reads the printed page');
      check(/\n\nMARA\nIs anyone up there/.test(text), 'the cue starts its own paragraph and keeps its dialogue under it');
      await page.screenshot({ path: path.join(OUT, 'tesseract-review.png') });
      check(!(await elements(page, 'scene-heading')).some((h) => /LIGHTHOUSE/.test(h)), 'nothing reaches the script before Insert');
      await page.getByRole('button', { name: 'Insert at Cursor' }).click();
      const headings = await elements(page, 'scene-heading');
      check(headings.some((h) => /LIGHTHOUSE/.test(h)), 'Insert adds the scene heading as a scene heading');
      check((await elements(page, 'character')).some((c) => /MARA/.test(c)), 'and the cue as a character');
      check(await page.locator('#od-scribe-text').count() === 0, 'the review closes after inserting');
      await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.undo());
      check(JSON.stringify(await elements(page, 'scene-heading')) === JSON.stringify(headingsBefore), 'one undo takes the whole insertion back');
      await page.screenshot({ path: path.join(OUT, 'tesseract-inserted.png') });
      allErrors.push(...errors);
      await context.close();
    }

    // ── A scanned PDF, as Action paragraphs ──
    if (wanted('pdf')) {
      console.log('pdf');
      const { context, page, errors } = await newApp(browser, SETTINGS({ output: { format: 'action' } }));
      const actionsBefore = (await elements(page, 'action')).length;
      const text = await runTool(page, 'Text from Image…', 'Choose image or PDF…', pdfFile);
      console.log(`    recognised: ${JSON.stringify(text)}`);
      check(/LIGHTHOUSE/.test(text), 'a scanned PDF (image-only page) is drawn and read');
      check(await page.getByRole('radio', { name: 'Action paragraphs' }).isChecked(), 'the saved insert format is preselected');
      await page.getByRole('button', { name: 'Insert at Cursor' }).click();
      const actions = await elements(page, 'action');
      check(actions.length >= actionsBefore + 3, `every paragraph went in as Action (${actions.length - actionsBefore} added)`);
      check(!(await elements(page, 'scene-heading')).some((h) => /LIGHTHOUSE/.test(h)), 'nothing was read as a heading');
      allErrors.push(...errors);
      await context.close();
    }

    // ── A vision model on Ollama ──
    if (wanted('vision')) {
      console.log('vision');
      const sent = [];
      const ollama = async (route) => {
        const body = JSON.parse(route.request().postData() ?? '{}');
        sent.push(body);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ message: { role: 'assistant', content: '```\nEXT. CLIFF - DAWN\n\nMara looks out to sea.\n```' } }),
        });
      };
      const { context, page, errors } = await newApp(browser, SETTINGS({ ocr: { engine: 'vision' } }), { mocks: { 'http://localhost:11434/api/chat': ollama } });
      const text = await runTool(page, 'Text from Image…', 'Choose image or PDF…', pngFile, 60_000);
      check(sent.length === 1, 'one request for one page');
      check(sent[0].model === 'qwen2.5vl:7b' && sent[0].stream === false, 'it asks the chosen model, without streaming');
      check(sent[0].messages?.[0]?.content === 'Transcribe this page exactly.', 'with the writer’s own instruction');
      const image = Buffer.from(sent[0].messages?.[0]?.images?.[0] ?? '', 'base64');
      check(image[0] === 0xff && image[1] === 0xd8, 'and the page as a JPEG image');
      check(text === 'EXT. CLIFF - DAWN\n\nMara looks out to sea.', 'the answer is unwrapped from its code fence');
      await page.locator('#od-scribe-text').fill('EXT. CLIFF - DAWN\n\nMara looks out to the grey sea.');
      await page.getByRole('button', { name: 'Insert at Cursor' }).click();
      check((await elements(page, 'action')).includes('Mara looks out to the grey sea.'), 'the writer’s correction is what goes in');
      allErrors.push(...errors);
      await context.close();
    }

    // ── Whisper on the device ──
    if (wanted('whisper')) {
      console.log('whisper (downloads Whisper Tiny the first time)');
      const { context, page, errors } = await newApp(browser, SETTINGS({ audio: { localDevice: DEVICE, localDtype: DTYPE }, output: { timestamps: true } }));
      const started = Date.now();
      const text = await runTool(page, 'Transcribe Audio File…', 'Choose audio file…', spokenWav(), 600_000);
      console.log(`    transcript (${Math.round((Date.now() - started) / 1000)} s): ${JSON.stringify(text)}`);
      const heard = normalise(text);
      check(heard.includes('lighthouse') && heard.includes('lamp'), 'Whisper transcribes the recording on the device');
      check(/^\[00:00\] /.test(text), 'with the time at the start of the paragraph');
      await page.getByRole('checkbox', { name: 'Start each paragraph with its time' }).uncheck();
      check(!/\[00:00\]/.test(await page.locator('#od-scribe-text').inputValue()), 'turning times off rebuilds the text without running again');
      await page.screenshot({ path: path.join(OUT, 'whisper-review.png') });
      await page.getByRole('radio', { name: 'Action paragraphs' }).check();
      await page.getByRole('button', { name: 'Insert at Cursor' }).click();
      check((await elements(page, 'action')).some((a) => normalise(a).includes('lantern')), 'the transcript is inserted');
      allErrors.push(...errors);
      await context.close();
    }

    // ── An OpenAI-compatible transcription server ──
    if (wanted('server')) {
      console.log('server');
      const uploads = [];
      let fail = false;
      const server = async (route) => {
        const request = route.request();
        uploads.push({ headers: request.headers(), body: request.postDataBuffer()?.toString('latin1') ?? '' });
        if (fail) {
          return route.fulfill({ status: 401, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"message":"Invalid API key"}}' });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ text: 'x', duration: 70, segments: [{ start: 0, end: 5, text: ' First line. ' }, { start: 65, end: 70, text: 'A minute later.' }] }),
        });
      };
      const settings = SETTINGS({ audio: { engine: 'server', serverKey: 'sk-test', serverModel: 'whisper-large-v3' }, output: { timestamps: true } });
      const { context, page, errors } = await newApp(browser, settings, { mocks: { 'https://transcribe.test/v1/audio/transcriptions': server } });
      const text = await runTool(page, 'Transcribe Audio File…', 'Choose audio file…', spokenWav(), 60_000);
      check(uploads[0].headers.authorization === 'Bearer sk-test', 'the key goes as a bearer token');
      check(/name="model"\r\n\r\nwhisper-large-v3/.test(uploads[0].body), 'with the chosen model name');
      check(/filename="scene\.wav"/.test(uploads[0].body) && /name="language"\r\n\r\nen/.test(uploads[0].body), 'the file and the language are uploaded');
      check(text === '[00:00] First line.\n\n[01:05] A minute later.', 'segment times from the server become timestamps');
      await page.getByRole('button', { name: 'Discard' }).click();
      fail = true;
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Choose audio file…' }).click();
      await (await chooser).setFiles(spokenWav());
      const error = page.locator('.od-scribe-panel .od-scribe-error');
      await error.waitFor({ timeout: 30_000 });
      check(/API key/.test(await error.innerText()) && /Invalid API key/.test(await error.innerText()), 'a refused key is explained, with the server’s own words');
      allErrors.push(...errors);
      await context.close();
    }

    // ── Turning it on: the privacy statement and the model settings ──
    if (wanted('settings')) {
      console.log('settings');
      const { context, page, errors } = await newApp(browser, null, { turnedOn: false, openScript: false });
      await page.goto(ORIGIN + '/settings', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /^Add-ons/ }).first().click();
      await page.locator('.addon-item', { hasText: 'Scribe' }).getByRole('switch').click();
      const dialog = page.locator('.addon-privacy');
      await dialog.waitFor({ timeout: 10_000 });
      check(/huggingface\.co/.test(await dialog.innerText()) && /server address you enter/.test(await dialog.innerText()), 'turning it on shows where files and downloads can go');
      // Choose a vision model on an OpenAI-compatible server, by name.
      await page.getByLabel('Engine', { exact: true }).first().selectOption('vision');
      await page.getByLabel('Server type').selectOption('openai');
      await page.locator('#od-scribe-vision-model').fill('gpt-4.1-mini');
      check(/api\.openai\.com/.test(await page.locator('.od-scribe-settings').innerText()), 'the settings say which host files would go to');
      // A Whisper model of the writer's own, on the GPU with q8: refused, with the reason.
      await page.locator('#od-scribe-whisper').selectOption('__custom__');
      await page.locator('#od-scribe-whisper-id').fill('onnx-community/whisper-small.en');
      await page.locator('#od-scribe-device').selectOption('webgpu');
      await page.locator('#od-scribe-dtype').selectOption('q8');
      await page.screenshot({ path: path.join(OUT, 'settings.png'), fullPage: true });
      await page.getByRole('button', { name: 'Turn On' }).click();
      const refused = page.locator('.od-scribe-settings .addon-error');
      await refused.waitFor({ timeout: 5000 });
      check(/graphics processor/.test(await refused.innerText()), 'q8 on the graphics processor is refused before turning on');
      await page.locator('#od-scribe-dtype').selectOption('q4');
      await page.getByRole('button', { name: 'Turn On' }).click();
      await page.locator('.addon-privacy').waitFor({ state: 'detached', timeout: 10_000 });
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('od-scribe:settings') ?? 'null'));
      check(saved?.ocr?.engine === 'vision' && saved.ocr.visionProvider === 'openai' && saved.ocr.visionModel === 'gpt-4.1-mini', 'the chosen vision server and model are saved');
      check(saved?.audio?.localModel === 'onnx-community/whisper-small.en' && saved.audio.localDevice === 'webgpu' && saved.audio.localDtype === 'q4', 'the writer’s own Whisper model, device and weights are saved');
      check(await page.locator('.addon-item', { hasText: 'Scribe' }).getByRole('switch').isChecked(), 'the add-on is on');
      allErrors.push(...errors);
      await context.close();
    }

    // ── Phone size ──
    if (wanted('phone')) {
      console.log('phone');
      const { context, page, errors } = await newApp(browser, SETTINGS({}), { viewport: { width: 390, height: 844 }, mobile: true });
      // The phone layout keeps the menus in its own drawer; open the panel the way its menu command does.
      await page.evaluate(() => document.dispatchEvent(new CustomEvent('plugin-panel:open', { detail: { panelId: 'od-scribe-panel' } })));
      await page.locator('.od-scribe-panel').waitFor({ timeout: 10_000 });
      const fit = await page.evaluate(() => {
        const panel = document.querySelector('.od-scribe-panel');
        const body = document.querySelector('.od-scribe-body');
        const box = panel.getBoundingClientRect();
        return { overflow: body.scrollWidth - body.clientWidth, right: box.right, width: window.innerWidth };
      });
      await page.screenshot({ path: path.join(OUT, 'phone.png') });
      check(fit.overflow <= 0, `the panel has no sideways scrolling at 390 px (${fit.overflow})`);
      check(fit.right <= fit.width + 1, 'and stays on the screen');
      allErrors.push(...errors);
      await context.close();
    }

    const own = allErrors.filter((e) => /scribe/i.test(e));
    check(own.length === 0, `no uncaught errors from Scribe${own.length ? `: ${own.join(' | ')}` : ''}`);
    if (allErrors.length) console.log(`  (other page errors: ${allErrors.slice(0, 5).join(' | ')})`);
    console.log(`\nAll ${step} checks passed. Screenshots in ${path.relative(ROOT, OUT)}/`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
