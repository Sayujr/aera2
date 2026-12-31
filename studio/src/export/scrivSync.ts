// Compatibility with Scrivener's File > Sync > with External Folder.
//
// Pure functions only: the caller lists the external folder (paths + contents), passes the state
// saved from the previous run, and gets back the files to write, the updates to apply to our
// nodes, and the new state to save. Nothing here touches the disk. See docs/scrivener-format.md,
// "Sync with External Folder", for the folder format and for what is verified and what is not.
//
// What Scrivener writes (from user reports and third-party importers; to be verified on a Mac):
//   <folder>/Draft/001 Chapter One [12].rtf    documents in the Draft folder, flat (no sub-folders)
//   <folder>/Notes/002 Notes on Colombia [40].txt   other text documents (Research etc.)
// "001 " is an optional binder-order prefix ("Prefix file names with numbers"), which changes when
// the binder is reordered; "[12]" is Scrivener's sync number for the item, kept in the project's
// .scrivx as <ExternalSyncMap><SyncItem ID="UUID">12</SyncItem></ExternalSyncMap>. A file without
// a [number] is treated by Scrivener as new and imported on its next sync.
//
// Rules this module follows so as never to damage the shared folder:
//   - existing files are only ever rewritten in place under their exact name (never renamed,
//     never deleted), so Scrivener's [number] link survives;
//   - files we did not write and that have no [number] are left alone (Scrivener will import them);
//   - new files (no [number]) are only written when the caller opts in with createNew, because
//     Scrivener imports every such file as a NEW document;
//   - ghost text is never written.

import type { BinderNode, OutFile, Para } from '../model/types';
import { normalizeRuns, paraText } from '../model/util';
import { safeName } from '../sync/adapter';
import { fnv1a, hasText, isTrash, parasPlain, plainToParas, stripGhost, toUuid } from './common';
import { decodeRtfBytes, parasToRtf, rtfToParas } from './rtf';

export type SyncFolder = 'Draft' | 'Notes';
export type SyncTextFormat = 'rtf' | 'txt';

/** A file found in the external folder. `path` is relative to the folder chosen in Scrivener. */
export interface ExternalFile {
  path: string;
  data: string | Uint8Array;
  modified?: number;
}

/** What we remember about one synced document between runs. */
export interface SyncLink {
  nodeId: string;
  /** Scrivener's sync number, or null for a file we created that Scrivener has not numbered yet. */
  syncId: number | null;
  /** Path of the file, relative to the external folder. */
  path: string;
  /** Hash of the document's canonical content when both sides last agreed. */
  baseHash: string;
}

export interface SyncState {
  links: SyncLink[];
}

export interface SyncFormatOptions {
  /** Format chosen in Scrivener's sync dialog for Draft files (default 'rtf'). */
  draft?: SyncTextFormat;
  /** Format chosen for Notes files (default 'rtf'). */
  notes?: SyncTextFormat;
  /** Extension Scrivener uses for plain-text files (default 'txt'; some users choose 'md'). */
  plainExtension?: string;
  /** Mirrors Scrivener's "Prefix file names with numbers" option (default true). */
  prefixNumbers?: boolean;
}

export interface ScrivSyncInput {
  /** Our binder: the project's root nodes. Trash is never synced. */
  nodes: BinderNode[];
  /** Every file under the external folder (at least those under Draft/ and Notes/). */
  files: ExternalFile[];
  /** State returned by the previous run; { links: [] } the first time. */
  state: SyncState;
  format?: SyncFormatOptions;
  /**
   * Scrivener's sync number -> binder UUID, read from the project's .scrivx with
   * parseExternalSyncMap. Lets the first sync link files to our nodes exactly when the Scrivener
   * project was made from ours (same UUIDs). Without it, unlinked files are matched by title.
   */
  syncMap?: Map<number, string>;
  /** What to do when both sides changed: default 'report' (nothing is written or updated). */
  conflict?: 'report' | 'ours-wins' | 'theirs-wins';
  /** Write files for our documents that have no file yet (Scrivener imports them as new). Default false. */
  createNew?: boolean;
}

export interface SyncUpdate {
  nodeId: string;
  syncId: number | null;
  /** New text for the node, already parsed. Absent when only the title changed. */
  paras?: Para[];
  /** New title, when the file name says the binder title changed in Scrivener. */
  title?: string;
}

export interface SyncCreated {
  /** A document that exists in Scrivener but not in our binder. */
  syncId: number;
  folder: SyncFolder;
  title: string;
  /** Position given by the number prefix, when there is one. */
  order: number | null;
  path: string;
  paras: Para[];
}

