// Runs the mirror sync and backups in the background.
//
//  - sync after edits settle (notifyChange() + idleMs of quiet, default 3 s)
//  - sync on an interval to pick up edits made in other apps (intervalMs, default 60 s)
//  - backup on its own cadence when something changed (backupEveryMs, default 30 min)
//  - flush (sync + backup if needed) when the app closes: Tauri window close, or the web page
//    being hidden/closed (best effort: browsers may kill the page before the zip is written)
//  - never two syncs (or a sync and a backup) at the same time; requests during a run coalesce
//    into one follow-up run
//
// Edits made while a sync is running are not lost: if the live project changed during the sync,
// the sync's result is rebased onto it (see rebaseProject).

import type { BinderNode, OutFile, Project } from '../model/types';
import { makeNode, nowIso } from '../model/util';
import type { FolderAdapter } from './adapter';
import { pruneBackups, writeBackup, type PrunePolicy } from './backup';
import { localDate, syncMirror, type SyncReport, type SyncState } from './mirror';
import { isTauri } from './tauriAdapter';

export type SyncPhase = 'idle' | 'syncing' | 'error';

export interface SchedulerStatus {
  state: SyncPhase;
  /** What is running right now. */
  activity?: 'sync' | 'backup';
  lastSync?: Date;
  lastReport?: SyncReport;
  lastBackup?: Date;
  lastBackupName?: string;
  error?: string;
  /** Local edits not yet synced to the mirror. */
  pendingEdits: boolean;
}

export interface SchedulerOptions {
  getProject: () => Project;
  setProject: (p: Project) => void;
  mirror?: FolderAdapter | null;
  backup?: FolderAdapter | null;
  /** Periodic sync to pick up external edits. Default 60 000. 0 disables. */
  intervalMs?: number;
  /** Backup cadence. Default 30 min. 0 disables timed backups (close/backupNow still work). */
  backupEveryMs?: number;
  /** Quiet time after the last edit before syncing. Default 3000. */
  idleMs?: number;
  onReport?: (r: SyncReport) => void;
  onStatus?: (s: SchedulerStatus) => void;
  /** Extra files for each backup, e.g. a .scriv export. */
  backupExtra?: (p: Project) => OutFile[] | Promise<OutFile[]>;
  prunePolicy?: PrunePolicy;
  /** Sync state from a previous session (the folder's own state file is used if newer). */
  initialState?: SyncState | null;
  /** Called with each new sync state, e.g. to persist it with the project. */
  onState?: (s: SyncState) => void;
  /** Install close hooks on start(). Default true. */
  hookClose?: boolean;
}

export interface SyncScheduler {
  start(): void;
  stop(): void;
  /** Run a sync now (or join the one queued). Resolves to the report, or null when no mirror / failed. */
  syncNow(): Promise<SyncReport | null>;
  /** Write a backup now. Resolves to its file name, or null when no backup folder / failed. */
  backupNow(): Promise<string | null>;
  /** Call on every edit; the sync runs once edits settle. */
  notifyChange(): void;
  /** Sync, then back up if anything changed since the last backup. For app close. */
  flush(): Promise<void>;
  setFolders(f: { mirror?: FolderAdapter | null; backup?: FolderAdapter | null }): void;
  readonly status: SchedulerStatus;
  readonly state: SyncState | null;
}

