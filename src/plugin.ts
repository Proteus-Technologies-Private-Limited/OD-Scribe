/**
 * The OD Scribe plugin: one object, one field per extension point it uses.
 *
 * An opt-in add-on: off until the writer turns it on in Settings → Add-ons,
 * where the privacy statement says what can leave the device and the settings
 * screen asks which engine and model to use. It is never `staysOnDevice`,
 * because the writer may choose a server engine.
 */
import { createElement } from 'react';
import { FaFileAudio, FaFileImage } from 'react-icons/fa';
import { t } from '@core/i18n';
import type { OpenDraftPlugin, PluginContext } from '@core/plugins/registry';
import { PANEL_ID, PLUGIN_ID } from './model';
import { forgetSettings } from './settings';
import { disposeEngines } from './run';
import { ScribePanel } from './ui/ScribePanel';
import { SettingsForm } from './ui/SettingsForm';
import { openTool } from './ui/toolRequest';

const notEditable = ({ editor }: PluginContext) => !editor || editor.isDestroyed || !editor.isEditable;

export const scribePlugin: OpenDraftPlugin = {
  id: PLUGIN_ID,
  version: '0.1.0',
  optIn: true,
  // Getters, so the text is looked up when shown and follows the interface language.
  get name() {
    return t('od-scribe:plugin.name');
  },
  get description() {
    return t('od-scribe:plugin.description');
  },
  get privacy() {
    return t('od-scribe:plugin.privacy');
  },
  settings: SettingsForm,
  onDeactivate: ({ forgetSettings: forget }) => {
    disposeEngines();
    if (forget) forgetSettings();
  },
  panels: [
    {
      id: PANEL_ID,
      slot: 'right-sidebar',
      get label() {
        return t('od-scribe:plugin.name');
      },
      component: ScribePanel,
    },
  ],
  menuItems: [
    {
      id: 'od-scribe-image',
      section: 'Tools',
      get label() {
        return t('od-scribe:menu.image');
      },
      icon: createElement(FaFileImage),
      order: 11,
      disabled: notEditable,
      action: () => openTool('image'),
    },
    {
      id: 'od-scribe-audio',
      section: 'Tools',
      get label() {
        return t('od-scribe:menu.audio');
      },
      icon: createElement(FaFileAudio),
      order: 12,
      disabled: notEditable,
      action: () => openTool('audio'),
    },
  ],
};
