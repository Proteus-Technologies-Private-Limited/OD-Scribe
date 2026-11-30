/**
 * Settings → Add-ons → Scribe: which engine and model each tool uses.
 *
 * Shown when the writer turns the add-on on (`mode: 'activate'`) and later
 * from Settings → Add-ons. Core supplies the Turn On / Save and Cancel
 * buttons; `registerSave` hands it the check-and-store function.
 */
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { PluginSettingsProps } from '@core/plugins/registry';
import {
  AUDIO_SERVER_EXAMPLES,
  DEFAULT_VISION_PROMPT,
  findWhisperPreset,
  LOCAL_DTYPES,
  type LocalDevice,
  type LocalDtype,
  TESSERACT_LANGUAGES,
  VISION_MODEL_EXAMPLES,
  WHISPER_PRESETS,
} from '../model';
import { type AudioSettings, loadSettings, type OcrSettings, type OutputSettings, saveSettings, type ScribeSettings, settingsProblems } from '../settings';
import { listServerModels } from '../http';
import { isCancelled, type JobProgress } from '../jobs';
import { trackEngine } from '../run';
import { destination } from './labels';
import { progressText } from './progressText';
import './scribe.css';

const CUSTOM = '__custom__';

/** Whisper languages offered in the list (ISO 639-1); Whisper understands many more. */
const LANGUAGES = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'tr', 'ar', 'hi', 'ja', 'ko', 'zh'];

function languageName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

type TestState = { running: boolean; message: string; error: boolean };
const idle: TestState = { running: false, message: '', error: false };

