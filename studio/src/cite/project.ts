import type { Cite, Para, RefItem } from '../model/types';
import { walk } from '../model/util';
import { putParas } from '../find/apply';
import { store } from '../store/store';
import { citedKeys, citesIn, labels } from './engine';
import { loadRefs } from './library';

/** Keep what a citation needs with the project, so it works on any device without Zotero. */
export function keepRefs(items: RefItem[]): void {
  const refs = { ...(store.project.refs ?? {}) };
  for (const r of items) {
    // Abstracts and private notes stay in Zotero.
    const { abstract: _a, note: _n, ...rest } = r as RefItem & { abstract?: unknown; note?: unknown };
    refs[r.id] = rest as RefItem;
  }
  store.patchProject({ refs });
}
/** Citations pasted from another project: find their works in the library kept here. */
export async function fillRefs(): Promise<string[]> {
  const missing = citedKeys(store.project).filter(k => !store.project.refs?.[k]);
  if (!missing.length) return [];
  const lib = await loadRefs();
  const found = (lib?.items ?? []).filter(r => missing.includes(r.id));
  if (found.length) keepRefs(found);
  return missing.filter(k => !found.some(r => r.id === k));
}

/** Every citation in the project rewritten in a style. Ones you edited by hand are left alone. */
export async function restyle(style: string): Promise<void> {
  const p = store.project;
  store.patchProject({ citeStyle: style });
  const docs: { id: string; cites: Cite[] }[] = [];
  walk(p.root, n => {
    const c = citesIn(n.paras).map(x => x.cite);
    if (c.length) docs.push({ id: n.id, cites: c });
  });
  for (const d of docs) {
    const made = await labels(d.cites, p.refs ?? {}, style);
    if (store.project !== p) return;
    const n = store.node(d.id);
    if (!n) continue;
    let any = false;
    const paras = n.paras.map((x): Para => {
      if (!x.runs.some(r => r.cite && made.get(r.cite.id) && r.text === r.cite.l && made.get(r.cite.id) !== r.text)) return x;
      any = true;
      return { ...x, runs: x.runs.map(r => (r.cite && r.text === r.cite.l && made.get(r.cite.id) ? { ...r, text: made.get(r.cite.id)!, cite: { ...r.cite, l: made.get(r.cite.id)! } } : r)) };
    });
    if (any) putParas(d.id, paras);
  }
}
