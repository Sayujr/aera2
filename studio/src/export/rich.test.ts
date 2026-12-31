import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { Para, Project } from '../model/types';
import { NOTE_CH, makeNode, paraText } from '../model/util';
import { buildDocx } from './docx';
import { parasToHtml } from './html';
import { markdownToParas, parasToMarkdown } from './markdown';
import { prepare } from './prepare';
import { parasToRtf, rtfToParas } from './rtf';
import { mergeGhosts } from '../sync/ghosts';
import { countsOf } from '../progress/progress';

const P = (t: string, x: Partial<Para> = {}): Para => ({ runs: [{ text: t }], level: 0, ghost: '', ...x });
const doc: Para[] = [
  { runs: [{ text: 'She said so' }, { text: NOTE_CH, fn: { id: 'n1', t: 'Interview 3, *not* recorded.' } }, { text: ', twice.' }], level: 0, ghost: 'faded' },
  P('We never asked her.', { kind: 'quote' }),
  P('tea', { kind: 'bullet' }),
  P('sugar', { kind: 'bullet' }),
  P('first', { kind: 'number' }),
  P('second', { kind: 'number' }),
  P('Then plain.'),
  P('again', { kind: 'number' }),
];
const shape = (ps: Para[]) => ps.map(p => [p.kind ?? '', paraText(p), p.runs.flatMap(r => (r.fn ? [r.fn.t] : [])).join()]);

describe('quotations, lists and footnotes in every format', () => {
  it('Markdown there and back', () => {
    const md = parasToMarkdown(doc);
    expect(md).toContain('She said so[^1], twice.');
    expect(md).toContain('[^1]: Interview 3, *not* recorded.');
    expect(md).toContain('> We never asked her.');
    expect(md).toContain('2. second');
    expect(shape(markdownToParas(md))).toEqual(shape(doc));
    expect(parasToMarkdown(markdownToParas(md))).toBe(md);
  });
  it('Markdown: text that only looks like a list stays text', () => {
    const odd = [P('1984. It was a year.'), P('- not a list'), P('> nor this')];
    expect(shape(markdownToParas(parasToMarkdown(odd)))).toEqual(shape(odd));
  });
  it('RTF there and back', () => {
    const back = rtfToParas(parasToRtf(doc));
    expect(shape(back)).toEqual(shape(doc));
  });
  it('RTF for .scriv keeps the note in the text', () => {
    expect(rtfToParas(parasToRtf(doc, 'inline')).map(paraText)[0]).toBe('She said so [Footnote: Interview 3, not recorded.], twice.');
  });
  it('HTML', () => {
    const h = parasToHtml(doc);
    expect(h).toContain('<blockquote>');
    expect(h.match(/<ol>/g)).toHaveLength(2);
    expect(h).toContain('<sup><a href="#fn1">1</a></sup>');
    expect(h).toContain('Interview 3, <em>not</em> recorded.');
    expect(h).not.toContain('faded');
    expect(h).not.toContain(NOTE_CH);
  });
  it('Word: real footnotes, indented quotations, lists that start again', async () => {
    const z = unzipSync(await buildDocx([makeNode('T', 'doc', doc)], { title: 'T' }));
    const body = strFromU8(z['word/document.xml']);
    expect(body).toContain('w:footnoteReference');
    expect(strFromU8(z['word/footnotes.xml'])).toContain('Interview 3, ');
    expect(body).toMatch(/w:ind [^>]*w:left="720"[^>]*w:right="720"/);
    expect(new Set([...body.matchAll(/<w:numId w:val="(\d+)"/g)].map(m => m[1])).size).toBe(3);
    expect(body).not.toContain('faded');
  });
  it('quotations and citations are not counted as your words', () => {
    const c = countsOf([P('three of mine'), P('someone else said this', { kind: 'quote' }), { runs: [{ text: 'mine ' }, { text: '(Kermode, 1967)', cite: { id: 'c', items: [], l: '(Kermode, 1967)' } }], level: 0, ghost: '' }]);
    expect(c[0]).toBe(4);
    expect(c[4]).toBe(6);
  });
});

const K = { id: 'k', type: 'book', title: 'The sense of an ending', author: [{ family: 'Kermode', given: 'Frank' }], issued: { 'date-parts': [[1967]] }, publisher: 'Oxford University Press' };
const K2 = { ...K, id: 'k2', title: 'Another book' };
const cite = (id: string, key: string, l: string, text = l): Para => ({ runs: [{ text: 'As argued ' }, { text, cite: { id, items: [{ key }], l } }], level: 0, ghost: '' });

describe('what goes out', () => {
  const project = (): Project => ({
    id: 'p', name: 'Diss', labels: [], modified: '', refs: { k: K, k2: K2 },
    root: [makeNode('Draft', 'folder', [], { special: 'draft', children: [makeNode('One', 'doc', [cite('c1', 'k', '(Kermode, 1967)')]), makeNode('Two', 'doc', [cite('c2', 'k2', '(Kermode, 1967)'), cite('c3', 'k', '(Kermode, 1967)', '(Kermode, passim)')])] })],
  });
  it('two works of one year become a and b across documents; edited ones are left; the list is at the end', async () => {
    const p = project();
    const r = await prepare(p, null, { refs: true });
    const kids = r.project.root[0].children;
    expect(paraText(kids[0].paras[0])).toBe('As argued (Kermode, 1967b)');
    expect(paraText(kids[1].paras[0])).toBe('As argued (Kermode, 1967a)');
    expect(paraText(kids[1].paras[1])).toBe('As argued (Kermode, passim)');
    expect(kids[2].title).toBe('References');
    expect(kids[2].paras.map(paraText)[0]).toBe('Kermode, F. (1967a). Another book. Oxford University Press.');
    expect(kids[2].paras[0].runs.some(x => x.i)).toBe(true);
    expect(paraText(p.root[0].children[0].paras[0])).toBe('As argued (Kermode, 1967)');
    expect(p.root[0].children).toHaveLength(2);
  });
  it('one document: its works only, and pseudonyms in when asked', async () => {
    const p = project();
    p.root[0].children[0].paras.push(P('Priya said yes.'));
    const id = p.root[0].children[0].id;
    const r = await prepare(p, [id], { refs: true, hide: [{ real: 'Priya', alias: 'Meera' }] });
    expect(r.nodes.map(n => n.title)).toEqual(['One', 'References']);
    expect(paraText(r.nodes[0].paras[0])).toBe('As argued (Kermode, 1967)');
    expect(paraText(r.nodes[0].paras[1])).toBe('Meera said yes.');
    expect(paraText(p.root[0].children[0].paras[1])).toBe('Priya said yes.');
  });
  it('a citation read back from a synced file is a citation again', () => {
    const old = [cite('c1', 'k', '(Kermode, 1967)')];
    const back = mergeGhosts(old, [P('As argued before (Kermode, 1967)')]);
    expect(back[0].runs.find(r => r.cite)?.cite?.id).toBe('c1');
    expect(paraText(back[0])).toBe('As argued before (Kermode, 1967)');
  });
});
