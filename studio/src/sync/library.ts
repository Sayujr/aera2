// Shared library folder: every project as one complete file in a folder that a cloud service
// (Google Drive, iCloud, Dropbox) keeps the same on every computer. Each version of Escritoire
// (the Mac app, Chrome, the claude.ai desktop app) syncs its own projects with the folder, so
// work started in one is there in the others with nothing to copy.
//
// ON-DISK LAYOUT (relative to the chosen folder)
//
//   projects/<id>.escritoire     one project: binder, text, faded text, versions, notes, highlights
//   pdfs/<sid>.pdf               PDFs, shared by id; a project refers to them as "shared:<sid>"
//   removed/<id>.escritoire      projects deleted in one version (kept, never hard-deleted)
//   README.txt                   what this folder is
//
// Rules, per project, against what this version saw at its last sync:
//   changed here only      -> write the file
//   changed in the folder  -> take the file
//   changed in both        -> combined document by document; a document changed in both is
//                             kept here with the folder's beside it "(from another device)"
//   gone from the folder   -> deleted elsewhere: delete here too, unless changed here since
//   deleted here           -> move the file to removed/, unless the folder's copy changed since
// Nothing is ever lost: a delete is a move to removed/, and a conflict keeps both.

import type { BinderNode, Project, ProjectMeta } from '../model/types';
import { uuid, walk } from '../model/util';
import { dec, type FolderAdapter } from './adapter';
import { hashText } from './frontmatter';
import { baseOf, mergeProjects } from '../store/merge';

export const PROJECTS_DIR = 'projects';
export const PDFS_DIR = 'pdfs';
export const REMOVED_DIR = 'removed';
export const EXT = '.escritoire';

/** What the library sync needs from the app. */
export interface LibraryHost {
  list(): ProjectMeta[];
  load(id: string): Promise<Project | null>;
  /** Save the open project first so the sync sees the latest. */
  flush(): Promise<void>;
  add(p: Project): Promise<void>;
  update(p: Project): Promise<void>;
  /** Delete; false if the app keeps it (the last project, for example). */
  remove(id: string): Promise<boolean>;
  fileBytes(key: string): Promise<ArrayBuffer | null>;
  putFile(data: Uint8Array<ArrayBuffer>, name: string): Promise<string>;
  /** Shown in a conflict copy's name, e.g. "Mac app". */
  device: string;
}

interface Entry {
  /** Folder file signature (modified:size) at the last sync. */
  sig: string;
  /** rev written in the file at the last sync. */
  rev: string;
  /** meta.modified here at the last sync. */
  mod: string;
  /** Content hash here at the last sync. */
  hash: string;
  /** Each document's content then, so changes on both sides can be combined document by document. */
  docs?: Record<string, string>;
}
export interface LibraryState {
  entries: Record<string, Entry>;
  /** Shared PDF id -> this version's file key. */
  files: Record<string, string>;
}
export const emptyState = (): LibraryState => ({ entries: {}, files: {} });

interface FileDoc {
  escritoire: 1;
  kind: 'library-project';
  rev: string;
  written: string;
  writtenBy: string;
  project: Project;
}

export interface LibraryReport {
  wrote: string[];
  took: string[];
  /** Changed on both sides and combined document by document. */
  merged: string[];
  added: string[];
  conflicts: string[];
  deletedHere: string[];
  movedAway: string[];
  errors: string[];
}

/** Content hash of a project, ignoring when it was saved and where its PDFs are kept. */
export function projectHash(p: Project, keyToSid: (k: string) => string | undefined): string {
  const copy: Project = { ...p, modified: '' };
  return hashText(
    JSON.stringify(copy, (k, v) => (k === 'key' && typeof v === 'string' ? (keyToSid(v) ? 'shared:' + keyToSid(v) : v) : v)),
  );
}

const fileNodes = (p: Project) => {
  const out: BinderNode[] = [];
  walk(p.root, n => void (n.file && out.push(n)));
  return out;
};

const sigOf = (e: { modified?: number; size?: number }) => `${e.modified ?? '?'}:${e.size ?? '?'}`;

async function readDoc(a: FolderAdapter, path: string): Promise<FileDoc | null> {
  try {
    const d = JSON.parse(dec.decode(await a.read(path))) as FileDoc;
    return d?.escritoire === 1 && d.project && Array.isArray(d.project.root) ? d : null;
  } catch {
    return null; // half-synced by the cloud service, or not ours: try again next time
  }
}

