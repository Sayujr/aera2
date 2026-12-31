// Turns a selection + mode into a flat, ordered list of folders and files to create, relative
// to the export folder. The Drive route (send.ts) and the Drive-for-desktop route
// (desktopFolder.ts) both execute the same plan, so the two produce the same layout.
//
// Ghost text is removed here, before any exporter sees the nodes, and Trash is skipped.

import type { BinderNode, Para, Project } from '../model/types';
import { walk } from '../model/util';
import { safeName } from '../sync/adapter';
import { notesOf } from '../export/common';
import { parasToMarkdown } from '../export/markdown';
import { parasToHtml, compileHtml } from '../export/html';
import { buildDocx } from '../export/docx';
import { buildScriv } from '../export/scriv';
import { zipFiles } from '../export/zip';
import { GOOGLE_DOC_MIME } from './api';
import { DriveError } from './errors';

export type SendMode =
  | { kind: 'docs' }
  | { kind: 'compiled'; title?: string }
  /** `single: true` (md/docx only) merges the selection into one file instead of one file per document. */
  | { kind: 'files'; format: 'md' | 'docx' | 'scriv'; single?: boolean };

export type SendTarget = 'drive' | 'desktop';

export interface PlannedFolder {
  kind: 'folder';
  /** Folder path segments relative to the export folder; the last one is this folder. */
  dir: string[];
}
export interface PlannedFile {
  kind: 'file';
  /** Folder path segments relative to the export folder. */
  dir: string[];
  name: string;
  mimeType: string;
  convertTo?: string;
  build: () => Promise<string | Uint8Array>;
}
export type PlannedItem = PlannedFolder | PlannedFile;

export interface Plan {
  /** e.g. "yesteryear — 2026-12-11 14:30" (not yet safeName'd for disk). */
  exportName: string;
  items: PlannedItem[];
}

export interface PlanOptions {
  now?: Date;
  /** Prefix names with 01, 02… so Drive's alphabetical listing keeps binder order. Default false. */
  numbered?: boolean;
}

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const noGhost = (paras: Para[]): Para[] => paras.map(p => ({ runs: p.runs.map(r => ({ ...r })), level: p.level, ...(p.kind ? { kind: p.kind } : {}), ghost: '' }));

/** Deep copy with every ghost removed and Trash children dropped. */
export function stripNode(n: BinderNode): BinderNode {
  return { ...n, paras: noGhost(n.paras), children: n.children.filter(c => c.special !== 'trash').map(stripNode) };
}

export function stripProject(p: Project): Project {
  return { ...p, root: p.root.map(stripNode) };
}

/**
 * The selected nodes in binder order, ghost-free. Nodes in (or being) the Trash are dropped,
 * and a node is dropped when one of its ancestors is also selected (it is already included).
 */
