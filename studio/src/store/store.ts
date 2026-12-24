import { useSyncExternalStore } from 'react';
import { del, get, rawDb, recordId, set } from './kv';
import { baseOf, mergeProjects } from './merge';
import type { BinderNode, BookInfo, NodeKind, Para, Project, ProjectKind, ProjectMeta } from '../model/types';
import { cloneFresh, findNode, makeNode, nowIso, paraText, plainPara, walk, wordCount } from '../model/util';
import { sampleOpenIds, sampleProject } from '../model/sample';
import { newProject } from '../model/kinds';
import { stamp } from '../progress/progress';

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
  /** Tint kept words by where they came from. */
  tint?: boolean;
  /** Fix typos as you type (on unless turned off). */
  typos?: boolean;
  /** Hold text that replaces a selection all at once as a card (on unless turned off). */
  holdRewrites?: boolean;
  /** Spoken commands while dictating (on unless turned off). */
  voiceCommands?: boolean;
  /** On a phone: which pane shows, and where the divider sits when both do. */
  phoneView?: 'source' | 'writing' | 'both';
  split?: number;
}

/** Change channels, so a keystroke doesn't re-render the binder. */
export type Channel = 'tree' | 'ui' | 'text' | 'lib';

export const ZOOMS = [0.75, 1, 1.25, 1.5, 1.75, 2];
/** Before projects: the one project and its layout. Read once to move them into the library; never deleted. */
const OLD_PROJECT_KEY = 'review-studio:project';
const OLD_UI_KEY = 'review-studio:ui';
const LIB_KEY = 'escritoire:library';
const ACTIVE_KEY = 'escritoire:active';
const SYNC_KEY = 'escritoire:sync-project';
const pKey = (id: string) => 'escritoire:project:' + id;
/** A small record beside each project: how many times it has been saved, and by which open copy. */
const rKey = (id: string) => 'escritoire:rev:' + id;
interface Rev {
  n: number;
  by: string;
  at: string;
}
/** This open copy of the app (a tab, a phone, the Mac). */
export const SESSION = Math.random().toString(36).slice(2, 10);
const uKey = (id: string) => 'escritoire:ui:' + id;

export function projectWords(p: Project): number {
  let w = 0;
  walk(p.root, n => {
    if (n.special === 'trash' || n.special === 'research') return false;
    for (const x of n.paras) w += wordCount(paraText(x));
  });
  return w;
}

export function metaOf(p: Project, created?: string): ProjectMeta {
  return {
    id: p.id,
    name: p.name,
    kind: p.kind ?? 'general',
    modified: p.modified,
    created: created ?? p.modified,
    ...(p.book ? { book: { title: p.book.title, author: p.book.author } } : {}),
    words: projectWords(p),
    daily: stamp(p),
  };
}

interface TreeSnap {
  root: BinderNode[];
  labels: string;
  what: string;
  key: string;
  t: number;
}

let paneSeq = 0;
const newPaneKey = () => 'p' + ++paneSeq + '-' + Math.random().toString(36).slice(2, 6);

class Store {
  project: Project = sampleProject();
  ui: UIState = { panes: [], writeKey: '', focusKey: '', selId: '', binderOpen: true };
  ready = false;
  msg = '';
  /** Per-node edit revision and which pane made it, for keeping two panes on one document in step. */
  rev = new Map<string, { n: number; by: string }>();
  /** Every project, without loading them. */
  library: ProjectMeta[] = [];
  /** The project the synced folder follows; kept in memory while another project is open. */
  syncId = '';
  private bound: Project | null = null;
  msgAction: { label: string; run: () => void } | null = null;
  loadFailed = false;
  private undoStack: TreeSnap[] = [];
  private redoStack: TreeSnap[] = [];
  private counters: Record<Channel, number> = { tree: 0, ui: 0, text: 0, lib: 0 };
  private listeners = new Set<() => void>();
  private saveT: ReturnType<typeof setTimeout> | undefined;
  /** The save count of the open project as this copy last saw it, and its documents then. */
  private seen: number | undefined;
  private base = new Map<string, string>();
  private saving: Promise<void> | null = null;
  /** Something here changed since the last save. */
  private dirty = false;
  private quiet = false;
  private again = false;
  private unwatch: (() => void) | null = null;
  private msgT: ReturnType<typeof setTimeout> | undefined;
  onProjectReplaced: (() => void)[] = [];

