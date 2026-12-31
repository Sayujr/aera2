import { beforeAll, describe, expect, it } from 'vitest';
import type { Para, Project } from '../model/types';
import { NOTE_CH, makeNode, paraText } from '../model/util';
import { findAll, matcher, replaceNode, replaceParas } from './find';
import { countNames, hideInNode, hideNames, looseParts, parseNames, restoreNames } from '../guard/names';
import { loadTypos } from '../editor/typos';

const P = (t: string, x: Partial<Para> = {}): Para => ({ runs: [{ text: t }], level: 0, ghost: '', ...x });
const proj = (...paras: Para[]): Project => ({ id: 'p', name: 'x', labels: [], modified: '', root: [makeNode('Draft', 'folder', [], { special: 'draft', children: [makeNode('Memory', 'doc', paras, { notes: 'memory notes' })] })] });

describe('find and replace', () => {
  it('finds in text across italics, faded text, footnotes, cards, title and notes', () => {
    const p = proj({ runs: [{ text: 'a mem' }, { text: 'ory', i: true }, { text: NOTE_CH, fn: { id: 'f', t: 'on memory' } }], level: 0, ghost: 'faded memory', memos: [{ id: 'm', text: 'memory?', by: 'me', kind: 'note', t: '' }] });
    expect(findAll(p, null, matcher('memory')!).map(h => h.part).sort()).toEqual(['card', 'faded', 'footnote', 'notes', 'text', 'title']);
    expect(findAll(p, null, matcher('memory', { matchCase: true })!)).toHaveLength(5);
  });
  it('whole words, curly quotes, and regular-expression signs taken as they are', () => {
    const p = proj(P('It’s an art, not a party (really).'));
    const n = (q: string, o = {}) => findAll(p, null, matcher(q, o)!).length;
    expect([n('art'), n('art', { whole: true }), n("it's"), n('(really).')]).toEqual([2, 1, 1, 1]);
  });
  it('replaces everywhere but in citations, keeping italics; the new text is taken as it is', () => {
    const paras: Para[] = [{ runs: [{ text: 'mem' }, { text: 'ory and memory ', i: true }, { text: '(Memory, 1999)', cite: { id: 'c', items: [], l: '(Memory, 1999)' } }, { text: ' memory' }], level: 0, ghost: 'memory' }];
    const out = replaceParas(paras, matcher('memory')!, () => '$& recall');
    expect(paraText(out[0])).toBe('$& recall and $& recall (Memory, 1999) $& recall');
    expect(out[0].runs[1].i).toBe(true);
    expect(out[0].ghost).toBe('$& recall');
    expect(replaceParas(paras, matcher('zebra')!, () => 'x')).toBe(paras);
  });
  it('replaces one hit only', () => {
    const p = proj(P('one two one two one'));
    const hits = findAll(p, null, matcher('one')!).filter(h => h.part === 'text');
    const n = p.root[0].children[0];
    expect(paraText(replaceParas(n.paras, matcher('one')!, () => 'ONE', hits[1])[0])).toBe('one two ONE two one');
    expect(replaceNode(n, matcher('memory')!, () => 'x').title).toBe('x');
  });
});

describe('real names', () => {
  beforeAll(() => loadTypos());
  const list = parseNames('Priya Sharma = Meera Rao\nPriya = Meera\nWill = Tom\nSunrise School → Hill School\n\nJo');
  it('reads the list', () => {
    expect(list).toHaveLength(5);
    expect(list[4]).toEqual({ real: 'Jo', alias: '' });
  });
  it('finds names, small letters too, but not everyday words or parts of words', () => {
    expect([...countNames('priya went. Priya Sharma’s sister will stay; Will won’t. Priyanka did.', list)]).toEqual([['Priya Sharma', 1], ['Priya', 1], ['Will', 1]]);
  });
  it('swaps the longest first; a name without a pseudonym becomes [name]', () => {
    expect(hideNames('Priya Sharma and Priya, at sunrise school with Jo. We will.', list)).toBe('Meera Rao and Meera, at Hill School with [name]. We will.');
  });
  it('covers footnotes, titles and notes', () => {
    const n = hideInNode(makeNode('Priya 3', 'doc', [{ runs: [{ text: 'x' }, { text: NOTE_CH, fn: { id: 'f', t: 'Priya, June' } }], level: 0, ghost: '' }], { notes: 'call Priya' }), list);
    expect([n.title, n.notes, n.paras[0].runs[1].fn!.t]).toEqual(['Meera 3', 'call Meera', 'Meera, June']);
  });
  it('points out first names standing alone', () => {
    expect(looseParts(proj(P('Priya spoke. Priya Sharma left.')), [{ real: 'Priya Sharma', alias: 'Meera Rao' }])).toEqual([{ part: 'Priya', alias: 'Meera', n: 1 }]);
  });
  it('puts names back in an answer only where that is safe', () => {
    expect(restoreNames('Meera spoke.', [{ real: 'Priya', alias: 'Meera' }], 'Priya spoke')).toBe('Priya spoke.');
    expect(restoreNames('Meera spoke, Meera left.', [{ real: 'Priya', alias: 'Meera' }], 'Priya spoke, Meera left')).toBe('Meera spoke, Meera left.');
  });
});
