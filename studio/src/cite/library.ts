import type { RefItem } from '../model/types';
import { del, get, set } from '../store/kv';

/**
 * Your Zotero library, copied to this device so that it can be searched at once and offline.
 * The key is made on zotero.org, should be read-only, stays on this device, and is sent only to
 * api.zotero.org.
 */
const KEY = 'escritoire:zotero-key';
const LIB = 'escritoire:zotero-library';
const API = 'https://api.zotero.org';

export interface Library {
  items: RefItem[];
  when: string;
  from: string;
}
let lib: Library | null | undefined;

export async function loadRefs(): Promise<Library | null> {
  if (lib === undefined) lib = ((await get(LIB).catch(() => undefined)) as Library | undefined) ?? null;
  return lib;
}
async function keep(l: Library): Promise<Library> {
  lib = l;
  await set(LIB, l);
  return l;
}
/** Add works from a file to the library kept here; the same work again replaces the old one. */
export async function addRefs(items: RefItem[], from: string): Promise<Library> {
  const old = await loadRefs();
  const by = new Map((old?.items ?? []).map(r => [r.id, r]));
  for (const r of items) by.set(r.id, r);
  return keep({ items: [...by.values()], when: new Date().toISOString(), from: old?.from.startsWith('Zotero') ? old.from : from });
}
export async function forgetRefs(): Promise<void> {
  lib = null;
  await del(LIB);
}

export const zoteroKey = async (): Promise<string> => ((await get(KEY).catch(() => undefined)) as string | undefined) ?? '';
export const saveZoteroKey = (k: string): Promise<void> => (k ? set(KEY, k) : del(KEY));

async function call(path: string, key: string, signal?: AbortSignal): Promise<Response> {
  for (let tries = 0; ; tries++) {
    let r: Response;
    try {
      r = await fetch(API + path, { headers: { 'Zotero-API-Key': key, 'Zotero-API-Version': '3' }, signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new Error('zotero.org couldn’t be reached. Check the connection, or bring in a file instead.');
    }
    if (r.ok) return r;
    if (r.status === 403 || r.status === 404) throw new Error('Zotero didn’t accept that key.');
    const wait = Number(r.headers.get('Retry-After') ?? r.headers.get('Backoff')) || 0;
    if ((r.status === 429 || r.status === 503) && tries < 4) {
      await new Promise(ok => setTimeout(ok, Math.min(60, wait || 3 * (tries + 1)) * 1000));
      continue;
    }
    throw new Error(`Zotero answered with an error (${r.status}). Try again in a little while.`);
  }
}

/** Who the key belongs to, and whether it could change the library (it needn't). */
export async function checkKey(key: string): Promise<{ user: number; name: string; canWrite: boolean }> {
  const j = (await (await call('/keys/current', key)).json()) as { userID?: number; username?: string; access?: { user?: { library?: boolean; write?: boolean } } };
  if (!j.userID || !j.access?.user?.library) throw new Error('That key can’t read your library. Make one with “Allow library access” ticked.');
  return { user: j.userID, name: j.username ?? '', canWrite: !!j.access.user.write };
}

/** Copy the whole personal library, a hundred works at a time. */
export async function fetchLibrary(key: string, progress: (n: number, of: number) => void, signal?: AbortSignal): Promise<Library> {
  const who = await checkKey(key);
  const items: RefItem[] = [];
  let total = Infinity;
  for (let start = 0; start < total; start += 100) {
    const r = await call(`/users/${who.user}/items/top?format=json&include=data,csljson&limit=100&start=${start}`, key, signal);
    const page = (await r.json()) as { key: string; data?: { itemType?: string }; csljson?: RefItem }[];
    total = Number(r.headers.get('Total-Results')) || (page.length === 100 ? start + 101 : start + page.length);
    // The work's Zotero key, so that a citation finds the same work again.
    for (const x of page) if (x.csljson && !['attachment', 'note', 'annotation'].includes(x.data?.itemType ?? '')) items.push({ ...x.csljson, id: x.key });
    progress(Math.min(start + 100, total), total);
    if (!page.length) break;
  }
  return keep({ items, when: new Date().toISOString(), from: `Zotero (${who.name})` });
}
