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
  acquire?(o: { holder: string; ttlMs?: number }): Promise<{ acquired: boolean }>;
  get(): Promise<DocSnap>;
  set(d: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
}
interface DB {
  doc(path: string): DocRef;
}
type Host = { use: (n: string) => Promise<unknown> };

const CHUNK = 230_000; // bytes per stored document, as JSON (the store caps one at 256 KiB)

/** Cut text into pieces of at most `max` bytes once stored as JSON; Malayalam, curly quotes and emoji take 3–4 bytes a character. */
export function splitBytes(s: string, max = CHUNK): string[] {
  const out: string[] = [];
  let from = 0;
  let size = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const pair = c >= 0xd800 && c < 0xdc00 && i + 1 < s.length;
    const n = pair ? 4 : c === 34 || c === 92 ? 2 : c < 32 ? 6 : c < 128 ? 1 : c < 2048 ? 2 : c >= 0xd800 && c < 0xe000 ? 6 : 3;
    if (size + n > max && i > from) {
      out.push(s.slice(from, i));
      from = i;
      size = 0;
    }
    size += n;
    if (pair) i++;
  }
  out.push(s.slice(from));
  return out;
}
const sum = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
/** Stored, but it can't be read whole. Never treat this as "nothing there". */
export class UnreadableError extends Error {
  code = 'unreadable';
}
const host = (): Host | null => {
  const c = (globalThis as { claude?: Host }).claude;
  return c && typeof c.use === 'function' ? c : null;
};
const LATE = Symbol('late');
/** claude.use() can wait a minute or more when claude.ai is slow; give up after a while. */
const within = <T,>(p: Promise<T>, ms: number): Promise<T | typeof LATE> => Promise.race([p, new Promise<typeof LATE>(r => setTimeout(() => r(LATE), ms))]);

type Backend = { kind: 'db'; db: DB; base: string } | { kind: 'idb' } | { kind: 'memory' };
let backendP: Promise<Backend> | null = null;
const memory = new Map<string, unknown>();
const USED = 'escritoire:on-claude';
const usedClaude = () => {
  try {
    return localStorage.getItem(USED) === '1';
  } catch {
    return false;
  }
};

function backend(): Promise<Backend> {
  backendP ??= (async (): Promise<Backend> => {
    const h = host();
    if (h) {
      // On claude.ai the writing is on claude.ai. If that can't be reached, say so: quietly
      // opening this browser's own, empty store would look as if everything were gone.
      const both = await within(Promise.all([h.use('db').catch(() => null), h.use('user').catch(() => null)]), 75000);
      if (both === LATE) throw new Error('claude.ai didn’t answer');
      const [db, user] = both as [DB | null, { id(): Promise<string | null> } | null];
      const id = db && user ? await within(user.id(), 20000) : null;
      if (id === LATE) throw new Error('claude.ai didn’t answer');
      if (db && id) {
        try {
          localStorage.setItem(USED, '1');
        } catch {
          /* only a hint */
        }
        return { kind: 'db', db, base: `data/users/${id}` };
      }
      if (usedClaude()) throw new Error('claude.ai storage isn’t available just now (are you signed in?)');
    }
    try {
      await idb.get('escritoire:probe');
      return { kind: 'idb' };
    } catch {
      return { kind: 'memory' };
    }
  })();
  backendP.catch(() => (backendP = null)); // so that trying again tries again
  return backendP;
}

/** Where things are kept, for the UI: 'claude' | 'device' | 'memory'. */
export async function storageKind(): Promise<'claude' | 'device' | 'memory'> {
  const b = await backend().catch(() => ({ kind: 'memory' as const }));
  return b.kind === 'db' ? 'claude' : b.kind === 'idb' ? 'device' : 'memory';
}

const docId = (key: string) => key.replace(/[^A-Za-z0-9_\-.~:@+]/g, '_').slice(0, 180);

// One write at a time per key; a newer value replaces one still waiting.
const pending = new Map<string, { value: unknown; del: boolean }>();
const running = new Map<string, Promise<void>>();

let gen = 0;
/** The ids of a record's further pieces. Records written before pieces had generations use `~1`, `~2`. */
const pieceIds = (id: string, d: Record<string, unknown> | undefined): string[] => {
  const n = Number(d?.n ?? 1);
  return Array.from({ length: Math.max(0, n - 1) }, (_, i) => (d?.g ? `${id}~${String(d.g)}.${i + 1}` : `${id}~${i + 1}`));
};

/**
 * All or nothing: further pieces go in under new names first, then the main record switches to
 * them in one write, then the old pieces go. Cut off at any point, the old version stays whole.
 */
