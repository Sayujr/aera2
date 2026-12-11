import { useSyncExternalStore } from 'react';
import { get, set } from 'idb-keyval';
import type { BinderNode, NodeKind, Para, Project } from '../model/types';
import { cloneFresh, findNode, makeNode, nowIso, plainPara, walk } from '../model/util';
import { sampleOpenIds, sampleProject } from '../model/sample';

export type Zoom = number | 'fit';
export interface PaneState {
  key: string; // stable identity of the pane (survives swaps)
  id: string; // binder node shown
  z: Zoom;
  mode: 'doc' | 'cork';
  ol: boolean; // outline open
}
export interface UIState {
  panes: PaneState[];
  writeKey: string; // pane that receives faded text
  focusKey: string; // pane that binder clicks open into
  selId: string; // selected binder row
  binderOpen: boolean;
}

/** Change channels, so a keystroke doesn't re-render the binder. */
export type Channel = 'tree' | 'ui' | 'text';

export const ZOOMS = [0.75, 1, 1.25, 1.5, 1.75, 2];
const PROJECT_KEY = 'review-studio:project';
const UI_KEY = 'review-studio:ui';

let paneSeq = 0;
const newPaneKey = () => 'p' + ++paneSeq + '-' + Math.random().toString(36).slice(2, 6);

class Store {
  project: Project = sampleProject();
  ui: UIState = { panes: [], writeKey: '', focusKey: '', selId: '', binderOpen: true };
  ready = false;
  msg = '';
  /** Per-node edit revision and which pane made it, for keeping two panes on one document in step. */
  rev = new Map<string, { n: number; by: string }>();
  private counters: Record<Channel, number> = { tree: 0, ui: 0, text: 0 };
  private listeners = new Set<() => void>();
  private saveT: ReturnType<typeof setTimeout> | undefined;
  private msgT: ReturnType<typeof setTimeout> | undefined;
  onProjectReplaced: (() => void)[] = [];

  async load(): Promise<void> {
    try {
      const p = (await get(PROJECT_KEY)) as Project | undefined;
      const u = (await get(UI_KEY)) as UIState | undefined;
      if (p && Array.isArray(p.root)) this.project = p;
      if (u && Array.isArray(u.panes) && u.panes.length && u.panes.every(x => findNode(this.project, x.id))) {
        this.ui = u;
        for (const pn of this.ui.panes) pn.key = newPaneKey();
        this.ui.writeKey = this.ui.panes[Math.min(this.ui.panes.length - 1, 1)].key;
        this.ui.focusKey = this.ui.writeKey;
      } else this.resetLayout();
    } catch {
      this.resetLayout();
    }
    this.ready = true;
    this.emit('tree', 'ui', 'text');
  }

  resetLayout(): void {
    const { left, right } = this.firstOpenIds();
    const a = { key: newPaneKey(), id: left, z: 1, mode: 'doc' as const, ol: false };
    const b = { key: newPaneKey(), id: right, z: 1, mode: 'doc' as const, ol: false };
    this.ui = { panes: [a, b], writeKey: b.key, focusKey: b.key, selId: right, binderOpen: true };
  }

  private firstOpenIds(): { left: string; right: string } {
    try {
      const ids = sampleOpenIds(this.project);
      if (findNode(this.project, ids.left) && findNode(this.project, ids.right)) return ids;
    } catch {
      /* not the sample project */
    }
    const docs: string[] = [];
    walk(this.project.root, n => {
      if (n.special === 'trash') return false;
      if (n.kind === 'doc') docs.push(n.id);
    });
    if (!docs.length) {
      const d = makeNode('Untitled Document', 'doc', [plainPara('')]);
      this.project.root.unshift(d);
      docs.push(d.id);
    }
    return { left: docs[0], right: docs[1] ?? docs[0] };
  }

  /* ---------- subscription ---------- */
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  version(ch: Channel): number {
    return this.counters[ch];
  }
  emit(...chs: Channel[]): void {
    for (const c of chs) this.counters[c]++;
    for (const l of [...this.listeners]) l();
    if (chs.includes('tree') || chs.includes('text')) this.scheduleSave();
    if (chs.includes('ui')) void set(UI_KEY, this.ui).catch(() => {});
  }

