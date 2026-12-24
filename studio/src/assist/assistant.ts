import { useSyncExternalStore } from 'react';
import type { BinderNode } from '../model/types';
import { walk } from '../model/util';
import { get, rawDb, set, type RawDb, type RawSnap } from '../store/kv';
import { SESSION, store } from '../store/store';
import { existing, importBundle, readBundle } from '../store/transfer';
import { INSTRUCTIONS, applyItem, joinPieces, pathOf, readingText, split, type Applied, type InboxItem } from './items';

/**
 * The door for an assistant outside Escritoire (Claude Duet), on claude.ai only.
 * Under your private area: `assistant` (instructions and a list of documents),
 * `assistant/read/…` (each document as plain numbered paragraphs), `assistant/inbox/…`
 * (what the assistant hands over) and `assistant/taken/…` (what became of each item).
 */

export interface News {
  item: string;
  kind: InboxItem['kind'];
  from: string;
  title: string;
  result: string;
  project: string;
  docId?: string;
  origId?: string;
  ok: boolean;
  at: string;
}

/** Receipts you have already looked at or put aside (shared by your devices on claude.ai). */
const NEWS_KEY = 'escritoire:assistant-seen';
let seen: string[] = [];
let receipts: News[] = [];
let news: News[] = [];
const subs = new Set<() => void>();
const emit = () => {
  news = receipts.filter(n => !seen.includes(n.item));
  subs.forEach(f => f());
};
export const useNews = (): News[] =>
  useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => news,
  );
export function dismissNews(item?: string): void {
  seen = [...new Set([...seen, ...(item ? [item] : receipts.map(n => n.item))])].slice(-200);
  emit();
  void set(NEWS_KEY, seen).catch(() => {});
}
/** The "taken" records are the news: every open copy hears of an item, whichever took it in. */
function readReceipts(docs: RawSnap[]): void {
  const since = Date.now() - 30 * 86400000;
  receipts = docs
    .filter(d => d.exists)
    .map(d => {
      const r = d.data() ?? {};
      const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '');
      return {
        item: d.id,
        kind: (str('kind') || 'document') as News['kind'],
        from: str('from') || 'Claude Duet',
        title: str('title'),
        result: r.ok === false ? `Couldn’t be brought in: ${str('error')}` : str('result'),
        project: str('project'),
        docId: str('doc') || undefined,
        origId: str('orig') || undefined,
        ok: r.ok !== false,
        at: str('at'),
      };
    })
    .filter(n => !n.at || new Date(n.at).getTime() > since)
    .sort((x, y) => (y.at || '').localeCompare(x.at || ''));
  emit();
}

/** Open the new version beside the original. */
export async function reviewNews(n: News): Promise<void> {
  if (n.kind === 'project') {
    if (n.project) await store.switchProject(n.project);
    dismissNews(n.item);
    return;
  }
  if (n.project && n.project !== store.project.id) await store.switchProject(n.project);
  if (!n.docId || !store.node(n.docId)) {
    store.say('That document isn’t here any more');
    dismissNews(n.item);
    return;
  }
  if (n.origId && store.node(n.origId)) {
    if (store.ui.panes.length < 2) store.setPanes(2);
    const ui = store.ui;
    const w = ui.writeKey && store.pane(ui.writeKey) ? ui.writeKey : ui.panes[ui.panes.length - 1].key;
    const other = ui.panes.find(p => p.key !== w)!.key;
    store.openIn(other, n.origId);
    store.openIn(w, n.docId);
    store.setUI({ writeKey: w, focusKey: w, phoneView: 'both', selId: n.docId });
    store.say('The original is in one pane and the new version, faded, in the other. Tab takes what you want; nothing replaces the original');
  } else {
    store.openIn(store.ui.focusKey, n.docId);
    store.setUI({ selId: n.docId });
  }
  dismissNews(n.item);
}

/* ---------- taking the inbox in ---------- */

let raw: { db: RawDb; base: string } | null = null;
const root = () => `${raw!.base}/assistant`;
let working: Promise<void> | null = null;
let latest: RawSnap[] | null = null;

const itemOf = (id: string) => id.replace(/~\d+$/, '');

