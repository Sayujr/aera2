// Word (.docx) export with the `docx` package. Same compile rules as compileHtml.
// Ghost text is never written.

import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import type { BinderNode, Para } from '../model/types';
import { normalizeRuns } from '../model/util';
import { compileItems } from './common';

const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
] as const;

const heading = (level: number) => HEADINGS[Math.max(1, Math.min(6, level)) - 1];

/** Text runs for a paragraph; newlines inside a run become line breaks. */
function runsFor(p: Para): TextRun[] {
  const out: TextRun[] = [];
  for (const r of normalizeRuns(p.runs)) {
    r.text.split('\n').forEach((piece, idx) => {
      // Only set flags that are on: an explicit bold=false would override the heading styles.
      out.push(new TextRun({ text: piece, ...(r.i ? { italics: true } : {}), ...(r.b ? { bold: true } : {}), ...(idx > 0 ? { break: 1 } : {}) }));
    });
  }
  return out;
}

export interface DocxOptions {
  title?: string;
  /** Write binder titles as headings by depth (default true). */
  titlesAsHeadings?: boolean;
}

/** Compile a subtree into a .docx file (document text is deterministic; docProps/core.xml carries the build time). */
export async function buildDocx(nodes: BinderNode[], opts: DocxOptions = {}): Promise<Uint8Array> {
  const titles = opts.titlesAsHeadings ?? true;
  const base = opts.title ? 1 : 0;
  const children: Paragraph[] = [];
  if (opts.title) children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(opts.title)] }));
  for (const { node, depth } of compileItems(nodes)) {
    const h = base + depth + 1;
    if (titles) children.push(new Paragraph({ heading: heading(h), children: [new TextRun(node.title)] }));
    const offset = titles ? h : base;
    for (const p of node.paras) {
      children.push(
        p.level > 0
          ? new Paragraph({ heading: heading(p.level + offset), children: runsFor(p) })
          : new Paragraph({ children: runsFor(p) }),
      );
    }
  }
  const doc = new Document({
    title: opts.title ?? '',
    creator: 'Review Studio',
    sections: [{ children }],
  });
  return new Uint8Array(await Packer.toArrayBuffer(doc));
}
