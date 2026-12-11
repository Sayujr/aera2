import { describe, expect, it } from 'vitest';
import { formatFrontMatter, parseFrontMatter } from './frontmatter';
import { mergeGhosts } from './ghosts';
import { plainPara } from '../model/util';
import type { Para } from '../model/types';
import { createMemoryAdapter } from './memoryAdapter';
import { syncMirror } from './mirror';
import { byTitle, sampleProject, trashOf } from './testFixtures';

describe('front matter', () => {
  it('round-trips awkward values', () => {
    const title = 'He said: "¿Qué?" — it’s 50% #done\nsecond line 🎉';
    const text = formatFrontMatter([['id', 'ABC'], ['title', title], ['synopsis', '']], ['tags:', '  - a', '  - b']) + '\nBody\n';
    const fm = parseFrontMatter(text);
    expect(fm.data).toEqual({ id: 'ABC', title });
    expect(fm.extra).toEqual(['tags:', '  - a', '  - b']);
    expect(fm.body).toBe('Body\n');
  });

  it('reads what people type by hand (plain, single-quoted, block scalars, CRLF, BOM)', () => {
    const fm = parseFrontMatter("﻿---\r\nid: X1\r\ntitle: 'It''s here'\r\nsynopsis: |\r\n  line one\r\n  line two\r\nlabel: Red # comment\r\naliases: [a, b]\r\n---\r\ntext");
    expect(fm.data).toEqual({ id: 'X1', title: "It's here", synopsis: 'line one\nline two', label: 'Red' });
    expect(fm.extra).toEqual(['aliases: [a, b]']);
    expect(fm.body).toBe('text');
  });

  it('treats files without front matter as all body', () => {
    expect(parseFrontMatter('Just text\n---\nmore')).toMatchObject({ present: false, body: 'Just text\n---\nmore' });
    expect(parseFrontMatter('---\nunterminated')).toMatchObject({ present: false });
  });
});

const P = (text: string, ghost = ''): Para => plainPara(text, 0, ghost);
const show = (ps: Para[]) => ps.map(p => `${p.runs.map(r => r.text).join('')}|${p.ghost}`);

describe('ghost merge', () => {
  it('keeps ghosts on unchanged paragraphs when others are inserted or deleted', () => {
    const old = [P('A', 'gA'), P('B', 'gB'), P('C', 'gC')];
    expect(show(mergeGhosts(old, [P('New'), P('A'), P('C')]))).toEqual(['New|', 'A|gA', '|gB', 'C|gC']);
  });
  it('an edited paragraph keeps its ghost', () => {
    expect(show(mergeGhosts([P('A', 'gA'), P('B', 'gB')], [P('A'), P('B edited')]))).toEqual(['A|gA', 'B edited|gB']);
  });
  it('ghost-only paragraphs stay after the paragraph they followed', () => {
    const old = [P('A'), P('', 'only ghost'), P('B')];
    expect(show(mergeGhosts(old, [P('Z'), P('A'), P('B')]))).toEqual(['Z|', 'A|', '|only ghost', 'B|']);
  });
  it('without ghosts returns the incoming paragraphs unchanged', () => {
    const inc = [P('x')];
    expect(mergeGhosts([P('a')], inc)).toBe(inc);
  });
});

describe('mirror extras', () => {
  it('imports a label change and a renamed folder', async () => {
    const fs = createMemoryAdapter();
    const r1 = await syncMirror(sampleProject(), fs, null);
    const path = '01 Draft/01 Part One/01 Chapter 1.md';
    fs.writeText(path, fs.readText(path).replace('synopsis: "Opening"', 'synopsis: "Opening"\nlabel: Blue'));
    fs.rename('01 Draft/01 Part One', '01 Draft/01 Book One');
    const r2 = await syncMirror(r1.project, fs, r1.state);
    expect(byTitle(r2.project, 'Chapter 1').labelId).toBe(3);
    expect(byTitle(r2.project, 'Book One').id).toBe(byTitle(r1.project, 'Part One').id);
    const r3 = await syncMirror(r2.project, fs, r2.state);
    expect(r3.report.lines).toEqual([]);
  });

  it('deleting only _folder.md does not trash the folder; it is recreated', async () => {
    const fs = createMemoryAdapter();
    const r1 = await syncMirror(sampleProject(), fs, null);
    await fs.remove('01 Draft/01 Part One/_folder.md');
    const r2 = await syncMirror(r1.project, fs, r1.state);
    expect(trashOf(r2.project).children).toHaveLength(0);
    expect(fs.paths()).toContain('01 Draft/01 Part One/_folder.md');
    expect(r2.report.new).toBe(0);
  });

  it('synopsis changed on both sides is a conflict that keeps both', async () => {
    const fs = createMemoryAdapter();
    const r1 = await syncMirror(sampleProject(), fs, null);
    const path = '01 Draft/01 Part One/01 Chapter 1.md';
    fs.writeText(path, fs.readText(path).replace('synopsis: "Opening"', 'synopsis: "Folder synopsis"'));
    const p2 = structuredClone(r1.project);
    byTitle(p2, 'Chapter 1').synopsis = 'App synopsis';
    const r2 = await syncMirror(p2, fs, r1.state);
    expect(r2.report.conflicts).toBe(1);
    expect(byTitle(r2.project, 'Chapter 1').synopsis).toBe('App synopsis');
    const copy = byTitle(r2.project, 'Part One').children[1];
    expect(copy.title).toMatch(/^Chapter 1 \(changed in folder \d{4}-\d{2}-\d{2}\)$/);
    expect(copy.synopsis).toBe('Folder synopsis');
  });
});