export interface SyncConflict {
  nodeId: string;
  syncId: number | null;
  path: string;
  ours: Para[];
  theirs: Para[];
}

export interface ScrivSyncPlan {
  /** Files to write into the external folder (paths relative to it). */
  writes: OutFile[];
  /** Changes to apply to our nodes. */
  updates: SyncUpdate[];
  /** Documents new in Scrivener, for the caller to add to our binder (and then link via the next run). */
  created: SyncCreated[];
  /** Linked documents whose file disappeared (deleted, trashed or excluded in Scrivener). */
  missing: { nodeId: string; syncId: number | null; path: string }[];
  /** Our documents with no file in the folder (written only with createNew). */
  unlinked: string[];
  conflicts: SyncConflict[];
  /** Files left alone, with the reason. */
  ignored: { path: string; reason: string }[];
  warnings: string[];
  /** State to save for the next run. */
  state: SyncState;
}

// ---------------------------------------------------------------------------------------------
// File names
// ---------------------------------------------------------------------------------------------

export interface ParsedSyncName {
  order: number | null;
  title: string;
  syncId: number | null;
  ext: string;
}

/**
 * Parse a synced file name: "[NNN ][- ]Title[ [ID]].ext". Accepts the zero-padded form seen in
 * Scrivener 3 sync folders ("001 Title [12].rtf"), the older "23 - Title" form, names without a
 * prefix and names without an [ID] (new files).
 */
export function parseSyncFileName(name: string, prefixNumbers = true): ParsedSyncName | null {
  const re = prefixNumbers
    ? /^(?:(\d+)(?:\s+-\s+|\s+))?(.*?)(?:\s*\[(\d+)\])?\.([A-Za-z0-9]+)$/
    : /^()?(.*?)(?:\s*\[(\d+)\])?\.([A-Za-z0-9]+)$/;
  const m = name.match(re);
  if (!m) return null;
  const title = m[2].trim();
  return {
    order: m[1] ? parseInt(m[1], 10) : null,
    title,
    syncId: m[3] !== undefined ? parseInt(m[3], 10) : null,
    ext: m[4].toLowerCase(),
  };
}

/** Read Scrivener's sync numbers from a .scrivx: <SyncItem ID="UUID">12</SyncItem>. */
export function parseExternalSyncMap(scrivx: string): Map<number, string> {
  const map = new Map<number, string>();
  const block = scrivx.match(/<ExternalSyncMap>([\s\S]*?)<\/ExternalSyncMap>/);
  if (!block) return map;
  for (const m of block[1].matchAll(/<SyncItem\s+ID="([^"]+)"\s*>\s*(\d+)\s*<\/SyncItem>/g)) {
    map.set(parseInt(m[2], 10), m[1].toUpperCase());
  }
  return map;
}

// ---------------------------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------------------------

const utf8 = new TextDecoder('utf-8');

function fileText(data: string | Uint8Array, format: SyncTextFormat): string {
  if (typeof data === 'string') return data;
  return format === 'rtf' ? decodeRtfBytes(data) : utf8.decode(data).replace(/^﻿/, '');
}

/** Parse a synced file's contents. Plain text: one paragraph per line. */
export function parseSyncContent(data: string | Uint8Array, format: SyncTextFormat): Para[] {
  const text = fileText(data, format);
  if (format === 'rtf') return rtfToParas(text);
  const body = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  return body ? plainToParas(body) : [];
}

/** Render our paragraphs the way the synced file should hold them. */
export function renderSyncContent(paras: Para[], format: SyncTextFormat): string {
  const clean = stripGhost(paras);
  return format === 'rtf' ? parasToRtf(clean) : clean.length ? parasPlain(clean) + '\n' : '';
}

/**
 * Canonical form used to decide whether two versions say the same thing, so that Scrivener
 * re-saving a file in its own RTF dialect is not mistaken for an edit. RTF keeps paragraph text,
 * italics, bold and heading level; plain text keeps the text only. Trailing empty paragraphs and
 * trailing spaces are ignored.
 */
export function canonicalContent(paras: Para[], format: SyncTextFormat): string {
  const rows = stripGhost(paras).map(p =>
    format === 'rtf'
      ? JSON.stringify([p.level, normalizeRuns(p.runs.map(r => ({ text: r.text, ...(r.fn ? { fn: { id: '', t: r.fn.t } } : {}), ...(r.i ? { i: true } : {}), ...(r.b && p.level === 0 ? { b: true } : {}) }))), ...(p.kind && p.kind !== 'ref' ? [p.kind] : [])])
      : paraText(p).replace(/\s+$/, ''),
  );
  while (rows.length && (rows[rows.length - 1] === '' || rows[rows.length - 1] === '[0,[]]')) rows.pop();
  return rows.join('\n');
}

