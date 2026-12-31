import { describe, expect, it } from 'vitest';
import type { Para, Project } from '../model/types';
import { makeNode } from '../model/util';
import { baseOf, mergeProjects } from './merge';

const P = (t: string): Para => ({ runs: t ? [{ text: t }] : [], level: 0, ghost: '' });
function proj(): Project {
  const a = makeNode('A', 'doc', [P('alpha')]);
  const b = makeNode('B', 'doc', [P('beta')]);
  const draft = makeNode('Draft', 'folder', [], { special: 'draft', children: [a, b] });
  return { id: 'p', name: 'Diss', labels: [], root: [draft, makeNode('Trash', 'folder', [], { special: 'trash' })], modified: '' };
}
const doc = (p: Project, title: string) => p.root[0].children.find(n => n.title.startsWith(title))!;

describe('merging two copies of a project', () => {
  it('takes what changed only there, keeps what changed only here', () => {
    const start = proj();
    const base = baseOf(start);
    const mine = structuredClone(start);
    const theirs = structuredClone(start);
    doc(mine, 'A').paras = [P('alpha, edited on the phone')];
    doc(theirs, 'B').paras = [P('beta, edited on the Mac')];
    const m = mergeProjects(mine, theirs, base);
    expect(doc(m.project, 'A').paras[0].runs[0].text).toBe('alpha, edited on the phone');
    expect(doc(m.project, 'B').paras[0].runs[0].text).toBe('beta, edited on the Mac');
    expect(m.took).toEqual(['B']);
    expect(m.project.root[0].children).toHaveLength(2);
  });
  it('keeps both when the same document changed in both and its paragraphs then are not known', () => {
    const start = proj();
    const base = baseOf(start);
    for (const n of Object.values(base.nodes)) delete n.q; // as saved by an older version
    const mine = structuredClone(start);
    const theirs = structuredClone(start);
    doc(mine, 'A').paras = [P('mine')];
    doc(theirs, 'A').paras = [P('theirs')];
    const m = mergeProjects(mine, theirs, base);
    const kids = m.project.root[0].children;
    expect(kids.map(k => k.paras[0].runs[0].text)).toEqual(['mine', 'theirs', 'beta']);
    expect(kids[1].title).toContain('from another device');
    expect(kids[1].versionOf).toBe(kids[0].id);
    expect(m.both).toEqual(['A']);
  });
  it('adds documents made there, after the sibling they followed; nothing changes when nothing did', () => {
    const start = proj();
    const base = baseOf(start);
    const theirs = structuredClone(start);
    theirs.root[0].children.splice(1, 0, makeNode('A2', 'doc', [P('new there')]));
    const m = mergeProjects(structuredClone(start), theirs, base);
    expect(m.project.root[0].children.map(k => k.title)).toEqual(['A', 'A2', 'B']);
    expect(mergeProjects(structuredClone(start), structuredClone(start), base).changed).toBe(false);
  });
  it('does not bring back a document deleted here, and keeps one deleted there', () => {
    const start = proj();
    const base = baseOf(start);
    const mine = structuredClone(start);
    const theirs = structuredClone(start);
    mine.root[0].children.pop(); // B deleted here
    theirs.root[0].children.shift(); // A deleted there
    const m = mergeProjects(mine, theirs, base);
    expect(m.project.root[0].children.map(k => k.title)).toEqual(['A']);
  });
});
