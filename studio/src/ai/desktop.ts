import type { FolderAdapter, FolderEntry } from '../sync/adapter';
import { toBytes } from '../sync/adapter';

/**
 * Escritoire on claude.ai, installed as a desktop app from the Claude desktop app, can read and
 * write files on the computer (after the writer allows it once). In a browser it can't.
 */

interface DFs {
  writeFile(path: string, data: string | Uint8Array, enc?: 'utf8' | 'base64'): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  readdir(path: string): Promise<{ name: string; isFile: boolean; isDirectory: boolean }[]>;
  mkdir(path: string, o?: { recursive?: boolean }): Promise<void>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<{ size: number; mtimeMs: number; isDirectory: boolean }>;
}
interface Desktop {
  fs?: DFs;
  shell?: { showItemInFolder(p: string): Promise<void>; trashItem(p: string): Promise<void> };
  install?: { state(): Promise<string>; request(): Promise<string>; open?(): Promise<string> };
}

let dp: Promise<Desktop | null> | null = null;
export function desktop(): Promise<Desktop | null> {
  const h = (globalThis as { claude?: { use: (n: string) => Promise<unknown> } }).claude;
  if (!h) return Promise.resolve(null);
  dp ??= h.use('desktop').then(
    d => (d as Desktop) ?? null,
    () => null,
  );
  return dp;
}

/** A folder on the computer, through the installed app. `base` may start with ~/. */
export function desktopFolder(fs: DFs, base: string): FolderAdapter {
  const abs = (p: string) => (p ? `${base.replace(/\/+$/, '')}/${p}` : base);
  return {
    label: base,
    async list(dir) {
      const es = await fs.readdir(abs(dir)).catch(() => []);
      return es.map((e): FolderEntry => ({ name: e.name, kind: e.isDirectory ? 'dir' : 'file' }));
    },
    read: p => fs.readFile(abs(p)),
    async write(p, data) {
      const full = abs(p);
      const dir = full.slice(0, full.lastIndexOf('/'));
      if (dir) await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(full, toBytes(data));
    },
    async remove() {
      throw new Error('Not used for exports');
    },
    exists: p => fs.exists(abs(p)),
  };
}