const hashOf = (paras: Para[], format: SyncTextFormat) => fnv1a(canonicalContent(paras, format));

// ---------------------------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------------------------

interface Candidate {
  node: BinderNode;
  folder: SyncFolder;
}

/** Our nodes that take part in the sync: text documents (and folders that have text), not Trash. */
function candidates(nodes: BinderNode[]): Candidate[] {
  const out: Candidate[] = [];
  const visit = (list: BinderNode[], folder: SyncFolder) => {
    for (const n of list) {
      if (isTrash(n)) continue;
      const f: SyncFolder = n.special === 'draft' ? 'Draft' : folder;
      if (!n.special && (n.kind === 'doc' || hasText(n.paras))) out.push({ node: n, folder: f });
      visit(n.children, f);
    }
  };
  // Top-level items outside the Draft folder sync to Notes. If there is no Draft folder at all,
  // the top-level items are treated as the Draft (as buildScriv does).
  const hasDraft = nodes.some(n => n.special === 'draft');
  visit(nodes, hasDraft ? 'Notes' : 'Draft');
  return out;
}

interface Found {
  file: ExternalFile;
  path: string;
  folder: SyncFolder;
  name: ParsedSyncName;
  format: SyncTextFormat;
}

export function scrivSyncPlan(input: ScrivSyncInput): ScrivSyncPlan {
  const fmt = {
    Draft: input.format?.draft ?? 'rtf',
    Notes: input.format?.notes ?? 'rtf',
  } as const satisfies Record<SyncFolder, SyncTextFormat>;
  const plainExt = (input.format?.plainExtension ?? 'txt').toLowerCase();
  const policy = input.conflict ?? 'report';
  const numbered = input.format?.prefixNumbers ?? true;

  const plan: ScrivSyncPlan = {
    writes: [], updates: [], created: [], missing: [], unlinked: [], conflicts: [], ignored: [], warnings: [],
    state: { links: [] },
  };

  // 1. Read the listing.
  const found: Found[] = [];
  for (const file of input.files) {
    const path = file.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = path.split('/');
    const base = parts[parts.length - 1];
    if (base.startsWith('.')) continue; // .DS_Store, editor temp files
    const top = parts[0].toLowerCase();
    const folder: SyncFolder | null = top === 'draft' ? 'Draft' : top === 'notes' ? 'Notes' : null;
    if (!folder || parts.length < 2) { plan.ignored.push({ path, reason: 'outside Draft/ and Notes/' }); continue; }
    if (parts.length > 2) { plan.ignored.push({ path, reason: 'in a sub-folder (Scrivener writes a flat list)' }); continue; }
    const name = parseSyncFileName(base, numbered);
    const format: SyncTextFormat | null = !name ? null : name.ext === 'rtf' ? 'rtf' : name.ext === plainExt || name.ext === 'txt' ? 'txt' : null;
    if (!name || !format) { plan.ignored.push({ path, reason: 'not a synced text file' }); continue; }
    if (format !== fmt[folder]) plan.warnings.push(`${path}: .${name.ext} file, but the ${folder} format is set to ${fmt[folder]}.`);
    found.push({ file, path, folder, name, format });
  }

  const byId = new Map<number, Found>();
  const byPath = new Map<string, Found>();
  for (const f of found) {
    byPath.set(f.path, f);
    if (f.name.syncId !== null) {
      if (byId.has(f.name.syncId)) plan.warnings.push(`Two files carry [${f.name.syncId}]: ${byId.get(f.name.syncId)!.path} and ${f.path}.`);
      else byId.set(f.name.syncId, f);
    }
  }

  const cands = candidates(input.nodes);
  const nodeById = new Map(cands.map(c => [c.node.id, c]));
  const nodeByUuid = new Map(cands.map(c => [toUuid(c.node.id), c]));
  const usedFiles = new Set<string>();
  const linkedNodes = new Set<string>();
  const pairs: { cand: Candidate; file: Found; link: SyncLink | null }[] = [];

  // 2. Re-attach the links we already have.
  for (const link of input.state.links) {
    const cand = nodeById.get(link.nodeId);
    let file: Found | undefined;
    if (link.syncId !== null) file = byId.get(link.syncId);
    else {
      file = byPath.get(link.path);
      if (!file) {
        // Our new file was numbered by Scrivener: it is now "NNN Title [ID].ext" with the same title.
        // Our file name had no prefix, so its whole stem is the title.
        const oldStem = (link.path.split('/').pop() ?? '').replace(/\.[A-Za-z0-9]+$/, '');
        const dir = link.path.split('/')[0];
        file = found.find(f =>
          !usedFiles.has(f.path) && f.name.syncId !== null && f.name.title === oldStem && f.path.split('/')[0] === dir &&
          !input.state.links.some(l => l.syncId === f.name.syncId));
      }
    }
    if (!cand) {
      if (file) plan.ignored.push({ path: file.path, reason: 'its document was deleted in Review Studio (file left in place)' });
      if (file) usedFiles.add(file.path);
      continue;
    }
    if (!file || usedFiles.has(file.path)) {
      plan.missing.push({ nodeId: link.nodeId, syncId: link.syncId, path: link.path });
      linkedNodes.add(cand.node.id);
      continue;
    }
    usedFiles.add(file.path);
    linkedNodes.add(cand.node.id);
    pairs.push({ cand, file, link });
  }

  // 3. Files Scrivener numbered that we have no link for.
  for (const f of found) {
    if (usedFiles.has(f.path)) continue;
    if (f.name.syncId === null) {
      plan.ignored.push({ path: f.path, reason: 'no [number] yet: Scrivener will import it as a new document on its next sync' });
      continue;
    }
    let cand: Candidate | undefined;
    const uuid = input.syncMap?.get(f.name.syncId);
    if (uuid) cand = nodeByUuid.get(uuid);
    else if (!input.syncMap) {
      const same = cands.filter(c => !linkedNodes.has(c.node.id) && c.folder === f.folder && safeName(c.node.title) === f.name.title);
      if (same.length === 1) cand = same[0];
    }
    if (cand && !linkedNodes.has(cand.node.id)) {
      usedFiles.add(f.path);
      linkedNodes.add(cand.node.id);
      pairs.push({ cand, file: f, link: null });
    } else {
      usedFiles.add(f.path);
      plan.created.push({
        syncId: f.name.syncId,
        folder: f.folder,
        title: f.name.title,
        order: f.name.order,
        path: f.path,
        paras: parseSyncContent(f.file.data, f.format),
      });
    }
  }

  // 4. Compare each linked pair.
  for (const { cand, file, link } of pairs) {
    const format = file.format;
    const theirs = parseSyncContent(file.file.data, format);
    const ours = stripGhost(cand.node.paras);
    const hTheirs = hashOf(theirs, format);
    const hOurs = hashOf(ours, format);
    const base = link?.baseHash ?? null;
    const syncId = file.name.syncId;
    let agreed = hOurs;
    const update: SyncUpdate = { nodeId: cand.node.id, syncId };
    if (file.name.syncId !== null && file.name.title && safeName(cand.node.title) !== file.name.title) update.title = file.name.title;

    const write = () => {
      plan.writes.push({ path: file.path, data: renderSyncContent(ours, format) });
      if (format === 'txt' && ours.some(p => p.level > 0 || p.runs.some(r => r.i || r.b))) {
        plan.warnings.push(`${file.path}: plain-text sync drops italics, bold and headings of "${cand.node.title}".`);
      }
    };
    if (hTheirs === hOurs) {
      // Same content on both sides: nothing to move.
    } else if (base !== null && hTheirs === base) {
      write(); // only we changed
    } else if (base !== null && hOurs === base) {
      update.paras = theirs; // only Scrivener changed
      agreed = hTheirs;
    } else {
      // Both changed, or first sight of this pair with different content.
      if (policy === 'ours-wins') write();
      else if (policy === 'theirs-wins') { update.paras = theirs; agreed = hTheirs; }
      else {
        plan.conflicts.push({ nodeId: cand.node.id, syncId, path: file.path, ours, theirs });
        agreed = base ?? '';
      }
    }
    if (update.paras || update.title) plan.updates.push(update);
    plan.state.links.push({ nodeId: cand.node.id, syncId, path: file.path, baseHash: agreed });
  }

  // 5. Our documents with no file.
  for (const c of cands) {
    if (linkedNodes.has(c.node.id)) continue;
    if (!input.createNew) { plan.unlinked.push(c.node.id); continue; }
    const format = fmt[c.folder];
    const ext = format === 'rtf' ? 'rtf' : plainExt;
    let path = `${c.folder}/${safeName(c.node.title)}.${ext}`;
    for (let k = 2; byPath.has(path) || plan.writes.some(w => w.path === path); k++) path = `${c.folder}/${safeName(c.node.title)} ${k}.${ext}`;
    plan.writes.push({ path, data: renderSyncContent(c.node.paras, format) });
    plan.state.links.push({ nodeId: c.node.id, syncId: null, path, baseHash: hashOf(c.node.paras, format) });
  }

  return plan;
}
