// FolderAdapter over the File System Access API (Chrome / Edge). The chosen directory handle is
// kept in IndexedDB so the folder survives reloads; Chrome asks again for permission after a
// restart, which needs a user gesture (call requestFolderPermission from a click handler).

import { get, set, del } from 'idb-keyval';
import { joinPath, toBytes, type FolderAdapter, type FolderEntry } from './adapter';

// Minimal local types: the DOM lib may not declare these (or the async iterators).
type PermState = 'granted' | 'prompt' | 'denied';
interface PermDesc { mode: 'read' | 'readwrite' }
export interface FsHandle {
  kind: 'file' | 'directory';
  name: string;
  queryPermission?(d: PermDesc): Promise<PermState>;
  requestPermission?(d: PermDesc): Promise<PermState>;
}
export interface FsFileHandle extends FsHandle {
  kind: 'file';
  getFile(): Promise<{ lastModified: number; size: number; arrayBuffer(): Promise<ArrayBuffer> }>;
  createWritable(): Promise<{ write(data: Uint8Array | string): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
}
export interface FsDirHandle extends FsHandle {
  kind: 'directory';
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<FsDirHandle>;
  getFileHandle(name: string, o?: { create?: boolean }): Promise<FsFileHandle>;
  removeEntry(name: string, o?: { recursive?: boolean }): Promise<void>;
  values(): AsyncIterable<FsFileHandle | FsDirHandle>;
}
type ShowDirectoryPicker = (o?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<FsDirHandle>;

export type FolderPurpose = 'mirror' | 'backup' | 'library';
/** 'none' = no folder chosen yet for this purpose. */
export type FolderStatus = 'granted' | 'prompt' | 'denied' | 'unsupported' | 'none';

export interface FolderAccess {
  status: FolderStatus;
  /** Set when status is 'granted'. */
  adapter: FolderAdapter | null;
  /** Folder name, when one was chosen (even if permission is missing). */
  name?: string;
}

const key = (purpose: FolderPurpose) => `review-studio:folder:${purpose}`;
const picker = (): ShowDirectoryPicker | undefined =>
  typeof window !== 'undefined' ? (window as unknown as { showDirectoryPicker?: ShowDirectoryPicker }).showDirectoryPicker : undefined;

export const isFileSystemAccessSupported = () => typeof picker() === 'function';

const isNotFound = (e: unknown) => (e as { name?: string })?.name === 'NotFoundError' || (e as { name?: string })?.name === 'TypeMismatchError';

/** Wrap a directory handle as a FolderAdapter. */
export function webFolderAdapter(root: FsDirHandle): FolderAdapter {
  const parts = (p: string) => joinPath(p).split('/').filter(Boolean);
  const dirAt = async (segs: string[], create = false): Promise<FsDirHandle> => {
    let d = root;
    for (const s of segs) d = await d.getDirectoryHandle(s, { create });
    return d;
  };
  const statOf = async (path: string): Promise<FolderEntry | null> => {
    const segs = parts(path);
    if (!segs.length) return { name: root.name, kind: 'dir' };
    try {
      const dir = await dirAt(segs.slice(0, -1));
      const name = segs[segs.length - 1];
      try {
        const f = await (await dir.getFileHandle(name)).getFile();
        return { name, kind: 'file', modified: f.lastModified, size: f.size };
      } catch (e) {
        if (!isNotFound(e)) throw e;
        await dir.getDirectoryHandle(name);
        return { name, kind: 'dir' };
      }
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  };
  return {
    label: root.name,
    async list(dir) {
      const d = await dirAt(parts(dir));
      const out: FolderEntry[] = [];
      for await (const h of d.values()) {
        if (h.kind === 'file') {
          const f = await (h as FsFileHandle).getFile();
          out.push({ name: h.name, kind: 'file', modified: f.lastModified, size: f.size });
        } else out.push({ name: h.name, kind: 'dir' });
      }
      return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },
    async read(path) {
      const segs = parts(path);
      const d = await dirAt(segs.slice(0, -1));
      const f = await (await d.getFileHandle(segs[segs.length - 1])).getFile();
      return new Uint8Array(await f.arrayBuffer());
    },
    async write(path, data) {
      const segs = parts(path);
      const d = await dirAt(segs.slice(0, -1), true);
      const w = await (await d.getFileHandle(segs[segs.length - 1], { create: true })).createWritable();
      try {
        await w.write(toBytes(data));
        await w.close();
      } catch (e) {
        await w.abort?.().catch(() => {});
        throw e;
      }
    },
    async remove(path) {
      const segs = parts(path);
      if (!segs.length) throw new Error('Refusing to remove the folder itself');
      try {
        const d = await dirAt(segs.slice(0, -1));
        await d.removeEntry(segs[segs.length - 1], { recursive: true });
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
    },
    async exists(path) {
      return (await statOf(path)) !== null;
    },
    stat: statOf,
  };
}

async function permission(h: FsHandle, request: boolean): Promise<FolderStatus> {
  const d: PermDesc = { mode: 'readwrite' };
  if (!h.queryPermission) return 'granted'; // older implementations: access implied
  let s = await h.queryPermission(d);
  if (s === 'prompt' && request && h.requestPermission) s = await h.requestPermission(d);
  return s;
}

/** Ask the user for a folder (must be called from a user gesture) and remember it. */
export async function pickFolder(purpose: FolderPurpose): Promise<FolderAccess> {
  const show = picker();
  if (!show) return { status: 'unsupported', adapter: null };
  let h: FsDirHandle;
  try {
    h = await show({ id: `review-studio-${purpose}`, mode: 'readwrite' });
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') return getFolderAccess(purpose); // cancelled: keep the old one
    throw e;
  }
  await set(key(purpose), h);
  const status = await permission(h, true);
  return { status, adapter: status === 'granted' ? webFolderAdapter(h) : null, name: h.name };
}

/** The remembered folder and its permission, without prompting (safe on startup). */
export async function getFolderAccess(purpose: FolderPurpose): Promise<FolderAccess> {
  if (!isFileSystemAccessSupported()) return { status: 'unsupported', adapter: null };
  const h = (await get(key(purpose)).catch(() => undefined)) as FsDirHandle | undefined;
  if (!h) return { status: 'none', adapter: null };
  const status = await permission(h, false);
  return { status, adapter: status === 'granted' ? webFolderAdapter(h) : null, name: h.name };
}

/** Re-request permission for the remembered folder. Call from a click ("Reconnect folder"). */
export async function requestFolderPermission(purpose: FolderPurpose): Promise<FolderAccess> {
  if (!isFileSystemAccessSupported()) return { status: 'unsupported', adapter: null };
  const h = (await get(key(purpose)).catch(() => undefined)) as FsDirHandle | undefined;
  if (!h) return { status: 'none', adapter: null };
  const status = await permission(h, true);
  return { status, adapter: status === 'granted' ? webFolderAdapter(h) : null, name: h.name };
}

/** Forget the remembered folder. */
export async function forgetFolder(purpose: FolderPurpose): Promise<void> {
  await del(key(purpose));
}
