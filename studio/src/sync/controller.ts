import { get, set, del } from 'idb-keyval';
import { useSyncExternalStore } from 'react';
import { buildScriv } from '../export/scriv';
import { parseExternalSyncMap, scrivSyncPlan, type ExternalFile, type ScrivSyncPlan, type SyncState as ScrivState } from '../export/scrivSync';
import type { BinderNode } from '../model/types';
import { makeNode, nowIso } from '../model/util';
import { store } from '../store/store';
import type { FolderAdapter } from './adapter';
import { listBackups, restoreBackup, type BackupInfo } from './backup';
import { MirrorError, summarizeReport, type SyncState } from './mirror';
import { createSyncScheduler, type SchedulerStatus, type SyncScheduler } from './scheduler';
import { forgetTauriFolder, getTauriFolder, isTauri, pickFolderTauri } from './tauriAdapter';
import { forgetFolder, getFolderAccess, isFileSystemAccessSupported, pickFolder, requestFolderPermission, type FolderStatus } from './webAdapter';

/**
 * Glue between the app and the sync layer: which folders are chosen, the background
 * scheduler, and the Scrivener "Sync with External Folder" round trip.
 */

export type Purpose = 'mirror' | 'backup' | 'scrivener';

export interface FolderSlot {
  status: FolderStatus;
  name?: string;
  adapter: FolderAdapter | null;
}

interface State {
  mirror: FolderSlot;
  backup: FolderSlot;
  scrivener: FolderSlot;
  status: SchedulerStatus;
  log: string[];
  scrivLast?: string;
}

const MIRROR_STATE_KEY = 'review-studio:mirror-state';
const SCRIV_STATE_KEY = 'review-studio:scriv-state';
const none: FolderSlot = { status: 'none', adapter: null };

let st: State = { mirror: none, backup: none, scrivener: none, status: { state: 'idle', pendingEdits: false }, log: [] };
const subs = new Set<() => void>();
const emit = () => {
  st = { ...st };
  subs.forEach(f => f());
};
export const useSync = (): State =>
  useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => st,
  );

const log = (line: string) => {
  const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  st.log = [`${t}  ${line}`, ...st.log].slice(0, 60);
  emit();
};

let scheduler: SyncScheduler | null = null;

/** Folder picking works in the Mac app and in Chrome/Edge on a computer, not on phones. */
export const foldersSupported = (): boolean => isTauri() || isFileSystemAccessSupported();

async function slotFor(purpose: Purpose): Promise<FolderSlot> {
  if (isTauri()) {
    const r = await getTauriFolder(purpose === 'scrivener' ? ('scrivener' as 'mirror') : purpose);
    return r ? { status: 'granted', name: r.path, adapter: r.adapter } : none;
  }
  if (!isFileSystemAccessSupported()) return { status: 'unsupported', adapter: null };
  const a = await getFolderAccess(purpose as 'mirror');
  return { status: a.status, name: a.name, adapter: a.adapter };
}

/** Start background sync with whatever folders were chosen before. Safe to call at startup. */
export async function initSync(): Promise<void> {
  if (scheduler) return;
  const [mirror, backup, scrivener] = await Promise.all([slotFor('mirror'), slotFor('backup'), slotFor('scrivener')]);
  st.mirror = mirror;
  st.backup = backup;
  st.scrivener = scrivener;
  const initialState = ((await get(MIRROR_STATE_KEY)) as SyncState | undefined) ?? null;
  scheduler = createSyncScheduler({
    getProject: () => store.syncedProject(),
    setProject: p => store.adoptSynced(p),
    mirror: mirror.adapter,
    backup: backup.adapter,
    initialState,
    onState: s => void set(MIRROR_STATE_KEY, s).catch(() => {}),
    onStatus: s => {
      st.status = s;
      if (s.state === 'error' && s.error) log('Problem: ' + s.error);
      emit();
    },
    onReport: r => {
      const line = summarizeReport(r);
      if (line && (r.written || r.imported || r.conflicts || r.new || r.trashed)) log(line);
    },
    // Each backup also carries a Scrivener copy of the whole project.
    backupExtra: p => buildScriv(p, { name: p.name || 'Review Studio' }).map(f => ({ ...f, path: 'Scrivener/' + f.path })),
  });
  // Every edit or binder change nudges the scheduler; it waits for typing to settle.
  let last = '';
  store.subscribe(() => {
    const v = `${store.version('text')}.${store.version('tree')}`;
    if (v !== last) {
      last = v;
      scheduler?.notifyChange();
    }
  });
  scheduler.start();
  emit();
}

