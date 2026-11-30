/** One line describing what a job is doing, for the panel and the settings Test. */
import { t } from '@core/i18n';
import type { JobProgress } from '../jobs';

export function progressText(p: JobProgress): string {
  const percent = p.fraction === undefined ? undefined : Math.round(Math.min(1, Math.max(0, p.fraction)) * 100);
  switch (p.stage) {
    case 'reading':
      return t('od-scribe:panel.stage.reading');
    case 'downloading':
      return percent === undefined ? t('od-scribe:panel.stage.downloadingNoPercent') : t('od-scribe:panel.stage.downloading', { percent });
    case 'loading':
      return t('od-scribe:panel.stage.loading');
    case 'waiting':
      return p.parts && p.parts > 1
        ? t('od-scribe:panel.stage.waitingPart', { part: p.part, parts: p.parts })
        : t('od-scribe:panel.stage.waiting');
    case 'working':
    default:
      return p.parts && p.parts > 1
        ? t('od-scribe:panel.stage.workingPart', { part: p.part, parts: p.parts })
        : t('od-scribe:panel.stage.working', { percent: percent ?? 0 });
  }
}
