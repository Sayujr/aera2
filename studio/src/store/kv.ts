import * as idb from 'idb-keyval';

/**
 * Where the app keeps its data. In the Mac app, Chrome and on phones: IndexedDB on the
 * device. On claude.ai (Escritoire as an artifact): the artifact's own store, in the
 * viewer's private space (`data/users/<id>/`), so writing follows you between visits and
 * devices and nobody else who opens the page can read it.
 */

interface DocSnap {
  exists: boolean;
  metadata?: { fromCache?: boolean };
  data(): Record<string, unknown> | undefined;
}
interface DocRef {
  get(): Promise<DocSnap>;
  set(d: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
}
interface DB {
  doc(path: string): DocRef;
}
type Host = { use: (n: string) => Promise<unknown> };

const CHUNK = 200_000; // characters per stored document (the store caps one at 256 KiB)
const host = (): Host | null => {
  const c = (globalThis as { claude?: Host }).claude;
  return c && typeof c.use === 'function' ? c : null;
};
/** claude.use() can wait a long time when no viewer answers; give up after a while. */
const within = <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p, new Promise<null>(r => setTimeout(() => r(null), ms))]);

type Backend = { kind: 'db'; db: DB; base: string } | { kind: 'idb' } | { kind: 'memory' };
let backendP: Promise<Backend> | null = null;
const memory = new Map<string, unknown>();

function backend(): Promise<Backend> {
  backendP ??= (async (): Promise<Backend> => {
    const h = host();
    if (h) {
      try {
        const both = await within(Promise.all([h.use('db'), h.use('user')]), 15000);
        const [db, user] = (both ?? [null, null]) as [DB | null, { id(): Promise<string | null> } | null];
        const id = db && user ? await within(user.id(), 10000) : null;
        if (db && id) return { kind: 'db', db, base: `data/users/${id}` };
      } catch {
        /* fall through to the device */
      }
    }
    try {
      await idb.get('escritoire:probe');
      return { kind: 'idb' };
    } catch {
      return { kind: 'memory' };
    }
  })();
  return backendP;
}

/** Where things are kept, for the UI: 'claude' | 'device' | 'memory'. */
export async function storageKind(): Promise<'claude' | 'device' | 'memory'> {
  const b = await backend();
  return b.kind === 'db' ? 'claude' : b.kind === 'idb' ? 'device' : 'memory';
}

const docId = (key: string) => key.replace(/[^A-Za-z0-9_\-.~:@+]/g, '_').slice(0, 180);

// One write at a time per key; a newer value replaces one still waiting.
const pending = new Map<string, { value: unknown; del: boolean }>();
const running = new Map<string, Promise<void>>();

async function writeDb(b: { db: DB; base: string }, key: string, value: unknown, remove: boolean): Promise<void> {
  const id = docId(key);
  const main = b.db.doc(`${b.base}/${id}`);
  const old = await main.get().catch(() => null);
  const oldN = Number(old?.data()?.n ?? 1);
  if (remove) {
    await main.delete();
    for (let i = 1; i < oldN; i++) await b.db.doc(`${b.base}/${id}~${i}`).delete();
    return;
  }
  const s = JSON.stringify(value);
  const parts: string[] = [];
  for (let i = 0; i < s.length; i += CHUNK) parts.push(s.slice(i, i + CHUNK));
  if (!parts.length) parts.push('');
  for (let i = 1; i < parts.length; i++) await b.db.doc(`${b.base}/${id}~${i}`).set({ v: parts[i] });
  await main.set({ n: parts.length, v: parts[0], key });
  for (let i = parts.length; i < oldN; i++) await b.db.doc(`${b.base}/${id}~${i}`).delete();
}

function queue(key: string, value: unknown, remove: boolean): Promise<void> {
  pending.set(key, { value, del: remove });
  const prev = running.get(key);
  if (prev) return prev.then(() => undefined);
  const p = (async () => {
    const b = await backend();
    while (pending.has(key)) {
      const job = pending.get(key)!;
      pending.delete(key);
      if (b.kind === 'db') {
        try {
          await writeDb(b, key, job.value, job.del);
        } catch (e) {
          console.error('Could not save to claude.ai', e);
          throw e;
        }
      } else if (b.kind === 'idb') await (job.del ? idb.del(key) : idb.set(key, job.value));
      else job.del ? memory.delete(key) : memory.set(key, job.value);
    }
  })().finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

export async function get<T = unknown>(key: string): Promise<T | undefined> {
  if (pending.has(key)) {
    const j = pending.get(key)!;
    return j.del ? undefined : (j.value as T);
  }
  const b = await backend();
  if (b.kind === 'idb') return idb.get(key) as Promise<T | undefined>;
  if (b.kind === 'memory') return memory.get(key) as T | undefined;
  const id = docId(key);
  let snap = await b.db.doc(`${b.base}/${id}`).get();
  // "Nothing" from the cache is not "nothing stored": ask again before believing it.
  for (let i = 0; !snap.exists && snap.metadata?.fromCache && i < 3; i++) {
    await new Promise(r => setTimeout(r, 800));
    snap = await b.db.doc(`${b.base}/${id}`).get();
  }
  if (!snap.exists && snap.metadata?.fromCache) throw new Error('claude.ai storage is offline');
  if (!snap.exists) return undefined;
  const d = snap.data()!;
  const n = Number(d.n ?? 1);
  let s = String(d.v ?? '');
  for (let i = 1; i < n; i++) {
    const part = await b.db.doc(`${b.base}/${id}~${i}`).get();
    s += String(part.data()?.v ?? '');
  }
  try {
    return s ? (JSON.parse(s) as T) : undefined;
  } catch {
    return undefined;
  }
}

export const set = (key: string, value: unknown): Promise<void> => queue(key, value, false);
export const del = (key: string): Promise<void> => queue(key, undefined, true);

/** The claude.ai store itself and your private path in it, for records other apps read; null elsewhere. */
export interface RawSnap {
  id: string;
  exists: boolean;
  metadata?: { fromCache?: boolean };
  data(): Record<string, unknown> | undefined;
}
export interface RawDoc {
  get(): Promise<RawSnap>;
  set(d: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
  acquire?(o: { holder: string; ttlMs?: number }): Promise<{ acquired: boolean }>;
  onSnapshot?(next: (s: RawSnap) => void, error?: (e: unknown) => void): () => void;
}
export interface RawCollection {
  get(): Promise<{ docs: RawSnap[]; metadata?: { fromCache?: boolean } }>;
  doc(id: string): RawDoc;
  onSnapshot(next: (s: { docs: RawSnap[]; metadata?: { fromCache?: boolean } }) => void, error?: (e: unknown) => void): () => void;
}
export interface RawDb {
  doc(path: string): RawDoc;
  collection(path: string): RawCollection;
}
export async function rawDb(): Promise<{ db: RawDb; base: string } | null> {
  const b = await backend();
  return b.kind === 'db' ? { db: b.db as unknown as RawDb, base: b.base } : null;
}
/** The stored record id for a key (for watching one record). */
export const recordId = docId;
