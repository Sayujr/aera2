// Two-way Markdown mirror: the binder as a tree of plain .md files that any editor can change.
//
// ON-DISK LAYOUT (paths relative to the chosen folder)
//
//   01 Draft/                       folder node        -> directory "NN Title/"
//     _folder.md                    its id/title/synopsis (+ any folder text) in front matter
//     01 Chapter One/               document WITH children ("stack") -> directory
//       00 Chapter One.md           the stack's own text (always prefix 00)
//       01 Opening.md               leaf document      -> "NN Title.md"
//       02 Opening.md               duplicate titles are fine: the prefix keeps names unique
//     02 García Márquez- “Cien”.md  / : ? etc. become "-" (front matter keeps the real title)
//   02 Research/
//     _folder.md
//   .review-studio/
//     sync-state.json               id -> path, hashes, mtime of the last sync
//     removed/2026-12-11/...        files of nodes deleted in the app (never hard-deleted)
//
// Every .md starts with YAML front matter: id, title, then synopsis and label when set
// (and `kind: folder` in _folder.md). Unknown keys (e.g. Obsidian tags) are preserved.
// The app's Trash is NOT mirrored: trashing or deleting a node in the app moves its file to
// .review-studio/removed/<date>/. Ghost text is never written to disk. Document notes are not
// mirrored. Names starting with "." and non-.md files are ignored and never touched, and so are
// directories that contain no .md file at any depth.

import type { BinderNode, Label, NodeKind, Para, Project } from '../model/types';
import { makeNode, nowIso, paraText, uuid, walk } from '../model/util';
import { markdownToParas, parasToMarkdown } from '../export/markdown';
import { dec, joinPath, safeName, type FolderAdapter } from './adapter';
import { formatFrontMatter, hashText, parseFrontMatter, type FrontMatter } from './frontmatter';
import { mergeGhosts } from './ghosts';

export const STATE_DIR = '.review-studio';
export const STATE_PATH = `${STATE_DIR}/sync-state.json`;
export const REMOVED_DIR = `${STATE_DIR}/removed`;
export const FOLDER_FILE = '_folder.md';

export interface SyncEntry {
  /** File holding the node's text, as last synced (for containers: the _folder.md / 00 file). */
  path: string;
  /** Parent node id, null at the top level. */
  parent: string | null;
  /** 1-based position among mirrored siblings (the file name prefix). */
  order: number;
  /** Title part of the file/folder name as written (after safeName). */
  name: string;
  kind: NodeKind;
  container: boolean;
  /** Hash of the file's full text as last synced. */
  hash: string;
  /** Hash of the file body normalized through markdownToParas -> parasToMarkdown. */
  fileBody: string;
  /** Hash of the node's Markdown body (parasToMarkdown, no ghosts) as last synced. */
  appBody: string;
  /** Hashes of title, synopsis and label name as last synced. */
  t: string;
  s: string;
  l: string;
  /** File modified time (ms) when known. */
  mtime?: number;
}

export interface SyncState {
  version: 1;
  projectId: string;
  syncedAt: string;
  entries: Record<string, SyncEntry>;
}

export interface SyncReport {
  /** Files written because the app changed (or a node was new in the app). */
  written: number;
  /** Nodes updated from a changed file. */
  imported: number;
  /** Both sides changed: app kept, file version added as a sibling node. */
  conflicts: number;
  /** New nodes created from new files/folders in the mirror. */
  new: number;
  /** Nodes moved to the app's Trash because their file was deleted. */
  trashed: number;
  /** Files moved to .review-studio/removed because their node was deleted/trashed in the app. */
  archived: number;
  /** Nodes moved/renamed in the app to follow the folder, plus files renamed/moved to follow the app. */
  moved: number;
  /** Nodes brought back from Trash because their file was edited after they were deleted. */
  restored: number;
  /** Human-readable lines for the UI. */
  lines: string[];
  /** Ids of nodes whose text/title/etc. was taken from the folder (incl. new and restored). */
  importedIds: string[];
  /** True if the returned project differs from the one passed in. */
  projectChanged: boolean;
}

export interface SyncResult {
  project: Project;
  state: SyncState;
  report: SyncReport;
}

export interface SyncOptions {
  /** Clock for dates in conflict titles, the removed/ folder and timestamps. */
  now?: Date;
}

