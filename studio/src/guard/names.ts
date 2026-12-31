import type { BinderNode, Project } from '../model/types';
import { walk } from '../model/util';
import { matcher, replaceNode } from '../find/find';
import { isCommonWord } from '../editor/typos';

/**
 * Real names and the pseudonyms that stand for them. The list never goes into the project, so it
 * is in no export, synced folder, backup or shared copy: it stays in this browser or app only.
 */
export interface RealName {
  real: string;
  alias: string;
}
const KEY = (pid: string) => 'escritoire:private-names:' + pid;
const mem = new Map<string, RealName[]>();

export function namesOf(pid: string): RealName[] {
  let l = mem.get(pid);
  if (!l) {
    try {
      l = JSON.parse(localStorage.getItem(KEY(pid)) || '[]') as RealName[];
    } catch {
      l = [];
    }
    mem.set(pid, l);
  }
  return l;
}
/** When the list was last changed: 0 if there is none. */
export function namesStamp(pid: string): number {
  if (!namesOf(pid).length) return 0;
  try {
    return Number(localStorage.getItem(KEY(pid) + ':t')) || 1;
  } catch {
    return 1;
  }
}
/** False if this browser would not keep it (it then lasts until the page is closed). */
export function saveNames(pid: string, list: RealName[]): boolean {
  mem.set(pid, list);
  try {
    if (list.length) localStorage.setItem(KEY(pid), JSON.stringify(list));
    else localStorage.removeItem(KEY(pid));
    localStorage.setItem(KEY(pid) + ':t', String(Date.now()));
    return true;
  } catch {
    return false;
  }
}
/** One per line: Real Name = Pseudonym */
export function parseNames(text: string): RealName[] {
  const out: RealName[] = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^(.*?)\s*(?:=+>?|→|\t)\s*(.*)$/);
    const real = (m ? m[1] : line).trim();
    if (real && !out.some(x => x.real.toLowerCase() === real.toLowerCase())) out.push({ real, alias: (m?.[2] ?? '').trim() });
  }
  return out;
}

/**
 * Does this stretch of text stand for the name? Any capitals do. A single name written small
 * counts too (dictation does that), unless it is an everyday word: “will”, “grace”.
 */
const counts = (real: string, hit: string): boolean => /\s/.test(real.trim()) || hit !== hit.toLowerCase() || real === real.toLowerCase() || !isCommonWord(real);

const ordered = (list: RealName[]) => [...list].sort((a, b) => b.real.length - a.real.length);
const STAND_IN = '[name]';

export function countNames(text: string, list: RealName[]): Map<string, number> {
  const out = new Map<string, number>();
  let rest = text;
  for (const n of ordered(list)) {
    const re = matcher(n.real, { whole: true });
    if (!re) continue;
    rest = rest.replace(re, hit => {
      if (!counts(n.real, hit)) return hit;
      out.set(n.real, (out.get(n.real) ?? 0) + 1);
      return '\u0000';
    });
  }
  return out;
}
export function hideNames(text: string, list: RealName[]): string {
  for (const n of ordered(list)) {
    const re = matcher(n.real, { whole: true });
    if (re) text = text.replace(re, hit => (counts(n.real, hit) ? n.alias || STAND_IN : hit));
  }
  return text;
}
/** A document with the pseudonyms in: text, footnotes, notes, title, synopsis. */
export function hideInNode(n: BinderNode, list: RealName[]): BinderNode {
  let out = n;
  for (const x of ordered(list)) {
    const re = matcher(x.real, { whole: true });
    if (re) out = { ...out, ...replaceNode(out, re, hit => (counts(x.real, hit) ? x.alias || STAND_IN : hit)) };
  }
  return out;
}
export const hideInTree = (nodes: BinderNode[], list: RealName[]): BinderNode[] => nodes.map(n => ({ ...hideInNode(n, list), children: hideInTree(n.children, list) }));

/** Everything in a document an export might hold. */
export const nodeWords = (n: BinderNode): string =>
  [n.title, n.synopsis, n.notes, ...n.paras.flatMap(p => [p.runs.map(r => r.text).join(''), ...p.runs.flatMap(r => (r.fn ? [r.fn.t] : []))])].join('\n');
export function namesInTree(nodes: BinderNode[], list: RealName[]): Map<string, number> {
  const texts: string[] = [];
  walk(nodes, n => {
    if (n.special === 'trash') return false;
    texts.push(nodeWords(n));
  });
  return countNames(texts.join('\n'), list);
}

/** Parts of a full name that also stand alone in the text and are not in the list yet: “Priya” for Priya Sharma. */
export function looseParts(p: Project, list: RealName[]): { part: string; alias: string; n: number }[] {
  const texts: string[] = [];
  walk(p.root, n => {
    if (n.special === 'trash') return false;
    texts.push(nodeWords(n), ...n.paras.map(x => x.ghost));
  });
  const all = texts.join('\n');
  const out: { part: string; alias: string; n: number }[] = [];
  for (const x of list) {
    const parts = x.real.split(/\s+/);
    const to = x.alias.split(/\s+/);
    if (parts.length < 2) continue;
    parts.forEach((part, i) => {
      if (part.length < 3 || list.some(y => y.real.toLowerCase() === part.toLowerCase()) || out.some(o => o.part === part)) return;
      const n = countNames(all, [x, { real: part, alias: '' }]).get(part) ?? 0;
      if (n) out.push({ part, alias: (i === 0 ? to[0] : to.length === parts.length ? to[i] : '') || x.alias, n });
    });
  }
  return out;
}

/** Claude's answer about text with pseudonyms in: your real names again, where a pseudonym stands for one
 * name only and was not in what you wrote already. */
export function restoreNames(text: string, all: RealName[], sent: string): string {
  const list = all.filter(n => n.alias);
  for (const n of [...list].sort((a, b) => b.alias.length - a.alias.length)) {
    if (list.some(m => m !== n && m.alias.toLowerCase() === n.alias.toLowerCase())) continue;
    const re = matcher(n.alias, { whole: true, matchCase: true });
    if (re && !re.test(sent)) text = text.replace(re, () => n.real);
  }
  return text;
}
