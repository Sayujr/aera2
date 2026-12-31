/**
 * As-you-type typo fixing, on this device, with no AI. When a word is finished it is checked
 * against an English word list (SCOWL, by frequency tier), the project's own vocabulary and
 * the writer's learned patterns; a misspelling is replaced by the likeliest word a slip of
 * the fingers away (neighbouring keys count as close). Backspace right after a fix undoes it
 * and remembers the word.
 */

import { get, set } from '../store/kv';
import { TERMS } from './terms';

const TIER_WEIGHT: Record<string, number> = { '10': 1, '20': 0.5, '35': 0.15, '40': 0.06, '50': 0.02 };

let dict: Map<string, number> | null = null;
let loading: Promise<void> | null = null;

/** The writer's own patterns: misspelling → word, and words never to change. */
interface Personal {
  pairs: Record<string, string>;
  keep: string[];
}
const SEED: Record<string, string> = {
  abd: 'and',
  adn: 'and',
  tgar: 'that',
  taht: 'that',
  fir: 'for',
  dyxh: 'such',
  teh: 'the',
  hte: 'the',
  yhe: 'the',
  wabt: 'want',
  ot: 'it',
  og: 'of',
  ir: 'or',
  si: 'so',
  wnat: 'want',
  jsut: 'just',
  becuase: 'because',
};
let personal: Personal = { pairs: { ...SEED }, keep: [] };
const KEY = 'escritoire:typos';
let vocab = new Set<string>();
const terms = new Set(TERMS);

export async function loadTypos(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const [{ default: raw }, saved] = await Promise.all([import('./words.txt?raw'), get(KEY).catch(() => undefined) as Promise<Personal | undefined>]);
    const m = new Map<string, number>();
    let w = 1;
    for (const line of raw.split('\n')) {
      if (line.startsWith('#')) w = TIER_WEIGHT[line.slice(1)] ?? 0.01;
      else for (const word of line.split(' ')) if (word && !m.has(word)) m.set(word, w);
    }
    dict = m;
    if (saved) personal = { pairs: { ...SEED, ...saved.pairs }, keep: saved.keep ?? [] };
  })();
  return loading;
}
export const typosReady = (): boolean => !!dict;
const save = () => void set(KEY, personal).catch(() => {});

/** Words the project and your books use (names, terms) count as spelled right, from their first use. */
export function setVocabulary(texts: Iterable<string>): void {
  vocab = new Set();
  addVocabulary(texts);
}
export function addVocabulary(texts: Iterable<string>): void {
  for (const t of texts) for (const w of t.toLowerCase().match(/\p{L}[\p{L}'’-]*/gu) ?? []) vocab.add(w);
}

export function learnSwaps(pairs: [string, string][]): void {
  let n = 0;
  for (const [wrong, right] of pairs) {
    const a = wrong.toLowerCase();
    const b = right.toLowerCase();
    if (a === b || a.length < 2) continue;
    if (dict?.has(a) && !personal.pairs[a]) continue; // a real word changed for style, not a typo
    personal.pairs[a] = b;
    personal.keep = personal.keep.filter(k => k !== a);
    n++;
  }
  if (n) save();
}
export function keepWord(word: string): void {
  const a = word.toLowerCase();
  delete personal.pairs[a];
  if (!personal.keep.includes(a)) personal.keep.push(a);
  save();
}
export const learnedPairs = (): Record<string, string> => personal.pairs;

/* ---------------- keyboard distance ---------------- */
const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const POS = new Map<string, [number, number]>();
ROWS.forEach((r, y) => [...r].forEach((c, x) => POS.set(c, [x + y * 0.5, y])));
function near(a: string, b: string): boolean {
  const p = POS.get(a);
  const q = POS.get(b);
  if (!p || !q) return false;
  return Math.abs(p[0] - q[0]) <= 1.01 && Math.abs(p[1] - q[1]) <= 1;
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** Every spelling one slip away, with how likely that slip is. */
function edits(w: string, cost: number, out: Map<string, number>): void {
  const put = (s: string, c: number) => {
    const v = cost * c;
    if ((out.get(s) ?? 0) < v) out.set(s, v);
  };
  for (let i = 0; i <= w.length; i++) {
    const a = w.slice(0, i);
    const b = w.slice(i);
    if (b) put(a + b.slice(1), b[0] === w[i - 1] || near(b[0], w[i - 1] ?? '') || near(b[0], b[1] ?? '') ? 0.4 : 0.15); // an extra key
    if (b.length > 1) put(a + b[1] + b[0] + b.slice(2), 0.5); // two keys swapped
    for (const c of LETTERS) {
      if (b && c !== b[0]) put(a + c + b.slice(1), near(c, b[0]) ? 0.5 : 0.04); // wrong key
      put(a + c + b, c === b[0] || c === w[i - 1] ? 0.4 : 0.2); // a missed key (a letter that should be double, most of all)
    }
  }
}

function matchCase(src: string, word: string): string {
  if (src[0] === src[0].toUpperCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}

/**
 * The fix for a finished word, or null to leave it. Only learned patterns and clear slips of the
 * fingers are fixed: a wrong fix makes a real word that no spelling check will ever find.
 * `mid`: the word is not the first of its sentence, so a capital means a name.
 */
export function fixWord(word: string, mid = false): string | null {
  if (!dict) return null;
  if (!/^\p{L}+$/u.test(word) || word.length < 2 || word.length > 16) return null;
  const w = word.toLowerCase();
  if (word === word.toUpperCase()) return null; // AERA, IR, ABD
  const capital = word !== w;
  if (capital && word.slice(1) !== w.slice(1)) return null; // McEwan, eBay
  if (capital && mid) return null;
  if (personal.keep.includes(w) || terms.has(w)) return null;
  const pair = personal.pairs[w];
  if (pair) return matchCase(word, pair);
  if (!/^[a-z]+$/.test(w)) return null;
  if (dict.has(w) || vocab.has(w)) return null;

  const one = new Map<string, number>();
  edits(w, 1, one);
  const cands = new Map<string, number>();
  for (const [s, c] of one) if (c >= 0.15 && dict.has(s)) cands.set(s, c * dict.get(s)!);
  if (w.length >= 6 && !cands.size && !capital) {
    // Two slips, only when both are the clearest kind (a neighbouring key, two keys swapped) and the word is a common one.
    const two = new Map<string, number>();
    for (const [s, c] of one) if (c >= 0.4) edits(s, c, two);
    for (const [s, c] of two) if (c >= 0.16 && (dict.get(s) ?? 0) >= 0.5) cands.set(s, c * dict.get(s)!);
  }
  const [best, second] = [...cands].sort((a, b) => b[1] - a[1]);
  // Short words are one slip from many others, and a capital may be a name.
  if (!best || best[1] < (w.length <= 3 || capital ? 0.35 : 0.09)) return null;
  if (second && best[1] < second[1] * 2) return null; // not sure enough
  return matchCase(word, best[0]);
}

/* ---------------- what was fixed, so it can be looked over ---------------- */
export interface Fixed {
  orig: string;
  fixed: string;
  /** The words just before it, to find it again. */
  before: string;
  doc: string;
  at: number;
}
let fixes: Fixed[] = [];
export const recentFixes = (): Fixed[] => fixes;
export function noteFix(f: Fixed): void {
  fixes = [f, ...fixes].slice(0, 200);
}
export function dropFix(f: Fixed): void {
  fixes = fixes.filter(x => x !== f);
}

/** An everyday English word (from the built-in list), as opposed to a name or a term. */
export const isCommonWord = (word: string): boolean => !!dict?.has(word.toLowerCase());
