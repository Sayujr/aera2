import type { BinderNode, DayStat, Para, Project } from '../model/types';
import { uuid, walk } from '../model/util';
import { mergeParas } from './mergeParas';

/**
 * Two copies of one project, changed apart (a phone and a Mac, both open), put together.
 *
 * It needs to know what the two last had in common (`Base`). Then, piece by piece: changed only
 * there, take it; changed only here, keep it; changed in both, lose neither. Text changed in
 * both is combined paragraph by paragraph (mergeParas.ts), or, when what they shared is not known
 * that closely, kept here with the other version beside it; notes changed in both are joined; for
 * small settings (a title, a label) this copy's wins. Moves, the Trash and the binder's order
 * travel the same way.
 */

/** Each of these is compared and taken on its own. */
const FIELDS = ['paras', 'title', 'synopsis', 'notes', 'labelId', 'includeInCompile', 'pinned', 'file', 'target', 'versionOf', 'preferred', 'origin'] as const;
type Field = (typeof FIELDS)[number];
const PROJECT = ['name', 'kind', 'book', 'labels', 'targets', 'plan', 'citeStyle', 'guardNames'] as const;
const DAY = ['add', 'addAll', 'rev', 'min', 'sess'] as const;
type DayNums = [number, number, number, number, number];

/** What the copies last had in common: a fingerprint of every piece. Plain data, so it can be stored. */
export interface Base {
  nodes: Record<string, { h: string[]; p: string; q?: string[] }>;
  /** Children of each item ('' = the top), in order. */
  order: Record<string, string[]>;
  project: string[];
  days: Record<string, DayNums>;
}

export function hash(s: string): string {
  let a = 5381;
  let b = 52711;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = ((a << 5) + a + c) | 0;
    b = (Math.imul(b, 33) ^ c) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + ':' + s.length;
}
/** Where a file's bytes are kept differs between versions, and is not a change. */
const val = (n: BinderNode, f: Field): unknown => (f === 'file' && n.file ? { ...n.file, key: '' } : (n[f] ?? (f === 'preferred' || f === 'pinned' ? false : null)));
const fieldHash = (n: BinderNode, f: Field) => hash(JSON.stringify(val(n, f)) ?? '');
const nums = (d: DayStat): DayNums => DAY.map(k => d[k] ?? 0) as DayNums;

const paraHash = (p: Para) => hash(JSON.stringify(p));

export function baseOf(p: Project): Base {
  const b: Base = { nodes: {}, order: { '': p.root.map(n => n.id) }, project: PROJECT.map(k => hash(JSON.stringify(p[k] ?? null))), days: {} };
  walk(p.root, (n, parent) => {
    b.nodes[n.id] = { h: FIELDS.map(f => fieldHash(n, f)), p: parent?.id ?? '', ...(n.paras.length ? { q: n.paras.map(paraHash) } : {}) };
    if (n.children.length) b.order[n.id] = n.children.map(c => c.id);
  });
  // The latest days are the only ones two devices can both be writing in.
  for (const k of Object.keys(p.stats?.days ?? {}).sort().slice(-10)) b.days[k] = nums(p.stats!.days[k]);
  return b;
}
export const sameContent = (a: Project, b: Project): boolean => JSON.stringify(baseOf(a)) === JSON.stringify(baseOf(b)) && JSON.stringify(a.taken ?? []) === JSON.stringify(b.taken ?? []) && refKeys(a) === refKeys(b);
const refKeys = (p: Project) => Object.keys(p.refs ?? {}).sort().join();

export interface Merged {
  project: Project;
  /** Anything taken from the other copy. */
  changed: boolean;
  /** Is the result more than the other copy already has (so it needs saving)? */
  ahead: boolean;
  took: string[];
  added: string[];
  both: string[];
  /** Paragraphs changed in both, kept twice (the other version in a card). */
  twice: number;
  /** For each document kept side by side: the one here, and the other beside it. */
  pairs: { here: string; other: string }[];
  /** Items that came from the other copy or were made by the merge. */
  arrived: string[];
}

