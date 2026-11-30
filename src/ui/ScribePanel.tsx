/**
 * The Scribe panel, beside the script: choose a file, watch it being read,
 * correct the text, insert it at the cursor.
 *
 * Nothing reaches the script until the writer presses Insert, and then as one
 * ordinary edit. Cancel stops the engine (it ends a worker mid-page if it has
 * to); switching scripts or closing the panel cancels a running job.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Editor } from '@tiptap/core';
import { pickFile } from '@core/plugins/host';
import { showToast } from '@core/components/Toast';
import { type ScribeTool } from '../model';
import { loadSettings, type OutputFormat, type ScribeSettings, subscribeSettings } from '../settings';
import { isCancelled, type JobProgress } from '../jobs';
import { acceptedExtensions, fileProblem, type JobResult, resultText, runJob, toolProblems } from '../run';
import { insertIntoScript } from '../output';
import { destination, engineLabel } from './labels';
import { progressText } from './progressText';
import { requestedTool, subscribeToolRequests } from './toolRequest';
import './scribe.css';

type Phase =
  | { kind: 'idle' }
  | { kind: 'running'; fileName: string; progress: JobProgress }
  | { kind: 'review'; fileName: string; result: JobResult };

export function ScribePanel({ editor }: { editor: Editor | null }) {
  const { t } = useTranslation('od-scribe');
  const [tool, setTool] = useState<ScribeTool>(() => requestedTool());
  const [settings, setSettings] = useState<ScribeSettings>(() => loadSettings());
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [text, setText] = useState('');
  const [generated, setGenerated] = useState('');
  const [format, setFormat] = useState<OutputFormat>(() => settings.output.format);
  const [timestamps, setTimestamps] = useState(() => settings.output.timestamps);
  const [error, setError] = useState('');
  const job = useRef<AbortController | null>(null);

  useEffect(() => subscribeToolRequests((next) => setTool(next)), []);
  useEffect(
    () =>
      subscribeSettings((next) => {
        setSettings(next);
        setFormat(next.output.format);
        setTimestamps(next.output.timestamps);
      }),
    [],
  );
  // A job belongs to the script it was started in: stop it if the script or panel goes.
  useEffect(() => () => job.current?.abort(), [editor]);

  const busy = phase.kind === 'running';
  const editable = !!editor && !editor.isDestroyed && editor.isEditable;
  const problems = toolProblems(tool, settings);

  const switchTool = (next: ScribeTool) => {
    if (busy || next === tool) return;
    // A review in progress stays until the writer discards it; switching back shows it again.
    setTool(next);
    setError('');
  };

  const start = async () => {
    setError('');
    let picked;
    try {
      picked = await pickFile([{ name: t(tool === 'image' ? 'panel.chooseImage' : 'panel.chooseAudio'), extensions: acceptedExtensions(tool) }]);
    } catch (err) {
      setError(t('errors.pickFailed', { reason: err instanceof Error ? err.message : String(err) }));
      return;
    }
    if (!picked) return;
    const problem = fileProblem(tool, picked);
    if (problem) {
      setError(problem);
      return;
    }
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    const fileName = picked.name;
    setPhase({ kind: 'running', fileName, progress: { stage: 'reading' } });
    try {
      const result = await runJob(tool, picked, settings, controller.signal, (progress) => {
        if (!controller.signal.aborted) setPhase({ kind: 'running', fileName, progress });
      });
      if (controller.signal.aborted) return;
      const out = resultText(result, timestamps);
      setText(out);
      setGenerated(out);
      setPhase({ kind: 'review', fileName, result });
    } catch (err) {
      if (controller.signal.aborted || isCancelled(err)) {
        setPhase({ kind: 'idle' });
        return;
      }
      console.warn('[od-scribe] the job failed', err);
      setError(err instanceof Error ? err.message : t('errors.failed', { reason: String(err) }));
      setPhase({ kind: 'idle' });
    } finally {
      if (job.current === controller) job.current = null;
    }
  };

  const cancel = () => {
    job.current?.abort();
    job.current = null;
    setPhase({ kind: 'idle' });
  };

  const discard = () => {
    setPhase({ kind: 'idle' });
    setText('');
    setGenerated('');
    setError('');
  };

  const changeTimestamps = (on: boolean) => {
    setTimestamps(on);
    if (phase.kind === 'review' && text === generated) {
      const out = resultText(phase.result, on);
      setText(out);
      setGenerated(out);
    }
  };

  const insert = () => {
    setError('');
    try {
      if (insertIntoScript(text, format)) {
        showToast(t('panel.inserted'), 'success');
        discard();
      } else {
        setError(t('panel.notInserted'));
      }
    } catch (err) {
      console.warn('[od-scribe] inserting failed', err);
      setError(t('errors.failed', { reason: err instanceof Error ? err.message : String(err) }));
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('panel.copied'), 'success');
    } catch (err) {
      console.warn('[od-scribe] copying failed', err);
      showToast(t('panel.copyFailed'), 'error');
    }
  };

  const reviewing = phase.kind === 'review' && phase.result.tool === tool;
  const fraction = phase.kind === 'running' ? phase.progress.fraction : undefined;

  return (
    <div className="od-scribe-panel">
      <div className="od-scribe-header">
        <span className="od-scribe-title">{t('panel.title')}</span>
      </div>
      <div className="od-scribe-body">
        <div className="od-scribe-tools" role="tablist" aria-label={t('panel.toolsLabel')}>
          {(['image', 'audio'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tool === id}
              className={tool === id ? 'od-scribe-tool active' : 'od-scribe-tool'}
              disabled={busy && tool !== id}
              onClick={() => switchTool(id)}
            >
              {t(id === 'image' ? 'panel.toolImage' : 'panel.toolAudio')}
            </button>
          ))}
        </div>

        <p className="od-scribe-hint">{t(tool === 'image' ? 'panel.imageHelp' : 'panel.audioHelp')}</p>
        <p className="od-scribe-engine">
          {t('panel.engine', { engine: engineLabel(tool, settings) })}
          <br />
          <span className="od-scribe-hint">{destination(tool, settings)} {t('panel.changeEngine')}</span>
        </p>

        {!editable && <p className="od-scribe-hint">{t('panel.openEditable')}</p>}
        {problems.length > 0 && (
          <p className="od-scribe-error" role="alert">
            {problems.join(' ')}
          </p>
        )}

        {phase.kind !== 'running' && !reviewing && (
          <button type="button" className="od-scribe-button primary" onClick={start} disabled={problems.length > 0}>
            {t(tool === 'image' ? 'panel.chooseImage' : 'panel.chooseAudio')}
          </button>
        )}

        {phase.kind === 'running' && (
          <div className="od-scribe-progress" aria-live="polite">
            <div className="od-scribe-file">{t('panel.file', { name: phase.fileName })}</div>
            <div className="od-scribe-stage">{progressText(phase.progress)}</div>
            <div
              className={fraction === undefined ? 'od-scribe-bar indeterminate' : 'od-scribe-bar'}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={fraction === undefined ? undefined : Math.round(fraction * 100)}
            >
              <div className="od-scribe-bar-fill" style={fraction === undefined ? undefined : { width: `${Math.round(fraction * 100)}%` }} />
            </div>
            <button type="button" className="od-scribe-button" onClick={cancel}>
              {t('panel.cancel')}
            </button>
          </div>
        )}

        {reviewing && phase.kind === 'review' && (
          <div className="od-scribe-review">
            <div className="od-scribe-file">{t('panel.file', { name: phase.fileName })}</div>
            {generated ? (
              <>
                <label className="od-scribe-label" htmlFor="od-scribe-text">
                  {t('panel.resultLabel')}
                </label>
                <textarea id="od-scribe-text" className="od-scribe-text" value={text} onChange={(e) => setText(e.target.value)} spellCheck />
              </>
            ) : (
              <p className="od-scribe-hint">{t('panel.nothingFound')}</p>
            )}

            {generated && (
              <fieldset className="od-scribe-options">
                <legend>{t('panel.insertAs')}</legend>
                <label className="od-scribe-check">
                  <input type="radio" name="od-scribe-format" checked={format === 'fountain'} onChange={() => setFormat('fountain')} /> {t('panel.asFountain')}
                </label>
                <span className="od-scribe-hint">{t('panel.asFountainHint')}</span>
                <label className="od-scribe-check">
                  <input type="radio" name="od-scribe-format" checked={format === 'action'} onChange={() => setFormat('action')} /> {t('panel.asAction')}
                </label>
                <span className="od-scribe-hint">{t('panel.asActionHint')}</span>
                {tool === 'audio' && (
                  <>
                    <label className="od-scribe-check">
                      <input type="checkbox" checked={timestamps} disabled={text !== generated} onChange={(e) => changeTimestamps(e.target.checked)} /> {t('panel.timestamps')}
                    </label>
                    {text !== generated && <span className="od-scribe-hint">{t('panel.timestampsEdited')}</span>}
                  </>
                )}
              </fieldset>
            )}

            <div className="od-scribe-actions">
              {generated && (
                <button type="button" className="od-scribe-button primary" onClick={insert} disabled={!editable || !text.trim()}>
                  {t('panel.insert')}
                </button>
              )}
              {generated && (
                <button type="button" className="od-scribe-button" onClick={copy} disabled={!text.trim()}>
                  {t('panel.copy')}
                </button>
              )}
              <button type="button" className="od-scribe-button" onClick={discard}>
                {t('panel.discard')}
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="od-scribe-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
