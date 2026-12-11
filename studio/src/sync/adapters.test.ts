import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dec, type FolderAdapter } from './adapter';
import { createMemoryAdapter } from './memoryAdapter';
import { webFolderAdapter, type FsDirHandle, type FsFileHandle } from './webAdapter';
import { absPath, tauriFolderAdapter } from './tauriAdapter';
import { syncMirror } from './mirror';
import { sampleProject } from './testFixtures';

// ---- a fake File System Access directory handle tree
type Node = { kind: 'file'; data: Uint8Array; mtime: number } | { kind: 'directory'; children: Map<string, Node> };
let clock = 1000;
const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
const mismatch = () => Object.assign(new Error('type mismatch'), { name: 'TypeMismatchError' });
function fakeDir(name: string, node: Extract<Node, { kind: 'directory' }>): FsDirHandle {
  return {
    kind: 'directory',
    name,
    async getDirectoryHandle(n, o) {
      let c = node.children.get(n);
      if (!c) {
        if (!o?.create) throw notFound();
        c = { kind: 'directory', children: new Map() };
        node.children.set(n, c);
      }
      if (c.kind !== 'directory') throw mismatch();
      return fakeDir(n, c);
    },
    async getFileHandle(n, o) {
      let c = node.children.get(n);
      if (!c) {
        if (!o?.create) throw notFound();
        c = { kind: 'file', data: new Uint8Array(), mtime: ++clock };
        node.children.set(n, c);
      }
      if (c.kind !== 'file') throw mismatch();
      return fakeFile(n, c);
    },
    async removeEntry(n, o) {
      const c = node.children.get(n);
      if (!c) throw notFound();
      if (c.kind === 'directory' && c.children.size && !o?.recursive) throw new Error('InvalidModificationError');
      node.children.delete(n);
    },
    values() {
      const entries = [...node.children.entries()];
      return (async function* () {
        for (const [n, c] of entries) yield c.kind === 'file' ? fakeFile(n, c) : fakeDir(n, c);
      })();
    },
  };
}
function fakeFile(name: string, node: Extract<Node, { kind: 'file' }>): FsFileHandle {
  return {
    kind: 'file',
    name,
    async getFile() {
      return { lastModified: node.mtime, size: node.data.length, arrayBuffer: async () => node.data.slice().buffer };
    },
    async createWritable() {
      let buf = new Uint8Array();
      return {
        async write(d: Uint8Array | string) {
          buf = typeof d === 'string' ? new TextEncoder().encode(d) : d.slice();
        },
        async close() {
          node.data = buf;
          node.mtime = ++clock;
        },
      };
    },
  };
}

