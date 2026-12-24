import type { BinderNode, DayStat, Project } from '../model/types';
import { uuid, walk } from '../model/util';

/**
 * Two copies of one project, changed apart (a phone and a Mac, both open). Nothing is thrown
 * away: a document changed only there is taken; changed only here, kept; changed in both, kept
 * as it is here with the other one beside it. Documents added there are added here. The
 * binder's order and what is in the Trash stay as they are here.
 */

const CONTENT: (keyof BinderNode)[] = ['title', 'paras', 'synopsis', 'notes', 'labelId', 'includeInCompile', 'pinned', 'file', 'target', 'versionOf', 'preferred'];

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + ':' + s.length;
}
export const nodeHash = (n: BinderNode): string => hash(JSON.stringify(CONTENT.map(k => n[k] ?? null)));

/** What every document looked like when the two copies were last the same. */
export function baseOf(p: Project): Map<string, string> {
  const m = new Map<string, string>();
  walk(p.root, n => void m.set(n.id, nodeHash(n)));
  return m;
}

export interface Merged {
  project: Project;
  /** Anything taken from the other copy. */
  changed: boolean;
  took: string[];
  added: string[];
  both: string[];
  /** For each document kept side by side: the one here, and the other beside it. */
  pairs: { here: string; other: string }[];
}

export function mergeProjects(mine: Project, theirs: Project, base: Map<string, string>, when = new Date()): Merged {
  const out: Project = structuredClone(mine);
  const res: Merged = { project: out, changed: false, took: [], added: [], both: [], pairs: [] };
  const there = new Map<string, { n: BinderNode; parent: BinderNode | null }>();
  walk(theirs.root, (n, parent) => void there.set(n.id, { n, parent }));
  const here = new Map<string, { n: BinderNode; parent: BinderNode | null }>();
  walk(out.root, (n, parent) => void here.set(n.id, { n, parent }));
  const date = when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

  for (const [id, { n, parent }] of here) {
    const t = there.get(id)?.n;
    if (!t) continue;
    const was = base.get(id);
    const hMine = nodeHash(n);
    const hTheirs = nodeHash(t);
    if (hMine === hTheirs || hTheirs === was) continue;
    if (hMine === was || was === undefined) {
      if (was === undefined && JSON.stringify(n.paras) !== JSON.stringify(t.paras) && n.paras.some(p => p.runs.length)) {
        // No shared starting point and both have text: keep both.
      } else {
        for (const k of CONTENT) (n as unknown as Record<string, unknown>)[k] = structuredClone(t[k]);
        n.modified = t.modified;
        res.took.push(n.title);
        res.changed = true;
        continue;
      }
    }
    // Changed in both: keep this one, and put the other beside it.
    const copy: BinderNode = { ...structuredClone(t), id: uuid(), children: [], title: `${t.title} (from another device, ${date})`, pinned: false, versionOf: n.versionOf ?? n.id, preferred: false };
    delete copy.special;
    const sibs = parent ? parent.children : out.root;
    if (n.special) n.children.unshift(copy);
    else sibs.splice(sibs.indexOf(n) + 1, 0, copy);
    res.both.push(n.title);
    res.pairs.push({ here: n.id, other: copy.id });
    res.changed = true;
  }

  // Documents made there since.
  walk(theirs.root, (t, tParent) => {
    if (here.has(t.id) || base.has(t.id)) return; // here already, or removed here on purpose
    const copy: BinderNode = { ...structuredClone(t), children: [] };
    const p = tParent ? here.get(tParent.id)?.n : null;
    const draft = out.root.find(x => x.special === 'draft') ?? out.root[0];
    const into = p ?? (tParent ? draft : null);
    const list = into ? into.children : out.root;
    // After the sibling it followed there, when that sibling is here too.
    const tSibs = tParent ? tParent.children : theirs.root;
    let at = list.length;
    for (let i = tSibs.indexOf(t) - 1; i >= 0; i--) {
      const k = list.findIndex(x => x.id === tSibs[i].id);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    if (!into && copy.special && out.root.some(x => x.special === copy.special)) return;
    list.splice(Math.min(at, list.length), 0, copy);
    here.set(copy.id, { n: copy, parent: into ?? null });
    res.added.push(copy.title);
    res.changed = true;
  });

  // Targets and the plan: keep ours, take theirs where we have none. Days of writing: both.
  out.targets ??= theirs.targets;
  out.plan ??= theirs.plan;
  if (theirs.stats) {
    out.stats ??= { days: {} };
    for (const [k, d] of Object.entries(theirs.stats.days)) {
      const m = out.stats.days[k];
      if (!m) out.stats.days[k] = structuredClone(d);
      else mergeDay(m, d);
    }
  }
  return res;
}

function mergeDay(m: DayStat, t: DayStat): void {
  for (const [id, e] of Object.entries(t.docs)) m.docs[id] ??= structuredClone(e);
  m.add = Math.max(m.add ?? 0, t.add ?? 0);
  m.addAll = Math.max(m.addAll ?? 0, t.addAll ?? 0);
  m.rev = Math.max(m.rev, t.rev);
  m.min = Math.max(m.min, t.min);
  m.sess = Math.max(m.sess, t.sess);
  if (t.moved?.length) m.moved = [...new Set([...(m.moved ?? []), ...t.moved])];
}
