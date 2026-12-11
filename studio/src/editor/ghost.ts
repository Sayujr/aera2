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
  if (!g) return g;
  const w = norm(t.trim().split(/\s+/).pop() || '');
  if (!w) return g;
  const re = /\s*\S+\s*/g;
  const lim = w.length <= 3 ? 2 : 5;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(g)) && k < lim) {
    if (norm(m[0]) === w) return g.slice(m.index + m[0].length);
    k++;
  }
  return g;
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
export const cleanGhost = (s: string): string => s.replace(/\s+/g, ' ').trim();
