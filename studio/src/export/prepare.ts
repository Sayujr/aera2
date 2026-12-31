import type { BinderNode, Project, Run } from '../model/types';
import { makeNode, walk } from '../model/util';
import { hideInTree, type RealName } from '../guard/names';
import { isTrash } from './common';

/** What goes out: citations worked out across the whole of it, a reference list at the end, pseudonyms in. The project itself is untouched. */
export interface Ready {
  project: Project;
  /** The chosen documents, plus the reference list. */
  ids: string[];
  nodes: BinderNode[];
}

/** Works cited in some documents. */
export function worksIn(nodes: BinderNode[]): string[] {
  const keys = new Set<string>();
  walk(nodes, n => {
    if (isTrash(n)) return false;
    for (const p of n.paras) for (const r of p.runs) for (const i of r.cite?.items ?? []) keys.add(i.key);
  });
  return [...keys];
}

export async function prepare(project: Project, ids: string[] | null, o: { refs?: boolean; hide?: RealName[] }): Promise<Ready> {
  const p: Project = { ...project, root: structuredClone(project.root) };
  const byId = new Map<string, BinderNode>();
  walk(p.root, n => void byId.set(n.id, n));
  const chosen = ids?.map(id => byId.get(id)).filter((n): n is BinderNode => !!n);
  const nodes = chosen ?? p.root;
  const keys = worksIn(nodes);
  const outIds = [...(ids ?? [])];
  let list: BinderNode | null = null;
  if (keys.length) {
    const { bibliography, labels, listName, styleOf } = await import('../cite/engine');
    const style = styleOf(p);
    const runs: Run[] = [];
    walk(nodes, n => {
      if (isTrash(n)) return false;
      for (const x of n.paras) for (const r of x.runs) if (r.cite) runs.push(r);
    });
    // Two works by one author in one year are a and b only when both are in what goes out.
    const cites = runs.map(r => r.cite!).filter((c, i, a) => a.findIndex(x => x.id === c.id) === i);
    const made = await labels(cites, p.refs ?? {}, style);
    for (const r of runs) {
      const l = made.get(r.cite!.id);
      if (l && r.text === r.cite!.l) r.text = l;
    }
    if (o.refs) {
      const paras = await bibliography(keys, p.refs ?? {}, style);
      if (paras.length) list = makeNode(listName(style), 'doc', paras);
    }
  }
  if (list) {
    const at = p.root.find(n => n.special === 'draft');
    if (at) at.children.push(list);
    else p.root.unshift(list);
    if (chosen && !chosen.some(n => n === at)) {
      outIds.push(list.id);
      chosen.push(list);
    }
  }
  if (!o.hide?.length) return { project: p, ids: outIds, nodes };
  p.root = hideInTree(p.root, o.hide);
  const again = new Map<string, BinderNode>();
  walk(p.root, n => void again.set(n.id, n));
  return { project: p, ids: outIds, nodes: chosen ? outIds.map(id => again.get(id)!) : p.root };
}
