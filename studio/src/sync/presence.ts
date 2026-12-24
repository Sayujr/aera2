import { useSyncExternalStore } from 'react';
import { rawDb, type RawSnap } from '../store/kv';
import { SESSION, store } from '../store/store';
import { dec, type FolderAdapter } from './adapter';

/**
 * "Being edited on your phone": each open copy of Escritoire says which document it is typing
 * in, and the others show it, so you don't start writing in the same document in two places.
 *
 * Two ways the word gets around. On claude.ai: small records under your private area, heard
 * live. Through the shared library folder (the Mac app, Chrome): small files in `presence/`,
 * read at each folder check. The installed claude.ai app does both and passes each side on to
 * the other, so the Mac app and the phone hear of each other through it.
 */

export interface Presence {
  session: string;
  /** "your phone", "the Mac app"… */
  device: string;
  project: string;
  /** The document being typed in ('' when idle). */
  doc: string;
  /** When it last typed there (ms). */
  at: number;
  /** Where the record was first written. */
  origin: 'db' | 'folder';
}

const FRESH = 120_000; // after this long without typing, a record no longer counts
const BEAT = 20_000; // while typing, say so again this often
const DIR = 'presence';

/** Still typing there, or recently? */
export const fresh = (p: Presence, now = Date.now()): boolean => !!p.doc && now - p.at < FRESH;

/** Which records to pass from one side to the other: never our own, never back where they came from. */
export function toRelay(heard: Presence[], from: 'db' | 'folder', me: string, now = Date.now()): Presence[] {
  return heard.filter(p => p.session !== me && p.origin === from && fresh(p, now));
}

let me: Presence = { session: SESSION, device: 'another device', project: '', doc: '', at: 0, origin: 'folder' };
let viaDb: Presence[] = [];
let viaFolder: Presence[] = [];
let others: Presence[] = [];
const subs = new Set<() => void>();

function recompute(): void {
  const now = Date.now();
  const by = new Map<string, Presence>();
  for (const p of [...viaDb, ...viaFolder]) {
    if (p.session === SESSION || !fresh(p, now)) continue;
    const had = by.get(p.session);
    if (!had || p.at > had.at) by.set(p.session, p);
  }
  const next = [...by.values()];
  if (JSON.stringify(next) === JSON.stringify(others)) return;
  others = next;
  subs.forEach(f => f());
}

/** Who else is typing in this document of the open project ('' if nobody). */
export function editingElsewhere(docId: string): string {
  const p = others.find(o => o.project === store.project.id && o.doc === docId);
  return p ? p.device : '';
}
export function useEditingElsewhere(docId: string): string {
  return useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => editingElsewhere(docId),
  );
}

/** Re-render when anyone starts or stops typing somewhere. */
export function usePresenceTick(): number {
  return useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => others.length + others.reduce((a, o) => a + o.at, 0),
  );
}

/* ---------- saying where we are ---------- */

let db: Awaited<ReturnType<typeof rawDb>> = null;
let lastSent = 0;
let lastDoc = '';
let warned = '';
let idleT: ReturnType<typeof setTimeout> | undefined;
const col = () => `${db!.base}/live/presence`;

async function send(): Promise<void> {
  lastSent = Date.now();
  lastDoc = me.doc;
  if (db && me.origin === 'db') await db.db.doc(`${col()}/${SESSION}`).set({ ...me }).catch(() => {});
  // Folder side: written at the next folder check (see folderPresence).
}

/** Call on every edit of a document. */
export function touch(docId: string): void {
  const now = Date.now();
  me = { ...me, project: store.project.id, doc: docId, at: now };
  if (docId !== lastDoc || now - lastSent > BEAT) void send();
  clearTimeout(idleT);
  idleT = setTimeout(() => {
    me = { ...me, doc: '' };
    void send();
  }, FRESH / 2);
  const who = editingElsewhere(docId);
  if (who && warned !== docId + who) {
    warned = docId + who;
    // A moment later, so it isn't replaced by the message of the key just pressed; and it stays a while.
    setTimeout(() => store.say(`This document is also being edited on ${who}. Both versions will be kept side by side; it is easier to write in one place at a time`), 700);
  }
}

/* ---------- hearing the others ---------- */

const parse = (d: Record<string, unknown> | undefined): Presence | null =>
  d && typeof d.session === 'string' && typeof d.at === 'number'
    ? { session: d.session, device: String(d.device ?? 'another device'), project: String(d.project ?? ''), doc: String(d.doc ?? ''), at: d.at, origin: d.origin === 'db' ? 'db' : 'folder' }
    : null;

export async function initPresence(device: string, origin: 'db' | 'folder'): Promise<void> {
  me = { ...me, device, origin };
  db = await rawDb();
  if (db) {
    db.db.collection(col()).onSnapshot(
      snap => {
        viaDb = snap.docs.map((d: RawSnap) => parse(d.data())).filter((p): p is Presence => !!p);
        recompute();
      },
      () => {},
    );
    addEventListener('pagehide', () => void db?.db.doc(`${col()}/${SESSION}`).delete().catch(() => {}));
  }
  setInterval(recompute, 15_000); // records go stale by the clock
}

let wroteFolderAt = 0;
let relayed = new Set<string>();

/** At each folder check: leave our word, read the others', and (the go-between) pass each side on. */
export async function folderPresence(a: FolderAdapter): Promise<void> {
  const now = Date.now();
  const write = (p: Presence) => a.write(`${DIR}/${p.session}.json`, JSON.stringify(p));
  if (me.at && me.at !== wroteFolderAt) {
    wroteFolderAt = me.at;
    await write(me).catch(() => {});
  }
  const heard: Presence[] = [];
  for (const e of await a.list(DIR).catch(() => [])) {
    if (e.kind !== 'file' || !e.name.endsWith('.json')) continue;
    const path = `${DIR}/${e.name}`;
    try {
      const p = parse(JSON.parse(dec.decode(await a.read(path))) as Record<string, unknown>);
      if (!p || now - p.at > 15 * 60_000) await a.remove(path).catch(() => {});
      else heard.push(p);
    } catch {
      /* half-written; next time */
    }
  }
  viaFolder = heard;
  recompute();
  if (!db) return;
  // The go-between: what the folder said goes to claude.ai, and what claude.ai said goes to the folder.
  const keep = new Set<string>();
  for (const p of toRelay(heard, 'folder', SESSION, now)) {
    keep.add(p.session);
    await db.db.doc(`${col()}/${p.session}`).set({ ...p }).catch(() => {});
  }
  for (const s of relayed) if (!keep.has(s)) await db.db.doc(`${col()}/${s}`).delete().catch(() => {});
  relayed = keep;
  for (const p of toRelay(viaDb, 'db', SESSION, now)) await write(p).catch(() => {});
}
