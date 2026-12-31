import { useSyncExternalStore } from 'react';
import type { BinderNode, Project } from '../model/types';
import { findNode, walk } from '../model/util';
import { hideInNode, hideNames, namesOf, namesStamp } from '../guard/names';
import { loadTypos } from '../editor/typos';
import { get, rawDb, set, withLock, type RawDb, type RawSnap } from '../store/kv';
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
    const lease = await first.acquire({ holder: SESSION, ttlMs: 60000 }).catch(() => ({ acquired: false }));
    if (!lease.acquired) retryLater();
    if (!lease.acquired) return;
    const still = await first.get().catch(() => null);
    if (still && (!still.exists || !still.data()?.kind)) return void (await first.delete().catch(() => {}));
  }
  if ((await takenRef.get()).exists) return void (await clear());

  const from = it.from || 'Claude Duet';
  const at = new Date().toISOString();
  let receipt: Record<string, unknown>;
  try {
    const done = await putIn(it);
    receipt = { ok: true, result: done.result, project: done.project, doc: done.docId, orig: done.origId ?? '', title: done.title };
  } catch (e) {
    // Only an item that can never go in is turned away. If the trouble was storing it, it stays
    // in the inbox, untouched, for the next try.
    if (!(e instanceof BadItem)) {
      console.warn('Inbox item waits', item, e);
      retryLater();
      return;
    }
    receipt = { ok: false, error: e.message, project: it.project ?? '', title: it.title ?? '' };
  }
  await takenRef.set({ escritoire: 1, item, kind: it.kind, from, at, ...receipt });
  await clear();
}

class BadItem extends Error {}
const bad = <T,>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    throw new BadItem((e as Error).message ?? String(e));
  }
};
let retryT: ReturnType<typeof setTimeout> | undefined;
function retryLater(): void {
  clearTimeout(retryT);
  retryT = setTimeout(async () => {
    const snap = await raw?.db.collection(`${root()}/inbox`).get().catch(() => null);
    if (!snap) return retryLater();
    latest ??= snap.docs;
    drain();
  }, 20000);
}

/** Put an item where it belongs; resolves only once it is stored. Putting the same item in twice does nothing the second time. */
async function putIn(it: InboxItem): Promise<Applied & { project: string }> {
  const mark = `${it.item}|`;
  if (it.kind === 'project') {
    let b: Awaited<ReturnType<typeof readBundle>>;
    try {
      b = await readBundle(it.text);
    } catch (e) {
      throw new BadItem((e as Error).message);
    }
    const old = existing(b);
    const here = old && (await store.loadProject(old.id));
    if (here?.taken?.some(t => t.startsWith(mark))) return { docId: '', title: here.name, result: `Added the project “${here.name}”`, project: here.id };
    b.project.taken = [...(b.project.taken ?? []), mark];
    const r = await importBundle(b, old ? 'copy' : 'replace');
    const name = store.library.find(m => m.id === r.id)?.name ?? b.project.name;
    return { docId: '', title: name, result: `Added the project “${name}”${old ? ' beside the one already here' : ''}`, project: r.id };
  }
  const id = it.project;
  if (!id) throw new BadItem('No project named');
  if (!store.library.some(m => m.id === id)) {
    await store.refreshLibrary();
    if (!store.library.some(m => m.id === id)) throw new BadItem('That project isn’t here');
  }
  const done = await store.editProject(id, p => {
    const was = p.taken?.find(t => t.startsWith(mark));
    if (was) {
      const n = findNode(p, was.slice(mark.length))?.node;
      return { docId: n?.id ?? '', origId: n?.versionOf, title: n?.title ?? '', result: `Added “${n?.title ?? it.title ?? it.item}”` } satisfies Applied;
    }
    const d = bad(() => applyItem(p, it));
    p.taken = [...(p.taken ?? []), mark + d.docId].slice(-200);
    return d;
  });
  return { ...done, project: id };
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
  /** Which state of the private list of names this copy was made with. */
  names?: number;
}
let readT: ReturnType<typeof setTimeout> | undefined;
let reading = false;

/** A record's id: the project and the document, since two projects can hold copies of one document. */
const recordOf = (p: Project, n: BinderNode) => `${p.id}.${n.id}`;

