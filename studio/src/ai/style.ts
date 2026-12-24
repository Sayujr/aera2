import { get, set } from '../store/kv';

/**
 * Your style note: a short description of how you write, made by Claude from samples you
 * choose (files, a folder, pasted text, links, or documents in your projects) and edited by
 * you. It goes with requests that ask Claude for words, so faded suggestions sound more like
 * you. They still arrive faded and still count as Claude's.
 */

export interface Sample {
  id: string;
  name: string;
  kind: 'file' | 'paste' | 'doc' | 'link';
  text: string;
  /** For links: whether the page could be read here. */
  ok?: boolean;
}
export interface StyleNote {
  note: string;
  on: boolean;
  samples: Sample[];
  updated: string;
}

const KEY = 'escritoire:style';
let cur: StyleNote = { note: '', on: true, samples: [], updated: '' };
let loaded = false;

export async function loadStyle(): Promise<StyleNote> {
  if (!loaded) {
    loaded = true;
    const s = (await get(KEY).catch(() => undefined)) as StyleNote | undefined;
    if (s) cur = { ...cur, ...s };
  }
  return cur;
}
export const styleNow = (): StyleNote => cur;
export async function saveStyle(s: StyleNote): Promise<void> {
  cur = s;
  await set(KEY, s);
}

/** The note, as a preface to a request that asks Claude for words. */
export function withStyle(prompt: string): string {
  if (!cur.on || !cur.note.trim()) return prompt;
  return `Write in my voice. My style note, written from samples of my own writing:\n${cur.note.trim()}\n\n${prompt}`;
}

/** Samples cut to fit one request, a fair share from each. */
export function sampleText(samples: Sample[], budget = 60000): string {
  const usable = samples.filter(s => s.text.trim());
  if (!usable.length) return '';
  const share = Math.floor(budget / usable.length);
  return usable.map(s => `### ${s.name}\n${s.text.trim().slice(0, share)}`).join('\n\n');
}

export function stylePrompt(samples: Sample[]): string {
  const links = samples.filter(s => s.kind === 'link' && !s.ok).map(s => s.name);
  return [
    'Below are samples of my own writing. Write a style note of 120 to 200 words describing how I write, as plain instructions to someone drafting in my voice: how I open, sentence length and rhythm, vocabulary I favour and avoid, how I use quotation and evidence, how I judge or argue, how I end, and any habits worth keeping or watching. Do not quote more than three words at a time. Reply with the note only.',
    links.length ? `Also read these pages, which are mine:\n${links.join('\n')}` : '',
    '---',
    sampleText(samples),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Keep the note (not the samples) in step between versions through the shared library folder:
 * whichever side was saved last wins.
 */
export async function syncStyleFile(a: { exists(p: string): Promise<boolean>; read(p: string): Promise<Uint8Array>; write(p: string, d: string): Promise<void> }): Promise<void> {
  const mine = await loadStyle();
  let theirs: { note?: string; on?: boolean; updated?: string } | null = null;
  try {
    if (await a.exists('style.json')) theirs = JSON.parse(new TextDecoder().decode(await a.read('style.json')));
  } catch {
    theirs = null;
  }
  if (theirs?.updated && typeof theirs.note === 'string' && theirs.updated > (mine.updated || '')) await saveStyle({ ...mine, note: theirs.note, on: theirs.on !== false, updated: theirs.updated });
  else if (mine.updated && mine.note.trim() && mine.updated > (theirs?.updated ?? '')) await a.write('style.json', JSON.stringify({ escritoire: 1, kind: 'style', note: mine.note, on: mine.on, updated: mine.updated }, null, 1));
}