/** Choose a folder (from a click). */
export async function chooseFolder(purpose: Purpose): Promise<void> {
  let slot: FolderSlot;
  if (isTauri()) {
    const titles = { mirror: 'Choose the folder to keep in two-way sync', backup: 'Choose the folder for backups', scrivener: 'Choose Scrivener’s sync folder' };
    const r = await pickFolderTauri(purpose as 'mirror', titles[purpose]);
    if (!r) return;
    slot = { status: 'granted', name: r.path, adapter: r.adapter };
  } else {
    const a = await pickFolder(purpose as 'mirror');
    if (a.status === 'none') return;
    slot = { status: a.status, name: a.name, adapter: a.adapter };
  }
  st[purpose] = slot;
  if (purpose === 'mirror') await del(MIRROR_STATE_KEY); // a new folder starts from its own state file
  if (purpose === 'scrivener') await del(SCRIV_STATE_KEY);
  emit();
  applyFolders();
  if (purpose === 'mirror') await syncNow();
  if (purpose === 'backup') await backupNow();
}

/** After a browser restart, Chrome asks again before the app may use a folder (from a click). */
export async function regrant(purpose: Purpose): Promise<void> {
  if (isTauri()) return;
  const a = await requestFolderPermission(purpose as 'mirror');
  st[purpose] = { status: a.status, name: a.name, adapter: a.adapter };
  emit();
  applyFolders();
}

export async function forget(purpose: Purpose): Promise<void> {
  if (isTauri()) forgetTauriFolder(purpose as 'mirror');
  else await forgetFolder(purpose as 'mirror');
  st[purpose] = none;
  emit();
  applyFolders();
}

function applyFolders() {
  scheduler?.setFolders({ mirror: st.mirror.adapter, backup: st.backup.adapter });
}

export async function syncNow(): Promise<void> {
  if (!scheduler || !st.mirror.adapter) return;
  try {
    const r = await scheduler.syncNow();
    if (r && !(r.written || r.imported || r.conflicts || r.new || r.trashed)) log('In step, nothing to do');
  } catch (e) {
    if (e instanceof MirrorError) log(e.message + ' Choose another folder.');
    else log('Sync failed: ' + ((e as Error).message || e));
  }
}

export async function backupNow(): Promise<void> {
  if (!scheduler || !st.backup.adapter) return;
  try {
    const name = await scheduler.backupNow();
    if (name) log('Backed up: ' + name);
  } catch (e) {
    log('Backup failed: ' + ((e as Error).message || e));
  }
}

export async function backups(): Promise<BackupInfo[]> {
  return st.backup.adapter ? listBackups(st.backup.adapter) : [];
}

export async function restore(name: string): Promise<void> {
  if (!st.backup.adapter) return;
  await backupNow(); // keep the current state too, so a restore can itself be undone
  await store.switchProject(store.syncId); // backups are of the synced project
  const p = await restoreBackup(st.backup.adapter, name);
  store.replaceProject(p);
  await store.saveNow();
  log('Restored ' + name);
}

/* ---------------- Scrivener: Sync with External Folder ---------------- */

