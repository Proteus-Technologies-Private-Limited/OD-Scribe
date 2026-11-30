# OD Scribe — Claude instructions

An OpenDraft add-on: OCR of images and scanned PDFs, and transcription of audio
files, into the open script, with the engine and model the writer chooses.
Public, MIT.

## Rules

- **Never edit OpenDraft core from this repo** (`./core` is a link to a core
  checkout). A missing extension point is added to core as a general-purpose
  hook, in a core PR, then used here. The contract is
  `core/docs/PLUGIN_DEVELOPMENT.md` and `core/frontend/src/plugins/registry.ts`.
- **Opt-in, never `staysOnDevice`**: a server engine can send files off the
  device. The privacy text must name every place data can go.
- **Models stay configurable.** Presets are suggestions. Every engine accepts a
  model the writer names (a Hugging Face id, or a server's model name). Never
  hard-code a single model.
- **No code is downloaded at run time** (App Store 2.5.2). Engines (ONNX WASM
  via `@core/services/onnxWasm`, tesseract.js worker and core) are bundled with
  `?url` imports. Only model weights and language data are fetched.
- **Never install React, TipTap, ProseMirror, i18next, transformers.js or
  pdf.js here.** They come from core's `node_modules` (one copy in the
  bundle). Scribe's own dependencies are only tesseract.js and its core.
- **Nothing reaches the script without the writer pressing Insert**, and then
  only through `insertFountain` from `@core/plugins/host`.
- Settings (keys included) live in localStorage on the device, never in plugin
  document data.
- Frontend only: the desktop and mobile apps have no Python backend.
- No other mobile platform's name in UI text (App Review 2.3.10).
- Errors are shown to the writer with a reason, and logged with `[od-scribe]`.

## Commands

```bash
npm run link-core [-- <path>]   # ./core -> ../OpenDraft by default
npm test                        # vitest against the real core
npm run typecheck
npm run build                   # web app with Scribe built in → ./dist
npm run dev                     # http://localhost:5176 — the user runs servers; don't start one
```

Test scripts go in `test-script/`, their output in `test-script/output/`
(gitignored). Docs go in `docs/`.
