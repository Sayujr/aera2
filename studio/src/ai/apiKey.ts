import { del, get, set } from '../store/kv';

/**
 * Claude inside the versions that are not on claude.ai (the Mac app, Chrome): through the
 * writer's own Anthropic API key. The key is pasted into the app, kept on this device only
 * (never in a project, the library folder or a backup) and sent nowhere but to Anthropic.
 */

const KEY = 'escritoire:anthropic-key';
const MODEL = 'claude-opus-5-5';
let key: string | null | undefined;

export async function loadKey(): Promise<string | null> {
  if (key === undefined) key = ((await get(KEY).catch(() => undefined)) as string | undefined) || null;
  return key;
}
export const keyNow = (): string | null => key ?? null;
export async function saveKey(k: string): Promise<void> {
  key = k.trim() || null;
  if (key) await set(KEY, key);
  else await del(KEY);
}
/** For showing which key is stored without showing it. */
export const maskKey = (k: string): string => (k.length > 12 ? `${k.slice(0, 7)}…${k.slice(-4)}` : '…');

export interface AskOpts {
  onText?: (e: { text: string }) => void;
  signal?: AbortSignal;
}

/** Ask Claude with the stored key. Errors carry `code` like the claude.ai ones. */
export async function askWithKey(input: string, opts: AskOpts = {}, useKey?: string): Promise<{ text: string; truncated?: boolean }> {
  const apiKey = useKey ?? (await loadKey());
  if (!apiKey) throw Object.assign(new Error('No API key is set'), { code: 'not_granted' });
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  // The key is the writer's own, on their own computer: the app is the client.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  try {
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 64000,
        // If the model declines on policy grounds, let the API retry on its fallback model.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages: [{ role: 'user', content: input }],
      },
      { signal: opts.signal },
    );
    let text = '';
    stream.on('text', d => {
      text += d;
      opts.onText?.({ text });
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw Object.assign(new Error('Claude declined this request'), { code: 'refused' });
    const out = msg.content.map(b => (b.type === 'text' ? b.text : '')).join('');
    return { text: out, truncated: msg.stop_reason === 'max_tokens' };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw Object.assign(new Error('Anthropic refused the API key. Check it under ✦ Claude ▾ → Claude API key'), { code: 'bad_key' });
    if (e instanceof Anthropic.PermissionDeniedError) throw Object.assign(new Error('This API key isn’t allowed to use that model'), { code: 'bad_key' });
    if (e instanceof Anthropic.RateLimitError) throw Object.assign(new Error('Rate limit reached'), { code: 'rate_limited' });
    if (e instanceof Anthropic.APIConnectionError) throw Object.assign(new Error('Couldn’t reach Anthropic. Check the internet connection'), { code: 'offline' });
    if (e instanceof Anthropic.APIError) throw Object.assign(new Error(`Anthropic answered ${e.status ?? ''}: ${e.message}`), { code: 'api' });
    throw e;
  }
}