async function writeDb(b: { db: DB; base: string }, key: string, value: unknown, remove: boolean): Promise<void> {
  const id = docId(key);
  const main = b.db.doc(`${b.base}/${id}`);
  const s = remove ? '' : JSON.stringify(value);
  const old = (await main.get()).data();
  const drop = async () => {
    for (const p of pieceIds(id, old)) await b.db.doc(`${b.base}/${p}`).delete().catch(() => {});
  };
  if (remove) {
    await main.delete();
    return drop();
  }
  const parts = splitBytes(s);
  const g = `${Date.now().toString(36)}${(gen++ % 1296).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const next = pieceIds(id, { n: parts.length, g });
  try {
    for (let i = 0; i < next.length; i++) await b.db.doc(`${b.base}/${next[i]}`).set({ v: parts[i + 1] });
    await main.set({ n: parts.length, v: parts[0], key, g, len: s.length, sum: sum(s) });
  } catch (e) {
    // Clear up, unless the switch went through after all.
    const now = next.length ? await main.get().then(x => x.data()?.g, () => g) : g;
    if (now !== g) for (const p of next) await b.db.doc(`${b.base}/${p}`).delete().catch(() => {});
    throw e;
  }
  await drop();
}

function queue(key: string, value: unknown, remove: boolean): Promise<void> {
  pending.set(key, { value, del: remove });
  const prev = running.get(key);
  if (prev) return prev;
  const p = (async () => {
    let failed: unknown = null;
    while (pending.has(key)) {
      const job = pending.get(key)!;
      pending.delete(key);
      failed = null;
      try {
        const b = await backend();
        if (b.kind === 'db') await writeDb(b, key, job.value, job.del);
        else if (b.kind === 'idb') await (job.del ? idb.del(key) : idb.set(key, job.value));
        else if (job.del) memory.delete(key);
        else memory.set(key, structuredClone(job.value));
      } catch (e) {
        failed = e; // a newer value waiting is still tried
      }
    }
    if (failed) throw failed;
  })().finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

export async function get<T = unknown>(key: string): Promise<T | undefined> {
  if (pending.has(key)) {
    const j = pending.get(key)!;
    return j.del ? undefined : (structuredClone(j.value) as T);
  }
  const b = await backend();
  if (b.kind === 'idb') return idb.get(key) as Promise<T | undefined>;
  if (b.kind === 'memory') return structuredClone(memory.get(key)) as T | undefined;
  const id = docId(key);
  // Another device may be saving this very record: if a piece is missing, start over.
  for (let turn = 0; ; turn++) {
    let snap = await b.db.doc(`${b.base}/${id}`).get();
    // "Nothing" from the cache is not "nothing stored": ask again before believing it.
    for (let i = 0; !snap.exists && snap.metadata?.fromCache && i < 3; i++) {
      await new Promise(r => setTimeout(r, 800));
      snap = await b.db.doc(`${b.base}/${id}`).get();
    }
    if (!snap.exists && snap.metadata?.fromCache) throw new Error('claude.ai storage is offline');
    if (!snap.exists) return undefined;
    const d = snap.data()!;
    let s: string | null = String(d.v ?? '');
    for (const p of pieceIds(id, d)) {
      const part = await b.db.doc(`${b.base}/${p}`).get();
      if (!part.exists) {
        s = null;
        break;
      }
      s += String(part.data()?.v ?? '');
    }
    if (s !== null && (d.len === undefined || (s.length === d.len && sum(s) === d.sum))) {
      if (!s) return undefined;
      try {
        return JSON.parse(s) as T;
      } catch {
        /* a mixture: try again */
      }
    }
    if (turn >= 3) throw new UnreadableError(`Stored “${key}” can’t be read whole`);
    await new Promise(r => setTimeout(r, 300 * (turn + 1)));
  }
}

/**
 * One at a time, across devices and tabs: run `fn` while no other open copy runs under the same
 * name. On claude.ai this is a short lease on a small record; in a browser, a tab lock.
 */
const holder = Math.random().toString(36).slice(2, 12);
const chains = new Map<string, Promise<unknown>>();
export function withLock<T>(name: string, fn: () => Promise<T>, waitMs = 30000): Promise<T> {
  const run = async (): Promise<T> => {
    const b = await backend();
    if (b.kind === 'db') {
      const ref = b.db.doc(`${b.base}/${docId('escritoire:lock:' + name)}`);
      if (!ref.acquire) return fn();
      const until = Date.now() + waitMs;
      while (!(await ref.acquire({ holder, ttlMs: 45000 })).acquired) {
        if (Date.now() > until) throw new Error('Another device is saving; trying again shortly');
        await new Promise(r => setTimeout(r, 250 + Math.random() * 400));
      }
      try {
        return await fn();
      } finally {
        // There is no release: shorten our own lease instead.
        await ref.acquire({ holder, ttlMs: 1000 }).catch(() => {});
      }
    }
    const locks = b.kind === 'idb' ? (globalThis.navigator as Navigator | undefined)?.locks : undefined;
    return locks ? (locks.request('escritoire:' + name, fn) as Promise<T>) : fn();
  };
  // This copy's own calls take turns too (a lease lets its holder straight in).
  const prev = chains.get(name) ?? Promise.resolve();
  const p = prev.then(run, run);
  chains.set(name, p.catch(() => {}));
  return p;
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
  const b = await backend().catch(() => null);
  return b?.kind === 'db' ? { db: b.db as unknown as RawDb, base: b.base } : null;
}
/** The stored record id for a key (for watching one record). */
export const recordId = docId;
