# OD Scribe — architecture

## Why a plugin, and why not an importer

The request ([discussion #312](https://github.com/Proteus-Technologies-Private-Limited/OpenDraft/discussions/312))
was for two "import" workflows. Core's `importers` slot does not fit either:

- An importer's `parse()` returns a **whole document** that opens as a script.
  Scribe **inserts into the script that is open**, at the cursor.
- A built-in format always wins, so a plugin can never claim `.pdf`, which is
  what scanned notes usually are.
- An importer has no room for progress, cancel or a preview, and these jobs
  take minutes.

So Scribe is an opt-in add-on with a right-sidebar panel and two Tools commands,
the same pattern as core's Dictation add-on. It lives outside core so core
stays small, and so its engines and models can change on their own release
cycle.

## What it needs from core

All of it is general-purpose, and was added to core for any plugin:

| Core piece | Used for |
|---|---|
| `@core/plugins/registry`: `optIn`, `privacy`, `settings`, panels, menu items, `onDeactivate({ forgetSettings })` | Being an add-on the writer turns on, with a settings screen |
| `@core/plugins/host`: `pickFile(filters)` | Choosing a file the way File → Import does on every platform: the native dialog on desktop (bytes as a raw IPC response, not a JSON array), the native picker on Android |
| `@core/plugins/host`: `insertFountain(text)` | Inserting reviewed text as one ordinary edit, the same way as Edit → Paste as Fountain |
| `@core/services/onnxWasm` | The ONNX Runtime WASM core bundles for transformers.js. The package hides `dist/` from deep imports |
| Build-time plugin resolution (`vite.plugins.ts`) | React, transformers.js and pdf.js come from core's `node_modules`. tesseract.js, which core lacks, comes from Scribe's own |
| The same resolver in worker bundles (`vite.config.ts` `worker.plugins`) | Without it, the Whisper worker picked transformers.js's Node build through the tsconfig paths and failed with "process is not defined" |
| `@core/i18n`, `@core/components/Toast` | Translated text and short messages |

## A job, end to end

```
pickFile ──► fileProblem (type check: phone pickers ignore filters)
         ──► runJob(tool, file, settings, signal, onProgress)
               image ─► ocr/pages: image → canvas, or PDF → page canvases (pdf.js, ~300 dpi)
                        ├─ tesseract: bundled worker + WASM core, language data on first use
                        └─ vision: JPEG ≤ 2000 px → Ollama /api/chat or …/chat/completions
               audio ─► server: POST …/audio/transcriptions (verbose_json, falling back to json)
                        └─ local: decode at 16 kHz mono → cut at pauses (≤ 30 s)
                                  → whisperWorker (transformers.js, chosen model/dtype/device)
         ──► JobResult (kept raw, so timestamps can be toggled without re-running)
         ──► resultText → editable preview
         ──► Insert: fountainFor(text, format) → insertFountain
```

**Cancel** aborts the job's `AbortSignal`. Fetches stop. Workers that cannot be
interrupted mid-page or mid-piece (Tesseract, Whisper) are terminated. Closing
the panel or switching scripts cancels too.

## Decisions worth knowing

- **Audio is cut at pauses, not by Whisper's own chunking.** Each piece is at
  most 30 s, cut at the quietest point in its last 6 s. That gives real
  progress, Cancel between pieces, a natural timestamp for every paragraph, and
  no words sliced at a seam. Silent pieces are dropped (Whisper invents words
  for silence). A pause of 1.2 s or more at a cut starts a new paragraph.
- **Decoding resamples while it decodes** (an `OfflineAudioContext` at 16 kHz),
  so a long recording never exists in memory at 44.1/48 kHz. Web views that
  refuse a 16 kHz context decode at 48 kHz and are resampled in code.
- **"Auto" device** tries WebGPU, and falls back to the CPU, but only for
  weights that work on a GPU (fp32, fp16, q4f16, q4). q8 on WebGPU ran but
  transcribed garbage in Chrome, so Automatic keeps q8 on the CPU, and the
  settings refuse q8 with WebGPU chosen outright. A device the writer chose is
  never silently swapped.
- **English-only Whisper checkpoints** (`*.en`) are sent no language or task,
  which they reject.
- **OCR lines wrapped by the page edge are joined in the preview**, because
  core's Fountain parser makes every line its own Action. Paragraphs that open
  with a line in capitals (headings, cues) keep their breaks. What the writer
  sees in the preview is exactly what is inserted.
- **"Action paragraphs"** prefixes each paragraph with Fountain's `!`, so
  nothing in notes is mistaken for a heading or a cue.
- **Settings are per device**, in localStorage: models and servers belong to a
  machine, and a key must never travel inside a shared script.

## Not done yet

- **Runtime (folder) packaging for web servers.** Scribe is built in at build
  time today (`OPENDRAFT_PLUGINS`), which covers the web, desktop and mobile
  builds. A runtime package needs workers and WASM assets served from the
  plugin folder.
- **A fallback for scanned PDFs in File → Import**: offering Scribe when a PDF
  import finds no text needs a new importer-fallback hook in core.
- **Large files on Android** are still read through ContentResolver as a JSON
  number array (`read_content_uri_bytes`). Desktop has the raw-bytes path.
- Speaker labels: Whisper does not tell speakers apart.
