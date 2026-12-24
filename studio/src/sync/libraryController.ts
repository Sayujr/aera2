import { useSyncExternalStore } from 'react';
import { onClaudeAi } from '../ai/claude';
import { desktop, desktopFolder } from '../ai/desktop';
import { fileBytes, putFile } from '../store/blobs';
import { get, set } from '../store/kv';
import { store } from '../store/store';
import type { FolderAdapter } from './adapter';
import { syncStyleFile } from '../ai/style';
import { folderPresence } from './presence';
import { describe, emptyState, syncLibrary, type LibraryHost, type LibraryState } from './library';
import { forgetTauriFolder, getTauriFolder, isTauri, pickFolderTauri } from './tauriAdapter';
import { forgetFolder, getFolderAccess, isFileSystemAccessSupported, pickFolder, requestFolderPermission } from './webAdapter';

/**
 * Runs the shared library folder: which folder, when to sync, and what happened.
 * Mac app: a folder picked in Finder. Chrome: a folder picked in Chrome (Chrome asks again for
 * permission after a restart: one click). claude.ai desktop app: a folder path, usually in
 * Google Drive. A claude.ai browser tab and phones can't reach a folder.
 */

export type Where = 'mac' | 'chrome' | 'claude-app' | 'none';
export interface LibStatus {
  where: Where;
  /** 'off' no folder; 'reconnect' Chrome needs a click; 'ok'; 'syncing'; 'error'. */
  state: 'off' | 'reconnect' | 'ok' | 'syncing' | 'error' | 'unavailable';
  folder?: string;
  last?: number;
  message?: string;
}

const STATE_KEY = 'escritoire:library-sync';
const PATH_KEY = 'escritoire:library-path'; // claude.ai desktop app
const EVERY = 10_000;

let st: LibStatus = { where: 'none', state: 'off' };
const subs = new Set<() => void>();
const emit = (patch: Partial<LibStatus>) => {
  st = { ...st, ...patch };
  subs.forEach(f => f());
};
export const useLibrary = (): LibStatus =>
  useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => st,
  );

let adapter: FolderAdapter | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let running: Promise<void> | null = null;

async function where(): Promise<Where> {
  if (isTauri()) return 'mac';
  if (onClaudeAi()) return (await desktop())?.fs ? 'claude-app' : 'none';
  return isFileSystemAccessSupported() ? 'chrome' : 'none';
}
const deviceName = (w: Where) => (w === 'mac' ? 'Mac app' : w === 'chrome' ? 'Chrome' : w === 'claude-app' ? 'claude.ai app' : 'Escritoire');

const host = (w: Where): LibraryHost => ({
  device: deviceName(w),
  list: () => store.library,
  load: id => store.loadProject(id),
  flush: () => store.saveNow(),
  add: p => store.addProject(p),
  update: p => store.updateProject(p),
  remove: async id => {
    await store.deleteProject(id);
    return !store.library.some(m => m.id === id);
  },
  fileBytes,
  putFile: (d, name) => putFile(new File([d], name, { type: 'application/pdf' })),
});

/** Sync now (also used by the timer). */
export function syncLibraryNow(): Promise<void> {
  if (!adapter || store.loadFailed || !store.ready) return Promise.resolve();
  running ??= (async () => {
    emit({ state: 'syncing' });
    try {
      const saved = ((await get(STATE_KEY)) as (LibraryState & { folder?: string }) | undefined) ?? { ...emptyState(), folder: st.folder };
      const state = saved.folder === st.folder ? saved : { ...emptyState(), folder: st.folder };
      const r = await syncLibrary(adapter!, host(st.where), state, m => emit({ message: m }));
      await set(STATE_KEY, state);
      await syncStyleFile(adapter!).catch(() => {});
      await folderPresence(adapter!).catch(() => {});
      const busy = r.took.length + r.added.length + r.wrote.length + r.merged.length + r.conflicts.length + r.deletedHere.length + r.movedAway.length;
      const msg = describe(r);
      emit({ state: r.errors.length ? 'error' : 'ok', last: Date.now(), message: r.errors.length ? `${msg}. ${r.errors[0]}` : msg });
      if (busy && (r.added.length || r.conflicts.length || r.deletedHere.length)) store.say('Library folder: ' + msg);
    } catch (e) {
      const m = (e as Error).message ?? String(e);
      emit({ state: /permission|NotAllowed/i.test(m) ? 'reconnect' : 'error', message: m });
    } finally {
      running = null;
    }
  })();
  return running;
}

