import type { BinderNode, Para, Project, Run, Level, NodeKind, Label } from './types';

export const uuid = (): string =>
  (globalThis.crypto?.randomUUID?.() ??
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    })
  ).toUpperCase();

export const nowIso = (): string => new Date().toISOString();

/** Stands where a footnote's number goes: takes no room, and is never a word. */
export const NOTE_CH = '\u2060';
/** The paragraph's characters as the editor has them (footnote places included). */
export const rawText = (p: Para): string => p.runs.map(r => r.text).join('');
/** The paragraph's words. */
export const paraText = (p: Para): string => rawText(p).replaceAll(NOTE_CH, '');

export const plainPara = (text: string, level: Level = 0, ghost = ''): Para => ({
  runs: text ? [{ text }] : [],
  level,
  ghost,
});

/** Merge adjacent runs with identical formatting and drop empty ones. */
export function normalizeRuns(runs: Run[], keepSource = false): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    if (r.fn || r.cite) {
      // Never run together with what is around them.
      out.push({ text: r.fn ? NOTE_CH : r.text, ...(r.i ? { i: true } : {}), ...(r.b ? { b: true } : {}), ...(r.fn ? { fn: r.fn } : { cite: r.cite }) });
      continue;
    }
    const k = keepSource ? (r.k ?? '') : '';
    const v = keepSource && r.v ? 1 : 0;
    if (last && !last.fn && !last.cite && !!last.i === !!r.i && !!last.b === !!r.b && (last.k ?? '') === k && (last.v ?? 0) === v) last.text += r.text;
    else out.push({ text: r.text, ...(r.i ? { i: true } : {}), ...(r.b ? { b: true } : {}), ...(k ? { k } : {}), ...(v ? { v: 1 as const } : {}) });
  }
  return out;
}

export function makeNode(title: string, kind: NodeKind, paras: Para[] = [], extra: Partial<BinderNode> = {}): BinderNode {
  const t = nowIso();
  return {
    id: uuid(),
    title,
    kind,
    paras,
    synopsis: '',
    notes: '',
    labelId: -1,
    includeInCompile: true,
    pinned: false,
    open: true,
    created: t,
    modified: t,
    children: [],
    ...extra,
  };
}

/** Depth-first walk. Return false from fn to skip a node's children. */
export function walk(nodes: BinderNode[], fn: (n: BinderNode, parent: BinderNode | null, depth: number) => void | false, parent: BinderNode | null = null, depth = 0): void {
  for (const n of nodes) {
    if (fn(n, parent, depth) === false) continue;
    walk(n.children, fn, n, depth + 1);
  }
}

export function findNode(p: Project, id: string): { node: BinderNode; parent: BinderNode | null } | null {
  let hit: { node: BinderNode; parent: BinderNode | null } | null = null;
  walk(p.root, (n, parent) => {
    if (n.id === id) hit = { node: n, parent };
  });
  return hit;
}

export const wordCount = (s: string): number => (s.trim().match(/\S+/g) || []).length;

export const DEFAULT_LABELS: Label[] = [
  { id: 0, name: 'Red', color: '#b23b3b' },
  { id: 1, name: 'Orange', color: '#d17a22' },
  { id: 2, name: 'Green', color: '#3d8b4f' },
  { id: 3, name: 'Blue', color: '#2f6fb0' },
  { id: 4, name: 'Purple', color: '#7a4fa0' },
];

/** Deep clone a node, giving it and all descendants fresh ids (for duplicate). */
export function cloneFresh(n: BinderNode): BinderNode {
  return { ...structuredClone(n), id: uuid(), children: n.children.map(cloneFresh) };
}