export function SettingsForm({ registerSave }: PluginSettingsProps) {
  const { t, i18n } = useTranslation('od-scribe');
  const [settings, setSettings] = useState<ScribeSettings>(() => loadSettings());
  const [customModel, setCustomModel] = useState(() => !findWhisperPreset(settings.audio.localModel));
  const [error, setError] = useState('');
  const [ocrTest, setOcrTest] = useState<TestState>(idle);
  const [audioTest, setAudioTest] = useState<TestState>(idle);
  const tests = useRef<AbortController | null>(null);

  useEffect(() => {
    registerSave(() => {
      const problems = settingsProblems(settings);
      if (problems.length) {
        setError(problems.map((p) => t(`settings.problems.${p}`)).join(' '));
        return false;
      }
      try {
        saveSettings(settings);
        return true;
      } catch (err) {
        setError(t('settings.saveFailed', { error: err instanceof Error ? err.message : String(err) }));
        return false;
      }
    });
  }, [settings, registerSave, t]);

  // Stop a test that is still running when the dialog closes.
  useEffect(() => () => tests.current?.abort(), []);

  const setOcr = (patch: Partial<OcrSettings>) => {
    setError('');
    setOcrTest(idle);
    setSettings((s) => ({ ...s, ocr: { ...s.ocr, ...patch } }));
  };
  const setAudio = (patch: Partial<AudioSettings>) => {
    setError('');
    setAudioTest(idle);
    setSettings((s) => ({ ...s, audio: { ...s.audio, ...patch } }));
  };
  const setOutput = (patch: Partial<OutputSettings>) => setSettings((s) => ({ ...s, output: { ...s.output, ...patch } }));
  const text = (apply: (value: string) => void) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => apply(e.target.value);

  const startTest = () => {
    tests.current?.abort();
    tests.current = new AbortController();
    return tests.current.signal;
  };
  const failed = (err: unknown): TestState => ({ running: false, error: true, message: err instanceof Error ? err.message : String(err) });

  const testOcr = async () => {
    const signal = startTest();
    const ocr = settings.ocr;
    const problem = settingsProblems(settings).find((p) => ['tesseractLanguages', 'tesseractDataUrl', 'visionUrl', 'visionModel'].includes(p));
    if (problem) {
      setOcrTest({ running: false, error: true, message: t(`settings.problems.${problem}`) });
      return;
    }
    setOcrTest({ running: true, error: false, message: t('settings.testing') });
    try {
      if (ocr.engine === 'tesseract') {
        const { prepareTesseract, disposeTesseract } = await import('../ocr/tesseract');
        trackEngine(disposeTesseract);
        await prepareTesseract(ocr, (p: JobProgress) => setOcrTest({ running: true, error: false, message: progressText(p) }));
        setOcrTest({ running: false, error: false, message: t('settings.testOk') });
      } else {
        const models = await listServerModels(ocr.visionProvider, ocr.visionUrl, ocr.visionKey, signal);
        setOcrTest(modelListResult(models, ocr.visionModel));
      }
    } catch (err) {
      if (!isCancelled(err)) setOcrTest(failed(err));
    }
  };

  const testAudio = async () => {
    const signal = startTest();
    const audio = settings.audio;
    const problem = settingsProblems(settings).find((p) => ['localModel', 'gpuDtype', 'serverUrl', 'serverModel'].includes(p));
    if (problem) {
      setAudioTest({ running: false, error: true, message: t(`settings.problems.${problem}`) });
      return;
    }
    setAudioTest({ running: true, error: false, message: t('settings.testing') });
    try {
      if (audio.engine === 'local') {
        const { prepareLocalModel, disposeLocalTranscription } = await import('../audio/local');
        trackEngine(disposeLocalTranscription);
        const device = await prepareLocalModel(audio, signal, (p) => setAudioTest({ running: true, error: false, message: progressText(p) }));
        setAudioTest({
          running: false,
          error: false,
          message: t('settings.testOkDevice', { device: t(device === 'webgpu' ? 'settings.deviceNameWebgpu' : 'settings.deviceNameWasm') }),
        });
      } else {
        const models = await listServerModels('openai', audio.serverUrl, audio.serverKey, signal);
        setAudioTest(modelListResult(models, audio.serverModel));
      }
    } catch (err) {
      if (!isCancelled(err)) setAudioTest(failed(err));
    }
  };

  const modelListResult = (models: string[], wanted: string): TestState => {
    if (models.length === 0) return { running: false, error: false, message: t('settings.testNoList') };
    const shown = models.slice(0, 12).join(', ') + (models.length > 12 ? ', …' : '');
    const has = models.some((m) => m === wanted || m.split(':')[0] === wanted || m === `${wanted}:latest`);
    return has
      ? { running: false, error: false, message: t('settings.testModels', { models: shown }) }
      : { running: false, error: true, message: t('settings.testModelMissing', { model: wanted, models: shown }) };
  };

  const { ocr, audio, output } = settings;
  const preset = findWhisperPreset(audio.localModel);
  const presetValue = customModel ? CUSTOM : audio.localModel;
  const sizeOf = (p: (typeof WHISPER_PRESETS)[number]) => p.sizes[audio.localDtype] ?? p.sizes.q8 ?? 0;
  const languageCodes = audio.language && !LANGUAGES.includes(audio.language) ? [audio.language, ...LANGUAGES] : LANGUAGES;

  return (
    <div className="od-scribe-settings">
      {/* ── Text from images ── */}
      <h4 className="od-scribe-settings-heading">{t('settings.ocrHeading')}</h4>
      <div className="settings-row">
        <label htmlFor="od-scribe-ocr-engine">{t('settings.engine')}</label>
        <select id="od-scribe-ocr-engine" className="settings-input" value={ocr.engine} onChange={text((v) => setOcr({ engine: v === 'vision' ? 'vision' : 'tesseract' }))}>
          <option value="tesseract">{t('settings.ocrTesseract')}</option>
          <option value="vision">{t('settings.ocrVision')}</option>
        </select>
        <div className="settings-hint">{destination('image', settings)}</div>
      </div>

      {ocr.engine === 'tesseract' ? (
        <>
          <div className="settings-row">
            <label htmlFor="od-scribe-tess-lang">{t('settings.tesseractLanguages')}</label>
            <input id="od-scribe-tess-lang" className="settings-input" list="od-scribe-tess-langs" value={ocr.tesseractLanguages} onChange={text((v) => setOcr({ tesseractLanguages: v }))} placeholder="eng" />
            <datalist id="od-scribe-tess-langs">
              {TESSERACT_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.label}</option>
              ))}
            </datalist>
            <div className="settings-hint">{t('settings.tesseractLanguagesHint')}</div>
          </div>
          <div className="settings-row">
            <label htmlFor="od-scribe-tess-url">{t('settings.tesseractDataUrl')}</label>
            <input id="od-scribe-tess-url" className="settings-input" value={ocr.tesseractDataUrl} onChange={text((v) => setOcr({ tesseractDataUrl: v }))} placeholder="https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int" />
            <div className="settings-hint">{t('settings.tesseractDataUrlHint')}</div>
          </div>
        </>
      ) : (
        <>
          <div className="settings-row">
            <label htmlFor="od-scribe-vision-provider">{t('settings.provider')}</label>
            <select
              id="od-scribe-vision-provider"
              className="settings-input"
              value={ocr.visionProvider}
              onChange={text((v) => {
                const provider = v === 'openai' ? 'openai' : 'ollama';
                setOcr({
                  visionProvider: provider,
                  visionUrl: provider === 'ollama' ? 'http://localhost:11434' : 'https://api.openai.com/v1',
                  visionModel: VISION_MODEL_EXAMPLES[provider][0],
                });
              })}
            >
              <option value="ollama">{t('settings.providerOllama')}</option>
              <option value="openai">{t('settings.providerOpenai')}</option>
            </select>
          </div>
          <div className="settings-row">
            <label htmlFor="od-scribe-vision-url">{t('settings.serverAddress')}</label>
            <input id="od-scribe-vision-url" className="settings-input" value={ocr.visionUrl} onChange={text((v) => setOcr({ visionUrl: v }))} placeholder="http://localhost:11434" />
            <div className="settings-hint">{t('settings.visionAddressHint')}</div>
            <div className="settings-hint">{t('settings.desktopNote')}</div>
          </div>
          <div className="settings-row">
            <label htmlFor="od-scribe-vision-model">{t('settings.model')}</label>
            <input id="od-scribe-vision-model" className="settings-input" list="od-scribe-vision-models" value={ocr.visionModel} onChange={text((v) => setOcr({ visionModel: v }))} />
            <datalist id="od-scribe-vision-models">
              {VISION_MODEL_EXAMPLES[ocr.visionProvider].map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <div className="settings-hint">{t('settings.visionModelHint', { examples: VISION_MODEL_EXAMPLES[ocr.visionProvider].join(', ') })}</div>
          </div>
          <div className="settings-row">
            <label htmlFor="od-scribe-vision-key">{t('settings.apiKey')}</label>
            <input id="od-scribe-vision-key" className="settings-input" type="password" autoComplete="off" value={ocr.visionKey} onChange={text((v) => setOcr({ visionKey: v }))} placeholder={t('settings.optional')} />
          </div>
          <div className="settings-row">
            <label htmlFor="od-scribe-vision-prompt">{t('settings.prompt')}</label>
            <textarea id="od-scribe-vision-prompt" className="settings-input od-scribe-prompt" rows={4} value={ocr.visionPrompt} onChange={text((v) => setOcr({ visionPrompt: v }))} />
            {ocr.visionPrompt !== DEFAULT_VISION_PROMPT && (
              <button type="button" className="od-scribe-link-button" onClick={() => setOcr({ visionPrompt: DEFAULT_VISION_PROMPT })}>
                {t('settings.promptReset')}
              </button>
            )}
          </div>
        </>
      )}
      <TestRow state={ocrTest} label={ocr.engine === 'tesseract' ? t('settings.testDownload') : t('settings.test')} onTest={testOcr} />

      {/* ── Audio transcription ── */}
      <h4 className="od-scribe-settings-heading">{t('settings.audioHeading')}</h4>
      <div className="settings-row">
        <label htmlFor="od-scribe-audio-engine">{t('settings.engine')}</label>
        <select id="od-scribe-audio-engine" className="settings-input" value={audio.engine} onChange={text((v) => setAudio({ engine: v === 'server' ? 'server' : 'local' }))}>
          <option value="local">{t('settings.audioLocal')}</option>
          <option value="server">{t('settings.audioServer')}</option>
        </select>
        <div className="settings-hint">{destination('audio', settings)}</div>
      </div>

      {audio.engine === 'local' ? (
        <>
          <div className="settings-row">
            <label htmlFor="od-scribe-whisper">{t('settings.localModel')}</label>
            <select
              id="od-scribe-whisper"
              className="settings-input"
              value={presetValue}
              onChange={text((v) => {
                if (v === CUSTOM) {
                  setCustomModel(true);
                  return;
                }
                setCustomModel(false);
                const chosen = findWhisperPreset(v);
                // Keep the weight format when the new model has it; otherwise q8, or whatever it does offer.
                const offered = chosen ? (Object.keys(chosen.sizes) as LocalDtype[]) : [];
                const dtype = !chosen || offered.includes(audio.localDtype) ? audio.localDtype : offered.includes('q8') ? 'q8' : offered[0];
                setAudio({ localModel: v, localRevision: '', localDtype: dtype });
              })}
            >
              {WHISPER_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {t(p.desktopOnly ? 'settings.modelSizeDesktop' : 'settings.modelSize', { label: p.label, size: sizeOf(p) })}
                </option>
              ))}
              <option value={CUSTOM}>{t('settings.customModel')}</option>
            </select>
          </div>
          {customModel && (
            <div className="settings-row">
              <label htmlFor="od-scribe-whisper-id">{t('settings.customModelId')}</label>
              <input id="od-scribe-whisper-id" className="settings-input" value={preset ? '' : audio.localModel} onChange={text((v) => setAudio({ localModel: v.trim() }))} placeholder="onnx-community/whisper-small" />
              <div className="settings-hint">{t('settings.customModelHint')}</div>
            </div>
          )}
          <div className="settings-row od-scribe-settings-pair">
            <div>
              <label htmlFor="od-scribe-dtype">{t('settings.dtype')}</label>
              <select id="od-scribe-dtype" className="settings-input" value={audio.localDtype} onChange={text((v) => setAudio({ localDtype: v as LocalDtype }))}>
                {LOCAL_DTYPES.filter((d) => !preset || preset.sizes[d] !== undefined || d === audio.localDtype).map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="od-scribe-device">{t('settings.device')}</label>
              <select id="od-scribe-device" className="settings-input" value={audio.localDevice} onChange={text((v) => setAudio({ localDevice: v as LocalDevice }))}>
                <option value="auto">{t('settings.deviceAuto')}</option>
                <option value="wasm">{t('settings.deviceWasm')}</option>
                <option value="webgpu">{t('settings.deviceWebgpu')}</option>
              </select>
            </div>
          </div>
          <div className="settings-hint">{t('settings.dtypeHint')}</div>
          <div className="settings-row">
            <label htmlFor="od-scribe-revision">{t('settings.revision')}</label>
            <input id="od-scribe-revision" className="settings-input" value={audio.localRevision} onChange={text((v) => setAudio({ localRevision: v.trim() }))} placeholder="main" />
            <div className="settings-hint">{t('settings.revisionHint')}</div>
          </div>
        </>
      ) : (
        <>
          <div className="settings-row">
            <label htmlFor="od-scribe-audio-url">{t('settings.serverAddress')}</label>
            <input id="od-scribe-audio-url" className="settings-input" value={audio.serverUrl} onChange={text((v) => setAudio({ serverUrl: v }))} placeholder="https://api.openai.com/v1" />
            <div className="settings-hint">
              {t('settings.audioAddressHint', { examples: AUDIO_SERVER_EXAMPLES.map((e) => `${e.label}: ${e.url}`).join(' · ') })}
            </div>
            <div className="settings-hint">{t('settings.desktopNote')}</div>
          </div>
          <div className="settings-row">
            <label htmlFor="od-scribe-audio-model">{t('settings.serverModel')}</label>
            <input id="od-scribe-audio-model" className="settings-input" list="od-scribe-audio-models" value={audio.serverModel} onChange={text((v) => setAudio({ serverModel: v }))} placeholder="whisper-1" />
            <datalist id="od-scribe-audio-models">
              {[...new Set(AUDIO_SERVER_EXAMPLES.map((e) => e.model))].map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <div className="settings-hint">{t('settings.serverModelHint')}</div>
          </div>
          <div className="settings-row">
            <label htmlFor="od-scribe-audio-key">{t('settings.apiKey')}</label>
            <input id="od-scribe-audio-key" className="settings-input" type="password" autoComplete="off" value={audio.serverKey} onChange={text((v) => setAudio({ serverKey: v }))} placeholder={t('settings.optional')} />
          </div>
        </>
      )}
      <div className="settings-row">
        <label htmlFor="od-scribe-language">{t('settings.language')}</label>
        <select id="od-scribe-language" className="settings-input" value={audio.language} onChange={text((v) => setAudio({ language: v }))}>
          <option value="">{t('settings.languageAuto')}</option>
          {languageCodes.map((code) => (
            <option key={code} value={code}>{languageName(code, i18n.language)}</option>
          ))}
        </select>
        <div className="settings-hint">{t('settings.languageHint')}</div>
      </div>
      <TestRow state={audioTest} label={audio.engine === 'local' ? t('settings.testDownload') : t('settings.test')} onTest={testAudio} />

      {/* ── Inserting ── */}
      <h4 className="od-scribe-settings-heading">{t('settings.outputHeading')}</h4>
      <div className="settings-row">
        <label htmlFor="od-scribe-format">{t('settings.format')}</label>
        <select id="od-scribe-format" className="settings-input" value={output.format} onChange={text((v) => setOutput({ format: v === 'action' ? 'action' : 'fountain' }))}>
          <option value="fountain">{t('panel.asFountain')}</option>
          <option value="action">{t('panel.asAction')}</option>
        </select>
      </div>
      <div className="settings-row">
        <label className="od-scribe-check">
          <input type="checkbox" checked={output.timestamps} onChange={(e) => setOutput({ timestamps: e.target.checked })} /> {t('settings.timestamps')}
        </label>
      </div>
      {error && (
        <p className="addon-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function TestRow({ state, label, onTest }: { state: TestState; label: string; onTest: () => void }) {
  return (
    <div className="settings-row">
      <button type="button" className="od-scribe-button" onClick={onTest} disabled={state.running}>
        {label}
      </button>
      {state.message && (
        <div className={state.error ? 'settings-hint od-scribe-test-error' : 'settings-hint'} role={state.error ? 'alert' : 'status'}>
          {state.message}
        </div>
      )}
    </div>
  );
}
