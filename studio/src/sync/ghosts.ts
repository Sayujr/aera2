// Carry faded draft text (Para.ghost) across an incoming file change. Files never contain ghosts,
// so when a .md file changes outside the app the new paragraphs arrive with ghost ''. Rule:
//
//  1. Paragraphs are aligned by exact text (longest common subsequence). A paragraph whose text is
//     unchanged keeps its ghost (and takes the file's level/formatting).
//  2. Between two aligned paragraphs, old and new paragraphs that were edited are paired in order;
//     an edited paragraph keeps the ghost of the paragraph it replaced.
//  3. An old paragraph that was deleted in the file but had a ghost becomes a ghost-only paragraph
//     (no text) at the same place, so the faded draft is not lost. Ghost-only paragraphs write
//     nothing to Markdown, so this never changes the file.
//  4. Existing ghost-only paragraphs stay where they were (after the paragraph they followed).
//     Empty paragraphs with no ghost are dropped (Markdown cannot hold them anyway).

import type { Para } from '../model/types';
import { paraText } from '../model/util';

interface OldItem {
  p: Para;
  text: string;
  trailing: Para[]; // ghost-only paragraphs that followed it
}

export function lcsPairs(a: string[], b: string[]): [number, number][] {
  const n = a.length, m = b.length;
  // Trim common prefix/suffix first: the usual edit touches few paragraphs.
  let s = 0;
  while (s < n && s < m && a[s] === b[s]) s++;
  let e = 0;
  while (e < n - s && e < m - s && a[n - 1 - e] === b[m - 1 - e]) e++;
  const pairs: [number, number][] = [];
  for (let i = 0; i < s; i++) pairs.push([i, i]);
  const A = a.slice(s, n - e), B = b.slice(s, m - e);
  const N = A.length, M = B.length;
  if (N && M) {
    const dp: Uint32Array[] = Array.from({ length: N + 1 }, () => new Uint32Array(M + 1));
    for (let i = N - 1; i >= 0; i--)
      for (let j = M - 1; j >= 0; j--)
        dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0, j = 0;
    while (i < N && j < M) {
      if (A[i] === B[j]) {
        pairs.push([s + i, s + j]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
      else j++;
    }
  }
  for (let k = 0; k < e; k++) pairs.push([n - e + k, m - e + k]);
  return pairs;
}

/** Files hold citations as plain text; where the same text comes back, it is the same citation. */
function recite(oldParas: Para[], next: Para[]): Para[] {
  const cites = oldParas.flatMap(p => p.runs.filter(r => r.cite));
  if (!cites.length) return next;
  return next.map(p => {
    let runs = p.runs;
    for (const c of [...cites]) {
      const i = runs.findIndex(r => !r.cite && !r.fn && r.text.includes(c.text));
      if (i < 0) continue;
      const r = runs[i];
      const at = r.text.indexOf(c.text);
      runs = [...runs.slice(0, i), { ...r, text: r.text.slice(0, at) }, { ...r, text: c.text, cite: c.cite }, { ...r, text: r.text.slice(at + c.text.length) }, ...runs.slice(i + 1)].filter(x => x.text);
      cites.splice(cites.indexOf(c), 1);
    }
    return runs === p.runs ? p : { ...p, runs };
  });
}

export function mergeGhosts(oldParas: Para[], file: Para[]): Para[] {
  const incoming = recite(oldParas, file);
  const leading: Para[] = [];
  const old: OldItem[] = [];
  for (const p of oldParas) {
    const text = paraText(p);
    if (text) old.push({ p, text, trailing: [] });
    else if (p.ghost) (old.length ? old[old.length - 1].trailing : leading).push({ ...p, runs: [] });
  }
  if (!old.some(o => o.p.ghost || o.p.memos || o.trailing.length) && !leading.length) return incoming;

  const next = incoming.map(p => ({ ...p, ghost: '' }));
  const pairs = lcsPairs(old.map(o => o.text), next.map(paraText));
  const out: Para[] = [...leading];
  let oi = 0, ni = 0;
  const flushGap = (oEnd: number, nEnd: number) => {
    const oGap = old.slice(oi, oEnd), nGap = next.slice(ni, nEnd);
    const k = Math.min(oGap.length, nGap.length);
    for (let x = 0; x < nGap.length; x++) {
      if (x < k) {
        nGap[x].ghost = oGap[x].p.ghost;
        if (oGap[x].p.memos) nGap[x].memos = oGap[x].p.memos;
      }
      out.push(nGap[x]);
      if (x < k) out.push(...oGap[x].trailing);
    }
    for (let x = k; x < oGap.length; x++) {
      if (oGap[x].p.ghost) out.push({ runs: [], level: oGap[x].p.level, ghost: oGap[x].p.ghost });
      out.push(...oGap[x].trailing);
    }
  };
  for (const [a, b] of pairs) {
    flushGap(a, b);
    next[b].ghost = old[a].p.ghost;
    if (old[a].p.memos) next[b].memos = old[a].p.memos;
    out.push(next[b], ...old[a].trailing);
    oi = a + 1;
    ni = b + 1;
  }
  flushGap(old.length, next.length);
  return out;
}