async function takeOne(item: string, pieces: RawSnap[]): Promise<void> {
  const inbox = raw!.db.collection(`${root()}/inbox`);
  const takenRef = raw!.db.doc(`${root()}/taken/${item}`);
  const clear = async () => {
    for (const p of pieces) await inbox.doc(p.id).delete().catch(() => {});
  };
  let it: InboxItem | null;
  try {
    it = joinPieces(pieces.map(p => ({ ...(p.data() ?? {}), part: p.id === item ? 0 : Number(p.id.slice(item.length + 1)), item })));
  } catch (e) {
    await takenRef.set({ escritoire: 1, item, ok: false, error: (e as Error).message, at: new Date().toISOString() });
    await clear();
    return;
  }
  if (!it) return; // not all pieces yet
  // Two open copies (phone and Mac) both hear about an item: only one takes it.
  const first = inbox.doc(item);
  if (first.acquire) {
    const lease = await first.acquire({ holder: SESSION, ttlMs: 60000 }).catch(() => ({ acquired: true }));
    if (!lease.acquired) return;
    const still = await first.get().catch(() => null);
    if (still && (!still.exists || !still.data()?.kind)) return void (await first.delete().catch(() => {}));
  }
  if ((await takenRef.get().catch(() => null))?.exists) return void (await clear());

  const from = it.from || 'Claude Duet';
  const at = new Date().toISOString();
  try {
    let done: Applied & { project: string };
    if (it.kind === 'project') {
      const b = await readBundle(it.text);
      const r = await importBundle(b, existing(b) ? 'copy' : 'replace');
      const name = store.library.find(m => m.id === r.id)?.name ?? b.project.name;
      done = { docId: '', title: name, result: `Added the project “${name}”${existing(b) && r.id !== b.project.id ? ' beside the one already here' : ''}`, project: r.id };
    } else {
      if (!it.project) throw new Error('No project named');
      if (it.project === store.project.id) {
        done = { ...applyItem(store.project, it), project: it.project };
        store.emit('tree', 'text');
        await store.saveNow();
      } else {
        const p = await store.loadProject(it.project);
        if (!p) throw new Error('That project isn’t here');
        done = { ...applyItem(p, it), project: it.project };
        await store.saveProject(p);
      }
    }
    await takenRef.set({ escritoire: 1, item, kind: it.kind, ok: true, result: done.result, project: done.project, doc: done.docId, orig: done.origId ?? '', title: done.title, from, at });
  } catch (e) {
    const error = (e as Error).message ?? String(e);
    await takenRef.set({ escritoire: 1, item, kind: it.kind, ok: false, error, project: it.project ?? '', title: it.title ?? '', from, at }).catch(() => {});
  }
  await clear();
}

function drain(): void {
  if (working || !latest || !store.ready || store.loadFailed) return;
  const docs = latest;
  latest = null;
  working = (async () => {
    const groups = new Map<string, RawSnap[]>();
    for (const d of docs) {
      if (!d.exists) continue;
      const k = itemOf(d.id);
      groups.set(k, [...(groups.get(k) ?? []), d]);
    }
    for (const [item, pieces] of groups) await takeOne(item, pieces).catch(e => console.error('Inbox item', item, e));
  })().finally(() => {
    working = null;
    if (latest) drain();
  });
}

/* ---------- the reading copies ---------- */

interface IndexDoc {
  project: string;
  projectName: string;
  doc: string;
  title: string;
  path: string;
  words: number;
  faded: number;
  modified: string;
  record: string;
  parts: number;
  versionOf?: string;
  preferred?: boolean;
}
let index: IndexDoc[] | null = null;
let readT: ReturnType<typeof setTimeout> | undefined;
let reading = false;

async function writeCopy(n: BinderNode, path: string, was: IndexDoc | undefined): Promise<void> {
  const p = store.project;
  const read = raw!.db.collection(`${root()}/read`);
  const r = readingText(n);
  const parts = split(r.text);
  const head = { escritoire: 1, kind: 'reading-copy', project: p.id, projectName: p.name, doc: n.id, title: n.title, path, words: r.words, faded: r.faded, modified: n.modified, parts: parts.length };
  for (let i = 0; i < parts.length; i++) await read.doc(i ? `${n.id}~${i}` : n.id).set(i ? { escritoire: 1, part: i, parts: parts.length, text: parts[i] } : { ...head, part: 0, text: parts[0], ...(n.versionOf ? { versionOf: n.versionOf } : {}), ...(n.preferred ? { preferred: true } : {}) });
  for (let i = parts.length; i < (was?.parts ?? 1); i++) await read.doc(`${n.id}~${i}`).delete().catch(() => {});
}

