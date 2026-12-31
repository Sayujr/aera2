import { useSyncExternalStore } from 'react';
import { del, get, rawDb, recordId, set, withLock } from './kv';
import { baseOf, mergeProjects, type Base, type Merged } from './merge';
import type { BinderNode, BookInfo, NodeKind, Para, Project, ProjectKind, ProjectMeta } from '../model/types';
import { cloneFresh, findNode, makeNode, nowIso, paraText, plainPara, uuid, walk, wordCount } from '../model/util';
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
  /** Faded text lighter than usual. */
  fainter?: boolean;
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
  /** The same id is inside the saved project (`Project.rev`). Absent in records from before. */
  id?: string;
}
const revId = (r: Rev | undefined): string | undefined => r && (r.id ?? `${r.n}:${r.by}`);
/** Projects deleted here, kept for a while: the list, and each project. */
const GONE_KEY = 'escritoire:removed';
const gKey = (id: string) => 'escritoire:removed:' + id;
export interface Removed {
  id: string;
  name: string;
  at: string;
  words: number;
}
/** The writing couldn't be stored (yet): nothing should be treated as done. */
export class NotSavedError extends Error {
  code = 'not-saved';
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

export class Store {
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
  /** Which save of the open project this copy last had in full, and a fingerprint of it. */
  private seen: string | undefined;
  private base: Base | undefined;
  /** Our latest attempt at a save, which may have announced itself and then failed. */
  private tried = '';
  /** The same for the synced project while another is open. */
  private boundSeen: string | undefined;
  private saving: Promise<boolean> | null = null;
  /** Something here changed since the last save. */
  private dirty = false;
  private quiet = false;
  private again = false;
  private unwatch: (() => void) | null = null;
  private retryT: ReturnType<typeof setTimeout> | undefined;
  private fails = 0;
  /** Why the latest save failed; '' when everything is saved. */
  saveError = '';
  loadError = '';
  /** Items that came from elsewhere since the project was opened: binder undo leaves them be. */
  private arrived = new Set<string>();
  private msgT: ReturnType<typeof setTimeout> | undefined;
  onProjectReplaced: (() => void)[] = [];

  private loading: Promise<void> | null = null;
  /** Once, however often it is asked for: loading twice at the very start would make two first projects. */
  load(): Promise<void> {
    return (this.loading ??= this.loadAll());
  }
  private async loadAll(): Promise<void> {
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
      // The one last open; else any that can be read. Being unreachable is not being empty.
      const order = [active, ...lib.map(m => m.id).filter(id => id !== active)].filter(id => lib!.some(m => m.id === id));
      let ok = false;
      const bad: string[] = [];
      for (const id of order) {
        try {
          ok = await this.open(id);
        } catch (e) {
          if ((e as { code?: string }).code !== 'unreadable') throw e;
          console.error('Could not read a project', id, e);
        }
        if (ok) break;
        bad.push(lib.find(m => m.id === id)?.name ?? id);
      }
      if (!ok) throw new Error('No project could be opened');
      if (bad.length) this.say(`“${bad[0]}” couldn’t be read, so another project was opened. It has not been changed`);
    } catch (e) {
      console.error('Could not open the library', e);
      this.loadError = (e as Error).message ?? String(e);
      // Don't let a stand-in project overwrite what is stored and couldn't be read.
      this.loadFailed = true;
      this.project = sampleProject();
      this.resetLayout();
    }
    this.ready = true;
    this.emit('tree', 'ui', 'text', 'lib');
  }

  /** Load a project and its layout into the editor. Always from storage: another device may have written in it. */
  private async open(id: string): Promise<boolean> {
    const p = ((await get(pKey(id))) as Project | undefined) ?? null;
    if (!p || !Array.isArray(p.root)) return false;
    const seen = p.rev ?? revId((await get(rKey(id)).catch(() => undefined)) as Rev | undefined);
    const u = (await get(uKey(id)).catch(() => undefined)) as UIState | undefined;
    // Anything typed in the open project while this one was being read is stored first.
    while (this.ready && this.dirty) if (!(await this.saveNow())) return false;
    // From here on nothing waits, so nothing typed can fall between two projects.
    if (this.ready && this.project.id === this.syncId && id !== this.syncId) {
      this.bound = this.project;
      this.boundSeen = this.seen;
    }
    if (id === this.syncId) this.bound = null;
    this.project = p;
    this.seen = seen;
    this.base = baseOf(p);
    this.dirty = false;
    this.arrived.clear();
    this.sideBySide = [];
    this.rev.clear();
    this.undoStack = [];
    this.redoStack = [];
    if (u && Array.isArray(u.panes) && u.panes.length && u.panes.every(x => findNode(this.project, x.id))) {
      this.ui = u;
      for (const pn of this.ui.panes) pn.key = newPaneKey();
      this.ui.writeKey = this.ui.panes[Math.min(this.ui.panes.length - 1, 1)].key;
      this.ui.focusKey = this.ui.writeKey;
    } else this.resetLayout();
    void set(ACTIVE_KEY, id).catch(() => {});
    void this.watch(id);
    return true;
  }

