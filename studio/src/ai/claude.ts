import type { Para } from '../model/types';
import { paraText, plainPara } from '../model/util';
import { diffWords } from '../editor/diff';
import { withStyle } from './style';
import { askWithKey, loadKey } from './apiKey';
import { guardText } from '../guard/check';
import { namesOf, restoreNames } from '../guard/names';
import { store } from '../store/store';

/**
 * Asking Claude. Inside claude.ai (Escritoire as an artifact) the page asks Claude directly,
 * on the writer's Claude plan. Everywhere else the text is copied, claude.ai opens, and the
 * answer is brought back from the clipboard. Either way Claude's words only ever arrive
 * faded (merge view, ⇧Tab versions) or as notes: never as the writer's own text.
 */

type SampleFn = ((input: string, opts?: { onText?: (e: { text: string }) => void; signal?: AbortSignal; modelTier?: 'quick' | 'default' | 'complex'; cache?: boolean }) => Promise<{ text: string; truncated?: boolean }>) & {
  json?: unknown;
};
interface ClaudeHost {
  use: (name: string) => Promise<unknown>;
}
const host = (): ClaudeHost | null => {
  const c = (globalThis as { claude?: ClaudeHost }).claude;
  return c && typeof c.use === 'function' ? c : null;
};

/** Running inside claude.ai as an artifact? */
export const onClaudeAi = (): boolean => !!host();

let sampleP: Promise<SampleFn | null> | null = null;
/** How Claude answers inside this version: on the Claude plan (claude.ai), by API key, or not at all. */
export let claudeVia: 'plan' | 'key' | null = null;
/** Every request passes here: real names are asked about first, and put back in the answer. */
const guarded = (f: SampleFn): SampleFn => async (input, opts) => {
  const safe = await guardText(input, 'what goes to Claude');
  if (safe === null) throw Object.assign(new Error('Not sent'), { code: 'stopped' });
  const r = await f(safe, opts);
  return safe === input ? r : { ...r, text: restoreNames(r.text, namesOf(store.project.id), input) };
};
export const claudeHere = async (): Promise<SampleFn | null> => {
  const f = await direct();
  return f && guarded(f);
};
function direct(): Promise<SampleFn | null> {
  const h = host();
  if (!h)
    return loadKey().then(k => {
      claudeVia = k ? 'key' : null;
      return k ? ((input, opts) => askWithKey(input, opts)) : null;
    });
  claudeVia = 'plan';
  sampleP ??= h.use('sample').then(
    s => (typeof s === 'function' ? (s as SampleFn) : null),
    () => null,
  );
  return sampleP;
}

export interface Ask {
  id: 'typos' | 'tighten' | 'unclear' | 'tidy' | 'custom';
  label: string;
  /** Does the answer replace the text (merge it) or comment on it (notes)? */
  kind: 'revise' | 'notes';
  instruction: string;
}

export const ASKS: Ask[] = [
  {
    id: 'typos',
    label: 'Fix typos only',
    kind: 'revise',
    instruction:
      'Correct spelling mistakes and typing slips only. Do not change wording, punctuation style, grammar choices, or anything else. If a word is a name or a deliberate coinage, leave it.',
  },
  {
    id: 'tighten',
    label: 'Tighten',
    kind: 'revise',
    instruction: 'Tighten the prose: cut padding and repetition, keep my voice, my claims and my vocabulary. Do not add ideas.',
  },
  {
    id: 'unclear',
    label: 'What’s unclear?',
    kind: 'notes',
    instruction: 'Do not rewrite anything. List the places a careful reader would find unclear, quoting a few words of each, and say briefly why.',
  },
  {
    id: 'tidy',
    label: 'Tidy what I said',
    kind: 'revise',
    instruction:
      'This was dictated. Remove false starts, repeated words and fillers (um, uh, like, I mean, you know) and fix punctuation and capitals. Keep my words, my word order and my meaning; do not add, polish or improve anything else.',
  },
  { id: 'custom', label: 'My own request', kind: 'revise', instruction: '' },
];

export function buildPrompt(ask: Ask, custom: string, text: string): string {
  const inst = ask.id === 'custom' ? custom.trim() : ask.instruction;
  const format =
    ask.kind === 'revise'
      ? 'Reply with the full revised text only: the same paragraphs in the same order, separated by blank lines, headings starting with #. No preamble, no commentary.'
      : 'Reply with a short list, one point per line, each starting with the quoted words.';
  const body = `${inst}\n\n${format}\n\n---\n\n${text}`;
  return ask.id === 'tighten' || ask.id === 'custom' ? withStyle(body) : body;
}

/** Paragraphs → text for Claude (blank-line separated, # headings). */
export function parasToPlain(paras: Para[]): string {
  return paras
    .map(p => {
      const t = paraText(p) + (p.ghost ? (p.runs.length ? ' ' : '') + p.ghost : '');
      return p.level ? '#'.repeat(p.level) + ' ' + t : p.kind === 'quote' ? '> ' + t : p.kind === 'bullet' ? '- ' + t : p.kind === 'number' ? '1. ' + t : t;
    })
    .filter(t => t.trim())
    .join('\n\n');
}

/** Claude's answer → paragraphs. Strips a code fence or a "Here is…" line if one slipped in. */
export function plainToParas(s: string): Para[] {
  const body = s
    .replace(/^```[a-z]*\n|\n```\s*$/g, '')
    .replace(/^(here is|here’s|here's)[^\n]*:\s*\n/i, '')
    .trim();
  return body
    .split(/\n\s*\n/)
    .map(b => b.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
    .map(b => {
      const m = b.match(/^(#{1,3})\s+(.*)$/);
      if (m) return plainPara(m[2], m[1].length as 1 | 2 | 3);
      const k = b.match(/^(?:(>)|([-•])|\d+[.)])\s+/);
      return k ? { ...plainPara(b.slice(k[0].length)), kind: k[1] ? ('quote' as const) : k[2] ? ('bullet' as const) : ('number' as const) } : plainPara(b);
    });
}

function lev(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/**
 * "Fix typos only" is enforced here, not just asked for: from Claude's version keep only
 * changes that swap one word for a near spelling of it; everything else stays as written.
 */
export function spellingOnly(mine: string, theirs: string): string {
  const d = diffWords(mine, theirs);
  let out = '';
  for (let k = 0; k < d.length; k++) {
    const [o, w] = d[k];
    if (o === '=') out += w;
    else if (o === '-') {
      const nx = d[k + 1];
      const a = w.replace(/[^\p{L}]/gu, '');
      if (nx && nx[0] === '+' && /\S/.test(w) && /\S/.test(nx[1])) {
        const b = nx[1].replace(/[^\p{L}]/gu, '');
        const ok = a && b && lev(a.toLowerCase(), b.toLowerCase()) <= Math.max(2, Math.floor(a.length / 3));
        out += ok ? nx[1] : w;
        k++;
      } else out += w;
    }
    // a lone '+' (Claude added a word) is dropped
  }
  return out;
}

/** Copy, then open claude.ai in a new tab with the request filled in when it is short enough. */
export async function sendToClaudeAi(prompt: string): Promise<'opened' | 'copied' | 'stopped'> {
  const safe = await guardText(prompt, 'what goes to Claude');
  if (safe === null) return 'stopped';
  prompt = safe;
  await navigator.clipboard?.writeText(prompt).catch(() => {});
  const url = prompt.length < 6000 ? 'https://claude.ai/new?q=' + encodeURIComponent(prompt) : 'https://claude.ai/new';
  const w = window.open(url, '_blank', 'noopener');
  return w ? 'opened' : 'copied';
}