async function syncReading(): Promise<void> {
  if (!raw || reading || !store.ready || store.loadFailed) return;
  reading = true;
  try {
    const ref = raw.db.doc(root());
    if (!index) {
      const snap = await ref.get();
      if (!snap.exists && snap.metadata?.fromCache) return; // can't tell what is there yet
      const d = snap.data();
      index = Array.isArray(d?.docs) ? (d!.docs as IndexDoc[]) : [];
    }
    const p = store.project;
    const read = raw.db.collection(`${root()}/read`);
    const mine = new Map(index.filter(e => e.project === p.id).map(e => [e.doc, e]));
    const next: IndexDoc[] = index.filter(e => e.project !== p.id && store.library.some(m => m.id === e.project));
    const nodes: BinderNode[] = [];
    walk(p.root, n => {
      if (n.special === 'trash') return false;
      if (!n.file && !n.special) nodes.push(n);
    });
    let changed = next.length !== index.length - mine.size;
    let stopped = false;
    for (const n of nodes) {
      const path = pathOf(p, n.id);
      const was = mine.get(n.id);
      mine.delete(n.id);
      if (stopped || (was && was.modified === n.modified && was.path === path && was.projectName === p.name)) {
        if (was) next.push(was);
        continue;
      }
      try {
        await writeCopy(n, path, was);
      } catch (e) {
        // The store asked us to slow down (a big project's first pass): keep what is done, go on later.
        console.warn('Reading copies paused', e);
        stopped = true;
        if (was) next.push(was);
        continue;
      }
      const r = readingText(n);
      const parts = split(r.text);
      next.push({ project: p.id, projectName: p.name, doc: n.id, title: n.title, path, words: r.words, faded: r.faded, modified: n.modified, record: n.id, parts: parts.length, ...(n.versionOf ? { versionOf: n.versionOf } : {}), ...(n.preferred ? { preferred: true } : {}) });
      changed = true;
    }
    if (stopped) scheduleReading(20000);
    for (const gone of stopped ? [] : mine.values()) {
      for (let i = 0; i < gone.parts; i++) await read.doc(i ? `${gone.doc}~${i}` : gone.doc).delete().catch(() => {});
      changed = true;
    }
    if (changed || !index.length) {
      await ref.set({
        escritoire: 1,
        kind: 'assistant-index',
        version: 1,
        instructions: INSTRUCTIONS,
        updated: new Date().toISOString(),
        openProject: p.id,
        projects: store.library.slice(0, 300).map(m => ({ id: m.id, name: m.name, kind: m.kind, words: m.words ?? 0, modified: m.modified })),
        docs: next,
      });
      index = next;
    }
  } catch (e) {
    console.error('Reading copies', e);
  } finally {
    reading = false;
  }
}
const scheduleReading = (ms = 4000) => {
  clearTimeout(readT);
  readT = setTimeout(() => void syncReading(), ms);
};

/** Start (after the library has loaded). Does nothing away from claude.ai. */
export async function initAssistant(): Promise<void> {
  raw = await rawDb();
  if (!raw) return;
  seen = ((await get(NEWS_KEY).catch(() => undefined)) as string[] | undefined) ?? [];
  raw.db.collection(`${root()}/taken`).onSnapshot(
    snap => readReceipts(snap.docs),
    () => {},
  );
  store.onSaved.push(() => scheduleReading());
  store.onProjectReplaced.push(() => scheduleReading(1500));
  scheduleReading(1500);
  raw.db.collection(`${root()}/inbox`).onSnapshot(
    snap => {
      if (snap.metadata?.fromCache && !snap.docs.length) return;
      latest = snap.docs;
      drain();
    },
    e => console.error('Inbox', e),
  );
}
