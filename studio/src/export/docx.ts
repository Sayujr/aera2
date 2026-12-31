// Word (.docx) export with the `docx` package. Same compile rules as compileHtml.
// Ghost text is never written.

import { AlignmentType, Document, FootnoteReferenceRun, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun, type IParagraphOptions } from 'docx';
import type { BinderNode, Para } from '../model/types';
import { normalizeRuns } from '../model/util';
import { compileItems } from './common';
import { mdInline } from './markdown';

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
function runsFor(p: Para, note?: (t: string) => number): (TextRun | FootnoteReferenceRun)[] {
  const out: (TextRun | FootnoteReferenceRun)[] = [];
  for (const r of normalizeRuns(p.runs)) {
    if (r.fn) {
      if (note) out.push(new FootnoteReferenceRun(note(r.fn.t)));
      continue;
    }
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
  const footnotes: Record<string, { children: Paragraph[] }> = {};
  const note = (t: string): number => {
    const n = Object.keys(footnotes).length + 1;
    footnotes[n] = { children: [new Paragraph({ children: runsFor({ runs: mdInline(t), level: 0, ghost: '' }) })] };
    return n;
  };
  // Each numbered list starts again at 1.
  let list = 0;
  let last: Para['kind'];
  const shape = (p: Para): Partial<IParagraphOptions> => {
    if (p.kind === 'number' && last !== 'number') list++;
    last = p.level ? undefined : p.kind;
    if (p.kind === 'quote') return { indent: { left: 720, right: 720 } };
    if (p.kind === 'ref') return { indent: { left: 720, hanging: 720 } };
    if (p.kind === 'bullet') return { bullet: { level: 0 } };
    if (p.kind === 'number') return { numbering: { reference: 'numbers', level: 0, instance: list } };
    return {};
  };
  if (opts.title) children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(opts.title)] }));
  for (const { node, depth } of compileItems(nodes)) {
    const h = base + depth + 1;
    if (titles) children.push(new Paragraph({ heading: heading(h), children: [new TextRun(node.title)] }));
    const offset = titles ? h : base;
    last = undefined;
    for (const p of node.paras) {
      const s = shape(p);
      children.push(
        p.level > 0
          ? new Paragraph({ heading: heading(p.level + offset), children: runsFor(p, note) })
          : new Paragraph({ ...s, children: runsFor(p, note) }),
      );
    }
  }
  const doc = new Document({
    title: opts.title ?? '',
    creator: 'Review Studio',
    footnotes,
    numbering: { config: [{ reference: 'numbers', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }] },
    sections: [{ children }],
  });
  return new Uint8Array(await Packer.toArrayBuffer(doc));
}
