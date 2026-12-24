import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { Project } from '../model/types';
import { makeNode, paraText } from '../model/util';
import { buildScriv } from './scriv';
import { scrivFilesFromZip, scrivToProject } from './scrivIn';

function proj(): Project {
  const a = makeNode('Chapter & One', 'doc', [
    { runs: [{ text: 'A heading' }], level: 1, ghost: '' },
    { runs: [{ text: 'Plain, ' }, { text: 'italic', i: true }, { text: ' and “curly” — text.' }], level: 0, ghost: 'faded text that must not travel' },
  ]);
  a.synopsis = 'What happens';
  a.notes = 'Check page 12';
  a.labelId = 1;
  const sub = makeNode('Part', 'folder', [], { children: [makeNode('Inner', 'doc', [{ runs: [{ text: 'Inner text' }], level: 0, ghost: '' }])] });
  const draft = makeNode('Draft', 'folder', [], { special: 'draft', children: [a, sub] });
  const research = makeNode('Research', 'folder', [], { special: 'research', children: [makeNode('Notes', 'doc', [{ runs: [{ text: 'A note' }], level: 0, ghost: '' }])] });
  return { id: 'p', name: 'Dissertation', labels: [{ id: 0, name: 'Red', color: '#b23b3b' }, { id: 1, name: 'Blue', color: '#3b6fb2' }], root: [draft, research, makeNode('Trash', 'folder', [], { special: 'trash' })], modified: '' };
}

describe('bringing a Scrivener project in', () => {
  it('reads back what the export writes: binder, text, notes, synopsis, labels', () => {
    const files = buildScriv(proj(), { name: 'Dissertation' });
    const zip = zipSync(Object.fromEntries(files.map(f => [f.path, typeof f.data === 'string' ? strToU8(f.data) : f.data])));
    const r = scrivToProject(scrivFilesFromZip(zip));
    const p = r.project;
    expect(p.name).toBe('Dissertation');
    expect(p.root.map(n => n.special)).toEqual(['draft', 'research', 'trash']);
    const [a, part] = p.root[0].children;
    expect(a.title).toBe('Chapter & One');
    expect(a.paras.map(x => [x.level, paraText(x)])).toEqual([
      [1, 'A heading'],
      [0, 'Plain, italic and “curly” — text.'],
    ]);
    expect(a.paras[1].runs.find(x => x.i)?.text).toBe('italic');
    expect(a.paras.every(x => !x.ghost)).toBe(true);
    expect(a.synopsis).toBe('What happens');
    expect(a.notes).toBe('Check page 12');
    expect(a.labelId).toBe(1);
    expect(p.labels.find(l => l.id === 1)?.name).toBe('Blue');
    expect(part.kind).toBe('folder');
    expect(paraText(part.children[0].paras[0])).toBe('Inner text');
    expect(paraText(p.root[1].children[0].paras[0])).toBe('A note');
    expect(r.docs).toBe(3);
  });
  it('finds the project inside an outer folder, reads Scrivener 2 files, and says so when there is none', () => {
    const x = `<?xml version="1.0"?><ScrivenerProject><Binder><BinderItem ID="3" Type="DraftFolder"><Title>Draft</Title><Children><BinderItem ID="7" Type="Text"><Title>Old one</Title></BinderItem><BinderItem ID="8" Type="Image"><Title>Photo</Title></BinderItem></Children></BinderItem></Binder></ScrivenerProject>`;
    const zip = zipSync({ 'Backups/Old.scriv/Old.scrivx': strToU8(x), 'Backups/Old.scriv/Files/Docs/7.rtf': strToU8('{\\rtf1\\ansi Hello there\\par}'), '__MACOSX/Backups/._Old.scriv': strToU8('x') });
    const r = scrivToProject(scrivFilesFromZip(zip));
    expect(r.project.name).toBe('Old');
    expect(paraText(r.project.root[0].children[0].paras[0])).toBe('Hello there');
    expect(r.skipped).toEqual(['Photo']);
    expect(() => scrivFilesFromZip(zipSync({ 'a.txt': strToU8('x') }))).toThrow(/no .scrivx/i);
  });
});