  async load(): Promise<void> {
    try {
      let lib = (await get(LIB_KEY)) as ProjectMeta[] | undefined;
      if (!Array.isArray(lib) || !lib.length) {
        // First run of the multi-project app: the old single project becomes the first one.
        const old = (await get(OLD_PROJECT_KEY)) as Project | undefined;
        const p = old && Array.isArray(old.root) ? old : sampleProject();
        if (!p.kind) p.kind = 'general';
        await set(pKey(p.id), p);
        const oldUi = (await get(OLD_UI_KEY)) as UIState | undefined;
        if (oldUi) await set(uKey(p.id), oldUi);
        lib = [metaOf(p)];
        await set(LIB_KEY, lib);
        await set(ACTIVE_KEY, p.id);
        await set(SYNC_KEY, p.id);
      }
      this.library = lib;
      this.syncId = ((await get(SYNC_KEY)) as string | undefined) ?? lib[0].id;
      const active = ((await get(ACTIVE_KEY)) as string | undefined) ?? lib[0].id;
      const ok = await this.open(lib.some(m => m.id === active) ? active : lib[0].id);
      if (!ok) await this.open(lib[0].id);
    } catch (e) {
      console.error('Could not open the library', e);
      // Don't let a stand-in project overwrite what is stored and couldn't be read.
      this.loadFailed = true;
      this.project = sampleProject();
      this.resetLayout();
      this.say('Your writing couldn’t be read just now. Nothing will be saved until it can: reload to try again');
    }
    this.ready = true;
    this.emit('tree', 'ui', 'text', 'lib');
  }

  /** Load a project and its layout into the editor. */
  private async open(id: string): Promise<boolean> {
    const p = (id === this.bound?.id ? this.bound : ((await get(pKey(id))) as Project | undefined)) ?? null;
    if (!p || !Array.isArray(p.root)) return false;
    if (this.project && this.project.id === this.syncId && id !== this.syncId) this.bound = this.project;
    if (id === this.syncId) this.bound = null;
    this.project = p;
    this.rev.clear();
    this.undoStack = [];
    this.redoStack = [];
    const u = (await get(uKey(id))) as UIState | undefined;
    if (u && Array.isArray(u.panes) && u.panes.length && u.panes.every(x => findNode(this.project, x.id))) {
      this.ui = u;
      for (const pn of this.ui.panes) pn.key = newPaneKey();
      this.ui.writeKey = this.ui.panes[Math.min(this.ui.panes.length - 1, 1)].key;
      this.ui.focusKey = this.ui.writeKey;
    } else this.resetLayout();
    void set(ACTIVE_KEY, id).catch(() => {});
    this.seen = ((await get(rKey(id)).catch(() => undefined)) as Rev | undefined)?.n;
    this.base = baseOf(p);
    void this.watch(id);
    return true;
  }

  /* ---------- library ---------- */
  async switchProject(id: string): Promise<void> {
    if (id === this.project.id) return;
    await this.saveNow();
    if (!(await this.open(id))) {
      this.say('That project could not be opened');
      return;
    }
    for (const f of this.onProjectReplaced) f();
    this.emit('tree', 'ui', 'text', 'lib');
  }

  async createProject(kind: ProjectKind, name: string, book?: BookInfo): Promise<Project> {
    const p = newProject(kind, name.trim() || 'Untitled project', book);
    this.addedIds.add(p.id);
    await set(pKey(p.id), p);
    this.library.unshift(metaOf(p, nowIso()));
    await this.saveLibrary();
    await this.switchProject(p.id);
    return p;
  }

  private addedIds = new Set<string>();
  private removedIds = new Set<string>();
  /**
   * Save the list of projects without losing one that another open copy added (or bringing
   * back one it deleted): the stored list and ours are put together first.
   */
  private async saveLibrary(): Promise<void> {
    const stored = ((await get(LIB_KEY).catch(() => undefined)) as ProjectMeta[] | undefined) ?? [];
    const there = new Set(stored.map(m => m.id));
    const here = new Set(this.library.map(m => m.id));
    let changed = false;
    for (const m of stored)
      if (!here.has(m.id) && !this.removedIds.has(m.id)) {
        this.library.push(m);
        changed = true;
      }
    if (stored.length)
      for (const m of [...this.library])
        if (!there.has(m.id) && !this.addedIds.has(m.id) && m.id !== this.project.id && !(await get(rKey(m.id)).catch(() => 1)) && !(await get(pKey(m.id)).catch(() => 1))) {
          this.library = this.library.filter(x => x.id !== m.id);
          changed = true;
        }
    await set(LIB_KEY, this.library);
    if (changed) this.emit('lib');
  }

