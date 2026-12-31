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
//   gone from the folder,
//     and in removed/      -> deleted elsewhere: delete here too, unless changed here since
//     and not in removed/  -> the folder is incomplete just now: leave it, and put it back later
//   deleted here           -> move the file to removed/, unless the folder's copy changed since
//   the folder or a file can't be read -> do nothing about it this time; never guess
// Nothing is ever lost: a delete is a move to removed/ (and the app keeps its own copy for a
// while), and a conflict keeps both.

import type { BinderNode, Project, ProjectMeta } from '../model/types';
import { uuid, walk } from '../model/util';
import { dec, type FolderAdapter } from './adapter';
import { hashText } from './frontmatter';
import { baseOf, sameContent, type Base, type Merged } from '../store/merge';

export const PROJECTS_DIR = 'projects';
export const PDFS_DIR = 'pdfs';
export const REMOVED_DIR = 'removed';
export const EXT = '.escritoire';

/** What the library sync needs from the app. */
export interface LibraryHost {
  list(): ProjectMeta[];
  load(id: string): Promise<Project | null>;
  /** Save the open project first so the sync sees the latest; throws if it can't. */
  flush(): Promise<void>;
  add(p: Project): Promise<void>;
  /** Bring the folder's copy together with the one here, given what they last shared; resolves once stored. */
  merge(p: Project, base: Base | undefined, when: Date): Promise<Merged>;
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
  base?: Base;
  /** When its file was first found missing (ms). */
  missing?: number;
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
  const copy: Project = { ...p, modified: '', rev: undefined };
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

const isId = (s: string) => /^[A-Za-z0-9_-]+$/.test(s);
/** How long a project's file may be missing before it is written again. */
const MISSING_MS = 10 * 60_000;

export async function syncLibrary(a: FolderAdapter, host: LibraryHost, state: LibraryState, onProgress?: (msg: string) => void, now = Date.now()): Promise<LibraryReport> {
  const r: LibraryReport = { wrote: [], took: [], merged: [], added: [], conflicts: [], deletedHere: [], movedAway: [], errors: [] };
  await host.flush();
  const keyToSid = (k: string) => Object.keys(state.files).find(s => state.files[s] === k);

  // What is in the folder. If it can't be listed, stop: an unreadable folder is not an empty one.
  let top: string[];
  try {
    top = (await a.list('')).map(e => e.name);
  } catch (e) {
    throw new Error('The library folder can’t be read just now (is it still there, and Google Drive signed in?). Nothing was changed. ' + ((e as Error).message ?? ''));
  }
  const known = Object.keys(state.entries).length;
  if (known && !top.includes(PROJECTS_DIR)) throw new Error('The library folder looks empty, though it had projects before. Nothing was changed. If it was moved, choose it again');
  const remote = new Map<string, string>(); // file name without extension -> sig
  if (top.includes(PROJECTS_DIR)) {
    for (const e of await a.list(PROJECTS_DIR)) if (e.kind === 'file' && e.name.endsWith(EXT)) remote.set(e.name.slice(0, -EXT.length), sigOf(e));
  }
  const removed = new Set<string>();
  if (top.includes(REMOVED_DIR)) for (const e of await a.list(REMOVED_DIR)) if (e.name.endsWith(EXT)) removed.add(e.name.slice(0, -EXT.length));
  if (!top.includes('README.txt')) {
    await a
      .write(
        'README.txt',
        'Escritoire library folder.\n\nEach file in projects/ is one Escritoire project; PDFs are in pdfs/. Every copy of Escritoire that uses this folder keeps it up to date.\nDon’t edit these files by hand. Projects deleted in Escritoire are moved to removed/; to bring one back, move its file back into projects/.\n',
      )
      .catch(() => {});
  }

  const pathOf = (id: string) => `${PROJECTS_DIR}/${id}${EXT}`;
  const metaNow = (id: string) => host.list().find(m => m.id === id);
  const entry = (sig: string, rev: string, p: Project): Entry => ({ sig, rev, mod: p.modified, hash: projectHash(p, keyToSid), base: baseOf(p) });
  const sigNow = async (path: string): Promise<string | undefined> => {
    if (a.stat) {
      const st = await a.stat(path);
      return st ? sigOf(st) : undefined;
    }
    const f = (await a.list(PROJECTS_DIR)).find(e => `${PROJECTS_DIR}/${e.name}` === path);
    return f ? sigOf(f) : undefined;
  };

  /** Write a project's file; `expect` is the file we last looked at (undefined = none). False if it changed meanwhile. */
  const write = async (live: Project, expect: string | undefined): Promise<Entry | null> => {
    // Everything recorded is about this snapshot, not about what is typed while it is written.
    const p: Project = structuredClone(live);
    const copy: Project = structuredClone(p);
    delete copy.rev;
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
    const path = pathOf(p.id);
    if ((await sigNow(path)) !== expect && !expect?.startsWith('?')) return null;
    const rev = uuid();
    const doc: FileDoc = { escritoire: 1, kind: 'library-project', rev, written: new Date().toISOString(), writtenBy: host.device, project: copy };
    const text = JSON.stringify(doc);
    await a.write(path, text);
    if (removed.has(p.id)) {
      await a.remove(`${REMOVED_DIR}/${p.id}${EXT}`).catch(() => {});
      removed.delete(p.id);
    }
    return entry((await sigNow(path)) ?? '?', rev, p);
  };

  const take = async (doc: FileDoc): Promise<Project> => {
    const p: Project = structuredClone(doc.project);
    delete p.rev;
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

  /** The folder's copy and ours, put together; the file is written only if we have more than it. */
  const combine = async (id: string, doc: FileDoc, sig: string, S: Entry | undefined): Promise<Merged> => {
    const theirs = await take(doc);
    const m = await host.merge(theirs, S?.base, new Date(doc.written));
    // What both now share is what the file says; write only if there is more here.
    state.entries[id] = { ...entry(sig, doc.rev, theirs), mod: '' };
    if (!sameContent(m.project, theirs)) {
      const e = await write(m.project, sig);
      if (e) state.entries[id] = e;
    } else state.entries[id].mod = metaNow(id)?.modified ?? '';
    return m;
  };

  // A cloud service that finds two versions of a file may keep the second as "name (1)". That is
  // another copy of a project we know, not a new project.
  for (const [name, sig] of [...remote]) {
    if (state.entries[name] || metaNow(name) || isId(name)) continue;
    remote.delete(name);
    try {
      const doc = await readDoc(a, pathOf(name));
      if (!doc) continue;
      const id = doc.project.id;
      if (metaNow(id)) {
        const m = await host.merge(await take(doc), state.entries[id]?.base, new Date(doc.written));
        (m.both.length ? r.conflicts : r.merged).push(m.project.name);
      } else if (remote.has(id)) continue; // the project itself comes first; this copy next time
      else {
        await host.add(await take(doc));
        r.added.push(doc.project.name);
      }
      await a.write(`${REMOVED_DIR}/${name}${EXT}`, await a.read(pathOf(name)));
      await a.remove(pathOf(name));
    } catch (e) {
      r.errors.push(`${name} (${sig}): ${(e as Error).message ?? e}`);
    }
  }

  const ids = new Set([...host.list().map(m => m.id), ...remote.keys(), ...Object.keys(state.entries)]);
  let n = 0;
  for (const id of ids) {
    if (++n % 25 === 0) onProgress?.(`Checking ${n} of ${ids.size} projects…`);
    const L = metaNow(id);
    const rsig = remote.get(id);
    const S = state.entries[id];
    const path = pathOf(id);
    try {
      // Did it change here since the last sync?
      let localChanged = false;
      if (L && (!S || L.modified !== S.mod)) {
        const lp = await host.load(id);
        if (!lp) throw new Error('it can’t be read here just now');
        localChanged = !S || projectHash(lp, keyToSid) !== S.hash;
        if (S && !localChanged) S.mod = L.modified;
      }
      // Did it change in the folder?
      let doc: FileDoc | null = null;
      let remoteChanged = false;
      if (rsig !== undefined && (!S || rsig !== S.sig || rsig.startsWith('?'))) {
        doc = await readDoc(a, path);
        if (!doc) continue; // still arriving, or damaged: leave it alone and look again next time
        if (doc.project.id !== id) throw new Error('its file holds another project');
        remoteChanged = !S || doc.rev !== S.rev;
        if (S && !remoteChanged) S.sig = rsig;
      }

      if (L && rsig === undefined) {
        if (S && removed.has(id) && !localChanged) {
          // Deleted in another version.
          if (await host.remove(id)) {
            delete state.entries[id];
            r.deletedHere.push(L.name);
          }
          continue;
        }
        if (S && !removed.has(id)) {
          // Not there, and not deleted either. The cloud service may be catching up; wait before writing it again.
          S.missing ??= now;
          if (now - S.missing < MISSING_MS) {
            r.errors.push(`${L.name}: its file is missing from the folder; it is safe here`);
            continue;
          }
        }
        const lp = await host.load(id);
        const e = lp && (await write(lp, undefined));
        if (e) {
          state.entries[id] = e;
          r.wrote.push(lp!.name);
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
          state.entries[id] = { ...entry(rsig, doc.rev, p), mod: metaNow(id)?.modified ?? p.modified };
          r.added.push(p.name);
        }
      } else if (L && rsig !== undefined) {
        if (S) delete S.missing;
        if (remoteChanged && doc) {
          const m = await combine(id, doc, rsig, S);
          if (m.both.length) r.conflicts.push(L.name);
          else if (localChanged && S && m.changed) r.merged.push(L.name);
          else if (m.changed) r.took.push(L.name);
          else if (m.ahead && S) r.wrote.push(L.name);
        } else if (localChanged) {
          const lp = await host.load(id);
          const e = lp && (await write(lp, rsig));
          if (e) {
            state.entries[id] = e;
            r.wrote.push(lp!.name);
          }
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
