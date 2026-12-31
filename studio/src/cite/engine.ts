import type { Cite, Para, Project, RefItem, Run } from '../model/types';
import { normalizeRuns, walk } from '../model/util';

/** Citations and reference lists in a real citation style, by citeproc-js. Loaded only when used. */

export const STYLES = [
  { id: 'apa', name: 'APA (7th edition)', list: 'References' },
  { id: 'chicago-author-date', name: 'Chicago, author–date (18th edition)', list: 'References' },
  { id: 'modern-language-association', name: 'MLA (9th edition)', list: 'Works Cited' },
] as const;
export const styleOf = (p: Project): string => (STYLES.some(s => s.id === p.citeStyle) ? p.citeStyle! : 'apa');
export const listName = (style: string): string => STYLES.find(s => s.id === style)?.list ?? 'References';

interface Engine {
  rebuildProcessorState(c: object[], format: string): [string, number, string][];
  updateItems(ids: string[]): void;
  makeBibliography(): [object, string[]] | false;
}
interface CSLModule {
  Engine: new (sys: object, style: string, lang: string) => Engine;
}
const XML: Record<string, () => Promise<{ default: string }>> = {
  apa: () => import('./apa.csl?raw'),
  'chicago-author-date': () => import('./chicago-author-date.csl?raw'),
  'modern-language-association': () => import('./modern-language-association.csl?raw'),
};

async function engine(style: string, refs: Record<string, RefItem>): Promise<Engine> {
  const [mod, xml, loc] = await Promise.all([import('citeproc'), XML[style](), import('./en-US.xml?raw')]);
  const CSL = ((mod as { default?: unknown }).default ?? mod) as CSLModule;
  return new CSL.Engine({ retrieveLocale: () => loc.default, retrieveItem: (id: string) => ({ ...refs[id], id }) }, xml.default, 'en-US');
}

const LOC: [RegExp, string][] = [
  [/^(?:pp?|pages?)\.?\s+/i, 'page'],
  [/^(?:ch|chap|chapters?)\.?\s+/i, 'chapter'],
  [/^(?:sec|sections?)\.?\s+|^§+\s*/i, 'section'],
  [/^(?:para|paragraphs?|¶)\.?\s*/i, 'paragraph'],
  [/^(?:vol|volumes?)\.?\s+/i, 'volume'],
];
/** “4”, “p. 4”, “pp. 4-6”, “ch. 3” */
export function locator(s: string | undefined): { locator?: string; label?: string } {
  const t = s?.trim();
  if (!t) return {};
  for (const [re, label] of LOC) if (re.test(t)) return { locator: t.replace(re, ''), label };
  return { locator: t, label: 'page' };
}

/** What each citation should read, given all of them in order. Ones whose works are unknown are left out. */
export async function labels(cites: Cite[], refs: Record<string, RefItem>, style: string): Promise<Map<string, string>> {
  const good = cites.filter(c => c.items.length && c.items.every(i => refs[i.key]));
  if (!good.length) return new Map();
  const e = await engine(style, refs);
  const spaced = (s: string | undefined, end: boolean) => (s?.trim() ? (end ? (/^[,;.:]/.test(s.trim()) ? s.trim() : ', ' + s.trim()) : s.trim() + ' ') : undefined);
  const out = e.rebuildProcessorState(
    good.map(c => ({
      citationID: c.id,
      citationItems: c.items.map(i => ({ id: i.key, ...locator(i.loc), ...(i.pre ? { prefix: spaced(i.pre, false) } : {}), ...(i.suf ? { suffix: spaced(i.suf, true) } : {}) })),
      properties: { noteIndex: 0, ...(c.inText ? { mode: 'composite' } : {}) },
    })),
    'text',
  );
  return new Map(out.map(x => [x[0], x[2]]));
}

const unHtml = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** The reference list for some works, one paragraph each, titles in italics. */
export async function bibliography(keys: string[], refs: Record<string, RefItem>, style: string): Promise<Para[]> {
  const ids = [...new Set(keys)].filter(k => refs[k]);
  if (!ids.length) return [];
  const e = await engine(style, refs);
  e.updateItems(ids);
  const b = e.makeBibliography();
  if (!b) return [];
  return b[1].map(html => {
    const runs: Run[] = [];
    let i = false;
    for (const bit of html.replace(/\s+/g, ' ').trim().split(/(<\/?i>)/)) {
      if (bit === '<i>') i = true;
      else if (bit === '</i>') i = false;
      else if (unHtml(bit)) runs.push({ text: unHtml(bit), ...(i ? { i: true } : {}) });
    }
    return { runs: normalizeRuns(runs), level: 0 as const, kind: 'ref' as const, ghost: '' };
  });
}

/** Every citation in some paragraphs, in order. */
export const citesIn = (paras: Para[]): { cite: Cite; text: string }[] => {
  const out: { cite: Cite; text: string }[] = [];
  for (const p of paras)
    for (const r of p.runs) {
      if (!r.cite) continue;
      const last = out[out.length - 1];
      if (last?.cite.id === r.cite.id) last.text += r.text;
      else out.push({ cite: r.cite, text: r.text });
    }
  return out;
};

/** Keys of the works cited in the project (the Trash left out). */
export function citedKeys(p: Project): string[] {
  const keys = new Set<string>();
  walk(p.root, n => {
    if (n.special === 'trash') return false;
    for (const c of citesIn(n.paras)) for (const i of c.cite.items) keys.add(i.key);
  });
  return [...keys];
}

/* ---------- how a work is shown and found ---------- */

type Name = { family?: string; given?: string; literal?: string };
export const people = (r: RefItem): string => {
  const a = ((r.author ?? r.editor ?? []) as Name[]).map(n => n.family ?? n.literal ?? '').filter(Boolean);
  return a.length > 3 ? `${a[0]} et al.` : a.length > 1 ? `${a.slice(0, -1).join(', ')} & ${a[a.length - 1]}` : (a[0] ?? '');
};
export const yearOf = (r: RefItem): string => {
  const d = r.issued as { 'date-parts'?: (string | number)[][]; literal?: string; raw?: string } | undefined;
  return String(d?.['date-parts']?.[0]?.[0] ?? (d?.raw ?? d?.literal ?? '').match(/\d{4}/)?.[0] ?? '');
};
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Works matching all the words: authors, year, title, journal. Authors count most. */
export function findRefs(list: RefItem[], q: string, max = 40): RefItem[] {
  const words = plain(q).split(/\s+/).filter(Boolean);
  if (!words.length) return list.slice(0, max);
  const hits: [number, RefItem][] = [];
  for (const r of list) {
    const who = plain([...((r.author ?? []) as Name[]), ...((r.editor ?? []) as Name[])].map(n => `${n.given ?? ''} ${n.family ?? n.literal ?? ''}`).join(' '));
    const all = `${who} ${yearOf(r)} ${plain(String(r.title ?? ''))} ${plain(String(r['container-title'] ?? ''))}`;
    if (!words.every(w => all.includes(w))) continue;
    hits.push([words.reduce((a, w) => a + (new RegExp(`(^|[\\s-])${w.replace(/[^\p{L}\p{N}]/gu, '\\$&')}`, 'u').test(who) ? 2 : 0), 0), r]);
  }
  return hits.sort((a, b) => b[0] - a[0]).slice(0, max).map(h => h[1]);
}
