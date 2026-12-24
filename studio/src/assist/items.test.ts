import { describe, expect, it } from 'vitest';
import type { Para, Project } from '../model/types';
import { makeNode, paraText } from '../model/util';
import { countsOf } from '../progress/progress';
import { applyItem, joinPieces, readingText, setPreferred, split, textToParas } from './items';

const P = (t: string, ghost = ''): Para => ({ runs: t ? [{ text: t }] : [], level: 0, ghost });
function proj(): Project {
  const a = makeNode('Chapter 2', 'doc', [P('My first paragraph.'), P('My second.')]);
  const draft = makeNode('Draft', 'folder', [], { special: 'draft', children: [a, makeNode('Chapter 3', 'doc', [P('Three.')])] });
  return { id: 'p', name: 'Diss', labels: [], root: [draft, makeNode('Trash', 'folder', [], { special: 'trash' })], modified: '' };
}

describe('items from an assistant', () => {
  it('joins pieces only when all are there', () => {
    const a = { item: 'r1', kind: 'revision', project: 'p', doc: 'd', part: 0, parts: 2, text: 'one ' };
    expect(joinPieces([a])).toBeNull();
    expect(joinPieces([{ part: 1, parts: 2, text: 'two' }, a])?.text).toBe('one two');
    expect(() => joinPieces([{ ...a, kind: 'delete' }])).toThrow();
    expect(split('abcdefg', 3)).toEqual(['abc', 'def', 'g']);
  });
  it('a revision arrives beside the original, faded and counted as Claude’s; the original is untouched', () => {
    const p = proj();
    const orig = p.root[0].children[0];
    const before = JSON.stringify(orig);
    const r = applyItem(p, { item: 'r1', kind: 'revision', project: 'p', doc: orig.id, text: '# Heading\n\nA tighter first paragraph.\n\nA second.', note: 'Cut the hedges', preferred: true });
    const kids = p.root[0].children;
    expect(kids.map(k => k.title.replace(/ \(.*/, ''))).toEqual(['Chapter 2', 'Chapter 2', 'Chapter 3']);
    expect(JSON.stringify({ ...kids[0], modified: orig.modified })).toBe(before);
    const v = kids[1];
    expect(v.id).toBe(r.docId);
    expect(v.versionOf).toBe(orig.id);
    expect(v.preferred).toBe(true);
    expect(v.paras.map(x => [x.level, paraText(x), x.ghost])).toEqual([
      [1, '', 'Heading'],
      [0, '', 'A tighter first paragraph.'],
      [0, '', 'A second.'],
    ]);
    expect(v.paras[1].alts?.[0].src).toBe('claude');
    expect(countsOf(v.paras)).toEqual([0, 0, 0, 0, 0]);
    expect(v.notes).toContain('Cut the hedges');
    // A second revision of the version still hangs from the first original.
    const r2 = applyItem(p, { item: 'r2', kind: 'revision', project: 'p', doc: v.id, text: 'Again.' });
    expect(p.root[0].children.find(k => k.id === r2.docId)!.versionOf).toBe(orig.id);
    setPreferred(p, orig.id);
    expect(p.root[0].children.filter(k => k.preferred).map(k => k.id)).toEqual([orig.id]);
  });
  it('the writer’s own words arrive as text; notes go to notes; a missing original is refused', () => {
    const p = proj();
    const orig = p.root[0].children[0];
    expect(textToParas('Said aloud.', 'mine', 'x')[0].runs[0].text).toBe('Said aloud.');
    applyItem(p, { item: 'n', kind: 'note', project: 'p', doc: orig.id, text: 'Check R7' });
    expect(orig.notes).toContain('Check R7');
    expect(() => applyItem(p, { item: 'x', kind: 'revision', project: 'p', doc: 'nope', text: 'x' })).toThrow(/original/);
    expect(() => applyItem(p, { item: 'x', kind: 'revision', project: 'p', doc: orig.id, text: '  ' })).toThrow(/empty/);
  });
  it('the reading copy numbers paragraphs and marks faded text as not the writer’s', () => {
    const n = makeNode('D', 'doc', [P('First.'), P(''), P('Second', 'and a faded rest'), P('', 'all faded')]);
    const r = readingText(n);
    expect(r.text).toBe('[1] First.\n\n[2] Second {faded, not yet written: and a faded rest}\n\n[3] {faded, not yet written: all faded}');
    expect(r.words).toBe(2);
    expect(r.faded).toBe(6);
  });
});
