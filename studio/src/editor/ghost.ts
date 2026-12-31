/**
 * Pure write-over logic, carried over from the prototype where it was tested.
 * `t` is what the writer has typed in a paragraph, `g` is the faded text still
 * waiting to be written over.
 */

export type AcceptKind = 'w' | 's' | 'p';

const lastPart = (t: string): string => (t.match(/(\S*)$/) as RegExpMatchArray)[1];
const firstGhostWord = (g: string): string => (g.match(/^\S*/) as RegExpMatchArray)[0];

/** The faded text shown after what the writer typed (completes a half-typed word). */
export function ghostShown(t: string, g: string): string {
  if (!g) return '';
  if (/^\s/.test(g)) return /\s$/.test(t) || !t ? g.replace(/^\s+/, '') : ' ' + g.replace(/^\s+/, '');
  const part = lastPart(t);
  if (!part) return (t && !/\s$/.test(t) ? ' ' : '') + g;
  const gw = firstGhostWord(g);
  return gw.toLowerCase().startsWith(part.toLowerCase()) ? g.slice(part.length) : ' ' + g;
}

const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * After the writer finishes a word, look for it among the next few faded words
 * and drop the faded text up to and including it. Returns the new ghost.
 */
export function reconcile(t: string, g: string): string {
  return reconcileAt(t, g).ghost;
}

/** As `reconcile`, and say whether the word matched the very next faded word (`k` = 0) or a later one. */
export function reconcileAt(t: string, g: string): { ghost: string; k: number } {
  if (!g) return { ghost: g, k: -1 };
  const w = norm(t.trim().split(/\s+/).pop() || '');
  if (!w) return { ghost: g, k: -1 };
  const re = /\s*\S+\s*/g;
  const lim = w.length <= 3 ? 2 : 5;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(g)) && k < lim) {
    if (norm(m[0]) === w) return { ghost: g.slice(m.index + m[0].length), k };
    k++;
  }
  return { ghost: g, k: -1 };
}

/**
 * Text arrived in a chunk (dictation, a paste): walk the ghost along every whole word in it.
 * `before` is the paragraph text before the chunk, `chunk` what arrived. Returns the new
 * ghost and which words (as [start, end) offsets in the new text) matched faded words.
 */
export function reconcileChunk(before: string, chunk: string, g: string, last = false): { ghost: string; kept: [number, number][] } {
  const kept: [number, number][] = [];
  let ghost = g;
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  const full = before + chunk;
  while ((m = re.exec(chunk))) {
    const end = before.length + m.index + m[0].length;
    if (!last && end === full.length && !/\s$/.test(full)) break; // still being typed
    const r = reconcileAt(full.slice(0, end), ghost);
    if (r.k === 0) kept.push([before.length + m.index, end]);
    ghost = r.ghost;
    if (!ghost) break;
  }
  return { ghost, kept };
}

/**
 * Backspace took `ch` off the end of what was written (`t` is the text after removing it) and
 * that character had been kept from faded text: put it back under the page.
 */
export function unfade(t: string, ch: string, g: string): string {
  if (/\s/.test(ch)) return g;
  const part = lastPart(t) + ch; // the word the character belonged to, as written
  const gw = firstGhostWord(g);
  // Already un-fading inside this word: the ghost holds the whole word.
  if (g && gw.toLowerCase().startsWith(part.toLowerCase()) && gw.length >= part.length) return g;
  return g ? part + ' ' + g : part;
}

/**
 * ⇧Tab: another version goes under the page. Find where the writer has got to in it: after
 * the last two words written if they are in it, otherwise after as many words as were written.
 */
export function ghostFromAlt(t: string, alt: string): string {
  const typed = t.trim();
  if (!typed) return alt;
  const words = typed.split(/\s+/);
  const low = alt.toLowerCase();
  const after = (needle: string): string | null => {
    const f = low.indexOf(needle.toLowerCase());
    return f >= 0 ? alt.slice(f + needle.length).replace(/^\s+/, '') : null;
  };
  if (words.length >= 2) {
    const r = after(words.slice(-2).join(' '));
    if (r !== null) return r;
  }
  const lastW = words[words.length - 1];
  if (lastW.length > 3) {
    const r = after(lastW);
    if (r !== null) return r;
  }
  const re = /\S+\s*/g;
  let k = 0;
  let pos = 0;
  while (k < words.length && re.exec(alt)) {
    k++;
    pos = re.lastIndex;
  }
  return alt.slice(pos);
}

/** The chunk of ghost one Tab press takes: a word, the rest of the sentence, or everything. */
export function ghostChunk(g: string, kind: AcceptKind): string {
  if (kind === 'w') return (g.match(/^\s*\S+\s*/) || [g])[0];
  if (kind === 's') {
    const m = g.match(/^[\s\S]*?[.!?…]+["”’)\]]*(\s+|$)/);
    return m ? m[0] : g;
  }
  return g;
}

/**
 * Accept faded text. Returns the text to append to the paragraph and the ghost
 * that remains.
 */
export function accept(t: string, g: string, kind: AcceptKind): { insert: string; ghost: string } {
  if (!g) return { insert: '', ghost: '' };
  const ch = ghostChunk(g, kind);
  const part = lastPart(t);
  const gw = firstGhostWord(g);
  let insert: string;
  if (part && gw.toLowerCase().startsWith(part.toLowerCase())) insert = ch.slice(part.length);
  else insert = (t && !/\s$/.test(t) ? ' ' : '') + ch.replace(/^\s+/, '');
  // Keep a trailing space after a word but don't leave one dangling at paragraph end.
  const ghost = g.slice(ch.length);
  if (!ghost) insert = insert.replace(/\s+$/, '');
  return { insert, ghost };
}

/** Skip the next faded word without writing it. */
export const skipWord = (g: string): string => g.replace(/^\s*\S+\s*/, '');

/** Collapse whitespace so a sent paragraph becomes a clean ghost line. */
export const cleanGhost = (s: string): string => s.replaceAll('\u2060', '').replace(/\s+/g, ' ').trim();
