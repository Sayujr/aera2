// FolderAdapter for the Mac app, over @tauri-apps/plugin-fs v2 with absolute paths.
// Tauri modules are imported dynamically so the web build never loads them.

import { joinPath, toBytes, type FolderAdapter, type FolderEntry } from './adapter';

export type TauriFolderPurpose = 'mirror' | 'backup' | 'library';

export const isTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

type FsModule = typeof import('@tauri-apps/plugin-fs');
let fsMod: Promise<FsModule> | null = null;
const loadFs = () => (fsMod ??= import('@tauri-apps/plugin-fs'));

/** Absolute path of `rel` inside `base` (POSIX separators; the Mac app only). */
export function absPath(base: string, rel: string): string {
  const r = joinPath(rel);
  const b = base.replace(/\/+$/, '') || '/';
  return r ? (b === '/' ? `/${r}` : `${b}/${r}`) : b;
}

export function tauriFolderAdapter(base: string, label?: string): FolderAdapter {
  const abs = (p: string) => absPath(base, p);
  const statOf = async (path: string): Promise<FolderEntry | null> => {
    const fs = await loadFs();
    const a = abs(path);
    if (!(await fs.exists(a))) return null;
    const s = await fs.stat(a);
    return {
      name: a.split('/').pop() || a,
      kind: s.isDirectory ? 'dir' : 'file',
      modified: s.mtime ? s.mtime.getTime() : undefined,
      size: s.isDirectory ? undefined : s.size,
    };
  };
  return {
    label: label ?? (base.replace(/\/+$/, '').split('/').pop() || base),
    async list(dir) {
      const fs = await loadFs();
      const a = abs(dir);
      const entries = await fs.readDir(a);
      const out = await Promise.all(
        entries
          .filter(e => e.isFile || e.isDirectory)
          .map(async (e): Promise<FolderEntry> => {
            if (e.isDirectory) return { name: e.name, kind: 'dir' };
            try {
              const s = await fs.stat(`${a.replace(/\/+$/, '')}/${e.name}`);
              return { name: e.name, kind: 'file', modified: s.mtime?.getTime(), size: s.size };
            } catch {
              return { name: e.name, kind: 'file' };
            }
          }),
      );
      return out.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    },
    async read(path) {
      const fs = await loadFs();
      return fs.readFile(abs(path));
    },
    async write(path, data) {
      const fs = await loadFs();
      const a = abs(path);
      const parent = a.slice(0, a.lastIndexOf('/'));
      if (parent && !(await fs.exists(parent))) await fs.mkdir(parent, { recursive: true });
      await fs.writeFile(a, toBytes(data));
    },
    async remove(path) {
      if (!joinPath(path)) throw new Error('Refusing to remove the folder itself');
      const fs = await loadFs();
      const a = abs(path);
      if (!(await fs.exists(a))) return;
      const s = await fs.stat(a);
      await fs.remove(a, { recursive: s.isDirectory });
    },
    async exists(path) {
      const fs = await loadFs();
      return fs.exists(abs(path));
    },
    stat: statOf,
  };
}

const storeKey = (purpose: TauriFolderPurpose) => `review-studio:tauri-folder:${purpose}`;

/** Show the native folder picker. Returns null when cancelled. Remembers the path for `purpose`. */
export async function pickFolderTauri(purpose?: TauriFolderPurpose, title?: string): Promise<{ path: string; adapter: FolderAdapter } | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({ directory: true, multiple: false, recursive: true, title: title ?? 'Choose a folder' });
  if (typeof picked !== 'string' || !picked) return null;
  if (purpose) localStorage.setItem(storeKey(purpose), picked);
  return { path: picked, adapter: tauriFolderAdapter(picked) };
}

/**
 * The remembered folder for `purpose`, if it still exists and is readable. Access after a restart
 * depends on the fs scope (persisted-scope plugin or a static scope in the capability file).
 */
export async function getTauriFolder(purpose: TauriFolderPurpose): Promise<{ path: string; adapter: FolderAdapter } | null> {
  const path = localStorage.getItem(storeKey(purpose));
  if (!path) return null;
  try {
    const fs = await loadFs();
    if (!(await fs.exists(path))) return null;
  } catch {
    return null; // outside the fs scope (forbidden) or plugin missing
  }
  return { path, adapter: tauriFolderAdapter(path) };
}

export function forgetTauriFolder(purpose: TauriFolderPurpose): void {
  localStorage.removeItem(storeKey(purpose));
}
