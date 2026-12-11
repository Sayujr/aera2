import type { JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Level, Para, Run } from '../model/types';
import { normalizeRuns } from '../model/util';

/** Model paragraphs → TipTap JSON document. */
export function parasToDoc(paras: Para[]): JSONContent {
  const list = paras.length ? paras : [{ runs: [], level: 0 as Level, ghost: '' }];
  return {
    type: 'doc',
    content: list.map(p => {
      const content: JSONContent[] = p.runs
        .filter(r => r.text)
        .map(r => {
          const marks: { type: string }[] = [];
          if (r.b) marks.push({ type: 'bold' });
          if (r.i) marks.push({ type: 'italic' });
          return marks.length ? { type: 'text', text: r.text, marks } : { type: 'text', text: r.text };
        });
      const node: JSONContent =
        p.level > 0
          ? { type: 'heading', attrs: { level: p.level, ghost: p.ghost || '' } }
          : { type: 'paragraph', attrs: { ghost: p.ghost || '' } };
      if (content.length) node.content = content;
      return node;
    }),
  };
}

/** One ProseMirror textblock → model paragraph. */
export function blockToPara(b: PMNode): Para {
  const runs: Run[] = [];
  b.forEach(child => {
    if (child.isText) {
      const r: Run = { text: child.text || '' };
      if (child.marks.some(m => m.type.name === 'italic')) r.i = true;
      if (child.marks.some(m => m.type.name === 'bold')) r.b = true;
      runs.push(r);
    } else if (child.type.name === 'hardBreak') {
      runs.push({ text: ' ' });
    }
  });
  const level = (b.type.name === 'heading' ? Math.min(3, Math.max(1, Number(b.attrs.level) || 1)) : 0) as Level;
  return { runs: normalizeRuns(runs), level, ghost: String(b.attrs.ghost || '') };
}

/** ProseMirror document → model paragraphs. */
export function docToParas(doc: PMNode): Para[] {
  const out: Para[] = [];
  doc.forEach(b => {
    if (b.isTextblock) out.push(blockToPara(b));
  });
  return out;
}

export const parasEqual = (a: Para[], b: Para[]): boolean => JSON.stringify(a) === JSON.stringify(b);