export function createSyncScheduler(opts: SchedulerOptions): SyncScheduler {
  const idleMs = opts.idleMs ?? 3000;
  const intervalMs = opts.intervalMs ?? 60_000;
  const backupEveryMs = opts.backupEveryMs ?? 30 * 60_000;
  let mirror = opts.mirror ?? null;
  let backup = opts.backup ?? null;
  let syncState: SyncState | null = opts.initialState ?? null;
  let status: SchedulerStatus = { state: 'idle', pendingEdits: false };
  let changedSinceBackup = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let syncTimer: ReturnType<typeof setInterval> | null = null;
  let backupTimer: ReturnType<typeof setInterval> | null = null;
  let unhooks: (() => void)[] = [];
  let running = false;

  let chain: Promise<unknown> = Promise.resolve();
  let syncQueued: Promise<SyncReport | null> | null = null;
  let backupQueued: Promise<string | null> | null = null;

  const setStatus = (patch: Partial<SchedulerStatus>) => {
    status = { ...status, ...patch };
    opts.onStatus?.(status);
  };
  const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

  async function doSync(): Promise<SyncReport | null> {
    if (!mirror) return null;
    const snapshot = opts.getProject();
    const hadEdits = status.pendingEdits;
    setStatus({ state: 'syncing', activity: 'sync', pendingEdits: false });
    try {
      const r = await syncMirror(snapshot, mirror, syncState);
      syncState = r.state;
      opts.onState?.(r.state);
      if (r.report.projectChanged) {
        const live = opts.getProject();
        opts.setProject(live === snapshot ? r.project : rebaseProject(r.project, snapshot, live, r.report.importedIds));
        changedSinceBackup = true;
      }
      setStatus({ state: 'idle', activity: undefined, lastSync: new Date(), lastReport: r.report, error: undefined });
      opts.onReport?.(r.report);
      return r.report;
    } catch (e) {
      setStatus({ state: 'error', activity: undefined, error: errText(e), pendingEdits: hadEdits || status.pendingEdits });
      return null;
    }
  }

  async function doBackup(): Promise<string | null> {
    if (!backup) return null;
    const prev = status.state;
    setStatus({ state: 'syncing', activity: 'backup' });
    try {
      const project = opts.getProject();
      const extra = opts.backupExtra ? await opts.backupExtra(project) : [];
      const name = await writeBackup(project, backup, { extra });
      changedSinceBackup = false;
      await pruneBackups(backup, opts.prunePolicy).catch(() => []);
      setStatus({ state: prev === 'error' ? 'error' : 'idle', activity: undefined, lastBackup: new Date(), lastBackupName: name });
      return name;
    } catch (e) {
      setStatus({ state: 'error', activity: undefined, error: `Backup failed: ${errText(e)}` });
      return null;
    }
  }

  function syncNow(): Promise<SyncReport | null> {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (syncQueued) return syncQueued;
    const p = chain.then(() => {
      syncQueued = null; // edits from now on need another run
      return doSync();
    });
    syncQueued = p;
    chain = p.catch(() => {});
    return p;
  }

  function backupNow(): Promise<string | null> {
    if (backupQueued) return backupQueued;
    const p = chain.then(() => {
      backupQueued = null;
      return doBackup();
    });
    backupQueued = p;
    chain = p.catch(() => {});
    return p;
  }

  function notifyChange() {
    changedSinceBackup = true;
    if (!status.pendingEdits) setStatus({ pendingEdits: true });
    if (!running || !mirror) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = null;
      void syncNow();
    }, idleMs);
  }

  async function flush() {
    await syncNow();
    if (changedSinceBackup) await backupNow();
  }

  function hookClose() {
    if (isTauri()) {
      let cancelled = false;
      let unlisten: (() => void) | null = null;
      import('@tauri-apps/api/window')
        .then(({ getCurrentWindow }) =>
          // The API destroys the window after this handler resolves (unless preventDefault is called).
          getCurrentWindow().onCloseRequested(async () => {
            await Promise.race([flush(), new Promise(r => setTimeout(r, 8000))]);
          }),
        )
        .then(u => {
          if (cancelled) u();
          else unlisten = u;
        })
        .catch(() => {});
      unhooks.push(() => {
        cancelled = true;
        unlisten?.();
      });
    } else if (typeof document !== 'undefined' && typeof window !== 'undefined') {
      const onHide = () => {
        if (document.visibilityState === 'hidden') void flush();
      };
      const onPageHide = () => void flush();
      document.addEventListener('visibilitychange', onHide);
      window.addEventListener('pagehide', onPageHide);
      unhooks.push(() => {
        document.removeEventListener('visibilitychange', onHide);
        window.removeEventListener('pagehide', onPageHide);
      });
    }
  }

  function start() {
    if (running) return;
    running = true;
    if (intervalMs > 0) syncTimer = setInterval(() => void (mirror && syncNow()), intervalMs);
    if (backupEveryMs > 0) backupTimer = setInterval(() => void (backup && changedSinceBackup && backupNow()), backupEveryMs);
    if (opts.hookClose !== false) hookClose();
    if (mirror) void syncNow();
  }

  function stop() {
    running = false;
    if (idleTimer) clearTimeout(idleTimer);
    if (syncTimer) clearInterval(syncTimer);
    if (backupTimer) clearInterval(backupTimer);
    idleTimer = syncTimer = backupTimer = null;
    unhooks.forEach(u => u());
    unhooks = [];
  }

  return {
    start,
    stop,
    syncNow,
    backupNow,
    notifyChange,
    flush,
    setFolders(f) {
      if ('mirror' in f) {
        if (f.mirror !== mirror) syncState = null; // a different folder has its own state file
        mirror = f.mirror ?? null;
        if (mirror && running) void syncNow();
      }
      if ('backup' in f) backup = f.backup ?? null;
    },
    get status() {
      return status;
    },
    get state() {
      return syncState;
    },
  };
}