export async function syncLibrary(a: FolderAdapter, host: LibraryHost, state: LibraryState, onProgress?: (msg: string) => void): Promise<LibraryReport> {
  const r: LibraryReport = { wrote: [], took: [], merged: [], added: [], conflicts: [], deletedHere: [], movedAway: [], errors: [] };
  await host.flush();
  const keyToSid = (k: string) => Object.keys(state.files).find(s => state.files[s] === k);

  // What is in the folder.
  const remote = new Map<string, string>(); // id -> sig
  for (const e of await a.list(PROJECTS_DIR).catch(() => [])) {
    if (e.kind === 'file' && e.name.endsWith(EXT)) remote.set(e.name.slice(0, -EXT.length), sigOf(e));
  }
  if (!(await a.exists('README.txt').catch(() => true))) {
    await a
      .write(
        'README.txt',
        'Escritoire library folder.\n\nEach file in projects/ is one Escritoire project; PDFs are in pdfs/. Every copy of Escritoire that uses this folder keeps it up to date.\nDon’t edit these files by hand. Projects deleted in Escritoire are moved to removed/; to bring one back, move its file back into projects/.\n',
      )
      .catch(() => {});
  }

  const local = new Map(host.list().map(m => [m.id, m] as const));
  const ids = new Set([...local.keys(), ...remote.keys(), ...Object.keys(state.entries)]);
  let n = 0;

  const write = async (p: Project, prevRev?: string): Promise<Entry> => {
    const copy: Project = structuredClone(p);
    for (const node of fileNodes(copy)) {
      const f = node.file!;
      if (f.key.startsWith('shared:')) continue;
      let sid = keyToSid(f.key);
      if (!sid) {
        sid = uuid();
        state.files[sid] = f.key;
      }
      const path = `${PDFS_DIR}/${sid}.pdf`;
      if (!(await a.exists(path))) {
        const bytes = await host.fileBytes(f.key);
        if (bytes) await a.write(path, new Uint8Array(bytes));
      }
      node.file = { ...f, key: 'shared:' + sid };
    }
    let rev = uuid();
    if (rev === prevRev) rev = uuid();
    const doc: FileDoc = { escritoire: 1, kind: 'library-project', rev, written: new Date().toISOString(), writtenBy: host.device, project: copy };
    const path = `${PROJECTS_DIR}/${p.id}${EXT}`;
    await a.write(path, JSON.stringify(doc));
    const st = a.stat ? await a.stat(path) : null;
    return { sig: st ? sigOf(st) : '?', rev, mod: p.modified, hash: projectHash(p, keyToSid), docs: Object.fromEntries(baseOf(p)) };
  };

  const take = async (doc: FileDoc): Promise<Project> => {
    const p: Project = structuredClone(doc.project);
    for (const node of fileNodes(p)) {
      const f = node.file!;
      if (!f.key.startsWith('shared:')) continue;
      const sid = f.key.slice(7);
      let key = state.files[sid];
      if (!key || !(await host.fileBytes(key).catch(() => null))) {
        const path = `${PDFS_DIR}/${sid}.pdf`;
        if (await a.exists(path)) {
          key = await host.putFile(new Uint8Array(await a.read(path)), f.name);
          state.files[sid] = key;
        } else key = f.key; // not arrived yet; the reader says so
      }
      node.file = { ...f, key };
    }
    return p;
  };

  for (const id of ids) {
    if (++n % 25 === 0) onProgress?.(`Checking ${n} of ${ids.size} projects…`);
    const L = local.get(id);
    const rsig = remote.get(id);
    const S = state.entries[id];
    const path = `${PROJECTS_DIR}/${id}${EXT}`;
    try {
      // Did it change here since the last sync?
      let lp: Project | null = null;
      let localChanged = false;
      if (L) {
        if (!S || L.modified !== S.mod) {
          lp = await host.load(id);
          if (lp) {
            const h = projectHash(lp, keyToSid);
            localChanged = !S || h !== S.hash;
            if (S && !localChanged) S.mod = L.modified;
          }
        }
      }
      // Did it change in the folder?
      let doc: FileDoc | null = null;
      let remoteChanged = false;
      if (rsig !== undefined && (!S || rsig !== S.sig || rsig.startsWith('?'))) {
        doc = await readDoc(a, path);
        if (doc) {
          remoteChanged = !S || doc.rev !== S.rev;
          if (S && !remoteChanged) S.sig = rsig;
        }
      }

      // First sync with a project both sides already have and that is the same: just note it.
      if (!S && lp && doc && projectHash(lp, keyToSid) === projectHash(doc.project, k => (k.startsWith('shared:') ? k.slice(7) : undefined))) {
        state.entries[id] = { sig: rsig!, rev: doc.rev, mod: L!.modified, hash: projectHash(lp, keyToSid) };
        continue;
      }

      if (L && rsig === undefined) {
        if (S && !localChanged) {
          // Deleted in another version.
          if (await host.remove(id)) {
            delete state.entries[id];
            r.deletedHere.push(L.name);
            continue;
          }
        }
        lp ??= await host.load(id);
        if (lp) {
          state.entries[id] = await write(lp);
          r.wrote.push(lp.name);
        }
      } else if (!L && rsig !== undefined) {
        if (S && !remoteChanged) {
          // Deleted here: move the file aside, never delete it.
          const bytes = await a.read(path);
          await a.write(`${REMOVED_DIR}/${id}${EXT}`, bytes);
          await a.remove(path);
          delete state.entries[id];
          let nm = id;
          try {
            nm = (JSON.parse(dec.decode(bytes)) as FileDoc).project.name;
          } catch {
            /* keep the id */
          }
          r.movedAway.push(nm);
        } else {
          doc ??= await readDoc(a, path);
          if (!doc) continue;
          const p = await take(doc);
          await host.add(p);
          const m = host.list().find(x => x.id === id);
          state.entries[id] = { sig: rsig, rev: doc.rev, mod: m?.modified ?? p.modified, hash: projectHash(p, keyToSid), docs: Object.fromEntries(baseOf(p)) };
          r.added.push(p.name);
        }
      } else if (L && rsig !== undefined) {
        if (localChanged && remoteChanged && doc) {
          // Both changed: combine them document by document. A document changed on one side
          // only is taken from that side; one changed on both is kept here with the other
          // beside it. Nothing is lost, and there is still one project.
          const theirs = await take(doc);
          lp ??= await host.load(id);
          if (lp) {
            const m = mergeProjects(lp, theirs, new Map(Object.entries(S?.docs ?? {})), new Date(doc.written));
            if (m.changed) await host.update(m.project);
            const now = (await host.load(id)) ?? m.project;
            state.entries[id] = await write(now, doc.rev);
            (m.both.length ? r.conflicts : r.merged).push(L.name);
          }
        } else if (localChanged) {
          lp ??= await host.load(id);
          if (lp) {
            state.entries[id] = await write(lp, S?.rev);
            r.wrote.push(lp.name);
          }
        } else if (remoteChanged && doc) {
          const p = await take(doc);
          await host.update(p);
          const m = host.list().find(x => x.id === id);
          state.entries[id] = { sig: rsig, rev: doc.rev, mod: m?.modified ?? p.modified, hash: projectHash(p, keyToSid), docs: Object.fromEntries(baseOf(p)) };
          r.took.push(p.name);
        }
      } else if (S) {
        delete state.entries[id];
      }
    } catch (e) {
      r.errors.push(`${L?.name ?? id}: ${(e as Error).message ?? e}`);
    }
  }
  return r;
}

export function describe(r: LibraryReport): string {
  const parts: string[] = [];
  const list = (xs: string[]) => (xs.length <= 2 ? xs.map(x => `“${x}”`).join(' and ') : `${xs.length} projects`);
  if (r.took.length) parts.push(`brought in changes to ${list(r.took)}`);
  if (r.added.length) parts.push(`added ${list(r.added)}`);
  if (r.wrote.length) parts.push(`saved ${list(r.wrote)} to the folder`);
  if (r.merged.length) parts.push(`combined changes from two versions of ${list(r.merged)}`);
  if (r.conflicts.length) parts.push(`combined ${list(r.conflicts)}; documents changed in both are side by side (look for “from another device”)`);
  if (r.deletedHere.length) parts.push(`removed ${list(r.deletedHere)}, deleted in another version`);
  if (r.movedAway.length) parts.push(`moved ${list(r.movedAway)} to removed/ in the folder`);
  if (r.errors.length) parts.push(`${r.errors.length} could not be synced`);
  return parts.length ? parts.join('; ') : 'everything was already up to date';
}
