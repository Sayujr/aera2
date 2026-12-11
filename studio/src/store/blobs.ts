import * as idb from 'idb-keyval';
import { uuid } from '../model/util';

/**
 * Files kept with a project (PDFs). On a device the bytes go in IndexedDB; on claude.ai they
 * are uploaded as the artifact's own assets (private to the artifact, 32 MB each).
 */

interface Assets {
  upload(b: Blob): Promise<{ id: string; url: string }>;
  delete(id: string): Promise<void>;
}
type Host = { use: (n: string) => Promise<unknown> };
const host = (): Host | null => {
  const c = (globalThis as { claude?: Host }).claude;
  return c && typeof c.use === 'function' ? c : null;
};

export async function putFile(file: Blob): Promise<string> {
  const h = host();
  if (h) {
    const a = (await h.use('assets').catch(() => null)) as Assets | null;
    if (a) {
      const r = await a.upload(file);
      return 'asset:' + r.id;
    }
  }
  const key = 'escritoire:blob:' + uuid();
  await idb.set(key, file);
  return key;
}

const urls = new Map<string, string>();
export async function fileUrl(key: string): Promise<string | null> {
  if (key.startsWith('asset:')) return '/_blob/' + key.slice(6);
  if (urls.has(key)) return urls.get(key)!;
  const b = (await idb.get(key).catch(() => undefined)) as Blob | undefined;
  if (!b) return null;
  const u = URL.createObjectURL(b);
  urls.set(key, u);
  return u;
}

export async function fileBytes(key: string): Promise<ArrayBuffer | null> {
  if (key.startsWith('asset:')) {
    const r = await fetch('/_blob/' + key.slice(6)).catch(() => null);
    return r && r.ok ? r.arrayBuffer() : null;
  }
  const b = (await idb.get(key).catch(() => undefined)) as Blob | undefined;
  return b ? b.arrayBuffer() : null;
}