  /** Save a whole project made elsewhere (an import) without opening it. */
  async addProject(p: Project): Promise<void> {
    this.addedIds.add(p.id);
    await set(pKey(p.id), p);
    this.library.unshift(metaOf(p, nowIso()));
    await this.saveLibrary();
    this.emit('lib');
  }

  /** A newer copy of a project that is already here (brought back from the other version). */
  async updateProject(p: Project): Promise<void> {
    if (p.id === this.project.id) {
      this.adoptProject(p);
      this.emit('tree', 'ui', 'text');
      return this.saveNow();
    }
    if (p.id === this.bound?.id) this.bound = p;
    return this.saveProject(p);
  }

  /** Many at once (an import): one library write. */
  async addProjects(ps: Project[], onProgress?: (n: number) => void): Promise<void> {
    let n = 0;
    for (const p of ps) {
      this.addedIds.add(p.id);
      await set(pKey(p.id), p);
      this.library.push(metaOf(p, p.modified));
      if (++n % 50 === 0) onProgress?.(n);
    }
    await this.saveLibrary();
    this.emit('lib');
  }

  async renameProject(id: string, name: string): Promise<void> {
    if (id === this.project.id) {
      this.project.name = name;
      this.emit('tree');
      await this.saveNow();
    } else {
      const p = (await get(pKey(id))) as Project | undefined;
      if (!p) return;
      p.name = name;
      await set(pKey(id), p);
      const m = this.library.find(x => x.id === id);
      if (m) m.name = name;
      await this.saveLibrary();
    }
    this.emit('lib');
  }

  async deleteProject(id: string): Promise<void> {
    if (this.library.length < 2) {
      this.say('Keep at least one project');
      return;
    }
    if (id === this.syncId) {
      this.say('This project is kept in the synced folder. Choose another project for syncing first');
      return;
    }
    if (id === this.project.id) await this.switchProject(this.library.find(m => m.id !== id)!.id);
    this.library = this.library.filter(m => m.id !== id);
    this.removedIds.add(id);
    await this.saveLibrary();
    await del(pKey(id));
    await del(uKey(id));
    await del(rKey(id));
    this.emit('lib');
  }

  async loadProject(id: string): Promise<Project | null> {
    if (id === this.project.id) return this.project;
    if (id === this.bound?.id) return this.bound;
    return ((await get(pKey(id))) as Project | undefined) ?? null;
  }

  async saveProject(p: Project): Promise<void> {
    if (p.id === this.project.id) {
      this.emit('tree', 'text');
      return this.saveNow();
    }
    p.modified = nowIso();
    await set(pKey(p.id), p);
    const r = (await get(rKey(p.id)).catch(() => undefined)) as Rev | undefined;
    await set(rKey(p.id), { n: (r?.n ?? 0) + 1, by: SESSION, at: p.modified } satisfies Rev);
    const i = this.library.findIndex(m => m.id === p.id);
    if (i >= 0) this.library[i] = metaOf(p, this.library[i].created);
    await this.saveLibrary();
    this.emit('lib');
  }

  /** The project the synced folder follows (open or not). */
  syncedProject(): Project {
    return this.project.id === this.syncId || !this.bound ? this.project : this.bound;
  }
  async setSyncProject(id: string): Promise<void> {
    this.syncId = id;
    this.bound = id === this.project.id ? null : ((await get(pKey(id))) as Project | undefined) ?? null;
    await set(SYNC_KEY, id);
    this.emit('lib');
  }
  /** A project that came back from the synced folder. */
  adoptSynced(p: Project): void {
    if (this.project.id === this.syncId) return this.adoptProject(p);
    this.bound = p;
    void set(pKey(p.id), p).catch(() => {});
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
    if (chs.includes('ui')) void set(uKey(this.project.id), this.ui).catch(() => {});
  }

  say(msg: string, action: { label: string; run: () => void } | null = null): void {
    this.msg = msg;
    this.msgAction = action;
    clearTimeout(this.msgT);
    this.msgT = setTimeout(
      () => {
        this.msg = '';
        this.msgAction = null;
        this.emit('ui');
      },
      action ? 6000 : 2800,
    );
    this.emit('ui');
  }

