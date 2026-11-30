# OD Scribe

An [OpenDraft](https://github.com/Proteus-Technologies-Private-Limited/OpenDraft)
add-on that turns **photos and scans of notes** and **audio recordings** into
text in your script, with the OCR and transcription **engine and model you
choose**.

It was written in answer to
[discussion #312](https://github.com/Proteus-Technologies-Private-Limited/OpenDraft/discussions/312).

## What it does

**Tools → Text from Image…** and **Tools → Transcribe Audio File…** open the
Scribe panel beside the script. Both work the same way:

1. Choose a file: an image (PNG, JPEG, WebP, TIFF…) or a scanned PDF, or an
   audio file (MP3, WAV, M4A, OGG, FLAC…).
2. Watch it being read, page by page or piece by piece. **Cancel** stops it.
3. **Check and correct** the text in the preview. Nothing reaches the script yet.
4. **Insert at Cursor**, as one ordinary edit: a single undo takes it back, and
   revision marks, suggestions and collaboration treat it like typing. The text
   goes in either
   - as **screenplay elements**: it is read as Fountain, so `INT. KITCHEN - NIGHT`
     becomes a scene heading and a name in capitals over a line becomes a cue
     and dialogue; or
   - as **Action paragraphs**, one per paragraph, whatever they look like.

   Transcripts can start each paragraph with its time, e.g. `[01:23]`.

## Engines and models

Chosen in **Settings → Add-ons → Scribe**. Every engine takes a model you name,
not only the suggestions, so a new or better model can be used the day it
appears.

| Tool | Engine | Runs | Model |
|---|---|---|---|
| Images | **Tesseract** (tesseract.js) | On the device | Any Tesseract language pack (`eng`, `eng+fra`…); language data from jsDelivr or an address you host |
| Images | **Vision model** | Your Ollama, or any OpenAI-compatible chat API | Any model that reads images: qwen2.5-vl, llama3.2-vision, gemma3, gpt-4o-mini… The instruction sent with each page can be edited |
| Audio | **Whisper** (transformers.js) | On the device, on the CPU or the graphics processor (WebGPU) | Whisper Tiny / Base / Small / Large v3 Turbo, English-only variants, or **any Whisper ONNX model id on Hugging Face**, with its weight format (q8, q4, q4f16, fp16, fp32) and an optional pinned revision |
| Audio | **Transcription server** | Any OpenAI-compatible `/v1/audio/transcriptions` | OpenAI, Groq, whisper.cpp's server, Speaches (faster-whisper), LocalAI… with the model name the server uses |

Tesseract is good on printed and typed pages and weak on handwriting. For
handwriting, a vision model does far better.

**Test** in the settings downloads and starts an on-device model, or connects
to a server and checks that it has the named model.

## Privacy

Scribe is an **opt-in add-on**: it is off until you turn it on, and no default
(administrator or deployment) can turn it on for you.

- **On-device engines** never upload your files. On first use they download
  model weights from huggingface.co, or Tesseract language data from
  cdn.jsdelivr.net (or your own address). That shows those sites your IP
  address. The engines themselves (WASM, workers) are bundled with the app, so
  no code is downloaded.
- **Server engines** send each file you process to the address you enter. A
  server on `localhost` keeps it on your computer.
- Settings, including API keys, are stored **on this device only**, never in
  the script. Turning the add-on off with "forget settings" deletes them.

## Where it runs

It is frontend-only, so it works in the web app and in the desktop and mobile
apps. OpenDraft compiles it in at build time (`OPENDRAFT_PLUGINS`).

- In the desktop and mobile apps, the app's security policy allows servers on
  this computer (`localhost`, `127.0.0.1`) and `https://` addresses, but not
  plain `http://` on your local network.
- On phones and tablets, on-device transcription is slow and memory-bound.
  Whisper Small and Large are marked "for computers". Long recordings are best
  sent to a server.
- Some systems cannot decode M4A/AAC audio, and HEIC photos cannot be read
  everywhere. Scribe says so, rather than failing silently.

## Setup

OpenDraft is expected next to this repo (`../OpenDraft`), with its frontend
dependencies installed. Scribe needs a core that offers `@core/plugins/host`
and `@core/services/onnxWasm`
([OpenDraft#314](https://github.com/Proteus-Technologies-Private-Limited/OpenDraft/pull/314));
until that is merged, check out its branch `feat/plugin-file-and-fountain-hooks`.

```bash
npm install
npm run link-core            # ./core -> ../OpenDraft (or: npm run link-core -- <path>)
npm test                     # unit tests, against the real core
npm run typecheck
npm run build                # the web app with Scribe built in, in ./dist
npm run dev                  # http://localhost:5176, /api proxied to :8008
```

To build any OpenDraft app with Scribe in it, name its entry:

```bash
npm ci --prefix ../OD-Scribe   # Scribe's own dependencies (tesseract.js)
OPENDRAFT_PLUGINS=$PWD/../OD-Scribe/src/register.ts npm run build                       # in OpenDraft/frontend
OPENDRAFT_PLUGINS=$PWD/../OD-Scribe/src/register.ts frontend/node_modules/.bin/tauri build # desktop
```

Several plugins are separated by `:` (`;` on Windows).

## Layout

```
src/
  register.ts        the entry core compiles in: registers the plugin
  plugin.ts          the OpenDraftPlugin: panel, Tools commands, settings, privacy
  model.ts           ids, model presets, file types
  settings.ts        the writer's choices, kept on this device
  jobs.ts            progress and result types shared by every engine
  run.ts             picks the engine for a job; frees engines when turned off
  output.ts          results → reviewable text → Fountain inserted at the cursor
  http.ts            server addresses, errors a writer can act on, model lists
  i18n.ts            English strings (namespace od-scribe)
  audio/             decode → cut at pauses → Whisper worker, or a server
  ocr/               image / PDF pages → Tesseract, or a vision model
  ui/                panel, settings screen, styles
docs/ARCHITECTURE.md how it fits core, and why
```

## License

MIT — see [LICENSE](LICENSE).