function start(a: FolderAdapter, folder: string) {
  adapter = a;
  emit({ state: 'ok', folder, message: undefined });
  if (timer) clearInterval(timer);
  timer = setInterval(() => void syncLibraryNow(), EVERY);
  void syncLibraryNow();
  if (!hooked) {
    // A few seconds after each save, so the other versions hear of it without waiting for the timer.
    hooked = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    store.onSaved.push(() => {
      clearTimeout(t);
      t = setTimeout(() => void syncLibraryNow(), 2500);
    });
  }
}
let hooked = false;

/** On startup: reconnect to the chosen folder if possible. */
export async function initLibrary(): Promise<void> {
  const w = await where();
  emit({ where: w, state: w === 'none' ? 'unavailable' : 'off' });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => void syncLibraryNow());
    window.addEventListener('focus', () => void syncLibraryNow());
  }
  if (w === 'mac') {
    const f = await getTauriFolder('library');
    if (f) start(f.adapter, f.path);
  } else if (w === 'chrome') {
    const f = await getFolderAccess('library');
    if (f.status === 'granted' && f.adapter) start(f.adapter, f.name ?? 'folder');
    else if (f.status === 'prompt') emit({ state: 'reconnect', folder: f.name });
  } else if (w === 'claude-app') {
    const path = (await get(PATH_KEY)) as string | undefined;
    const d = await desktop();
    if (path && d?.fs) {
      // File access is asked for on first use; don't ask with nobody at the window.
      const perm = await (d as { permissions?: { state(n: string): Promise<string> } }).permissions?.state('full-access').catch(() => 'prompt');
      if (perm === 'granted') start(desktopFolder(d.fs, path), path);
      else emit({ state: 'reconnect', folder: path });
    }
  }
}

/** Choose the folder (from a click). For the claude.ai app, pass the path typed or suggested. */
export async function chooseLibraryFolder(path?: string): Promise<boolean> {
  const w = st.where;
  if (w === 'mac') {
    const f = await pickFolderTauri('library', 'Choose the shared library folder (for example in Google Drive, My Drive)');
    if (!f) return false;
    start(f.adapter, f.path);
  } else if (w === 'chrome') {
    const f = await pickFolder('library');
    if (f.status !== 'granted' || !f.adapter) return false;
    start(f.adapter, f.name ?? 'folder');
  } else if (w === 'claude-app') {
    const d = await desktop();
    if (!d?.fs || !path?.trim()) return false;
    const p = path.trim();
    await d.fs.mkdir(p, { recursive: true }); // asks for file access the first time
    await set(PATH_KEY, p);
    start(desktopFolder(d.fs, p), p);
  } else return false;
  return true;
}

/** Chrome after a restart, or the claude.ai app before file access is allowed: one click. */
export async function reconnectLibrary(): Promise<void> {
  if (st.where === 'chrome') {
    const f = await requestFolderPermission('library');
    if (f.status === 'granted' && f.adapter) start(f.adapter, f.name ?? 'folder');
  } else if (st.where === 'claude-app' && st.folder) {
    await chooseLibraryFolder(st.folder);
  }
}

/** Stop using the folder (the folder and its files stay as they are). */
export async function leaveLibraryFolder(): Promise<void> {
  if (timer) clearInterval(timer);
  timer = null;
  adapter = null;
  if (st.where === 'mac') forgetTauriFolder('library');
  if (st.where === 'chrome') await forgetFolder('library');
  if (st.where === 'claude-app') await set(PATH_KEY, '');
  await set(STATE_KEY, emptyState());
  emit({ state: 'off', folder: undefined, message: undefined, last: undefined });
}
