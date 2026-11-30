/**
 * OD Scribe as core sees it: an opt-in add-on that contributes nothing until
 * the writer turns it on, says what can leave the device, asks for settings,
 * and forgets them when asked.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { PluginRegistry } from '@core/plugins/registry';
import { PANEL_ID, PLUGIN_ID } from './model';
import { scribePlugin } from './plugin';
import { registerTranslations } from './i18n';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './settings';

beforeEach(() => {
  registerTranslations();
  localStorage.clear();
});

describe('registration', () => {
  it('contributes nothing until the writer turns it on', () => {
    const registry = new PluginRegistry();
    registry.register(scribePlugin);
    expect(registry.isAddOnEnabled(PLUGIN_ID)).toBe(false);
    expect(registry.getAddOns().map((p) => p.id)).toEqual([PLUGIN_ID]);
    expect(registry.getPanels('right-sidebar')).toEqual([]);
    expect(registry.getMenuItems('Tools')).toEqual([]);
  });

  it('is never started by a default, because it can send files to a server', () => {
    expect(scribePlugin.optIn).toBe(true);
    expect(scribePlugin.staysOnDevice).not.toBe(true);
    expect(scribePlugin.settings).toBeTypeOf('function');
    expect(scribePlugin.privacy).toContain('server');
    expect(scribePlugin.privacy).toContain('huggingface.co');
  });

  it('adds its panel and two Tools commands once on', async () => {
    const registry = new PluginRegistry();
    registry.register(scribePlugin);
    await registry.enableAddOn(PLUGIN_ID);
    expect(registry.getPanels('right-sidebar').map((p) => p.id)).toEqual([PANEL_ID]);
    const tools = registry.getMenuItems('Tools');
    expect(tools.map((m) => m.id)).toEqual(['od-scribe-image', 'od-scribe-audio']);
    expect(tools.map((m) => m.label)).toEqual(['Text from Image…', 'Transcribe Audio File…']);
  });

  it('disables its commands without an editable script', () => {
    const [image] = scribePlugin.menuItems ?? [];
    const disabled = image.disabled as (ctx: { editor: unknown }) => boolean;
    expect(disabled({ editor: null })).toBe(true);
    expect(disabled({ editor: { isDestroyed: false, isEditable: false } })).toBe(true);
    expect(disabled({ editor: { isDestroyed: false, isEditable: true } })).toBe(false);
  });

  it('names no mobile platform in anything it shows', () => {
    const shown = [scribePlugin.name, scribePlugin.description, scribePlugin.privacy].join(' ');
    expect(shown).not.toMatch(/android|ios|iphone|ipad/i);
  });
});

describe('turning it off', () => {
  it('keeps the settings unless the writer asks for them to be forgotten', async () => {
    const registry = new PluginRegistry();
    registry.register(scribePlugin);
    await registry.enableAddOn(PLUGIN_ID);
    saveSettings({ ...DEFAULT_SETTINGS, audio: { ...DEFAULT_SETTINGS.audio, serverKey: 'sk-secret' } });

    await registry.disableAddOn(PLUGIN_ID, { forgetSettings: false });
    expect(loadSettings().audio.serverKey).toBe('sk-secret');

    await registry.enableAddOn(PLUGIN_ID);
    await registry.disableAddOn(PLUGIN_ID, { forgetSettings: true });
    expect(loadSettings().audio.serverKey).toBe('');
  });
});