// ---- a mocked @tauri-apps/plugin-fs over an in-memory tree of absolute paths
const tauriFiles = new Map<string, { data: Uint8Array; mtime: Date }>();
const tauriDirs = new Set<string>(['/Users/me/Mirror']);
vi.mock('@tauri-apps/plugin-fs', () => {
  const isDir = (p: string) => tauriDirs.has(p);
  return {
    exists: async (p: string) => tauriFiles.has(p) || isDir(p),
    stat: async (p: string) => {
      const f = tauriFiles.get(p);
      if (f) return { isFile: true, isDirectory: false, isSymlink: false, size: f.data.length, mtime: f.mtime };
      if (isDir(p)) return { isFile: false, isDirectory: true, isSymlink: false, size: 0, mtime: null };
      throw new Error('ENOENT');
    },
    readDir: async (p: string) => {
      if (!isDir(p)) throw new Error('ENOENT');
      const names = new Map<string, boolean>();
      for (const k of tauriFiles.keys()) if (k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/')) names.set(k.slice(p.length + 1), false);
      for (const d of tauriDirs) if (d.startsWith(p + '/') && !d.slice(p.length + 1).includes('/')) names.set(d.slice(p.length + 1), true);
      return [...names].map(([name, dir]) => ({ name, isDirectory: dir, isFile: !dir, isSymlink: false }));
    },
    readFile: async (p: string) => {
      const f = tauriFiles.get(p);
      if (!f) throw new Error('ENOENT');
      return f.data.slice();
    },
    writeFile: async (p: string, data: Uint8Array) => {
      const parent = p.slice(0, p.lastIndexOf('/'));
      if (!isDir(parent)) throw new Error('ENOENT parent ' + parent);
      tauriFiles.set(p, { data: data.slice(), mtime: new Date(++clock) });
    },
    mkdir: async (p: string, o?: { recursive?: boolean }) => {
      const parts = p.split('/');
      for (let i = 2; i <= parts.length; i++) {
        const d = parts.slice(0, i).join('/');
        if (!isDir(d) && i < parts.length && !o?.recursive) throw new Error('ENOENT');
        tauriDirs.add(d);
      }
    },
    remove: async (p: string, o?: { recursive?: boolean }) => {
      if (tauriFiles.delete(p)) return;
      if (!isDir(p)) throw new Error('ENOENT');
      const inside = [...tauriFiles.keys(), ...tauriDirs].some(k => k.startsWith(p + '/'));
      if (inside && !o?.recursive) throw new Error('not empty');
      for (const k of [...tauriFiles.keys()]) if (k.startsWith(p + '/')) tauriFiles.delete(k);
      for (const d of [...tauriDirs]) if (d === p || d.startsWith(p + '/')) tauriDirs.delete(d);
    },
  };
});

const makers: [string, () => FolderAdapter][] = [
  ['memory', () => createMemoryAdapter()],
  ['web (File System Access)', () => webFolderAdapter(fakeDir('Mirror', { kind: 'directory', children: new Map() }))],
  ['tauri (plugin-fs)', () => tauriFolderAdapter('/Users/me/Mirror')],
];

describe.each(makers)('%s adapter contract', (_name, make) => {
  let a: FolderAdapter;
  beforeEach(() => {
    tauriFiles.clear();
    tauriDirs.clear();
    tauriDirs.add('/Users/me/Mirror');
    a = make();
  });

  it('writes (creating parents), reads, lists, stats and removes', async () => {
    await a.write('A/B/c.md', 'hello “world” 🎉');
    await a.write('top.txt', new Uint8Array([1, 2, 3]));
    expect(dec.decode(await a.read('A/B/c.md'))).toBe('hello “world” 🎉');
    expect(await a.exists('A/B/c.md')).toBe(true);
    expect(await a.exists('A/B')).toBe(true);
    expect(await a.exists('nope.md')).toBe(false);
    const root = await a.list('');
    expect(root.map(e => [e.name, e.kind])).toEqual([['A', 'dir'], ['top.txt', 'file']]);
    expect(root[1].size).toBe(3);
    expect(typeof root[1].modified).toBe('number');
    const s = await a.stat!('A/B/c.md');
    expect(s?.kind).toBe('file');
    expect(await a.stat!('missing')).toBeNull();
    await a.write('A/B/c.md', 'v2');
    expect(dec.decode(await a.read('A/B/c.md'))).toBe('v2');
    await a.remove('A');
    expect(await a.exists('A/B/c.md')).toBe(false);
    expect(await a.exists('A')).toBe(false);
    await a.remove('does/not/exist'); // not an error
    await expect(a.read('A/B/c.md')).rejects.toBeTruthy();
  });

  it('runs a full mirror sync idempotently', async () => {
    const p = sampleProject();
    const r1 = await syncMirror(p, a, null);
    expect(r1.report.written).toBe(7);
    const r2 = await syncMirror(r1.project, a, r1.state);
    expect(r2.report.lines).toEqual([]);
    expect(r2.state).toBe(r1.state);
  });
});

describe('tauri helpers', () => {
  it('builds absolute paths', () => {
    expect(absPath('/Users/me/Mirror/', '01 Draft/x.md')).toBe('/Users/me/Mirror/01 Draft/x.md');
    expect(absPath('/Users/me/Mirror', '')).toBe('/Users/me/Mirror');
  });
});
