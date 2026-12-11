// HTML export. The compiled document is uploaded to Google Drive and converted to a Google Doc,
// so it is deliberately plain: semantic h1-h6, p, em, strong, br; no CSS, scripts or images.
// Ghost text is never written.

import type { BinderNode, Para, Run } from '../model/types';
import { normalizeRuns } from '../model/util';
import { compileItems } from './common';

/** Escape text for HTML element content and attribute values. */
export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function runToHtml(r: Run): string {
  let t = escapeHtml(r.text).replace(/\r?\n/g, '<br>').replace(/\t/g, '&emsp;');
  if (r.b) t = `<strong>${t}</strong>`;
  if (r.i) t = `<em>${t}</em>`;
  return t;
}

/** One paragraph as HTML. `headingOffset` shifts heading levels down (h1 -> h2 ...), capped at h6. */
function paraToHtml(p: Para, headingOffset: number): string {
  const inner = normalizeRuns(p.runs).map(runToHtml).join('');
  if (p.level > 0) {
    const h = Math.min(6, p.level + headingOffset);
    return `<h${h}>${inner}</h${h}>`;
  }
  return `<p>${inner}</p>`;
}

/** Paragraphs to an HTML fragment (h1-h3 for headings, p for body). Never writes ghost text. */
export function parasToHtml(paras: Para[], headingOffset = 0): string {
  return paras.map(p => paraToHtml(p, headingOffset)).join('\n');
}

export interface CompileHtmlOptions {
  /** Document title: becomes <title> and a leading <h1>. */
  title?: string;
  /** Write binder titles as headings by depth (default true). */
  titlesAsHeadings?: boolean;
}

/**
 * Compile a subtree into one self-contained HTML document. Trash is skipped, the Draft/Research
 * folder titles are not written, and items with includeInCompile = false are left out (their
 * children are still compiled, as in Scrivener). With titlesAsHeadings, a node at depth d gets
 * h(d+1) (h(d+2) when there is a document title), and headings inside its text are shifted
 * below it so the outline nests.
 */
export function compileHtml(nodes: BinderNode[], opts: CompileHtmlOptions = {}): string {
  const titles = opts.titlesAsHeadings ?? true;
  const base = opts.title ? 1 : 0;
  const body: string[] = [];
  if (opts.title) body.push(`<h1>${escapeHtml(opts.title)}</h1>`);
  for (const { node, depth } of compileItems(nodes)) {
    const h = Math.min(6, base + depth + 1);
    if (titles) body.push(`<h${h}>${escapeHtml(node.title)}</h${h}>`);
    if (node.paras.length) body.push(parasToHtml(node.paras, titles ? h : base));
  }
  return (
    '<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n' +
    `<title>${escapeHtml(opts.title ?? '')}</title>\n</head>\n<body>\n` +
    body.join('\n') +
    '\n</body>\n</html>\n'
  );
}