// ---------------------------------------------------------------------------------------------

type Indexed = { node: BinderNode; parentId: string | null; index: number };
function indexTree(roots: BinderNode[]): Map<string, Indexed> {
  const m = new Map<string, Indexed>();
  const rec = (list: BinderNode[], parentId: string | null) =>
    list.forEach((n, index) => {
      m.set(n.id, { node: n, parentId, index });
      rec(n.children, n.id);
    });
  rec(roots, null);
  return m;
}
const fields = (n: BinderNode) => {
  const { children: _c, ...rest } = n;
  return JSON.stringify(rest);
};
function locateIn(roots: BinderNode[], id: string): { list: BinderNode[]; node: BinderNode } | null {
  for (const n of roots) {
    if (n.id === id) return { list: roots, node: n };
    const hit = locateIn(n.children, id);
    if (hit) return hit;
  }
  return null;
}

/**
 * Re-apply edits the user made while a sync was running (snapshot -> live) on top of the sync's
 * result. Edited nodes take the live version; if the sync had also imported folder changes into
 * the same node, the folder version is kept as a "(changed in folder <date>)" sibling. Nodes added
 * or deleted during the sync are added/deleted. Moves made during the sync are not replayed.
 */
export function rebaseProject(result: Project, snapshot: Project, live: Project, importedIds: string[] = []): Project {
  const out: Project = structuredClone(result);
  out.name = live.name;
  out.labels = structuredClone(live.labels);
  const snap = indexTree(snapshot.root);
  const liveIdx = indexTree(live.root);
  const imported = new Set(importedIds);
  const today = localDate(new Date());

  for (const [id, l] of liveIdx) {
    const s = snap.get(id);
    if (!s) {
      if (l.parentId && !snap.has(l.parentId) && liveIdx.has(l.parentId)) continue; // comes with its parent
      const parent = l.parentId ? locateIn(out.root, l.parentId)?.node : null;
      const list = parent ? parent.children : out.root;
      if (!locateIn(out.root, id)) list.splice(Math.min(l.index, list.length), 0, structuredClone(l.node));
      continue;
    }
    if (fields(l.node) === fields(s.node)) continue;
    const o = locateIn(out.root, id);
    if (!o) continue;
    if (imported.has(id) && fields(o.node) !== fields(s.node)) {
      const copy = makeNode(`${o.node.title} (changed in folder ${today})`, 'doc', o.node.paras, { synopsis: o.node.synopsis });
      o.list.splice(o.list.indexOf(o.node) + 1, 0, copy);
    }
    const { children: _c, ...rest } = structuredClone(l.node);
    Object.assign(o.node, rest);
  }
  for (const id of snap.keys()) {
    if (liveIdx.has(id)) continue;
    const o = locateIn(out.root, id);
    if (o) o.list.splice(o.list.indexOf(o.node), 1);
  }
  out.modified = nowIso();
  return out;
}