export class MirrorError extends Error {
  code: 'other-project' | 'io';
  constructor(code: 'other-project' | 'io', message: string) {
    super(message);
    this.name = 'MirrorError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------------------------
// Layout and rendering (pure; also used by backup.ts)

const nfc = (s: string) => s.normalize('NFC');
const pad = (n: number, w: number) => String(n).padStart(w, '0');
export const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;

/** File/folder name for a title: safeName, no trailing dots/spaces (Windows), shorter when deep. */
export function mirrorName(title: string, max = 60): string {
  return safeName(title, max).replace(/[. ]+$/, '') || 'Untitled';
}

const isContainer = (n: BinderNode) => n.kind === 'folder' || n.children.length > 0;
const mirrored = (n: BinderNode) => n.special !== 'trash';

export interface Placed {
  node: BinderNode;
  parent: string | null;
  order: number;
  name: string;
  container: boolean;
  /** Directory of a container node. */
  dir?: string;
  /** The .md file holding the node's text. */
  path: string;
  depth: number;
}

/** Where every mirrored node lives on disk, in tree order. */
export function layoutProject(project: Project): Placed[] {
  const out: Placed[] = [];
  const visit = (nodes: BinderNode[], dir: string, parent: string | null, depth: number) => {
    const list = nodes.filter(mirrored);
    const w = Math.max(2, String(list.length).length);
    list.forEach((n, i) => {
      const order = i + 1;
      // keep very deep paths under macOS's 1024-byte limit (leaving room for the folder's own path)
      const name = mirrorName(n.title, dir.length > 500 ? 8 : dir.length > 250 ? 20 : 60);
      const seg = `${pad(order, w)} ${name}`;
      if (isContainer(n)) {
        const d = joinPath(dir, seg);
        const path = joinPath(d, n.kind === 'folder' ? FOLDER_FILE : `00 ${name}.md`);
        out.push({ node: n, parent, order, name, container: true, dir: d, path, depth });
        visit(n.children, d, n.id, depth + 1);
      } else {
        out.push({ node: n, parent, order, name, container: false, path: joinPath(dir, seg + '.md'), depth });
      }
    });
  };
  visit(project.root, '', null, 0);
  return out;
}

const labelName = (labels: Label[], id: number) => (id < 0 ? '' : labels.find(l => l.id === id)?.name ?? '');

/** Markdown body of a node: no ghosts, no empty paragraphs. */
export const bodyMarkdown = (paras: Para[]) => parasToMarkdown(paras.filter(p => paraText(p).trim() !== ''));
const normBody = (body: string) => bodyMarkdown(markdownToParas(body));

/** The full .md text for a node. `extra` = unmanaged front matter lines to keep. */
export function renderNode(n: BinderNode, labels: Label[], extra: string[] = []): string {
  const fm = formatFrontMatter(
    [
      ['id', n.id],
      ['title', n.title],
      ['kind', n.kind === 'folder' ? 'folder' : undefined],
      ['synopsis', n.synopsis || undefined],
      ['label', labelName(labels, n.labelId) || undefined],
    ],
    extra,
  );
  const body = bodyMarkdown(n.paras);
  return body.trim() ? `${fm}\n${body}` : fm;
}

/** The whole mirror as files (for backups and previews). */
export function renderMirrorFiles(project: Project): { path: string; data: string }[] {
  return layoutProject(project).map(p => ({ path: p.path, data: renderNode(p.node, project.labels) }));
}

// ---------------------------------------------------------------------------------------------
// Disk scan

interface FileRec {
  path: string; // actual path (for IO)
  pathN: string; // NFC (for comparisons)
  dirN: string;
  base: string; // file name without .md (NFC)
  text: string;
  hash: string;
  fm: FrontMatter;
  mtime?: number;
  isIndex: boolean;
}

interface DirRec {
  path: string;
  pathN: string;
  parentN: string;
  name: string; // NFC
  depth: number;
  files: FileRec[];
  index?: FileRec;
  indexKind?: NodeKind;
  id?: string;
}

async function scan(adapter: FolderAdapter) {
  const dirs: DirRec[] = [];
  const files: FileRec[] = [];
  const walkDir = async (dir: string, dirN: string, depth: number) => {
    const entries = await adapter.list(dir);
    const here: FileRec[] = [];
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const p = joinPath(dir, e.name), pN = joinPath(dirN, nfc(e.name));
      if (e.kind === 'dir') {
        dirs.push({ path: p, pathN: pN, parentN: dirN, name: nfc(e.name), depth: depth + 1, files: [] });
        await walkDir(p, pN, depth + 1);
      } else if (/\.md$/i.test(e.name)) {
        const text = dec.decode(await adapter.read(p));
        const rec: FileRec = {
          path: p, pathN: pN, dirN, base: nfc(e.name).replace(/\.md$/i, ''), text, hash: hashText(text),
          fm: parseFrontMatter(text), mtime: e.modified, isIndex: false,
        };
        here.push(rec);
        files.push(rec);
      }
    }
    if (dirN) dirs.find(d => d.pathN === dirN)!.files = here;
  };
  await walkDir('', '', 0);
  // Directories with no .md file anywhere inside are ignored (empty folders, attachment folders).
  const withMd = new Set<string>();
  for (const f of files) {
    const parts = f.dirN ? f.dirN.split('/') : [];
    for (let i = 1; i <= parts.length; i++) withMd.add(parts.slice(0, i).join('/'));
  }
  const kept = dirs.filter(d => withMd.has(d.pathN));
  dirs.length = 0;
  dirs.push(...kept);
  for (const d of dirs) {
    const folderFile = d.files.find(f => f.base.toLowerCase() === '_folder');
    const zero = d.files.filter(f => /^0+\s/.test(f.base) && f.fm.data.id).sort((a, b) => (a.pathN < b.pathN ? -1 : 1))[0];
    const idx = folderFile ?? zero;
    if (idx) {
      idx.isIndex = true;
      d.index = idx;
      d.indexKind = idx === folderFile ? 'folder' : 'doc';
    }
  }
  return { dirs, files };
}

function splitName(base: string): { order?: number; title: string } {
  const m = base.match(/^(\d{1,3})\s+(.*)$/);
  return m ? { order: parseInt(m[1], 10), title: m[2].trim() } : { title: base.trim() };
}

// ---------------------------------------------------------------------------------------------
// Tree helpers (operate on the working clone)

function locate(roots: BinderNode[], id: string): { node: BinderNode; list: BinderNode[]; parent: BinderNode | null; inTrash: boolean } | null {
  const rec = (list: BinderNode[], parent: BinderNode | null, inTrash: boolean): ReturnType<typeof locate> => {
    for (const n of list) {
      if (n.id === id) return { node: n, list, parent, inTrash };
      const hit = rec(n.children, n, inTrash || n.special === 'trash');
      if (hit) return hit;
    }
    return null;
  };
  return rec(roots, null, false);
}

function containsId(n: BinderNode, id: string): boolean {
  return n.id === id || n.children.some(c => containsId(c, id));
}

/** Insert into list at a position counted among mirrored (non-Trash) siblings. */
function insertVisible(list: BinderNode[], node: BinderNode, index: number) {
  const vis = list.filter(mirrored);
  if (index < vis.length) list.splice(list.indexOf(vis[Math.max(0, index)]), 0, node);
  else if (vis.length) list.splice(list.indexOf(vis[vis.length - 1]) + 1, 0, node);
  else list.unshift(node);
}

const q = (t: string) => `“${t}”`;

// ---------------------------------------------------------------------------------------------
// The sync

export async function readSyncState(adapter: FolderAdapter): Promise<SyncState | null> {
  try {
    if (!(await adapter.exists(STATE_PATH))) return null;
    const s = JSON.parse(dec.decode(await adapter.read(STATE_PATH)));
    return s && s.version === 1 && s.entries ? (s as SyncState) : null;
  } catch {
    return null;
  }
}

interface DiskNode {
  id: string;
  isNew: boolean; // not identified by an id we keep
  kind: NodeKind;
  container: boolean;
  parentN: string; // disk dir it sits in ('' = top)
  order?: number;
  nameTitle: string;
  fm: FrontMatter | null;
  rec?: FileRec; // the .md holding its text (missing for a folder without _folder.md)
  dir?: DirRec;
  depth: number;
  needsId: boolean; // file lacks our id in front matter -> rewrite
}

export async function syncMirror(
  project: Project,
  adapter: FolderAdapter,
  prevState: SyncState | null,
  opts: SyncOptions = {},
): Promise<SyncResult> {
  const now = opts.now ?? new Date();
  const today = localDate(now);
  const stamp = nowIso();

  // ---- baseline state: the newer of the caller's and the folder's (folder's must exist)
  const folderState = await readSyncState(adapter);
  if (folderState && folderState.projectId !== project.id) {
    throw new MirrorError('other-project', `“${adapter.label}” is already the sync folder of another project. Choose an empty folder or this project's own folder.`);
  }
  // The folder's own state file is required to trust a baseline: without it (folder wiped, a
  // different folder, a cloud drive not mounted yet) missing files must not send nodes to the Trash,
  // so the sync runs as a first sync (equal files adopted, differing ones kept as conflict copies).
  let state: SyncState | null = null;
  if (folderState) {
    state = prevState && prevState.projectId === project.id && prevState.syncedAt > folderState.syncedAt ? prevState : folderState;
  }
  const entries = state?.entries ?? {};

  // ---- working copy of the project
  const proj: Project = structuredClone(project);
  let changed = false;
  const touch = (n: BinderNode) => {
    n.modified = stamp;
    changed = true;
  };

  const live = new Map<string, { node: BinderNode; parent: string | null; order: number }>();
  for (const p of layoutProject(proj)) live.set(p.node.id, { node: p.node, parent: p.parent, order: p.order });
  const trashIds = new Set<string>();
  for (const r of proj.root) if (r.special === 'trash') walk(r.children, n => void trashIds.add(n.id));

  const report: SyncReport = {
    written: 0, imported: 0, conflicts: 0, new: 0, trashed: 0, archived: 0, moved: 0, restored: 0,
    lines: [], importedIds: [], projectChanged: false,
  };
  const line = (s: string) => report.lines.push(s);

  // ---- scan the folder and identify nodes
  const { dirs, files } = await scan(adapter);
  const dirByN = new Map(dirs.map(d => [d.pathN, d]));

  // claims: id -> candidate files (index files claim for their directory)
  const claims = new Map<string, FileRec[]>();
  for (const f of files) {
    const id = f.fm.data.id?.trim();
    if (id) claims.set(id, [...(claims.get(id) ?? []), f]);
  }
  const owner = new Map<string, FileRec>(); // id -> the one file that keeps it
  for (const [id, recs] of claims) {
    const prevPath = entries[id] ? nfc(entries[id].path) : null;
    const keep = recs.find(r => r.pathN === prevPath) ?? [...recs].sort((a, b) => (a.pathN < b.pathN ? -1 : 1))[0];
    owner.set(id, keep);
  }
  const keptId = (f: FileRec): string | undefined => {
    const id = f.fm.data.id?.trim();
    return id && owner.get(id) === f ? id : undefined;
  };
  // A node whose file lost its front matter (or a folder whose _folder.md was deleted) keeps its id
  // when something still sits at its last-synced path.
  const recoverable = new Map<string, string>(); // NFC path (dir for containers) -> id
  for (const [id, e] of Object.entries(entries)) {
    if (owner.has(id)) continue;
    recoverable.set(e.container ? nfc(e.path).split('/').slice(0, -1).join('/') : nfc(e.path), id);
  }

  const disk = new Map<string, DiskNode>();
  const newDisk: DiskNode[] = [];
  const addDisk = (dn: DiskNode) => (dn.isNew ? newDisk.push(dn) : disk.set(dn.id, dn));
  for (const d of dirs) {
    const sn = splitName(d.name);
    let id = d.index ? keptId(d.index) : undefined;
    let isNew = false;
    if (!id && !d.index?.fm.data.id && recoverable.has(d.pathN)) id = recoverable.get(d.pathN);
    if (!id) {
      id = uuid();
      isNew = true;
    }
    recoverable.delete(d.pathN);
    d.id = id;
    addDisk({
      id, isNew, kind: d.indexKind ?? (entries[id]?.kind ?? 'folder'), container: true, parentN: d.parentN,
      order: sn.order, nameTitle: sn.title, fm: d.index?.fm ?? null, rec: d.index, dir: d, depth: d.depth,
      needsId: !d.index || d.index.fm.data.id?.trim() !== id,
    });
  }
  for (const f of files) {
    if (f.isIndex) continue;
    const sn = splitName(f.base);
    let id = keptId(f) ?? (!f.fm.data.id ? recoverable.get(f.pathN) : undefined);
    const isNew = !id;
    if (!id) id = uuid();
    recoverable.delete(f.pathN);
    addDisk({
      id, isNew, kind: 'doc', container: false, parentN: f.dirN, order: sn.order, nameTitle: sn.title,
      fm: f.fm, rec: f, depth: f.pathN.split('/').length, needsId: f.fm.data.id?.trim() !== id,
    });
  }
  const dirId = (dirN: string): string | null => (dirN ? dirByN.get(dirN)?.id ?? null : null);

  // ---- per-node helpers
  const labelIdFor = (name: string, current: number): number => {
    if (!name || /^none$/i.test(name)) return -1;
    const l = proj.labels.find(x => x.name.toLowerCase() === name.toLowerCase());
    return l ? l.id : current;
  };
  /**
   * Title a file means: its file/folder name if the user renamed it, else the front matter title.
   * With a baseline and no information (name unchanged, no front matter title) returns `fallback`.
   */
  const fileTitle = (d: DiskNode, e?: SyncEntry, fallback?: string): string => {
    const fmTitle = d.fm?.data.title?.trim();
    if (e) return d.nameTitle !== nfc(e.name) ? d.nameTitle : fmTitle || fallback || d.nameTitle;
    return fmTitle && nfc(mirrorName(fmTitle)) === d.nameTitle ? fmTitle : d.nameTitle;
  };
  const fileBodyOf = (d: DiskNode) => d.fm?.body ?? '';
  const dirty = new Set<string>();
  const imported = new Set<string>();
  const archive: FileRec[] = [];
  const toTrash: string[] = [];
  interface Placement { id: string; parentId: string | null; parentN: string; order?: number; depth: number; node?: BinderNode }
  const placements: Placement[] = [];
  const conflictCopies: { afterId: string; node: BinderNode }[] = [];

  const conflictCopy = (a: BinderNode, d: DiskNode, title: string) => {
    const copy = makeNode(`${title} (changed in folder ${today})`, 'doc', markdownToParas(fileBodyOf(d)), {
      synopsis: d.fm?.data.synopsis ?? '',
      labelId: labelIdFor(d.fm?.data.label ?? '', a.labelId),
      created: stamp,
      modified: stamp,
    });
    conflictCopies.push({ afterId: a.id, node: copy });
    report.conflicts++;
    line(`Conflict: ${q(a.title)} changed in the app and in the folder. Kept the app version and added the folder version as ${q(copy.title)}.`);
  };

  const importInto = (a: BinderNode, d: DiskNode, e: SyncEntry | undefined, mergeGhost = true) => {
    a.title = fileTitle(d, e);
    a.synopsis = d.fm?.data.synopsis ?? '';
    a.labelId = labelIdFor(d.fm?.data.label ?? '', a.labelId);
    const incoming = markdownToParas(fileBodyOf(d));
    a.paras = mergeGhost ? mergeGhosts(a.paras, incoming) : incoming;
    touch(a);
    imported.add(a.id);
  };

  const ids = new Set<string>([...Object.keys(entries), ...disk.keys()]);
  for (const id of ids) {
    const e = entries[id];
    const d = disk.get(id);
    const a = live.get(id);

    if (a && d && e) {
      const n = a.node;
      const appBody = bodyMarkdown(n.paras);
      const appBodyChanged = hashText(appBody) !== e.appBody;
      const fileChanged = !d.rec || d.rec.hash !== e.hash;
      const fBody = normBody(fileBodyOf(d));
      const fileBodyChanged = !!d.rec && fileChanged && hashText(fBody) !== e.fileBody;
      const fTitle = fileTitle(d, e, n.title);
      const fSyn = d.rec ? d.fm?.data.synopsis ?? '' : n.synopsis;
      const fLabel = d.rec ? d.fm?.data.label ?? '' : labelName(proj.labels, n.labelId);
      const aLabel = labelName(proj.labels, n.labelId);
      const appT = hashText(n.title) !== e.t, fileT = hashText(fTitle) !== e.t;
      const appS = hashText(n.synopsis) !== e.s, fileS = hashText(fSyn) !== e.s;
      const appL = hashText(aLabel) !== e.l, fileL = hashText(fLabel) !== e.l;

      const bodyConflict = appBodyChanged && fileBodyChanged && fBody !== appBody;
      const synConflict = appS && fileS && fSyn !== n.synopsis;
      let took = false;
      if (bodyConflict || synConflict) {
        conflictCopy(n, d, fTitle);
        dirty.add(id);
      } else {
        if (fileBodyChanged && !appBodyChanged) {
          n.paras = mergeGhosts(n.paras, markdownToParas(fileBodyOf(d)));
          took = true;
        } else if (appBodyChanged) dirty.add(id);
        if (fileS && !appS) {
          n.synopsis = fSyn;
          took = true;
        } else if (appS) dirty.add(id);
      }
      if (fileT && !appT) {
        n.title = fTitle;
        // front matter title is stale when the user renamed the file
        if (d.fm?.data.title?.trim() !== fTitle) dirty.add(id);
        took = true;
      } else if (appT) dirty.add(id);
      if (fileL && !appL) {
        n.labelId = labelIdFor(fLabel, n.labelId);
        took = true;
      } else if (appL) dirty.add(id);
      if (took) {
        touch(n);
        imported.add(id);
        report.imported++;
        line(`Updated ${q(n.title)} from the folder.`);
      }
      if (!d.rec || d.needsId) dirty.add(id);

      // placement: follow the folder only when the app did not move it too
      const dParent = dirId(d.parentN);
      const appMoved = a.parent !== e.parent || a.order !== e.order;
      const diskMoved = dParent !== e.parent || (d.order !== undefined && d.order !== e.order);
      if (diskMoved && !appMoved) placements.push({ id, parentId: dParent, parentN: d.parentN, order: d.order, depth: d.depth });
      continue;
    }

    if (a && e && !d) {
      // file deleted from the folder; decided after placements (see below)
      toTrash.push(id);
      continue;
    }

    if (!a && d && e) {
      // deleted (or trashed) in the app
      if (d.rec && d.rec.hash !== e.hash) restoreFromDisk(id, d, e);
      else if (d.rec) archive.push(d.rec);
      continue;
    }

    if (!a && d && !e) {
      if (trashIds.has(id)) {
        if (d.rec) archive.push(d.rec);
      } else newFromDisk(d);
      continue;
    }

    if (a && d && !e) {
      // no baseline (first sync, or state lost): adopt when equal, else keep both
      const n = a.node;
      const appBody = bodyMarkdown(n.paras);
      const fBody = normBody(fileBodyOf(d));
      if (d.rec && fBody !== appBody) {
        if (!appBody.trim()) {
          importInto(n, d, undefined);
          report.imported++;
          line(`Updated ${q(n.title)} from the folder.`);
        } else if (fBody.trim()) conflictCopy(n, d, fileTitle(d));
      }
      dirty.add(id);
      continue;
    }
    // neither side has it any more: drop
  }

  function newFromDisk(d: DiskNode) {
    const title = fileTitle(d);
    const node = makeNode(title, d.kind, markdownToParas(fileBodyOf(d)), {
      synopsis: d.fm?.data.synopsis ?? '',
      created: stamp,
      modified: stamp,
    });
    node.labelId = labelIdFor(d.fm?.data.label ?? '', -1);
    node.id = d.id;
    placements.push({ id: node.id, parentId: dirId(d.parentN), parentN: d.parentN, order: d.order, depth: d.depth, node });
    imported.add(node.id);
    if (d.needsId || !d.rec) dirty.add(node.id);
    report.new++;
    changed = true;
    line(`Added ${q(title)} from the folder${d.container ? ' (folder)' : ''}.`);
  }

  function restoreFromDisk(id: string, d: DiskNode, e: SyncEntry) {
    const hit = locate(proj.root, id);
    const node = hit ? hit.node : makeNode('', d.kind, [], { created: stamp });
    node.id = id;
    importInto(node, d, e, !!hit);
    if (hit) hit.list.splice(hit.list.indexOf(node), 1);
    placements.push({ id, parentId: dirId(d.parentN), parentN: d.parentN, order: d.order, depth: d.depth, node });
    if (d.needsId) dirty.add(id);
    report.restored++;
    line(`Restored ${q(node.title)}: it was deleted in the app but edited in the folder afterwards.`);
  }

  for (const d of newDisk) newFromDisk(d);

  // ---- placements: new nodes and moves made in the folder, parents first
  const origin = new Map<string, { list: BinderNode[]; index: number }>();
  for (const p of placements) {
    if (p.node) continue;
    const hit = locate(proj.root, p.id);
    if (!hit) continue;
    origin.set(p.id, { list: hit.list, index: hit.list.indexOf(hit.node) });
  }
  for (const p of placements) {
    if (p.node) continue;
    const hit = locate(proj.root, p.id);
    if (hit) {
      hit.list.splice(hit.list.indexOf(hit.node), 1);
      p.node = hit.node;
    }
  }
  placements.sort((a, b) => a.depth - b.depth || (a.order ?? 1e9) - (b.order ?? 1e9));
  for (const p of placements) {
    const node = p.node;
    if (!node) continue;
    let parentId = p.parentId;
    let target: BinderNode[] | null = null;
    // walk up the folder's directories until we find a live parent
    let dirN = p.parentN;
    for (;;) {
      if (parentId === null) {
        target = proj.root;
        break;
      }
      const hit = locate(proj.root, parentId);
      if (hit && !hit.inTrash && hit.node.special !== 'trash' && !containsId(node, parentId)) {
        target = hit.node.children;
        break;
      }
      if (origin.has(p.id)) break; // existing node: fall back to where it was
      dirN = dirByN.get(dirN)?.parentN ?? '';
      parentId = dirId(dirN);
    }
    if (!target) {
      const o = origin.get(p.id)!;
      o.list.splice(Math.min(o.index, o.list.length), 0, node);
      continue;
    }
    insertVisible(target, node, p.order !== undefined ? p.order - 1 : Infinity);
    if (origin.has(p.id)) {
      report.moved++;
      touch(node);
      line(`Moved ${q(node.title)} to follow the folder.`);
    }
    changed = true;
  }

  // ---- files deleted from the folder -> Trash (only if nothing in that subtree changed in the app)
  const unchangedInApp = (n: BinderNode): boolean => {
    const e = entries[n.id];
    if (!e || disk.has(n.id)) return false;
    if (hashText(bodyMarkdown(n.paras)) !== e.appBody || hashText(n.title) !== e.t || hashText(n.synopsis) !== e.s) return false;
    return n.children.filter(mirrored).every(unchangedInApp);
  };
  const trashSet = new Set(toTrash);
  for (const id of toTrash) {
    const hit = locate(proj.root, id);
    if (!hit || hit.inTrash) continue;
    // skip if an ancestor is also being trashed (it carries this node along)
    let anc = false;
    walk(proj.root, n => {
      if (n.id !== id && trashSet.has(n.id) && containsId(n, id)) anc = true;
    });
    if (anc) continue;
    if (!unchangedInApp(hit.node)) {
      dirty.add(id);
      walk(hit.node.children, c => void dirty.add(c.id));
      line(`Recreated the file for ${q(hit.node.title)}: it was deleted from the folder but changed in the app.`);
      continue;
    }
    let trash = proj.root.find(r => r.special === 'trash');
    if (!trash) {
      trash = makeNode('Trash', 'folder', [], { special: 'trash' });
      proj.root.push(trash);
    }
    hit.list.splice(hit.list.indexOf(hit.node), 1);
    trash.children.push(hit.node);
    touch(hit.node);
    report.trashed++;
    let inner = 0;
    walk(hit.node.children, () => void inner++);
    line(`Moved ${q(hit.node.title)}${inner ? ` and ${inner} item${inner > 1 ? 's' : ''} inside` : ''} to the Trash: deleted from the folder.`);
  }

  // ---- conflict copies sit right after the app version
  for (const c of conflictCopies) {
    const hit = locate(proj.root, c.afterId);
    if (hit) hit.list.splice(hit.list.indexOf(hit.node) + 1, 0, c.node);
    else proj.root.unshift(c.node);
    imported.add(c.node.id);
    changed = true;
  }

  // ---- write the folder
  const placed = layoutProject(proj);
  const desiredN = new Set(placed.map(p => nfc(p.path)));
  const desiredDirs = new Set<string>();
  for (const p of placed) {
    const parts = nfc(p.path).split('/');
    for (let i = 1; i < parts.length; i++) desiredDirs.add(parts.slice(0, i).join('/'));
  }
  const preserved = new Set<string>(); // scanned files whose content now lives elsewhere (or is archived)
  const stillSame = async (rec: FileRec) => {
    if (!adapter.stat || rec.mtime === undefined) return true;
    const s = await adapter.stat(rec.path);
    return !!s && s.modified === rec.mtime;
  };

  // archive first, so nothing is overwritten before it is saved
  for (const rec of archive) {
    let target = joinPath(REMOVED_DIR, today, rec.path);
    for (let k = 2; await adapter.exists(target); k++) target = joinPath(REMOVED_DIR, today, rec.path.replace(/(\.md)?$/i, ` (${k})$1`));
    await adapter.write(target, rec.text);
    preserved.add(rec.pathN);
    report.archived++;
    line(`Moved the file ${rec.path} to ${REMOVED_DIR}/${today}: deleted in the app.`);
  }

  const finalText = new Map<string, string>();
  const finalMtime = new Map<string, number | undefined>();
  const skipped = new Set<string>();
  const byId = new Map<string, DiskNode>();
  for (const d of [...disk.values(), ...newDisk]) byId.set(d.id, d);
  for (const p of placed) {
    const id = p.node.id;
    const d = byId.get(id);
    const rec = d?.rec;
    const pN = nfc(p.path);
    const render = dirty.has(id) || !rec;
    if (rec && !render && rec.pathN === pN) {
      finalText.set(id, rec.text);
      finalMtime.set(id, rec.mtime);
      continue;
    }
    const text = render ? renderNode(p.node, proj.labels, rec?.fm.extra ?? []) : rec!.text;
    if (rec && rec.pathN === pN && rec.text === text) {
      finalText.set(id, text);
      finalMtime.set(id, rec.mtime);
      continue;
    }
    if (rec && rec.pathN === pN && !(await stillSame(rec))) {
      skipped.add(id);
      line(`Skipped ${p.path}: it changed while syncing. It will be synced next time.`);
      continue;
    }
    await adapter.write(p.path, text);
    if (rec) preserved.add(rec.pathN);
    finalText.set(id, text);
    finalMtime.set(id, adapter.stat ? (await adapter.stat(p.path))?.modified : undefined);
    const moved = rec && rec.pathN !== pN;
    if (render && !imported.has(id)) {
      report.written++;
      line(`Saved ${q(p.node.title)} to ${p.path}.`);
    } else if (moved) {
      report.moved++;
      line(`Renamed ${rec!.path} to ${p.path}.`);
    }
  }

  // remove old copies of files that moved, and archived originals
  for (const rec of files) {
    if (!preserved.has(rec.pathN) || desiredN.has(rec.pathN)) continue;
    if (!(await stillSame(rec))) {
      line(`Left ${rec.path} in place: it changed while syncing.`);
      continue;
    }
    await adapter.remove(rec.path);
  }
  // remove directories we emptied (never ones holding other files)
  for (const d of [...dirs].sort((a, b) => b.depth - a.depth)) {
    if (desiredDirs.has(d.pathN)) continue;
    const left = await adapter.list(d.path).catch(() => null);
    if (left === null) continue;
    if (left.every(x => x.name === '.DS_Store' || x.name === 'Thumbs.db')) await adapter.remove(d.path);
    else if (left.some(x => !x.name.startsWith('.'))) line(`Left the folder ${d.path}: it contains other files.`);
  }

  // ---- new state
  const nextEntries: Record<string, SyncEntry> = {};
  for (const p of placed) {
    const id = p.node.id;
    if (skipped.has(id)) {
      if (entries[id]) nextEntries[id] = entries[id];
      continue;
    }
    const text = finalText.get(id)!;
    const n = p.node;
    nextEntries[id] = {
      path: p.path,
      parent: p.parent,
      order: p.order,
      name: p.name,
      kind: n.kind,
      container: p.container,
      hash: hashText(text),
      fileBody: hashText(normBody(parseFrontMatter(text).body)),
      appBody: hashText(bodyMarkdown(n.paras)),
      t: hashText(n.title),
      s: hashText(n.synopsis),
      l: hashText(labelName(proj.labels, n.labelId)),
      ...(finalMtime.get(id) !== undefined ? { mtime: finalMtime.get(id) } : {}),
    };
  }
  const strip = (es: Record<string, SyncEntry>) =>
    JSON.stringify(Object.keys(es).sort().map(k => {
      const { mtime: _m, ...rest } = es[k];
      return [k, rest];
    }));
  let nextState: SyncState;
  const nextKey = strip(nextEntries);
  if (folderState && strip(folderState.entries) === nextKey) {
    // nothing changed: no write, and hand back the caller's own object when it matches
    nextState = prevState && prevState.projectId === project.id && strip(prevState.entries) === nextKey ? prevState : folderState;
  } else {
    const sorted: Record<string, SyncEntry> = {};
    for (const k of Object.keys(nextEntries).sort()) sorted[k] = nextEntries[k];
    nextState = { version: 1, projectId: project.id, syncedAt: now.toISOString(), entries: sorted };
    await adapter.write(STATE_PATH, JSON.stringify(nextState, null, 1) + '\n');
  }

  if (changed) proj.modified = stamp;
  report.importedIds = [...imported];
  report.projectChanged = changed;
  return { project: changed ? proj : project, state: nextState, report };
}

/** One-line summary of a report for a status bar. */
export function summarizeReport(r: SyncReport): string {
  const parts: string[] = [];
  if (r.written) parts.push(`${r.written} saved`);
  if (r.imported) parts.push(`${r.imported} updated from folder`);
  if (r.new) parts.push(`${r.new} new`);
  if (r.moved) parts.push(`${r.moved} moved`);
  if (r.trashed) parts.push(`${r.trashed} to Trash`);
  if (r.archived) parts.push(`${r.archived} removed`);
  if (r.restored) parts.push(`${r.restored} restored`);
  if (r.conflicts) parts.push(`${r.conflicts} conflict${r.conflicts > 1 ? 's' : ''}`);
  return parts.length ? parts.join(', ') : 'Up to date';
}
