/**
 * Short names for the engine a tool will use, shown in the panel and settings.
 * Called while rendering, so they follow the interface language.
 */
import { t } from '@core/i18n';
import { findWhisperPreset, type ScribeTool } from '../model';
import { hostOf, isLoopback, type ScribeSettings } from '../settings';

export function engineLabel(tool: ScribeTool, settings: ScribeSettings): string {
  if (tool === 'image') {
    const o = settings.ocr;
    if (o.engine === 'tesseract') return t('od-scribe:engines.tesseract');
    return t('od-scribe:engines.visionNamed', { model: o.visionModel, host: hostOf(o.visionUrl) });
  }
  const a = settings.audio;
  if (a.engine === 'local') {
    return t('od-scribe:engines.localNamed', { model: findWhisperPreset(a.localModel)?.label ?? a.localModel });
  }
  return t('od-scribe:engines.serverNamed', { model: a.serverModel, host: hostOf(a.serverUrl) });
}

/** Where the files a tool processes go: this device, or a named server. */
export function destination(tool: ScribeTool, settings: ScribeSettings): string {
  const url =
    tool === 'image'
      ? settings.ocr.engine === 'vision' ? settings.ocr.visionUrl : null
      : settings.audio.engine === 'server' ? settings.audio.serverUrl : null;
  if (!url || isLoopback(url)) return t('od-scribe:settings.staysHere');
  return t('od-scribe:settings.goesTo', { host: hostOf(url) });
}