interface Place {
  n: BinderNode;
  parent: BinderNode | null;
}
const places = (p: Project): Map<string, Place> => {
  const m = new Map<string, Place>();
  walk(p.root, (n, parent) => void m.set(n.id, { n, parent }));
  return m;
};
const listOf = (p: Project, parent: BinderNode | null) => (parent ? parent.children : p.root);
const eq = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function mergeProjects(mine: Project, theirs: Project, base: Base | undefined, when = new Date()): Merged {
  const out: Project = structuredClone(mine);
  const res: Merged = { project: out, changed: false, ahead: false, took: [], added: [], both: [], twice: 0, pairs: [], arrived: [] };
  const there = places(theirs);
  let here = places(out);
  const date = when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const set = (n: BinderNode, f: Field, t: BinderNode) => {
    const key = n.file?.key;
    if (t[f] === undefined) delete (n as unknown as Record<string, unknown>)[f];
    else (n as unknown as Record<string, unknown>)[f] = structuredClone(t[f]);
    // A PDF that hasn't reached this copy yet doesn't replace one that has.
    if (f === 'file' && n.file && key && n.file.key.startsWith('shared:')) n.file.key = key;
  };

  /* ---------- what is in each item ---------- */
  for (const [id, { n, parent }] of [...here]) {
    const t = there.get(id)?.n;
    if (!t) continue;
    const was = base?.nodes[id];
    let took = false;
    FIELDS.forEach((f, i) => {
      const hm = fieldHash(n, f);
      const ht = fieldHash(t, f);
      if (hm === ht) return;
      const mineSame = was ? hm === was.h[i] : false;
      const theirsSame = was ? ht === was.h[i] : false;
      if (theirsSame) return;
      if (mineSame) {
        set(n, f, t);
        took = true;
        return;
      }
      // Changed in both (or nothing is known of what they shared).
      if (f === 'paras') {
        const empty = (x: BinderNode) => !x.paras.some(p => p.runs.length || p.ghost || p.memos?.length);
        if (empty(t)) return;
        if (empty(n)) {
          set(n, f, t);
          took = true;
          return;
        }
        if (was?.q) {
          const r = mergeParas(n.paras, structuredClone(t.paras), was.q, paraHash, `From another device, ${date}`);
          n.paras = r.paras;
          res.twice += r.twice;
          took = true;
          return;
        }
        const copy: BinderNode = { ...structuredClone(t), id: uuid(), children: [], title: `${t.title} (from another device, ${date})`, pinned: false, versionOf: n.versionOf ?? n.id, preferred: false };
        delete copy.special;
        if (n.special) n.children.unshift(copy);
        else {
          const sibs = listOf(out, parent);
          sibs.splice(sibs.indexOf(n) + 1, 0, copy);
        }
        res.both.push(n.title);
        res.pairs.push({ here: n.id, other: copy.id });
        res.arrived.push(copy.id);
        res.changed = true;
      } else if (f === 'notes' || f === 'synopsis') {
        const a = n[f].trim();
        const b = t[f].trim();
        if (!b || a.includes(b)) return;
        n[f] = !a || b.includes(a) ? t[f] : `${a}\n\n(from another device, ${date})\n${b}`;
        took = true;
      } else if (f === 'file' && n.file && t.file) {
        // Highlights made on each side: all of them.
        const have = new Set(n.file.highlights.map(h => h.id));
        const more = t.file.highlights.filter(h => !have.has(h.id));
        if (more.length) {
          n.file.highlights = [...n.file.highlights, ...structuredClone(more)];
          took = true;
        }
      }
    });
    if (took) {
      n.modified = t.modified > n.modified ? t.modified : n.modified;
      res.took.push(n.title);
      res.changed = true;
    }
  }

  /* ---------- items made there ---------- */
  walk(theirs.root, (t, tParent) => {
    if (here.has(t.id)) return;
    const was = base?.nodes[t.id];
    // Removed here on purpose, unless it was written in there since.
    if (was && fieldHash(t, 'paras') === was.h[0]) return;
    if (t.special && [...here.values()].some(x => x.n.special === t.special)) return;
    const copy: BinderNode = { ...structuredClone(t), children: [] };
    const draft = out.root.find(x => x.special === 'draft') ?? out.root[0] ?? null;
    const into = tParent ? (here.get(tParent.id)?.n ?? draft) : null;
    const list = listOf(out, into);
    // After the sibling it followed there, when that sibling is here too.
    const tSibs = tParent ? tParent.children : theirs.root;
    let at = list.length;
    for (let i = tSibs.indexOf(t) - 1; i >= -1; i--) {
      if (i < 0) {
        if (tSibs.length > 1 && list.length) at = 0;
        break;
      }
      const k = list.findIndex(x => x.id === tSibs[i].id);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    list.splice(at, 0, copy);
    here.set(copy.id, { n: copy, parent: into });
    res.added.push(copy.title);
    res.arrived.push(copy.id);
    res.changed = true;
  });

  /* ---------- moves, the Trash, and order ---------- */
  if (base) {
    here = places(out);
    const under = (a: string, b: string): boolean => {
      for (let x: BinderNode | null = here.get(b)?.n ?? null; x; x = here.get(x.id)?.parent ?? null) if (x.id === a) return true;
      return false;
    };
    for (const [id, { n, parent }] of [...here]) {
      const was = base.nodes[id];
      const t = there.get(id);
      if (!was || !t || n.special) continue;
      const mp = parent?.id ?? '';
      const tp = t.parent?.id ?? '';
      if (mp !== was.p || tp === was.p || tp === mp) continue;
      const to = tp ? here.get(tp)?.n : null;
      if (to === undefined || (to && under(id, to.id))) continue;
      const from = listOf(out, parent);
      from.splice(from.indexOf(n), 1);
      const list = listOf(out, to);
      const tSibs = tp ? t.parent!.children : theirs.root;
      let at = list.length;
      for (let i = tSibs.indexOf(t.n) - 1; i >= 0; i--) {
        const k = list.findIndex(x => x.id === tSibs[i].id);
        if (k >= 0) {
          at = k + 1;
          break;
        }
      }
      list.splice(at, 0, n);
      here = places(out);
      if (!res.took.includes(n.title)) res.took.push(n.title);
      res.changed = true;
    }
    const mineOrder = new Map<string, string[]>([['', mine.root.map(n => n.id)]]);
    walk(mine.root, n => void mineOrder.set(n.id, n.children.map(c => c.id)));
    for (const key of ['', ...here.keys()]) {
      const tList = key ? there.get(key)?.n.children : theirs.root;
      const list = key ? here.get(key)?.n.children : out.root;
      const was = base.order[key];
      const m = mineOrder.get(key);
      if (!tList || !list || !was || !m) continue;
      const tIds = tList.map(n => n.id);
      if (!eq(m, was) || eq(tIds, was)) continue;
      // Arranged there and not here: their arrangement, with anything only this copy has after its neighbour.
      const now = list.map(n => n.id);
      const byId = new Map(list.map(n => [n.id, n]));
      const next = tIds.filter(id => byId.has(id));
      now.forEach((id, i) => {
        if (next.includes(id)) return;
        const prev = now.slice(0, i).reverse().find(x => next.includes(x));
        next.splice(prev ? next.indexOf(prev) + 1 : 0, 0, id);
      });
      if (eq(next, now)) continue;
      list.splice(0, list.length, ...next.map(id => byId.get(id)!));
      res.changed = true;
    }
    // Emptied from the Trash there: gone here too, if it was only waiting in the Trash.
    const trash = out.root.find(n => n.special === 'trash');
    if (trash) {
      const sweep = (list: BinderNode[]) => {
        for (const n of [...list]) {
          const was = base.nodes[n.id];
          let mineOnly = !was || fieldHash(n, 'paras') !== was.h[0] || there.has(n.id);
          walk(n.children, k => void (mineOnly ||= !base.nodes[k.id] || there.has(k.id) || fieldHash(k, 'paras') !== base.nodes[k.id].h[0]));
          if (mineOnly) continue;
          list.splice(list.indexOf(n), 1);
          res.changed = true;
        }
      };
      sweep(trash.children);
    }
  }

  /* ---------- the project itself ---------- */
  PROJECT.forEach((k, i) => {
    const hm = hash(JSON.stringify(mine[k] ?? null));
    const ht = hash(JSON.stringify(theirs[k] ?? null));
    if (hm === ht) return;
    const was = base?.project[i];
    if (was !== undefined ? hm === was : mine[k] === undefined) {
      if (theirs[k] === undefined) delete (out as unknown as Record<string, unknown>)[k];
      else (out as unknown as Record<string, unknown>)[k] = structuredClone(theirs[k]);
      res.changed = true;
    }
  });
  if (theirs.taken?.some(t => !out.taken?.includes(t))) {
    out.taken = [...new Set([...theirs.taken, ...(out.taken ?? [])])].slice(-200);
    res.changed = true;
  }

  for (const [k, v] of Object.entries(theirs.refs ?? {}))
    if (!out.refs?.[k]) {
      (out.refs ??= {})[k] = v;
      res.changed = true;
    }

  /* ---------- days of writing: both devices' work added up ---------- */
  for (const [k, t] of Object.entries(theirs.stats?.days ?? {})) {
    out.stats ??= { days: {} };
    const m = out.stats.days[k];
    if (!m) {
      out.stats.days[k] = structuredClone(t);
      res.changed = true;
      continue;
    }
    const was = base?.days[k];
    const a = nums(m);
    const b = nums(t);
    const sum = a.map((v, i) => (was ? Math.max(0, v + b[i] - was[i]) : Math.max(v, b[i])));
    if (sum.some((v, i) => v !== a[i])) {
      DAY.forEach((f, i) => (m[f] = sum[i]));
      res.changed = true;
    }
    for (const [id, e] of Object.entries(t.docs)) {
      // The counts that go with the text now here.
      const text = here.get(id)?.n;
      const theirText = there.get(id)?.n;
      if (!m.docs[id] || (text && theirText && fieldHash(text, 'paras') === fieldHash(theirText, 'paras'))) m.docs[id] = structuredClone(e);
    }
    if ((t.last ?? 0) > (m.last ?? 0)) m.last = t.last;
    const moved = [...new Set([...(m.moved ?? []), ...(t.moved ?? [])])];
    if (moved.length > (m.moved?.length ?? 0)) {
      m.moved = moved;
      res.changed = true;
    }
  }

  res.ahead = !sameContent(out, theirs);
  return res;
}
