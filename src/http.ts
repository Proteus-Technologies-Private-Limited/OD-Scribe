/**
 * Shared by the server engines: tidy a base URL, and turn a failed request
 * into a message a writer can act on.
 */
import { t } from '@core/i18n';
import { hostOf } from './settings';

/** Strip trailing slashes and a pasted endpoint path, so `…/v1/` and `…/v1/chat/completions` both work. */
export function normaliseBaseUrl(raw: string): string {
  return raw
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(chat\/completions|audio\/transcriptions|api\/chat|models|api\/tags)$/i, '');
}

/** The server's own error message when it sent one, else the HTTP status. */
export async function describeHttpError(response: Response): Promise<string> {
  let detail = '';
  try {
    const body = await response.text();
    try {
      const json = JSON.parse(body) as { error?: { message?: string } | string; message?: string; detail?: string };
      detail =
        (typeof json.error === 'string' ? json.error : json.error?.message) ?? json.message ?? (typeof json.detail === 'string' ? json.detail : '') ?? '';
    } catch {
      detail = body.slice(0, 300);
    }
  } catch {
    // No readable body.
  }
  if (response.status === 401 || response.status === 403) {
    return t('od-scribe:errors.serverAuth', { status: response.status, detail });
  }
  if (response.status === 404) return t('od-scribe:errors.serverNotFound', { detail });
  return t('od-scribe:errors.serverStatus', { status: response.status, detail: detail || response.statusText });
}

/**
 * A fetch that threw: almost always the server was not reachable, or the app's
 * security policy (or the server's CORS settings) refused the request.
 */
export function networkError(err: unknown, url: string): Error {
  if (err instanceof Error && err.message && !(err instanceof TypeError)) return err;
  console.warn('[od-scribe] request failed', url, err);
  return new Error(t('od-scribe:errors.unreachable', { host: hostOf(url) }));
}

/** The models a server offers (Ollama's `/api/tags`, or `/models` on an OpenAI-compatible API). */
export async function listServerModels(
  provider: 'ollama' | 'openai',
  baseUrl: string,
  apiKey: string,
  signal: AbortSignal,
): Promise<string[]> {
  const base = normaliseBaseUrl(baseUrl);
  const url = provider === 'ollama' ? `${base}/api/tags` : `${base}/models`;
  const headers: Record<string, string> = {};
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
  try {
    const response = await fetch(url, { headers, signal });
    if (!response.ok) throw new Error(await describeHttpError(response));
    const data = (await response.json()) as { models?: { name?: unknown }[]; data?: { id?: unknown }[] };
    const names = provider === 'ollama' ? (data.models ?? []).map((m) => m?.name) : (data.data ?? []).map((m) => m?.id);
    return names.filter((n): n is string => typeof n === 'string' && n.length > 0);
  } catch (err) {
    if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    throw networkError(err, url);
  }
}
