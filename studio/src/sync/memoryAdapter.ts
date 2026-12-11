// In-memory FolderAdapter for tests and previews. Modified times come from a controllable clock.

import { dec, joinPath, toBytes, type FolderAdapter, type FolderEntry } from './adapter';

export interface MemoryAdapterOptions {
  label?: string;
  /** Start time of the internal clock (ms). Default 1_700_000_000_000. */
  start?: number;
  /** Ms the clock advances on every write. Default 1000. */
  step?: number;
}

interface MemFile {
  data: Uint8Array;
  mtime: number;
}

export interface MemoryAdapter extends FolderAdapter {
  stat(path: string): Promise<FolderEntry | null>;
  /** Current clock value (ms). */
  now(): number;
  /** Advance the clock. */
  tick(ms?: number): number;
  /** Set a file's modified time. */
  setModified(path: string, ms: number): void;
  /** Synchronous helpers for tests. */
  readText(path: string): string;
  writeText(path: string, text: string): void; // like an external app saving a file
  rename(from: string, to: string): void; // file or dir, like Finder
  paths(): string[]; // all file paths, sorted
  dirs(): string[]; // all explicit and implicit dirs, sorted
  /** Number of write() and remove() calls made through the FolderAdapter interface. */
  readonly writes: number;
  readonly removes: number;
  resetCounters(): void;
}

export function createMemoryAdapter(opts: MemoryAdapterOptions = {}): MemoryAdapter {
  const files = new Map<string, MemFile>();
  const dirSet = new Set<string>();
  let clock = opts.start ?? 1_700_000_000_000;
  const step = opts.step ?? 1000;
  let writes = 0, removes = 0;

  const norm = (p: string) => joinPath(p);
  const parentsOf = (p: string) => {
    const parts = norm(p).split('/');
    const out: string[] = [];
    for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
    return out;
  };
  const addDirs = (p: string) => parentsOf(p).forEach(d => dirSet.add(d));
  const isDir = (p: string) => {
    const n = norm(p);
    if (!n) return true;
    if (dirSet.has(n)) return true;
    for (const k of files.keys()) if (k.startsWith(n + '/')) return true;
    return false;
  };
  const put = (p: string, data: Uint8Array) => {
    const n = norm(p);
    if (isDir(n) && n) throw new Error(`EISDIR: ${n}`);
    clock += step;
    files.set(n, { data: data.slice(), mtime: clock });
    addDirs(n);
  };
  const del = (p: string) => {
    const n = norm(p);
    files.delete(n);
    dirSet.delete(n);
    for (const k of [...files.keys()]) if (k.startsWith(n + '/')) files.delete(k);
    for (const k of [...dirSet]) if (k.startsWith(n + '/')) dirSet.delete(k);
  };

  const adapter: MemoryAdapter = {
    label: opts.label ?? 'Memory',
    async list(dir) {
      const n = norm(dir);
      if (n && !isDir(n)) throw new Error(`ENOENT: ${n}`);
      const prefix = n ? n + '/' : '';
      const out = new Map<string, FolderEntry>();
      for (const [k, f] of files) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const i = rest.indexOf('/');
        if (i < 0) out.set(rest, { name: rest, kind: 'file', modified: f.mtime, size: f.data.length });
        else out.set(rest.slice(0, i), { name: rest.slice(0, i), kind: 'dir' });
      }
      for (const d of dirSet) {
        if (!d.startsWith(prefix)) continue;
        const rest = d.slice(prefix.length);
        if (rest && !rest.includes('/') && !out.has(rest)) out.set(rest, { name: rest, kind: 'dir' });
      }
      return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },
    async read(path) {
      const f = files.get(norm(path));
      if (!f) throw new Error(`ENOENT: ${norm(path)}`);
      return f.data.slice();
    },
    async write(path, data) {
      writes++;
      put(path, toBytes(data));
    },
    async remove(path) {
      removes++;
      del(path);
    },
    async exists(path) {
      const n = norm(path);
      return files.has(n) || isDir(n);
    },
    async stat(path) {
      const n = norm(path);
      const f = files.get(n);
      const name = n.split('/').pop() || '';
      if (f) return { name, kind: 'file', modified: f.mtime, size: f.data.length };
      if (isDir(n)) return { name, kind: 'dir' };
      return null;
    },
    now: () => clock,
    tick(ms = step) {
      clock += ms;
      return clock;
    },
    setModified(path, ms) {
      const f = files.get(norm(path));
      if (!f) throw new Error(`ENOENT: ${path}`);
      f.mtime = ms;
    },
    readText(path) {
      const f = files.get(norm(path));
      if (!f) throw new Error(`ENOENT: ${norm(path)}`);
      return dec.decode(f.data);
    },
    writeText(path, text) {
      put(path, toBytes(text));
    },
    rename(from, to) {
      const a = norm(from), b = norm(to);
      if (files.has(a)) {
        const f = files.get(a)!;
        files.delete(a);
        files.set(b, f);
        addDirs(b);
        return;
      }
      if (!isDir(a)) throw new Error(`ENOENT: ${a}`);
      for (const [k, f] of [...files]) {
        if (k.startsWith(a + '/')) {
          files.delete(k);
          const nk = b + k.slice(a.length);
          files.set(nk, f);
          addDirs(nk);
        }
      }
      for (const d of [...dirSet]) {
        if (d === a || d.startsWith(a + '/')) {
          dirSet.delete(d);
          dirSet.add(b + d.slice(a.length));
        }
      }
      addDirs(b + '/x');
    },
    paths: () => [...files.keys()].sort(),
    dirs() {
      const s = new Set(dirSet);
      for (const k of files.keys()) parentsOf(k).forEach(d => s.add(d));
      return [...s].sort();
    },
    get writes() {
      return writes;
    },
    get removes() {
      return removes;
    },
    resetCounters() {
      writes = 0;
      removes = 0;
    },
  };
  return adapter;
}
