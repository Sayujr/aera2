import type { Memo, Para } from '../model/types';
import { paraText, uuid } from '../model/util';
import { similarity, SAME_PARA } from '../editor/diff';
import { lcsPairs } from '../sync/ghosts';

/**
 * One document changed on two devices, put together paragraph by paragraph. `base` holds the
 * fingerprint of each paragraph as the two last had it. A paragraph changed on one side only is
 * taken from there; new paragraphs from both are kept; a paragraph changed on both stays as it is
 * here, with the other device's version in a card under it. Nothing typed is ever dropped.
 */
export function mergeParas(mine: Para[], theirs: Para[], base: string[], fp: (p: Para) => string, label: string): { paras: Para[]; twice: number } {
  const M = mine.map(fp);
  const T = theirs.map(fp);
  const inM = new Map(lcsPairs(base, M));
  const inT = new Map(lcsPairs(base, T));
  const known = new Set(base);
  const out: Para[] = [];
  let twice = 0;
  let b0 = 0;
  let m0 = 0;
  let t0 = 0;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

  const gap = (b1: number, m1: number, t1: number) => {
    const bs = base.slice(b0, b1);
    const ms = M.slice(m0, m1);
    const ts = T.slice(t0, t1);
    if (same(ms, ts) || same(ts, bs)) out.push(...mine.slice(m0, m1));
    else if (same(ms, bs)) out.push(...theirs.slice(t0, t1));
    else {
      const res = both(mine.slice(m0, m1), theirs.slice(t0, t1), ms, ts, bs.length);
      out.push(...res);
    }
  };

  const both = (ms: Para[], ts: Para[], mh: string[], th: string[], n: number): Para[] => {
    const res: Para[] = [];
    let i = 0;
    let j = 0;
    const alone = (p: Para, h: string) => {
      // As it was before, and the other side has let it go: gone.
      if (!known.has(h)) res.push(p);
    };
    for (const [a, b] of pairUp(ms, ts, mh, th, n)) {
      while (i < a) alone(ms[i], mh[i++]);
      while (j < b) alone(ts[j], th[j++]);
      const [p, two] = one(ms[a], ts[b], mh[a], th[b]);
      if (two) twice++;
      res.push(p);
      i = a + 1;
      j = b + 1;
    }
    while (i < ms.length) alone(ms[i], mh[i++]);
    while (j < ts.length) alone(ts[j], th[j++]);
    return res;
  };

  /** One paragraph, in two states. */
  const one = (m: Para, t: Para, mh: string, th: string): [Para, boolean] => {
    if (mh === th || known.has(th)) return [m, false];
    if (known.has(mh)) return [t, false];
    const memos = [...(m.memos ?? [])];
    for (const x of t.memos ?? []) if (!memos.some(y => y.id === x.id)) memos.push(x);
    const withMemos = (p: Para): Para => {
      const { memos: _, ...rest } = p;
      return memos.length ? { ...rest, memos } : rest;
    };
    const bare = (p: Para) => JSON.stringify({ ...p, memos: undefined, alts: undefined, ai: undefined });
    if (bare(m) === bare(t)) return [withMemos(m), false];
    const mt = paraText(m);
    const tt = paraText(t);
    // One only goes on from the other.
    if (mt && tt.startsWith(mt) && (!m.ghost || t.ghost.length <= m.ghost.length)) return [withMemos(t), false];
    if (tt && mt.startsWith(tt) && (!t.ghost || m.ghost.length <= t.ghost.length)) return [withMemos(m), false];
    if (!tt && !t.ghost) return [withMemos(m), false];
    if (!mt && !m.ghost) return [withMemos(t), false];
    const { memos: _m, ...para } = t;
    if (memos.some(x => x.para && bare(x.para) === bare(para))) return [withMemos(m), false];
    const card: Memo = { id: uuid(), t: new Date().toISOString(), by: 'me', kind: 'other', text: label, para };
    memos.push(card);
    return [withMemos(m), true];
  };

  for (let b = 0; b < base.length; b++) {
    const m = inM.get(b);
    const t = inT.get(b);
    if (m === undefined || t === undefined) continue;
    gap(b, m, t);
    out.push(mine[m]);
    b0 = b + 1;
    m0 = m + 1;
    t0 = t + 1;
  }
  gap(base.length, M.length, T.length);
  return { paras: out, twice };
}

/** Which paragraph here is which there, in order. */
function pairUp(ms: Para[], ts: Para[], mh: string[], th: string[], n: number): [number, number][] {
  if (ms.length === ts.length && ms.length === n) return ms.map((_, i) => [i, i]);
  if (ms.length * ts.length > 60000) return [];
  const text = (p: Para) => paraText(p) || p.ghost;
  const A = ms.map(text);
  const B = ts.map(text);
  const s = A.map((a, i) => B.map((b, j) => (mh[i] === th[j] ? 2 : a && b ? Math.max(similarity(a, b), a.startsWith(b) || b.startsWith(a) ? 0.9 : 0) : 0)));
  const d = Array.from({ length: A.length + 1 }, () => new Float64Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) d[i][j] = Math.max(d[i + 1][j], d[i][j + 1], s[i][j] >= SAME_PARA ? s[i][j] + d[i + 1][j + 1] : 0);
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < A.length && j < B.length; ) {
    if (s[i][j] >= SAME_PARA && d[i][j] === s[i][j] + d[i + 1][j + 1]) out.push([i++, j++]);
    else if (d[i][j] === d[i + 1][j]) i++;
    else j++;
  }
  return out;
}
