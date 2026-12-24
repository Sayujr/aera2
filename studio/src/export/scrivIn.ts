// Reading a Scrivener project (.scriv) into Escritoire: the reverse of scriv.ts.
// A .scriv is a folder; it arrives as the files of that folder, or as a zip of it.
//   Scrivener 3: Name.scrivx + Files/Data/<UUID>/content.rtf, notes.rtf, synopsis.txt, content.pdf
//   Scrivener 2: Name.scrivx + Files/Docs/<ID>.rtf, <ID>_notes.rtf, <ID>_synopsis.txt, <ID>.pdf

import { unzipSync } from 'fflate';
import type { BinderNode, Label, Para, Project, Special } from '../model/types';
import { DEFAULT_LABELS, makeNode, nowIso, plainPara, uuid } from '../model/util';
import { decodeRtfBytes, rtfToParas } from './rtf';

export interface ScrivIn {
  project: Project;
  /** PDFs found in the project, to be stored and attached to their binder items. */
  pdfs: { nodeId: string; name: string; bytes: Uint8Array }[];
  /** Items that couldn't be brought in (images, web pages, other files). */
  skipped: string[];
  docs: number;
}

const unxml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');

const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? '';

/** "2026-03-01 09:30:00 +0000" to ISO. */
function isoDate(s: string): string {
  const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d) ?([+-]\d\d):?(\d\d)$/.exec(s.trim());
  const d = m ? new Date(`${m[1]}T${m[2]}${m[3]}:${m[4]}`) : new Date(s);
  return isNaN(d.getTime()) ? nowIso() : d.toISOString();
}

function color(c: string): string {
  const p = c.trim().split(/\s+/).map(Number);
  if (p.length < 3 || p.some(isNaN)) return '#888888';
  return '#' + p.slice(0, 3).map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
}

/** A zip of a .scriv folder (or of a folder holding one) to its files, by path inside the .scriv. */
export function scrivFilesFromZip(zip: Uint8Array): Map<string, Uint8Array> {
  return scrivFiles(Object.entries(unzipSync(zip)));
}

/** Files with their paths (from a zip or a chosen folder) to paths inside the .scriv. */
export function scrivFiles(entries: [string, Uint8Array][]): Map<string, Uint8Array> {
  const clean = entries.map(([p, d]) => [p.replace(/\\/g, '/'), d] as [string, Uint8Array]).filter(([p]) => !p.startsWith('__MACOSX/') && !/(^|\/)\._/.test(p));
  const x = clean.map(([p]) => p).filter(p => /\.scrivx$/i.test(p)).sort((a, b) => a.length - b.length)[0];
  if (!x) throw new Error('No Scrivener project found in it: there is no .scrivx file. Choose the .scriv folder itself, or a zip of it.');
  const root = x.includes('/') ? x.slice(0, x.lastIndexOf('/') + 1) : '';
  const out = new Map<string, Uint8Array>();
  for (const [p, d] of clean) if (p.startsWith(root) && d.length) out.set(p.slice(root.length), d);
  return out;
}