  /* ---------- library ---------- */
  async switchProject(id: string): Promise<boolean> {
    if (id === this.project.id) return true;
    if (!(await this.saveNow())) {
      this.say('This project isn’t saved yet, so it stays open. Escritoire keeps trying');
      return false;
    }
    let ok = false;
    try {
      ok = await this.open(id);
    } catch (e) {
      console.error('Could not open', id, e);
    }
    if (!ok) {
      this.say('That project could not be opened');
      return false;
    }
    for (const f of this.onProjectReplaced) f();
    this.quietly(() => this.emit('tree', 'ui', 'text', 'lib'));
    return true;
  }
  /** Tell the interface, without counting it as a change to save. */
  private quietly(f: () => void): void {
    const was = this.quiet;
    this.quiet = true;
    try {
      f();
    } finally {
      this.quiet = was;
    }
  }

  async createProject(kind: ProjectKind, name: string, book?: BookInfo): Promise<Project> {
    const p = newProject(kind, name.trim() || 'Untitled project', book);
    this.addedIds.add(p.id);
    await this.put(p);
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
  private saveLibrary(): Promise<void> {
    return withLock('library', async () => {
      const stored = ((await get(LIB_KEY)) as ProjectMeta[] | undefined) ?? [];
      let changed = this.takeList(stored);
      const there = new Set(stored.map(m => m.id));
      if (stored.length)
        for (const m of [...this.library])
          if (!there.has(m.id) && !this.addedIds.has(m.id) && m.id !== this.project.id && !(await get(rKey(m.id))) && !(await get(pKey(m.id)).catch(() => 1))) {
            this.library = this.library.filter(x => x.id !== m.id);
            changed = true;
          }
      await set(LIB_KEY, structuredClone(this.library));
      if (changed) this.emit('lib');
    });
  }
  /** Take what the stored list knows that ours doesn't: new projects, and later changes to closed ones. */
  private takeList(stored: ProjectMeta[]): boolean {
    let changed = false;
    for (const m of stored) {
      if (this.removedIds.has(m.id)) continue;
      const i = this.library.findIndex(x => x.id === m.id);
      if (i < 0) this.library.push(m);
      else if (m.id !== this.project.id && m.modified > this.library[i].modified) this.library[i] = m;
      else continue;
      changed = true;
    }
    return changed;
  }
  async refreshLibrary(): Promise<void> {
    const stored = ((await get(LIB_KEY)) as ProjectMeta[] | undefined) ?? [];
    if (this.takeList(stored)) this.emit('lib');
  }

  /** Store a project as a new save. The notice goes first and carries the id that is inside the project, so a half-done save is never mistaken for a whole one. */
  private async put(p: Project, prev?: Rev, tell?: (id: string) => void): Promise<string> {
    p.rev = uuid();
    p.modified = nowIso();
    tell?.(p.rev);
    await set(rKey(p.id), { n: (prev?.n ?? 0) + 1, by: SESSION, at: p.modified, id: p.rev } satisfies Rev);
    await set(pKey(p.id), p);
    return p.rev;
  }
  private noteMeta(p: Project): void {
    const i = this.library.findIndex(m => m.id === p.id);
    const meta = metaOf(p, i >= 0 ? this.library[i].created : undefined);
    if (i >= 0) this.library[i] = meta;
    else this.library.unshift(meta);
  }

  /** Save a whole project made elsewhere (an import) without opening it. Never over one that is here. */
  async addProject(p: Project): Promise<void> {
    if (this.library.some(m => m.id === p.id) || (await get(rKey(p.id)))) throw new Error(`“${p.name}” is already here`);
    this.addedIds.add(p.id);
    this.removedIds.delete(p.id);
    await this.put(p);
    this.library.unshift(metaOf(p, nowIso()));
    await this.saveLibrary();
    this.emit('lib');
  }

  /** Put this whole project in place of the one with its id (you chose to replace it). */
  async updateProject(p: Project): Promise<void> {
    if (p.id === this.project.id) {
      this.adoptProject(p);
      await this.mustSave();
      return;
    }
    await withLock('project:' + p.id, async () => {
      await this.put(p, (await get(rKey(p.id))) as Rev | undefined);
    });
    await this.closedChanged(p);
  }
  /** After writing a project that isn't open. */
  private async closedChanged(p: Project): Promise<void> {
    if (p.id === this.bound?.id) {
      this.bound = p;
      this.boundSeen = p.rev;
    }
    this.noteMeta(p);
    await this.saveLibrary();
    this.emit('lib');
  }
  private async mustSave(): Promise<void> {
    if (!(await this.saveNow())) throw new NotSavedError(this.saveError || 'It couldn’t be saved just now');
  }

  /**
   * Change a project, open or not, and store it. Resolves only once it is stored. `fn` may run
   * again on a newer copy, so it must do all its work on the project it is given.
   */
  async editProject<T>(id: string, fn: (p: Project) => T): Promise<T> {
    if (id === this.project.id) {
      const had = new Set<string>();
      walk(this.project.root, n => void had.add(n.id));
      const r = fn(this.project);
      walk(this.project.root, n => void (!had.has(n.id) && this.arrived.add(n.id)));
      this.emit('tree', 'text', 'ui');
      await this.mustSave();
      return r;
    }
    let done: { r: T; p: Project } | undefined;
    await withLock('project:' + id, async () => {
      const p = (await get(pKey(id))) as Project | undefined;
      if (!p || !Array.isArray(p.root)) throw new Error('That project isn’t here');
      const r = fn(p);
      await this.put(p, (await get(rKey(id))) as Rev | undefined);
      done = { r, p };
    });
    await this.closedChanged(done!.p);
    return done!.r;
  }

  /**
   * Bring another copy of a project (from the shared folder) together with the one here, given
   * what the two last shared. Resolves, once stored, with the result.
   */
  async mergeIn(theirs: Project, base: Base | undefined, when?: Date): Promise<Merged> {
    const id = theirs.id;
    if (id === this.project.id) {
      const m = mergeProjects(this.project, theirs, base, when);
      if (m.changed) this.takeMerged(m);
      await this.mustSave();
      // What is here now, which may already be a few keystrokes on.
      return { ...m, project: structuredClone(this.project) };
    }
    let m: Merged | undefined;
    await withLock('project:' + id, async () => {
      const cur = (await get(pKey(id))) as Project | undefined;
      if (!cur) throw new Error('That project isn’t here');
      m = mergeProjects(cur, theirs, base, when);
      if (m.changed) await this.put(m.project, (await get(rKey(id))) as Rev | undefined);
    });
    if (m!.changed) await this.closedChanged(m!.project);
    return { ...m!, project: structuredClone(m!.project) };
  }
  /** Show a merged project in place of the open one. */
  private takeMerged(m: Merged): void {
    for (const id of m.arrived) this.arrived.add(id);
    this.adoptProject(m.project);
    if (m.pairs.length) {
      // Kept until you have looked: two versions of a document need a decision.
      this.sideBySide = [...m.pairs.map((x, i) => ({ ...x, title: m.both[i] ?? '' })), ...this.sideBySide].slice(0, 10);
      this.quietly(() => this.emit('ui'));
    }
  }

  /** Many at once (an import): one library write. */
  async addProjects(ps: Project[], onProgress?: (n: number) => void): Promise<void> {
    let n = 0;
    for (const p of ps) {
      this.addedIds.add(p.id);
      await this.put(p);
      this.library.push(metaOf(p, p.modified));
      if (++n % 50 === 0) onProgress?.(n);
    }
    await this.saveLibrary();
    this.emit('lib');
  }

  async renameProject(id: string, name: string): Promise<void> {
    try {
      await this.editProject(id, p => void (p.name = name));
    } catch (e) {
      this.say('The name isn’t saved yet: ' + (e as Error).message);
    }
    this.emit('lib');
  }

  /** Delete a project. A copy is kept for a while, in case. False if it was not deleted. */
  async deleteProject(id: string): Promise<boolean> {
    if (this.library.length < 2) {
      this.say('Keep at least one project');
      return false;
    }
    if (id === this.syncId) {
      this.say('This project is kept in the synced folder. Choose another project for syncing first');
      return false;
    }
    if (id === this.project.id && !(await this.switchProject(this.library.find(m => m.id !== id)!.id))) return false;
    const p = (await get(pKey(id)).catch(() => undefined)) as Project | undefined;
    if (p) {
      await set(gKey(id), p);
      const list = ((await get(GONE_KEY)) as Removed[] | undefined) ?? [];
      const all = [{ id, name: p.name, at: nowIso(), words: projectWords(p) }, ...list.filter(x => x.id !== id)];
      const old = Date.now() - 60 * 86400000;
      const keep = all.filter((x, i) => i < 40 && new Date(x.at).getTime() > old);
      await set(GONE_KEY, keep);
      for (const x of all) if (!keep.includes(x)) await del(gKey(x.id)).catch(() => {});
    }
    this.library = this.library.filter(m => m.id !== id);
    this.removedIds.add(id);
    this.addedIds.delete(id);
    // The project first, then the list: a listed project always means one that is meant to be there.
    await del(rKey(id));
    await del(pKey(id));
    await del(uKey(id));
    await this.saveLibrary();
    this.emit('lib');
    return true;
  }
  async removedProjects(): Promise<Removed[]> {
    return ((await get(GONE_KEY).catch(() => undefined)) as Removed[] | undefined) ?? [];
  }
  async restoreRemoved(id: string): Promise<boolean> {
    const p = (await get(gKey(id))) as Project | undefined;
    if (!p) return false;
    if (this.library.some(m => m.id === id)) {
      p.id = uuid();
      p.name += ' (restored)';
    }
    await this.addProject(p);
    await set(GONE_KEY, (await this.removedProjects()).filter(x => x.id !== id));
    await del(gKey(id));
    return true;
  }

  /** A project as stored (or as it is on screen, if open). */
  async loadProject(id: string): Promise<Project | null> {
    if (id === this.project.id) return this.project;
    return ((await get(pKey(id))) as Project | undefined) ?? null;
  }

  /** The project the synced folder follows (open or not). */
  syncedProject(): Project {
    return this.project.id === this.syncId || !this.bound ? this.project : this.bound;
  }
  async setSyncProject(id: string): Promise<void> {
    const p = id === this.project.id ? null : (((await get(pKey(id))) as Project | undefined) ?? null);
    this.syncId = id;
    this.bound = p;
    this.boundSeen = p?.rev;
    await set(SYNC_KEY, id);
    this.emit('lib');
  }
  /** A project that came back from the synced folder, made from the one syncedProject() gave. */
  adoptSynced(p: Project): void {
    if (this.project.id === this.syncId) return this.adoptProject(p);
    const from = this.bound;
    this.bound = p;
    const base = from ? baseOf(from) : undefined;
    void this.mergeIn(p, base).catch(e => this.say('The synced folder’s changes aren’t saved yet: ' + (e as Error).message));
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
    this.saveT = setTimeout(() => void this.saveNow(), 600);
  }
  /**
   * Save the open project; true once it is stored. Before writing, look at whether another open
   * copy (the phone, the Mac) has saved since this one last looked; if so, bring the two
   * together first. A save that fails is tried again until it works, and the interface says so.
   */
  saveNow(): Promise<boolean> {
    clearTimeout(this.saveT);
    if (this.loadFailed) return Promise.resolve(false);
    if (this.saving) {
      this.again = true;
      return this.saving;
    }
    this.saving = (async () => {
      let ok = true;
      do {
        this.again = false;
        ok = await this.saveOnce();
      } while (this.again && ok);
      return ok;
    })().finally(() => (this.saving = null));
    return this.saving;
  }
  private async saveOnce(): Promise<boolean> {
    try {
      const id = this.project.id;
      const news = (r: Rev | undefined) => !!r && revId(r) !== this.seen && revId(r) !== this.tried;
      if (!this.dirty && this.seen !== undefined && !news((await get(rKey(id))) as Rev | undefined)) return true;
      let told = false;
      await withLock('project:' + id, async () => {
        const rev = (await get(rKey(id))) as Rev | undefined;
        // A copy that can't be read throws here, and is not written over.
        const theirs = news(rev) ? ((await get(pKey(id))) as Project | undefined) : undefined;
        if (id !== this.project.id) return;
        // From here to the snapshot nothing waits, so what is typed meanwhile belongs to the next save.
        const theirRev = theirs ? (theirs.rev ?? revId(rev)) : undefined;
        if (theirs && Array.isArray(theirs.root) && theirRev !== this.seen) {
          const wasDirty = this.dirty;
          const m = mergeProjects(this.project, theirs, this.base);
          if (m.changed) {
            this.quietly(() => this.takeMerged(m));
            const parts = [m.took.length ? `${m.took.length} updated` : '', m.added.length ? `${m.added.length} added` : '', m.both.length ? `${m.both.length} changed in both, kept side by side` : '', m.twice ? `${m.twice} paragraph${m.twice === 1 ? '' : 's'} changed in both; the other version is in a card under ${m.twice === 1 ? 'it' : 'each'}` : ''].filter(Boolean);
            if (parts.length) this.say(`Changes from another device were brought in: ${parts.join(', ')}`);
            told = true;
          }
          // What the two copies now share is what is stored; anything more is ours, still to save.
          this.seen = theirRev;
          this.base = baseOf(theirs);
          this.dirty = wasDirty || m.ahead;
          if (!this.dirty) {
            this.project.rev = theirs.rev;
            this.project.modified = theirs.modified;
          }
        }
        if (!this.dirty) return;
        const copy = structuredClone(this.project);
        this.dirty = false;
        try {
          await this.put(copy, rev, r => (this.tried = r));
        } catch (e) {
          this.dirty = true;
          throw e;
        }
        this.seen = copy.rev;
        this.base = baseOf(copy);
        if (this.project.id === id) {
          this.project.rev = copy.rev;
          this.project.modified = copy.modified;
        }
        told = true;
      });
      if (told && id === this.project.id) {
        this.noteMeta(this.project);
        await this.saveLibrary();
        for (const f of this.onSaved) f();
      }
      this.saveWorked();
      return true;
    } catch (e) {
      console.error('Could not save', e);
      this.fails++;
      this.saveError = (e as Error).message ?? String(e);
      clearTimeout(this.retryT);
      this.retryT = setTimeout(() => void this.saveNow(), Math.min(60000, 2000 * 2 ** Math.min(5, this.fails)));
      this.quietly(() => this.emit('ui'));
      return false;
    }
  }
  private saveWorked(): void {
    clearTimeout(this.retryT);
    if (!this.fails && !this.saveError) return;
    this.fails = 0;
    this.saveError = '';
    this.say('Saved');
  }
  /** Documents changed on two devices at once, kept side by side and not yet looked at. */
  sideBySide: { here: string; other: string; title: string }[] = [];
  /** Run after each save of the open project. */
  onSaved: (() => void)[] = [];

  /** Has another open copy saved this project, or changed others? Then bring that in now. */
  async pullOutside(): Promise<void> {
    if (!this.ready || this.loadFailed) return;
    try {
      const rev = (await get(rKey(this.project.id))) as Rev | undefined;
      if (rev && revId(rev) !== this.seen && revId(rev) !== this.tried) await this.saveNow();
      await this.refreshLibrary();
      if (this.bound && this.bound.id !== this.project.id) {
        const id = this.bound.id;
        const r = (await get(rKey(id))) as Rev | undefined;
        if (r && revId(r) !== this.boundSeen) {
          const p = (await get(pKey(id))) as Project | undefined;
          if (p && this.bound?.id === id && Array.isArray(p.root)) {
            this.bound = p;
            this.boundSeen = p.rev ?? revId(r);
          }
        }
      }
    } catch (e) {
      console.warn('Could not look for other devices’ changes', e); // the next look will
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

  /** Keep a document's stored text as another version beside it, before it is typed over. */
  keepBeside(id: string): void {
    const n = this.node(id);
    if (!n || !n.paras.some(p => p.runs.length || p.ghost)) return;
    const copy = makeNode(`${n.title} (from another device, ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })})`, 'doc', structuredClone(n.paras), { versionOf: n.versionOf ?? n.id });
    const sibs = this.siblings(id);
    if (n.special) n.children.unshift(copy);
    else sibs.splice(sibs.indexOf(n) + 1, 0, copy);
    this.arrived.add(copy.id);
    this.sideBySide = [{ here: id, other: copy.id, title: n.title }, ...this.sideBySide].slice(0, 10);
    this.emit('tree', 'ui');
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
    // Items that arrived from another device or an assistant since are not part of what is undone.
    const inSnap = new Map<string, BinderNode>();
    walk(s.root, n => void inSnap.set(n.id, n));
    walk(this.project.root, (n, parent) => {
      if (inSnap.has(n.id) || !this.arrived.has(n.id)) return;
      const to = parent ? inSnap.get(parent.id) : undefined;
      const list = to ? to.children : ((s.root.find(x => x.special === 'draft') ?? s.root[0])?.children ?? s.root);
      const sibs = parent ? parent.children : this.project.root;
      const prev = sibs.slice(0, sibs.indexOf(n)).reverse().find(x => list.some(y => y.id === x.id));
      const back = { ...n, children: [] as BinderNode[] };
      list.splice(prev ? list.findIndex(y => y.id === prev.id) + 1 : list.length, 0, back);
      inSnap.set(n.id, back);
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
