// HTML export. The compiled document is uploaded to Google Drive and converted to a Google Doc,
// so it is deliberately plain: semantic h1-h6, p, em, strong, br; no CSS, scripts or images.
// Ghost text is never written.

import type { BinderNode, Para, Run } from '../model/types';
import { normalizeRuns } from '../model/util';
import { compileItems, notesOf } from './common';
import { mdInline } from './markdown';

/** Escape text for HTML element content and attribute values. */
export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function runToHtml(r: Run, next?: () => number): string {
  if (r.fn) {
    const n = next?.() ?? 0;
    return `<sup><a href="#fn${n}">${n}</a></sup>`;
  }
  let t = escapeHtml(r.text).replace(/\r?\n/g, '<br>').replace(/\t/g, '&emsp;');
  if (r.b) t = `<strong>${t}</strong>`;
  if (r.i) t = `<em>${t}</em>`;
  return t;
}

/** One paragraph as HTML. `headingOffset` shifts heading levels down (h1 -> h2 ...), capped at h6. */
function paraToHtml(p: Para, headingOffset: number, next?: () => number): string {
  const inner = normalizeRuns(p.runs).map(r => runToHtml(r, next)).join('');
  if (p.level > 0) {
    const h = Math.min(6, p.level + headingOffset);
    return `<h${h}>${inner}</h${h}>`;
  }
  return `<p>${inner}</p>`;
}

/** Paragraphs to an HTML fragment (h1-h3 for headings, p for body, lists and quotations). Never writes ghost text. `n0`: footnotes already numbered before this. */
export function parasToHtml(paras: Para[], headingOffset = 0, n0 = 0, withNotes = true): string {
  const out: string[] = [];
  let n = n0;
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    const html = (x: Para) => paraToHtml(x, headingOffset, () => ++n);
    const kind = p.level ? undefined : p.kind;
    if (!kind) out.push(html(p));
    else if (kind === 'ref') out.push(html(p).replace('<p>', '<p style="margin-left:36pt;text-indent:-36pt">'));
    else {
      const run: string[] = [];
      for (; i < paras.length && !paras[i].level && paras[i].kind === kind; i++) run.push(kind === 'quote' ? html(paras[i]) : `<li>${html(paras[i]).replace(/^<p>|<\/p>$/g, '')}</li>`);
      i--;
      const tag = kind === 'quote' ? 'blockquote' : kind === 'number' ? 'ol' : 'ul';
      out.push(`<${tag}>\n${run.join('\n')}\n</${tag}>`);
    }
  }
  if (withNotes) out.push(...notesHtml(paras, n0));
  return out.join('\n');
}

/** The footnotes themselves, after the text. */
function notesHtml(paras: Para[], n0 = 0): string[] {
  const notes = notesOf(paras);
  if (!notes.length) return [];
  return ['<hr>', ...notes.map((f, i) => `<p id="fn${n0 + i + 1}"><sup>${n0 + i + 1}</sup> ${normalizeRuns(mdInline(f.t)).map(r => runToHtml(r)).join('')}</p>`)];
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
  const all: Para[] = [];
  if (opts.title) body.push(`<h1>${escapeHtml(opts.title)}</h1>`);
  for (const { node, depth } of compileItems(nodes)) {
    const h = Math.min(6, base + depth + 1);
    if (titles) body.push(`<h${h}>${escapeHtml(node.title)}</h${h}>`);
    if (node.paras.length) body.push(parasToHtml(node.paras, titles ? h : base, all.length ? notesOf(all).length : 0, false));
    all.push(...node.paras);
  }
  body.push(...notesHtml(all));
  return (
    '<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n' +
    `<title>${escapeHtml(opts.title ?? '')}</title>\n</head>\n<body>\n` +
    body.join('\n') +
    '\n</body>\n</html>\n'
  );
}
