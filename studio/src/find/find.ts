import type { BinderNode, Para, Project, Run } from '../model/types';
import { NOTE_CH, rawText, walk } from '../model/util';

/** Find and replace over the project itself, so that documents that are not open are searched too. */

export interface FindOpts {
  matchCase?: boolean;
  whole?: boolean;
}
export type Part = 'text' | 'faded' | 'footnote' | 'card' | 'title' | 'synopsis' | 'notes';
export interface Hit {
  doc: string;
  part: Part;
  para: number;
  /** Position in the paragraph (or in the faded text, the note…). */
  at: number;
  len: number;
  /** Footnote or card. */
  id?: string;
  before: string;
  hit: string;
  after: string;
  /** Inside a citation, which is made by the citation style: never replaced. */
  fixed?: boolean;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Straight and curly quotes find each other; any run of spaces is a space. */
export function matcher(q: string, o: FindOpts = {}): RegExp | null {
  if (!q.trim()) return null;
  const body = esc(q)
    .replace(/['‘’]/g, "['‘’]")
    .replace(/["“”]/g, '["“”]')
    .replace(/[ \u00a0]+/g, '[ \\u00a0]+');
  const edge = (c: string, re: string) => (o.whole && /[\p{L}\p{N}]/u.test(c) ? re : '');
  return new RegExp(edge(q[0], '(?<![\\p{L}\\p{N}\\p{M}])') + body + edge(q[q.length - 1], '(?![\\p{L}\\p{N}\\p{M}])'), 'gu' + (o.matchCase ? '' : 'i'));
}

/** [start, end) of the citations in a paragraph. */
function citeSpans(p: Para): [number, number][] {
  const out: [number, number][] = [];
  let at = 0;
  for (const r of p.runs) {
    if (r.cite) out.push([at, at + r.text.length]);
    at += r.text.length;
  }
  return out;
}

export function findIn(n: BinderNode, re: RegExp, out: Hit[], max = 2000): void {
  const scan = (s: string, part: Part, para: number, id?: string, spans?: [number, number][]) => {
    for (const m of s.matchAll(re)) {
      if (out.length >= max) return;
      const at = m.index;
      const end = at + m[0].length;
      const show = (x: string) => x.replaceAll(NOTE_CH, '');
      out.push({
        doc: n.id, part, para, at, len: m[0].length, ...(id ? { id } : {}),
        before: show(s.slice(Math.max(0, at - 36), at)), hit: show(m[0]), after: show(s.slice(end, end + 44)),
        ...(spans?.some(([a, b]) => at < b && end > a) ? { fixed: true } : {}),
      });
    }
  };
  scan(n.title, 'title', -1);
  scan(n.synopsis, 'synopsis', -1);
  n.paras.forEach((p, i) => {
    scan(rawText(p), 'text', i, undefined, citeSpans(p));
    scan(p.ghost, 'faded', i);
    for (const r of p.runs) if (r.fn) scan(r.fn.t, 'footnote', i, r.fn.id);
    for (const m of p.memos ?? []) scan(m.text, 'card', i, m.id);
  });
  scan(n.notes, 'notes', -1);
}
export function findAll(p: Project, docId: string | null, re: RegExp, max = 2000): Hit[] {
  const out: Hit[] = [];
  walk(p.root, n => {
    if (docId ? n.id === docId : !n.special) findIn(n, re, out, max);
  });
  return out;
}

export type Swap = (hit: string) => string;

/** Replace in runs, across italics and the like; the new words look like the first of the old. Only the match at `only`, if given. */
export function replaceRuns(runs: Run[], re: RegExp, to: Swap, only?: number): Run[] {
  const text = runs.map(r => r.text).join('');
  const starts: number[] = [];
  let at = 0;
  for (const r of runs) {
    starts.push(at);
    at += r.text.length;
  }
  const out = runs.map(r => ({ ...r }));
  for (const m of [...text.matchAll(re)].reverse()) {
    if (only !== undefined && m.index !== only) continue;
    const a = m.index;
    const b = a + m[0].length;
    const hit = runs.map((r, i) => ({ r, i })).filter(({ r, i }) => starts[i] < b && starts[i] + r.text.length > a);
    if (hit.some(({ r }) => r.cite || r.fn)) continue;
    hit.forEach(({ i }, k) => {
      const s = Math.max(0, a - starts[i]);
      const e = Math.min(runs[i].text.length, b - starts[i]);
      // Later matches in this run are done already: only what follows this one may have changed length.
      out[i].text = out[i].text.slice(0, s) + (k ? '' : to(m[0])) + out[i].text.slice(e);
    });
  }
  return out.filter(r => r.text);
}

/** Replace throughout paragraphs: text, faded text and its other versions, footnotes, cards. Returns the same array if nothing changed. */
export function replaceParas(paras: Para[], re: RegExp, to: Swap, one?: Hit): Para[] {
  const inStr = (s: string, only?: number) => s.replace(re, (...a) => {
    const at = a.find((x, i) => i > 0 && typeof x === 'number') as number;
    return only !== undefined && at !== only ? (a[0] as string) : to(a[0] as string);
  });
  let any = false;
  const next = paras.map((p, i): Para => {
    if (one && i !== one.para) return p;
    const all = !one;
    let q: Para = p;
    if (all || one.part === 'text') q = { ...q, runs: replaceRuns(q.runs, re, to, one?.at) };
    if (all || one.part === 'footnote') q = { ...q, runs: q.runs.map(r => (r.fn && (all || r.fn.id === one.id) ? { ...r, fn: { ...r.fn, t: inStr(r.fn.t, one?.at) } } : r)) };
    if ((all || one.part === 'faded') && q.ghost) {
      q = { ...q, ghost: inStr(q.ghost, one?.at) };
      if (all && q.alts) q.alts = q.alts.map(a => ({ ...a, text: inStr(a.text) }));
      else if (q.alts && q.ai !== undefined && q.alts[q.ai]) q.alts = q.alts.map((a, k) => (k === q.ai ? { ...a, text: q.ghost } : a));
    }
    if ((all || one.part === 'card') && q.memos) q = { ...q, memos: q.memos.map(m => (all || m.id === one.id ? { ...m, text: inStr(m.text, one?.at), ...(all && m.para ? { para: replaceParas([m.para], re, to)[0] } : {}) } : m)) };
    if (JSON.stringify(q) === JSON.stringify(p)) return p;
    any = true;
    return q;
  });
  return any ? next : paras;
}

/** The same for a whole document: title, synopsis and notes too. */
export function replaceNode(n: BinderNode, re: RegExp, to: Swap): Partial<BinderNode> {
  const s = (x: string) => x.replace(re, m => to(m));
  const out: Partial<BinderNode> = {};
  if (s(n.title) !== n.title) out.title = s(n.title);
  if (s(n.synopsis) !== n.synopsis) out.synopsis = s(n.synopsis);
  if (s(n.notes) !== n.notes) out.notes = s(n.notes);
  const paras = replaceParas(n.paras, re, to);
  if (paras !== n.paras) out.paras = paras;
  return out;
}