  say(msg: string): void {
    this.msg = msg;
    clearTimeout(this.msgT);
    this.msgT = setTimeout(() => {
      this.msg = '';
      this.emit('ui');
    }, 2800);
    this.emit('ui');
  }

  private scheduleSave(): void {
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => this.saveNow(), 600);
  }
  async saveNow(): Promise<void> {
    clearTimeout(this.saveT);
    this.project.modified = nowIso();
    try {
      await set(PROJECT_KEY, this.project);
    } catch (e) {
      console.error('Could not save', e);
    }
  }

  replaceProject(p: Project): void {
    this.project = p;
    this.rev.clear();
    this.resetLayout();
    for (const f of this.onProjectReplaced) f();
    this.emit('tree', 'ui', 'text');
  }

  /**
   * Take a project that came back from a sync: keep the panes, and make editors showing a
   * document whose text changed reload it.
   */
  adoptProject(p: Project): void {
    if (p === this.project) return;
    const old = new Map<string, string>();
    walk(this.project.root, n => void old.set(n.id, JSON.stringify(n.paras)));
    this.project = p;
    walk(p.root, n => {
      const was = old.get(n.id);
      if (was !== undefined && was !== JSON.stringify(n.paras)) {
        const r = this.rev.get(n.id);
        this.rev.set(n.id, { n: (r?.n ?? 0) + 1, by: 'sync' });
      }
    });
    for (const pn of this.ui.panes) if (!this.node(pn.id)) pn.id = this.firstOpenIds().left;
    if (!this.node(this.ui.selId)) this.ui.selId = this.ui.panes[0].id;
    this.emit('tree', 'ui', 'text');
  }

  /* ---------- queries ---------- */
  node(id: string): BinderNode | null {
    return findNode(this.project, id)?.node ?? null;
  }
  parent(id: string): BinderNode | null {
    return findNode(this.project, id)?.parent ?? null;
  }
  siblings(id: string): BinderNode[] {
    const p = this.parent(id);
    return p ? p.children : this.project.root;
  }
  isAncestor(a: string, b: string): boolean {
    let p = this.parent(b);
    while (p) {
      if (p.id === a) return true;
      p = this.parent(p.id);
    }
    return false;
  }
  trash(): BinderNode {
    let t = this.project.root.find(n => n.special === 'trash');
    if (!t) {
      t = makeNode('Trash', 'folder', [], { special: 'trash' });
      this.project.root.push(t);
    }
    return t;
  }
  inTrash(id: string): boolean {
    const t = this.trash();
    return id === t.id || this.isAncestor(t.id, id);
  }
  pane(key: string): PaneState | undefined {
    return this.ui.panes.find(p => p.key === key);
  }

  /* ---------- text ---------- */
  setParas(id: string, paras: Para[], byPane: string): void {
    const n = this.node(id);
    if (!n) return;
    n.paras = paras;
    n.modified = nowIso();
    const r = this.rev.get(id);
    this.rev.set(id, { n: (r?.n ?? 0) + 1, by: byPane });
    this.emit('text');
  }

  /* ---------- binder ---------- */
  moveNode(id: string, targetId: string, where: 'before' | 'after' | 'in'): boolean {
    if (id === targetId || this.isAncestor(id, targetId)) {
      this.say('Can’t move an item inside itself');
      return false;
    }
    const n = this.node(id);
    const t = this.node(targetId);
    if (!n || !t || n.special) return false;
    const from = this.siblings(id);
    from.splice(from.indexOf(n), 1);
    if (where === 'in') {
      t.children.push(n);
      t.open = true;
    } else {
      const to = this.siblings(targetId);
      to.splice(to.indexOf(t) + (where === 'after' ? 1 : 0), 0, n);
    }
    this.emit('tree');
    return true;
  }

  addNode(kind: NodeKind, refId?: string, opts: { title?: string; paras?: Para[]; inside?: boolean } = {}): BinderNode {
    const n = makeNode(opts.title ?? (kind === 'folder' ? 'New Folder' : 'Untitled Document'), kind, opts.paras ?? [plainPara('')]);
    const ref = refId ? this.node(refId) : null;
    if (ref && (opts.inside || ref.kind === 'folder' || ref.special)) {
      ref.children.push(n);
      ref.open = true;
    } else if (ref) {
      const s = this.siblings(ref.id);
      s.splice(s.indexOf(ref) + 1, 0, n);
    } else {
      const draft = this.project.root.find(x => x.special === 'draft') ?? this.project.root[0];
      if (draft && draft.kind === 'folder') draft.children.push(n);
      else this.project.root.unshift(n);
    }
    this.ui.selId = n.id;
    this.emit('tree', 'ui');
    return n;
  }

  update(id: string, patch: Partial<BinderNode>): void {
    const n = this.node(id);
    if (!n) return;
    Object.assign(n, patch, { modified: nowIso() });
    this.emit('tree');
  }

  duplicate(id: string): void {
    const n = this.node(id);
    if (!n || n.special) return;
    const c = cloneFresh(n);
    c.title = n.title + ' copy';
    const s = this.siblings(id);
    s.splice(s.indexOf(n) + 1, 0, c);
    this.emit('tree');
  }

  toTrash(id: string): void {
    const n = this.node(id);
    if (!n || n.special) return;
    this.moveNode(id, this.trash().id, 'in');
    this.trash().open = false;
    // Panes showing a trashed item stay open on it; that's what Scrivener does too.
    this.say(`“${n.title}” moved to Trash`);
  }

  emptyTrash(): void {
    const t = this.trash();
    const gone = new Set<string>();
    walk(t.children, n => void gone.add(n.id));
    const open = this.ui.panes.some(p => gone.has(p.id));
    if (open) {
      this.say('Close trashed items in the panes first');
      return;
    }
    t.children = [];
    this.emit('tree');
  }

  /* ---------- panes ---------- */
  openIn(key: string, id: string): void {
    const n = this.node(id);
    const pn = this.pane(key);
    if (!n || !pn) return;
    pn.id = id;
    pn.mode = n.kind === 'folder' ? 'cork' : 'doc';
    this.ui.selId = id;
    this.ui.focusKey = key;
    this.emit('ui');
  }

  setPanes(count: number): void {
    const ui = this.ui;
    const cur = ui.panes;
    if (count === cur.length) return;
    if (count > cur.length) {
      const used = new Set(cur.map(p => p.id));
      const docs: string[] = [];
      walk(this.project.root, n => {
        if (n.special === 'trash') return false;
        if (n.kind === 'doc' && !used.has(n.id)) docs.push(n.id);
      });
      while (cur.length < count) cur.unshift({ key: newPaneKey(), id: docs.shift() ?? cur[0].id, z: 1, mode: 'doc', ol: false });
    } else {
      while (cur.length > count) {
        const k = cur.findIndex(p => p.key !== ui.writeKey);
        cur.splice(k < 0 ? 0 : k, 1);
      }
    }
    if (!this.pane(ui.writeKey)) ui.writeKey = cur[cur.length - 1].key;
    if (!this.pane(ui.focusKey)) ui.focusKey = ui.writeKey;
    this.emit('ui');
  }

  swapPanes(): void {
    const ps = this.ui.panes;
    if (ps.length < 2) return;
    const a = ps[0];
    const b = ps[ps.length - 1];
    [a.id, b.id] = [b.id, a.id];
    [a.mode, b.mode] = [b.mode, a.mode];
    this.emit('ui');
  }

  patchPane(key: string, patch: Partial<PaneState>): void {
    const pn = this.pane(key);
    if (!pn) return;
    Object.assign(pn, patch);
    this.emit('ui');
  }

  setUI(patch: Partial<UIState>): void {
    Object.assign(this.ui, patch);
    this.emit('ui');
  }
}

export const store = new Store();
// Handy in the browser console and for UI tests.
(globalThis as unknown as { __store: Store }).__store = store;

/** Re-render when any of the given channels changes. */
export function useStore(...chs: Channel[]): number {
  return useSyncExternalStore(store.subscribe, () => key(chs));
}
function key(chs: Channel[]): number {
  // A single number that changes whenever any watched counter changes.
  let h = 0;
  for (const c of chs) h = (h * 1000003 + store.version(c)) % 2147483647;
  return h;
}

export function labelColor(id: number): string {
  return store.project.labels.find(l => l.id === id)?.color ?? '';
}