  private scheduleSave(): void {
    if (this.quiet) return;
    this.dirty = true;
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => this.saveNow(), 600);
  }
  /**
   * Save the open project. Before writing, look at whether another open copy (the phone, the
   * Mac) has saved since this one last looked; if so, take in what it changed first, so
   * neither overwrites the other.
   */
  saveNow(): Promise<void> {
    clearTimeout(this.saveT);
    if (this.loadFailed) return Promise.resolve();
    if (this.saving) {
      this.again = true;
      return this.saving;
    }
    this.saving = (async () => {
      do {
        this.again = false;
        await this.saveOnce();
      } while (this.again);
    })().finally(() => (this.saving = null));
    return this.saving;
  }
  private async saveOnce(): Promise<void> {
    try {
      const id = this.project.id;
      const wasDirty = this.dirty;
      this.dirty = false;
      const stored = (await get(rKey(id))) as Rev | undefined;
      const outside = !!stored && stored.n !== this.seen && stored.by !== SESSION;
      if (!outside && !wasDirty && this.seen !== undefined) return;
      if (outside) {
        const theirs = (await get(pKey(id))) as Project | undefined;
        if (id !== this.project.id) return;
        if (theirs && Array.isArray(theirs.root)) {
          const m = mergeProjects(this.project, theirs, this.base);
          if (m.changed) {
            // Taking their changes in is not a change of ours: it needs no save of its own.
            this.quiet = true;
            try {
              this.adoptProject(m.project);
            } finally {
              this.quiet = false;
            }
            const parts = [m.took.length ? `${m.took.length} updated` : '', m.added.length ? `${m.added.length} added` : '', m.both.length ? `${m.both.length} changed in both, kept side by side` : ''].filter(Boolean);
            this.say(`Changes from another device were brought in: ${parts.join(', ')}`);
            if (m.pairs.length) {
              // Kept until you have looked: two versions of a document need a decision.
              this.sideBySide = [...m.pairs.map((x, i) => ({ ...x, title: m.both[i] ?? '' })), ...this.sideBySide].slice(0, 10);
              this.emit('ui');
            }
          }
          if (!wasDirty && !this.dirty && !m.both.length) {
            // Nothing of ours to add: we now hold what is stored.
            this.seen = stored!.n;
            this.base = baseOf(this.project);
            if (m.changed) {
              // Other things that follow a save (the shared folder, reading copies) should hear of it.
              this.project.modified = stored!.at || nowIso();
              const i = this.library.findIndex(x => x.id === id);
              if (i >= 0) this.library[i] = metaOf(this.project, this.library[i].created);
              for (const f of this.onSaved) f();
            }
            return;
          }
        }
      }
      const p = this.project;
      p.modified = nowIso();
      await set(pKey(p.id), p);
      const n = (stored?.n ?? 0) + 1;
      await set(rKey(p.id), { n, by: SESSION, at: p.modified } satisfies Rev);
      this.seen = n;
      this.base = baseOf(p);
      const i = this.library.findIndex(m => m.id === p.id);
      const meta = metaOf(p, i >= 0 ? this.library[i].created : undefined);
      if (i >= 0) this.library[i] = meta;
      else this.library.unshift(meta);
      await this.saveLibrary();
      for (const f of this.onSaved) f();
    } catch (e) {
      console.error('Could not save', e);
    }
  }
  /** Documents changed on two devices at once, kept side by side and not yet looked at. */
  sideBySide: { here: string; other: string; title: string }[] = [];
  /** Run after each save of the open project. */
  onSaved: (() => void)[] = [];

  /** Has another open copy saved this project? Then bring its changes in now. */
  async pullOutside(): Promise<void> {
    if (!this.ready || this.loadFailed) return;
    const stored = (await get(rKey(this.project.id)).catch(() => undefined)) as Rev | undefined;
    if (stored && stored.n !== this.seen && stored.by !== SESSION) await this.saveNow();
    // A project another copy added shows in the list here too.
    const lib = ((await get(LIB_KEY).catch(() => undefined)) as ProjectMeta[] | undefined) ?? [];
    const fresh = lib.filter(m => !this.library.some(x => x.id === m.id) && !this.removedIds.has(m.id));
    if (fresh.length) {
      this.library.push(...fresh);
      this.emit('lib');
    }
  }
  /** On claude.ai, hear about another copy's save as it happens. */
  private async watch(id: string): Promise<void> {
    this.unwatch?.();
    this.unwatch = null;
    const raw = await rawDb();
    const ref = raw?.db.doc(`${raw.base}/${recordId(rKey(id))}`);
    if (!ref?.onSnapshot || id !== this.project.id) return;
    this.unwatch = ref.onSnapshot(
      () => void this.pullOutside(),
      () => {},
    );
  }

  /** Put new content (a restored backup) in place of the open project. */
  replaceProject(p: Project): void {
    p.id = this.project.id;
    p.kind = p.kind ?? this.project.kind;
    p.book = p.book ?? this.project.book;
    this.project = p;
    this.undoStack = [];
    this.redoStack = [];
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

  /** Change project-level settings (targets, plan) and save. */
  patchProject(patch: Partial<Project>): void {
    Object.assign(this.project, patch);
    this.emit('text', 'lib');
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

  /* ---------- binder undo ---------- */
  /**
   * Remember the binder before a change. Text typed since is kept on undo: only the
   * shape of the binder, titles, pins, labels and what is in the Trash go back.
   */
  snap(what: string, key = ''): void {
    const now = Date.now();
    const top = this.undoStack[this.undoStack.length - 1];
    if (key && top && top.key === key && now - top.t < 1500) {
      top.t = now; // a run of keystrokes in one title is one step
      return;
    }
    this.undoStack.push({ root: structuredClone(this.project.root), labels: JSON.stringify(this.project.labels), what, key, t: now });
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
  }
  canUndoTree(): string {
    return this.undoStack[this.undoStack.length - 1]?.what ?? '';
  }
  canRedoTree(): string {
    return this.redoStack[this.redoStack.length - 1]?.what ?? '';
  }
  private restoreSnap(s: TreeSnap): TreeSnap {
    const cur: TreeSnap = { root: structuredClone(this.project.root), labels: JSON.stringify(this.project.labels), what: s.what, key: '', t: 0 };
    const paras = new Map<string, BinderNode>();
    walk(this.project.root, n => void paras.set(n.id, n));
    walk(s.root, n => {
      const now = paras.get(n.id);
      if (now) {
        n.paras = now.paras;
        n.notes = now.notes;
        n.synopsis = now.synopsis;
        n.file = now.file;
      }
    });
    this.project.root = s.root;
    this.project.labels = JSON.parse(s.labels);
    for (const pn of this.ui.panes) if (!this.node(pn.id)) pn.id = this.firstOpenIds().left;
    if (!this.node(this.ui.selId)) this.ui.selId = this.ui.panes[0].id;
    return cur;
  }
  undoTree(): void {
    const s = this.undoStack.pop();
    if (!s) return this.say('Nothing in the binder to undo');
    this.redoStack.push(this.restoreSnap(s));
    this.emit('tree', 'ui');
    this.say('Undone: ' + s.what, { label: 'Redo', run: () => this.redoTree() });
  }
  redoTree(): void {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.restoreSnap(s));
    this.emit('tree', 'ui');
    this.say('Redone: ' + s.what);
  }

  /* ---------- binder ---------- */
  moveNode(id: string, targetId: string, where: 'before' | 'after' | 'in', record = true): boolean {
    if (id === targetId || this.isAncestor(id, targetId)) {
      this.say('Can’t move an item inside itself');
      return false;
    }
    const n = this.node(id);
    const t = this.node(targetId);
    if (!n || !t || n.special) return false;
    if (record) this.snap(`move “${n.title}”`);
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
    this.snap(`add “${n.title}”`);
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
    const keys = Object.keys(patch).filter(k => k !== 'open' && k !== 'synopsis' && k !== 'notes' && k !== 'file');
    if (keys.length) {
      const what = keys.includes('title') ? `rename “${n.title}”` : keys.includes('pinned') ? (patch.pinned ? 'pin' : 'unpin') + ` “${n.title}”` : keys.includes('labelId') ? `label on “${n.title}”` : `change “${n.title}”`;
      this.snap(what, keys.join() + ':' + id);
    }
    Object.assign(n, patch, { modified: nowIso() });
    this.emit('tree');
  }

  duplicate(id: string): void {
    const n = this.node(id);
    if (!n || n.special) return;
    this.snap(`duplicate “${n.title}”`);
    const c = cloneFresh(n);
    c.title = n.title + ' copy';
    const s = this.siblings(id);
    s.splice(s.indexOf(n) + 1, 0, c);
    this.emit('tree');
  }

  toTrash(id: string): void {
    const n = this.node(id);
    if (!n || n.special) return;
    this.snap(`move “${n.title}” to Trash`);
    this.moveNode(id, this.trash().id, 'in', false);
    this.trash().open = false;
    // Panes showing a trashed item stay open on it; that's what Scrivener does too.
    this.say(`“${n.title}” moved to Trash`, { label: 'Undo', run: () => this.undoTree() });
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
    this.snap('empty the Trash');
    t.children = [];
    this.emit('tree');
    this.say('Trash emptied', { label: 'Undo', run: () => this.undoTree() });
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