async function readTree(a: FolderAdapter, dir: string, out: ExternalFile[]): Promise<void> {
  for (const e of await a.list(dir)) {
    if (e.name.startsWith('.')) continue;
    const path = dir ? `${dir}/${e.name}` : e.name;
    if (e.kind === 'dir') await readTree(a, path, out);
    else if (/\.(rtf|txt|md|fountain)$/i.test(e.name)) out.push({ path, data: await a.read(path), modified: e.modified });
  }
}

/**
 * One round trip with the folder Scrivener syncs to (Scrivener: File › Sync › with External
 * Folder). Edits made in Scrivener come in; edits made here go out to the same files. When both
 * sides changed, nothing is overwritten: Scrivener's version is added next to ours.
 */
export async function scrivenerRoundTrip(opts: { createNew?: boolean; scrivx?: string } = {}): Promise<ScrivSyncPlan | null> {
  const a = st.scrivener.adapter;
  if (!a) return null;
  if (store.project.id !== store.syncId) await store.switchProject(store.syncId); // Scrivener's folder belongs to the synced project
  try {
    const files: ExternalFile[] = [];
    for (const d of ['Draft', 'Notes']) {
      if ((await a.exists(d)) || d === 'Draft') {
        try {
          await readTree(a, d, files);
        } catch {
          /* folder not there yet */
        }
      }
    }
    const state = ((await get(SCRIV_STATE_KEY)) as ScrivState | undefined) ?? { links: [] };
    const plan = scrivSyncPlan({
      nodes: store.project.root,
      files,
      state,
      conflict: 'report',
      createNew: !!opts.createNew,
      syncMap: opts.scrivx ? parseExternalSyncMap(opts.scrivx) : undefined,
    });
    for (const w of plan.writes) await a.write(w.path, w.data);
    for (const u of plan.updates) {
      const n = store.node(u.nodeId);
      if (!n) continue;
      if (u.paras) n.paras = u.paras;
      if (u.title) n.title = u.title;
      n.modified = nowIso();
      const r = store.rev.get(n.id);
      store.rev.set(n.id, { n: (r?.n ?? 0) + 1, by: 'scrivener' });
    }
    const today = new Date().toISOString().slice(0, 10);
    for (const c of plan.conflicts) {
      const n = store.node(c.nodeId);
      if (!n) continue;
      const sibs = store.siblings(n.id);
      sibs.splice(sibs.indexOf(n) + 1, 0, makeNode(`${n.title} (changed in Scrivener ${today})`, 'doc', c.theirs));
    }
    if (plan.created.length) {
      const draft = store.project.root.find(x => x.special === 'draft') ?? store.project.root[0];
      const research = store.project.root.find(x => x.special === 'research') ?? draft;
      let box: BinderNode | null = null;
      for (const c of plan.created) {
        const parent = c.folder === 'Notes' ? research : draft;
        if (!box || !parent.children.includes(box)) {
          box = makeNode(`From Scrivener ${today}`, 'folder', []);
          parent.children.push(box);
        }
        box.children.push(makeNode(c.title, 'doc', c.paras));
      }
    }
    await set(SCRIV_STATE_KEY, plan.state);
    store.emit('tree', 'text');
    const parts = [
      plan.updates.length && `${plan.updates.length} updated from Scrivener`,
      plan.writes.length && `${plan.writes.length} sent to Scrivener`,
      plan.created.length && `${plan.created.length} new from Scrivener`,
      plan.conflicts.length && `${plan.conflicts.length} changed on both sides (Scrivener’s version added alongside)`,
      plan.missing.length && `${plan.missing.length} no longer in Scrivener’s folder`,
    ].filter(Boolean);
    st.scrivLast = parts.join(' · ') || 'In step with Scrivener';
    log('Scrivener: ' + st.scrivLast);
    for (const w of plan.warnings) log('Scrivener: ' + w);
    return plan;
  } catch (e) {
    log('Scrivener sync failed: ' + ((e as Error).message || e));
    return null;
  }
}