export function scrivToProject(files: Map<string, Uint8Array>, fallbackName = 'Scrivener project'): ScrivIn {
  const xPath = [...files.keys()].find(p => /^[^/]+\.scrivx$/i.test(p));
  if (!xPath) throw new Error('No .scrivx file in the project');
  const xml = new TextDecoder().decode(files.get(xPath)!);
  const name = xPath.replace(/\.scrivx$/i, '') || fallbackName;
  const find = (...paths: string[]) => {
    for (const p of paths) {
      const d = files.get(p);
      if (d) return d;
    }
    return undefined;
  };
  const text = (d: Uint8Array | undefined) => (d ? new TextDecoder().decode(d).trim() : '');
  const rtf = (d: Uint8Array | undefined): Para[] => (d ? rtfToParas(decodeRtfBytes(d)) : []);

  // Labels.
  const labels: Label[] = [];
  const ls = /<LabelSettings>[\s\S]*?<\/LabelSettings>/.exec(xml)?.[0] ?? '';
  for (const m of ls.matchAll(/<Label\b([^>]*)>([^<]*)<\/Label>/g)) {
    const id = Number(attr(m[1], 'ID'));
    if (id >= 0) labels.push({ id, name: unxml(m[2]).trim() || `Label ${id}`, color: color(attr(m[1], 'Color')) });
  }

  const res: ScrivIn = { project: { id: uuid(), name, labels: labels.length ? labels : DEFAULT_LABELS.map(l => ({ ...l })), root: [], modified: nowIso() }, pdfs: [], skipped: [], docs: 0 };
  const binder = /<Binder>([\s\S]*?)<\/Binder>\s*(?:<Collections|<LabelSettings|<StatusSettings|<ProjectTargets|<\/ScrivenerProject)/.exec(xml)?.[1] ?? /<Binder>([\s\S]*)<\/Binder>/.exec(xml)?.[1];
  if (binder === undefined) throw new Error('The project’s binder couldn’t be read');

  interface Open {
    node: BinderNode;
    type: string;
    keep: boolean;
  }
  const stack: Open[] = [];
  const roots: BinderNode[] = [];
  const SPECIAL: Record<string, Special> = { DraftFolder: 'draft', ResearchFolder: 'research', TrashFolder: 'trash' };
  const re = /<(\/?)(BinderItem|Title|LabelID|IncludeInCompile)\b([^>]*)>(?:([^<]*)<\/\2>)?/g;
  for (const m of binder.matchAll(re)) {
    const [, close, tag, attrs, body] = m;
    const top = stack[stack.length - 1];
    if (tag === 'BinderItem' && !close) {
      const type = attr(attrs, 'Type');
      const key = attr(attrs, 'UUID') || attr(attrs, 'ID');
      const folder = type.endsWith('Folder');
      const n = makeNode('Untitled', folder ? 'folder' : 'doc', [], {
        id: /^[0-9A-F-]{36}$/i.test(key) ? key.toUpperCase() : uuid(),
        created: isoDate(attr(attrs, 'Created')),
        modified: isoDate(attr(attrs, 'Modified')),
        open: folder,
        ...(SPECIAL[type] ? { special: SPECIAL[type] } : {}),
      });
      const d3 = `Files/Data/${key}/`;
      const d2 = `Files/Docs/${key}`;
      let keep = true;
      if (type === 'PDF') {
        const pdf = find(`${d3}content.pdf`, `${d2}.pdf`);
        if (pdf) res.pdfs.push({ nodeId: n.id, name: 'content.pdf', bytes: pdf });
        else keep = false;
      } else if (type === 'Text' || folder) {
        n.paras = rtf(find(`${d3}content.rtf`, `${d2}.rtf`));
        if (!n.paras.length && !folder) n.paras = [plainPara(text(find(`${d3}content.txt`, `${d2}.txt`)))];
      } else keep = false;
      n.synopsis = text(find(`${d3}synopsis.txt`, `${d2}_synopsis.txt`));
      n.notes = rtf(find(`${d3}notes.rtf`, `${d2}_notes.rtf`))
        .map(p => p.runs.map(r => r.text).join(''))
        .join('\n')
        .trim();
      stack.push({ node: n, type, keep });
    } else if (tag === 'BinderItem' && close) {
      const done = stack.pop();
      if (!done) continue;
      const parent = stack[stack.length - 1];
      if (!done.keep && !done.node.children.length) {
        res.skipped.push(done.node.title);
        continue;
      }
      if (!done.keep) done.node.kind = 'folder';
      if (done.node.kind === 'doc' && !done.node.file) res.docs++;
      (parent ? parent.node.children : roots).push(done.node);
    } else if (top && !close) {
      if (tag === 'Title' && top.node.title === 'Untitled') top.node.title = unxml(body ?? '').trim() || 'Untitled';
      else if (tag === 'LabelID') top.node.labelId = Number(body) >= 0 && res.project.labels.some(l => l.id === Number(body)) ? Number(body) : -1;
      else if (tag === 'IncludeInCompile') top.node.includeInCompile = (body ?? '').trim() !== 'No';
    }
  }
  for (const p of res.pdfs) p.name = (findIn(roots, p.nodeId)?.title ?? 'Document') + '.pdf';
  if (!roots.some(n => n.special === 'draft')) roots.unshift(makeNode('Draft', 'folder', [], { special: 'draft' }));
  if (!roots.some(n => n.special === 'research')) roots.push(makeNode('Research', 'folder', [], { special: 'research' }));
  if (!roots.some(n => n.special === 'trash')) roots.push(makeNode('Trash', 'folder', [], { special: 'trash' }));
  res.project.root = roots;
  return res;
}

function findIn(nodes: BinderNode[], id: string): BinderNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    const k = findIn(n.children, id);
    if (k) return k;
  }
  return null;
}
