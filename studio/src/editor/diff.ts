/**
 * Word-level comparison of paragraphs: the LCS diff behind the merge view, paragraph
 * alignment between two versions, and how alike two paragraphs are.
 */

export type DiffOp = ['=' | '-' | '+', string];

/** Words and the spaces between them, so a diff can be put back together exactly. */
export const tokens = (s: string): string[] => s.split(/(\s+)/).filter(x => x !== '');

/** Word diff of a → b. Spaces count as tokens so joining one side gives that side back. */
export function diffWords(a: string, b: string): DiffOp[] {
  const A = tokens(a);
  const B = tokens(b);
  const n = A.length;
  const m = B.length;
  // Long paragraphs: a cheap fallback keeps the merge view quick.
  if (n * m > 4e6) return [...A.map(w => ['-', w] as DiffOp), ...B.map(w => ['+', w] as DiffOp)];
  const L: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) {
      out.push(['=', A[i]]);
      i++;
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) out.push(['-', A[i++]]);
    else out.push(['+', B[j++]]);
  }
  while (i < n) out.push(['-', A[i++]]);
  while (j < m) out.push(['+', B[j++]]);
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '');

/** Share of words two paragraphs have in common, 0–1. */
export function similarity(a: string, b: string): number {
  const A = norm(a);
  const B = norm(b);
  if (!A.trim() || !B.trim()) return 0;
  if (A === B) return 1;
  let same = 0;
  let total = 0;
  for (const [o, w] of diffWords(A, B)) {
    if (!/\S/.test(w)) continue;
    total++;
    if (o === '=') same++;
  }
  return total ? same / total : 0;
}

export const SAME_PARA = 0.45;

export interface Row {
  l: number | null; // index in A
  r: number | null; // index in B
}

/** Pair paragraphs of two versions in order, matching ones that are alike. */
export function alignParas(A: string[], B: string[], threshold = SAME_PARA): Row[] {
  const n = A.length;
  const m = B.length;
  const ok: boolean[][] = A.map(a => B.map(b => similarity(a, b) > threshold));
  const S: Float32Array[] = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) S[i][j] = Math.max(S[i + 1][j], S[i][j + 1], ok[i][j] ? S[i + 1][j + 1] + 1 : 0);
  const rows: Row[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && ok[i][j] && S[i][j] === S[i + 1][j + 1] + 1) rows.push({ l: i++, r: j++ });
    else if (j >= m || (i < n && S[i + 1][j] >= S[i][j + 1])) rows.push({ l: i++, r: null });
    else rows.push({ l: null, r: j++ });
  }
  return rows;
}

/** Single-word swaps between two versions (e.g. "teh" → "the"): what a typo fixer can learn from. */
export function wordSwaps(a: string, b: string): [string, string][] {
  const d = diffWords(a, b).filter(([, w]) => /\S/.test(w));
  const out: [string, string][] = [];
  for (let k = 0; k + 1 < d.length; k++) {
    const [o1, w1] = d[k];
    const [o2, w2] = d[k + 1];
    const prevEq = k === 0 || d[k - 1][0] === '=';
    const nextEq = k + 2 >= d.length || d[k + 2][0] === '=';
    if (o1 === '-' && o2 === '+' && prevEq && nextEq) {
      const x = w1.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
      const y = w2.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
      if (x && y && x.toLowerCase() !== y.toLowerCase()) out.push([x, y]);
    }
  }
  return out;
}
