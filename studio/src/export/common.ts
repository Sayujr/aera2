// Helpers shared by the exporters. Nothing here touches Para.ghost.

import type { BinderNode, Footnote, Para } from '../model/types';
import { normalizeRuns, paraText } from '../model/util';

/** True when a paragraph list holds any visible text (ghost text does not count). */
export const hasText = (paras: Para[]): boolean => paras.some(p => p.runs.some(r => r.text.length > 0));

/** A copy of the paragraphs with ghost text removed and runs normalised. */
export const stripGhost = (paras: Para[]): Para[] =>
  paras.map(p => ({ runs: normalizeRuns(p.runs), level: p.level, ...(p.kind ? { kind: p.kind } : {}), ghost: '' }));

/** Plain text of paragraphs, one paragraph per line (ghost text excluded). */
export const parasPlain = (paras: Para[]): string => paras.map(paraText).join('\n');

/** The footnotes in some paragraphs, in order. */
export const notesOf = (paras: Para[]): Footnote[] => paras.flatMap(p => p.runs.flatMap(r => (r.fn ? [r.fn] : [])));

/** Plain text to body paragraphs, one per line. */
export const plainToParas = (text: string): Para[] =>
  text.replace(/\r\n?/g, '\n').split('\n').map(line => ({ runs: line ? [{ text: line }] : [], level: 0, ghost: '' }));

/** Nodes that belong in a manuscript compile: Trash and its contents are always skipped. */
export const isTrash = (n: BinderNode): boolean => n.special === 'trash';

/** 32-bit FNV-1a over the UTF-16 code units of a string, as 8 hex digits. Not cryptographic. */
export function fnv1a(s: string, seed = 0x811c9dc5): string {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A Scrivener-style upper-case UUID for an id. Real UUIDs pass through (upper-cased); anything
 * else gets a deterministic UUID derived from it, so exports stay stable across runs.
 */
export function toUuid(id: string): string {
  if (UUID_RE.test(id)) return id.toUpperCase();
  let hex = '';
  for (let i = 0; hex.length < 32; i++) hex += fnv1a(id, (0x811c9dc5 ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0);
  // Version 4 / RFC 4122 variant bits, so the result is a well-formed UUID.
  const v = hex.slice(0, 12) + '4' + hex.slice(13, 16) + ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16) + hex.slice(17, 32);
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`.toUpperCase();
}

/** One item of a compiled manuscript: a node and its heading depth (0 = top). */
export interface CompileItem {
  node: BinderNode;
  depth: number;
}

/**
 * Flatten a subtree for compiling (HTML, DOCX). Trash is skipped entirely. The Draft and Research
 * folders contribute no title of their own: their children start at the folder's depth.
 * A node with includeInCompile = false contributes neither title nor text, but its children are
 * still considered, as in Scrivener's compile.
 */
export function compileItems(nodes: BinderNode[], depth = 0, out: CompileItem[] = []): CompileItem[] {
  for (const n of nodes) {
    if (isTrash(n)) continue;
    if (n.special === 'draft' || n.special === 'research') {
      compileItems(n.children, depth, out);
      continue;
    }
    if (n.includeInCompile) out.push({ node: n, depth });
    compileItems(n.children, depth + 1, out);
  }
  return out;
}