export function resolveSelection(project: Project, nodeIds: string[]): BinderNode[] {
  const want = new Set(nodeIds);
  const out: BinderNode[] = [];
  const visit = (nodes: BinderNode[], inTrash: boolean) => {
    for (const n of nodes) {
      const trash = inTrash || n.special === 'trash';
      if (trash) continue;
      if (want.has(n.id)) out.push(stripNode(n));
      else visit(n.children, trash);
    }
  };
  visit(project.root, false);
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

export const hasText = (n: BinderNode) => n.paras.some(p => p.runs.some(r => r.text.trim()));

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Make sure Drive gets a whole UTF-8 HTML document (it guesses the charset otherwise). */
export function wrapHtml(title: string, html: string): string {
  if (/<html[\s>]/i.test(html)) return html;
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${escHtml(title)}</title></head><body>\n${html}\n</body></html>\n`;
}

/** Name unique within a folder, case-insensitively (macOS), adding " (2)" before the extension. */
class Names {
  private used = new Map<string, Set<string>>();
  take(dir: string[], name: string, ext = ''): string {
    const key = dir.join('/');
    let set = this.used.get(key);
    if (!set) this.used.set(key, (set = new Set()));
    let candidate = name + ext;
    for (let i = 2; set.has(candidate.toLowerCase()); i++) candidate = `${name} (${i})${ext}`;
    set.add(candidate.toLowerCase());
    return candidate;
  }
}

/** A single document for a per-document .docx: no children, and always included (buildDocx goes through compile rules). */
const leaf = (n: BinderNode): BinderNode => ({ ...n, children: [], includeInCompile: true, special: undefined });

export function planSend(project: Project, nodeIds: string[], mode: SendMode, target: SendTarget, opts: PlanOptions = {}): Plan {
  const selection = resolveSelection(project, nodeIds);
  if (!selection.length) throw new DriveError('nothing_to_send', 'Select at least one document or folder that is not in the Trash.');
  const base = selection.length === 1 ? selection[0].title.trim() || 'Untitled' : project.name.trim() || 'Untitled';
  const exportName = `${safeName(base)} — ${stamp(opts.now ?? new Date())}`;
  const items: PlannedItem[] = [];
  const names = new Names();

  const fileFor = (n: BinderNode, dir: string[], label: string): PlannedFile => {
    const title = n.title || 'Untitled';
    if (mode.kind === 'docs' && target === 'drive')
      return { kind: 'file', dir, name: names.take(dir, label), mimeType: 'text/html', convertTo: GOOGLE_DOC_MIME, build: async () => wrapHtml(title, parasToHtml(n.paras)) };
    if (mode.kind === 'files' && mode.format === 'md')
      return { kind: 'file', dir, name: names.take(dir, label, '.md'), mimeType: 'text/markdown', build: async () => parasToMarkdown(n.paras) };
    // docs on desktop, or files/docx
    return { kind: 'file', dir, name: names.take(dir, label, '.docx'), mimeType: DOCX_MIME, build: () => buildDocx([leaf(n)], { title, titlesAsHeadings: false }) };
  };

  /** One file per document, folders mirrored. */
  const emitTree = (n: BinderNode, dir: string[], index: number) => {
    const prefix = opts.numbered ? `${pad(index + 1)} ` : '';
    const label = safeName(prefix + (n.title || 'Untitled'));
    if (n.kind === 'folder' || n.children.length) {
      const sub = [...dir, names.take(dir, label)];
      items.push({ kind: 'folder', dir: sub });
      // A document with children (or a folder with its own text) gets a Doc of its own text inside its folder.
      if (n.kind === 'doc' || hasText(n)) items.push(fileFor(n, sub, safeName((opts.numbered ? '00 ' : '') + (n.title || 'Untitled'))));
      n.children.forEach((c, i) => emitTree(c, sub, i));
    } else {
      items.push(fileFor(n, dir, label));
    }
  };

  if (mode.kind === 'docs' || (mode.kind === 'files' && mode.format !== 'scriv' && !mode.single)) {
    selection.forEach((n, i) => emitTree(n, [], i));
  } else if (mode.kind === 'compiled') {
    const title = mode.title?.trim() || base;
    if (target === 'drive')
      items.push({
        kind: 'file', dir: [], name: safeName(title), mimeType: 'text/html', convertTo: GOOGLE_DOC_MIME,
        build: async () => wrapHtml(title, compileHtml(selection, { title, titlesAsHeadings: true })),
      });
    else items.push({ kind: 'file', dir: [], name: safeName(title) + '.docx', mimeType: DOCX_MIME, build: () => buildDocx(selection, { title }) });
  } else if (mode.format === 'scriv') {
    const name = safeName(project.name || base);
    items.push({
      kind: 'file', dir: [], name: `${name}.scriv.zip`, mimeType: 'application/zip',
      build: async () => zipFiles(buildScriv(stripProject(project), { name, nodeIds: selection.map(n => n.id) })),
    });
  } else if (mode.format === 'docx') {
    items.push({ kind: 'file', dir: [], name: safeName(base) + '.docx', mimeType: DOCX_MIME, build: () => buildDocx(selection, { title: base }) });
  } else {
    items.push({ kind: 'file', dir: [], name: safeName(base) + '.md', mimeType: 'text/markdown', build: async () => compileMarkdown(selection) });
  }
  return { exportName, items };
}

/** Selection as one Markdown file, titles as headings by depth. */
export function compileMarkdown(nodes: BinderNode[]): string {
  const parts: string[] = [];
  let notes = 0;
  walk(nodes, (n, _p, depth) => {
    parts.push(`${'#'.repeat(Math.min(depth + 1, 6))} ${n.title || 'Untitled'}`);
    if (hasText(n)) parts.push(parasToMarkdown(n.paras, notes).trimEnd());
    notes += notesOf(n.paras).length;
  });
  return parts.join('\n\n') + '\n';
}

/** Run a planned file's exporter, turning exporter crashes into a DriveError. */
export async function buildFile(f: PlannedFile): Promise<string | Uint8Array> {
  try {
    return await f.build();
  } catch (e) {
    if (e instanceof DriveError) throw e;
    throw new DriveError('export_failed', `Could not prepare “${f.name}”: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
}
