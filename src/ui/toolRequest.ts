/**
 * Which tool the panel should show. A menu command sets it and then opens the
 * panel, which may not be mounted yet — so the request is kept here for the
 * panel to read when it mounts, and announced to a panel already open.
 */
import type { ScribeTool } from '../model';
import { PANEL_ID } from '../model';

let requested: ScribeTool = 'image';
const listeners = new Set<(tool: ScribeTool) => void>();

export function requestedTool(): ScribeTool {
  return requested;
}

export function subscribeToolRequests(listener: (tool: ScribeTool) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Show the panel with `tool` chosen. */
export function openTool(tool: ScribeTool): void {
  requested = tool;
  for (const listener of listeners) {
    try {
      listener(tool);
    } catch (err) {
      console.warn('[od-scribe] a panel listener failed', err);
    }
  }
  // Core's event for showing a plugin's right-sidebar panel (PluginPanelTabs).
  document.dispatchEvent(new CustomEvent('plugin-panel:open', { detail: { panelId: PANEL_ID } }));
}