async function writeCopy(p: Project, n: BinderNode, path: string, was: IndexDoc | undefined): Promise<void> {
  const rec = recordOf(p, n);
  const read = raw!.db.collection(`${root()}/read`);
  // Real names stay here: the reading copy has the pseudonyms.
  const names = namesOf(p.id);
  if (names.length) {
    n = hideInNode(n, names);
    path = hideNames(path, names);
  }
  const r = readingText(n);
  const parts = split(r.text);
  const head = { escritoire: 1, kind: 'reading-copy', project: p.id, projectName: p.name, doc: n.id, title: n.title, path, words: r.words, faded: r.faded, modified: n.modified, parts: parts.length };
  for (let i = 0; i < parts.length; i++) await read.doc(i ? `${rec}~${i}` : rec).set(i ? { escritoire: 1, part: i, parts: parts.length, text: parts[i] } : { ...head, part: 0, text: parts[0], ...(n.versionOf ? { versionOf: n.versionOf } : {}), ...(n.preferred ? { preferred: true } : {}) });
  for (let i = parts.length; i < (was?.parts ?? 1); i++) await read.doc(`${rec}~${i}`).delete().catch(() => {});
  if (was && was.record !== rec) for (let i = 0; i < was.parts; i++) await read.doc(i ? `${was.record}~${i}` : was.record).delete().catch(() => {});
}

async function syncReading(): Promise<void> {
  if (!raw || reading || !store.ready || store.loadFailed) return;
  reading = true;
  try {
    await withLock('assistant-index', writeReading);
  } catch (e) {
    console.error('Reading copies', e);
  } finally {
    reading = false;
  }
}
async function writeReading(): Promise<void> {
  {
    const ref = raw!.db.doc(root());
    // Read afresh each time: another open copy keeps this list too.
    const snap = await ref.get();
    if (!snap.exists && snap.metadata?.fromCache) return; // can't tell what is there yet
    const d = snap.data();
    const index: IndexDoc[] = Array.isArray(d?.docs) ? (d!.docs as IndexDoc[]) : [];
    const p = store.project;
    const read = raw!.db.collection(`${root()}/read`);
    const mine = new Map(index.filter(e => e.project === p.id).map(e => [e.doc, e]));
    const next: IndexDoc[] = index.filter(e => e.project !== p.id && store.library.some(m => m.id === e.project));
    const nodes: BinderNode[] = [];
    const names = namesOf(p.id);
    if (names.length) await loadTypos().catch(() => {});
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
      if (stopped || (was && was.modified === n.modified && was.path === hideNames(path, names) && was.projectName === p.name && (was.names ?? 0) === namesStamp(p.id) && was.record === recordOf(p, n))) {
        if (was) next.push(was);
        continue;
      }
      try {
        await writeCopy(p, n, path, was);
      } catch (e) {
        // The store asked us to slow down (a big project's first pass): keep what is done, go on later.
        console.warn('Reading copies paused', e);
        stopped = true;
        if (was) next.push(was);
        continue;
      }
      const r = readingText(names.length ? hideInNode(n, names) : n);
      const parts = split(r.text);
      next.push({ project: p.id, projectName: p.name, doc: n.id, title: hideNames(n.title, names), path: hideNames(path, names), ...(names.length ? { names: namesStamp(p.id) } : {}), words: r.words, faded: r.faded, modified: n.modified, record: recordOf(p, n), parts: parts.length, ...(n.versionOf ? { versionOf: n.versionOf } : {}), ...(n.preferred ? { preferred: true } : {}) });
      changed = true;
    }
    if (stopped) scheduleReading(20000);
    for (const gone of stopped ? [] : mine.values()) {
      for (let i = 0; i < gone.parts; i++) await read.doc(i ? `${gone.record}~${i}` : gone.record).delete().catch(() => {});
      changed = true;
    }
    if (changed || !index.length) {
      // One record holds the list, and records have a size limit: the longest untouched go first.
      while (next.length > 1 && JSON.stringify(next).length > 180000) {
        const oldest = next.reduce((x, y) => (y.project !== p.id && (x.project === p.id || y.modified < x.modified) ? y : x));
        next.splice(next.indexOf(oldest), 1);
      }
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
    }
  }
}
export const scheduleReading = (ms = 4000) => {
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
