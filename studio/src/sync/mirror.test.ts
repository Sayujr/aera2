import { describe, expect, it } from 'vitest';
import { createMemoryAdapter, type MemoryAdapter } from './memoryAdapter';
import { layoutProject, MirrorError, STATE_PATH, syncMirror, type SyncState } from './mirror';
import { parseFrontMatter } from './frontmatter';
import { byTitle, doc, findTitle, folder, sampleProject, text, trashOf } from './testFixtures';
import type { Project } from '../model/types';
import { plainPara } from '../model/util';

const NOW = new Date(2026, 11, 11, 14, 30);

async function setup(p: Project = sampleProject()) {
  const fs = createMemoryAdapter({ label: 'Mirror' });
  const r = await syncMirror(p, fs, null, { now: NOW });
  return { fs, project: r.project, state: r.state, first: r };
}
async function again(project: Project, fs: MemoryAdapter, state: SyncState | null) {
  return syncMirror(project, fs, state, { now: NOW });
}
const mdFiles = (fs: MemoryAdapter) => fs.paths().filter(p => p.endsWith('.md') && !p.startsWith('.review-studio'));
const fileOf = (_fs: MemoryAdapter, state: SyncState, id: string) => state.entries[id].path;
const edit = (project: Project, title: string, fn: (n: ReturnType<typeof byTitle>) => void): Project => {
  const p = structuredClone(project);
  fn(byTitle(p, title));
  return p;
};

describe('layout', () => {
  it('writes the binder as nested folders with ordering prefixes and front matter', async () => {
    const { fs, first } = await setup();
    expect(mdFiles(fs)).toEqual([
      '01 Draft/01 Part One/01 Chapter 1.md',
      '01 Draft/01 Part One/02 Chapter 2.md',
      '01 Draft/01 Part One/_folder.md',
      '01 Draft/02 García Márquez- “Cien años” 🎉.md',
      '01 Draft/_folder.md',
      '02 Research/01 Notes.md',
      '02 Research/_folder.md',
    ]);
    expect(first.report.written).toBe(7);
    const fm = parseFrontMatter(fs.readText('01 Draft/02 García Márquez- “Cien años” 🎉.md'));
    expect(fm.data.title).toBe('García Márquez: “Cien años” 🎉');
    expect(fm.body).toBe('Muchos años después, frente al pelotón… 😀\n');
    expect(parseFrontMatter(fs.readText('01 Draft/01 Part One/01 Chapter 1.md')).data.synopsis).toBe('Opening');
    expect(parseFrontMatter(fs.readText('01 Draft/_folder.md')).data.kind).toBe('folder');
    expect(fs.paths()).toContain(STATE_PATH);
  });

  it('turns a document with children into a folder with a 00 file', async () => {
    const p = sampleProject();
    byTitle(p, 'Notes').children.push(doc('Sub note', ['child']));
    const { fs } = await setup(p);
    expect(mdFiles(fs)).toContain('02 Research/01 Notes/00 Notes.md');
    expect(mdFiles(fs)).toContain('02 Research/01 Notes/01 Sub note.md');
  });

  it('handles / : ? in titles and duplicate sibling titles', async () => {
    const p = sampleProject();
    byTitle(p, 'Research').children.push(doc('What? Who/Why: Now', ['q']), doc('Notes', ['second notes']), doc('Notes', ['third']));
    const { fs, project } = await setup(p);
    expect(mdFiles(fs)).toEqual(expect.arrayContaining([
      '02 Research/02 What- Who-Why- Now.md', '02 Research/03 Notes.md', '02 Research/04 Notes.md',
    ]));
    // idempotent and titles survive the round trip
    fs.resetCounters();
    const r = await again(project, fs, null);
    expect(fs.writes).toBe(0);
    expect(r.project).toBe(project);
    expect(findTitle(r.project, 'What? Who/Why: Now')).toBeTruthy();
  });

  it('handles very deep nesting', async () => {
    const p = sampleProject();
    let cur = byTitle(p, 'Research');
    for (let i = 0; i < 40; i++) {
      const f = folder(`Level ${i} with a fairly long descriptive folder title`);
      cur.children.push(f);
      cur = f;
    }
    cur.children.push(doc('Bottom', ['deep text']));
    const { fs, project, state } = await setup(p);
    const bottom = byTitle(project, 'Bottom');
    const path = state.entries[bottom.id].path;
    expect(path.split('/').length).toBe(42);
    expect(path.length).toBeLessThan(1024);
    // edit the deep file externally
    fs.writeText(path, fs.readText(path).replace('deep text', 'deeper text'));
    const r = await again(project, fs, state);
    expect(text(byTitle(r.project, 'Bottom'))).toBe('deeper text');
    fs.resetCounters();
    await again(r.project, fs, r.state);
    expect(fs.writes).toBe(0);
  });
});

describe('idempotence', () => {
  it('a second sync with no changes writes nothing and returns the same project', async () => {
    const { fs, project, state } = await setup();
    fs.resetCounters();
    const r = await again(project, fs, state);
    expect(fs.writes).toBe(0);
    expect(fs.removes).toBe(0);
    expect(r.project).toBe(project);
    expect(r.report.lines).toEqual([]);
    // also without passing the state (read from the folder)
    const r2 = await again(project, fs, null);
    expect(fs.writes).toBe(0);
    expect(r2.project).toBe(project);
  });
});

describe('app -> folder', () => {
  it('writes only the changed document', async () => {
    const { fs, project, state } = await setup();
    const p2 = edit(project, 'Chapter 2', n => (n.paras = [plainPara('Evening came.')]));
    fs.resetCounters();
    const r = await again(p2, fs, state);
    expect(r.report.written).toBe(1);
    expect(fs.writes).toBe(2); // the file + the state
    expect(fs.readText('01 Draft/01 Part One/02 Chapter 2.md')).toContain('Evening came.');
  });

  it('renames and moves files when the app renames/moves nodes', async () => {
    const { fs, project, state } = await setup();
    const p2 = structuredClone(project);
    const ch1 = byTitle(p2, 'Chapter 1');
    ch1.title = 'Prologue';
    const part = byTitle(p2, 'Part One');
    part.children.splice(part.children.indexOf(ch1), 1);
    byTitle(p2, 'Research').children.unshift(ch1);
    const r = await again(p2, fs, state);
    expect(mdFiles(fs)).toContain('02 Research/01 Prologue.md');
    expect(mdFiles(fs)).toContain('02 Research/02 Notes.md');
    expect(mdFiles(fs)).toContain('01 Draft/01 Part One/01 Chapter 2.md');
    expect(mdFiles(fs)).not.toContain('01 Draft/01 Part One/01 Chapter 1.md');
    fs.resetCounters();
    await again(r.project, fs, r.state);
    expect(fs.writes).toBe(0);
  });

  it('a document gaining children becomes a folder with a 00 file, and back again', async () => {
    const { fs, project, state } = await setup();
    const p2 = edit(project, 'Chapter 2', n => n.children.push(doc('Scene A', ['scene text'])));
    const r = await again(p2, fs, state);
    expect(mdFiles(fs)).toEqual(expect.arrayContaining(['01 Draft/01 Part One/02 Chapter 2/00 Chapter 2.md', '01 Draft/01 Part One/02 Chapter 2/01 Scene A.md']));
    expect(mdFiles(fs)).not.toContain('01 Draft/01 Part One/02 Chapter 2.md');
    fs.resetCounters();
    const r2 = await again(r.project, fs, r.state);
    expect(fs.writes).toBe(0);
    // move the scene out in Finder: the stack becomes a plain document again
    fs.rename('01 Draft/01 Part One/02 Chapter 2/01 Scene A.md', '01 Draft/01 Part One/03 Scene A.md');
    const r3 = await again(r2.project, fs, r2.state);
    expect(byTitle(r3.project, 'Part One').children.map(c => c.title)).toEqual(['Chapter 1', 'Chapter 2', 'Scene A']);
    expect(mdFiles(fs)).toContain('01 Draft/01 Part One/02 Chapter 2.md');
    expect(fs.dirs()).not.toContain('01 Draft/01 Part One/02 Chapter 2');
    expect(text(byTitle(r3.project, 'Chapter 2'))).toBe('Morning came.');
  });

  it('never writes ghost text to .md files but keeps it in the app', async () => {
    const p = sampleProject();
    const ch = byTitle(p, 'Chapter 1');
    ch.paras = [
      { runs: [{ text: 'Visible one.' }], level: 0, ghost: 'GHOST-ALPHA old draft' },
      { runs: [], level: 0, ghost: 'GHOST-BETA only ghost' },
      { runs: [{ text: 'Visible two.' }], level: 0, ghost: 'GHOST-GAMMA' },
    ];
    const { fs, project, state } = await setup(p);
    for (const path of mdFiles(fs)) expect(fs.readText(path)).not.toMatch(/GHOST/);
    expect(fs.readText(STATE_PATH)).not.toMatch(/GHOST/);
    // external edit of the second paragraph keeps ghosts where text is unchanged / edited in place
    const path = fileOf(fs, state, ch.id);
    fs.writeText(path, fs.readText(path).replace('Visible two.', 'Visible two, revised.'));
    const r = await again(project, fs, state);
    const paras = byTitle(r.project, 'Chapter 1').paras;
    expect(paras.map(x => x.ghost)).toEqual(['GHOST-ALPHA old draft', 'GHOST-BETA only ghost', 'GHOST-GAMMA']);
    expect(paras[2].runs[0].text).toBe('Visible two, revised.');
    for (const f of mdFiles(fs)) expect(fs.readText(f)).not.toMatch(/GHOST/);
  });
});

describe('folder -> app', () => {
  it('imports an external edit with Windows line endings', async () => {
    const { fs, project, state } = await setup();
    const id = byTitle(project, 'Chapter 1').id;
    const path = fileOf(fs, state, id);
    const fm = parseFrontMatter(fs.readText(path));
    const crlf = `---\r\nid: ${id}\r\ntitle: "Chapter 1"\r\nsynopsis: "New synopsis"\r\n---\r\n\r\nFirst line\r\nwrapped.\r\n\r\n# A heading\r\n\r\nLast *para*.\r\n`;
    expect(fm.data.id).toBe(id);
    fs.writeText(path, crlf);
    const r = await again(project, fs, state);
    const n = byTitle(r.project, 'Chapter 1');
    expect(r.report.imported).toBe(1);
    expect(n.synopsis).toBe('New synopsis');
    expect(n.paras.map(p => p.runs.map(x => x.text).join(''))).toEqual(['First line wrapped.', 'A heading', 'Last para.']);
    expect(n.paras[1].level).toBe(1);
    expect(n.paras[2].runs[1]).toEqual({ text: 'para', i: true });
    expect(JSON.stringify(n.paras)).not.toContain('\r');
    // the user's file is left as they wrote it, and the next sync is a no-op
    expect(fs.readText(path)).toBe(crlf);
    fs.resetCounters();
    await again(r.project, fs, r.state);
    expect(fs.writes).toBe(0);
  });

  it('a line-ending-only change imports nothing', async () => {
    const { fs, project, state } = await setup();
    const path = fileOf(fs, state, byTitle(project, 'Chapter 1').id);
    fs.writeText(path, fs.readText(path).replace(/\n/g, '\r\n'));
    const r = await again(project, fs, state);
    expect(r.report.imported).toBe(0);
    expect(r.project).toBe(project);
  });

  it('follows a file renamed externally (title from the new name)', async () => {
    const { fs, project, state } = await setup();
    fs.rename('01 Draft/01 Part One/02 Chapter 2.md', '01 Draft/01 Part One/02 The Dawn.md');
    const r = await again(project, fs, state);
    const n = findTitle(r.project, 'The Dawn')!;
    expect(n).toBeTruthy();
    expect(n.id).toBe(byTitle(project, 'Chapter 2').id);
    expect(parseFrontMatter(fs.readText('01 Draft/01 Part One/02 The Dawn.md')).data.title).toBe('The Dawn');
    fs.resetCounters();
    await again(r.project, fs, r.state);
    expect(fs.writes).toBe(0);
  });

  it('takes a title edited in the front matter', async () => {
    const { fs, project, state } = await setup();
    const path = '01 Draft/01 Part One/02 Chapter 2.md';
    fs.writeText(path, fs.readText(path).replace('title: "Chapter 2"', 'title: "Chapter Two: Dawn?"'));
    const r = await again(project, fs, state);
    expect(findTitle(r.project, 'Chapter Two: Dawn?')).toBeTruthy();
    expect(mdFiles(fs)).toContain('01 Draft/01 Part One/02 Chapter Two- Dawn-.md');
  });

  it('reorders when a prefix is changed externally', async () => {
    const { fs, project, state } = await setup();
    fs.rename('01 Draft/01 Part One/02 Chapter 2.md', '01 Draft/01 Part One/01 Chapter 2.md');
    fs.rename('01 Draft/01 Part One/01 Chapter 1.md', '01 Draft/01 Part One/02 Chapter 1.md');
    const r = await again(project, fs, state);
    expect(byTitle(r.project, 'Part One').children.map(c => c.title)).toEqual(['Chapter 2', 'Chapter 1']);
  });

  it('follows a folder moved externally, children included', async () => {
    const { fs, project, state } = await setup();
    fs.rename('01 Draft/01 Part One', '02 Research/02 Part One');
    const r = await again(project, fs, state);
    const research = byTitle(r.project, 'Research');
    expect(research.children.map(c => c.title)).toEqual(['Notes', 'Part One']);
    expect(byTitle(r.project, 'Part One').children.map(c => c.title)).toEqual(['Chapter 1', 'Chapter 2']);
    expect(byTitle(r.project, 'Draft').children.map(c => c.title)).toEqual(['García Márquez: “Cien años” 🎉']);
    expect(r.report.moved).toBeGreaterThan(0);
    expect(r.report.trashed).toBe(0);
    expect(mdFiles(fs)).toContain('01 Draft/01 García Márquez- “Cien años” 🎉.md');
    fs.resetCounters();
    await again(r.project, fs, r.state);
    expect(fs.writes).toBe(0);
  });

  it('adds new files and folders without ids under the right parent', async () => {
    const { fs, project, state } = await setup();
    fs.writeText('01 Draft/01 Part One/03 Brand new.md', 'Written in Obsidian.\n');
    fs.writeText('02 Research/Ideas/Idea one.md', '---\ntags: [x, y]\n---\nAn idea.\n');
    fs.writeText('Loose note.md', 'Top level.');
    const r = await again(project, fs, state);
    expect(r.report.new).toBe(4);
    expect(byTitle(r.project, 'Part One').children.map(c => c.title)).toEqual(['Chapter 1', 'Chapter 2', 'Brand new']);
    const ideas = byTitle(r.project, 'Ideas');
    expect(ideas.kind).toBe('folder');
    expect(ideas.children.map(c => c.title)).toEqual(['Idea one']);
    expect(findTitle(r.project, 'Loose note')).toBeTruthy();
    // files now carry ids; unknown front matter keys survive
    const fm = parseFrontMatter(fs.readText('01 Draft/01 Part One/03 Brand new.md'));
    expect(fm.data.id).toBe(byTitle(r.project, 'Brand new').id);
    expect(mdFiles(fs)).toContain('02 Research/02 Ideas/01 Idea one.md');
    expect(fs.readText('02 Research/02 Ideas/01 Idea one.md')).toContain('tags: [x, y]');
    expect(fs.paths()).not.toContain('02 Research/Ideas/Idea one.md');
    fs.resetCounters();
    const r2 = await again(r.project, fs, r.state);
    expect(fs.writes).toBe(0);
    expect(r2.report.new).toBe(0);
  });

  it('treats a duplicated file (same id) as a new node', async () => {
    const { fs, project, state } = await setup();
    fs.writeText('01 Draft/01 Part One/02 Chapter 2 copy.md', fs.readText('01 Draft/01 Part One/02 Chapter 2.md'));
    const r = await again(project, fs, state);
    expect(r.report.new).toBe(1);
    const titles = byTitle(r.project, 'Part One').children.map(c => c.title);
    expect(titles).toContain('Chapter 2');
    expect(titles).toContain('Chapter 2 copy');
    const ids = byTitle(r.project, 'Part One').children.map(c => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps the node id when the front matter is stripped but the file stays put', async () => {
    const { fs, project, state } = await setup();
    const path = '01 Draft/01 Part One/02 Chapter 2.md';
    fs.writeText(path, 'Morning came, plainly.\n');
    const r = await again(project, fs, state);
    expect(r.report.new).toBe(0);
    expect(text(byTitle(r.project, 'Chapter 2'))).toBe('Morning came, plainly.');
    expect(parseFrontMatter(fs.readText(path)).data.id).toBe(byTitle(project, 'Chapter 2').id);
  });
});

describe('conflicts', () => {
  it('both sides changed: keeps the app version and adds the folder version as a sibling', async () => {
    const { fs, project, state } = await setup();
    const id = byTitle(project, 'Chapter 2').id;
    const path = fileOf(fs, state, id);
    fs.writeText(path, fs.readText(path).replace('Morning came.', 'Folder morning.'));
    const p2 = edit(project, 'Chapter 2', n => (n.paras = [plainPara('App morning.')]));
    const r = await again(p2, fs, state);
    expect(r.report.conflicts).toBe(1);
    const part = byTitle(r.project, 'Part One');
    expect(part.children.map(c => c.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 2 (changed in folder 2026-12-11)']);
    expect(text(part.children[1])).toBe('App morning.');
    expect(text(part.children[2])).toBe('Folder morning.');
    expect(fs.readText(path)).toContain('App morning.');
    const copyFile = mdFiles(fs).find(f => f.includes('changed in folder'))!;
    expect(fs.readText(copyFile)).toContain('Folder morning.');
    fs.resetCounters();
    await again(r.project, fs, r.state);
    expect(fs.writes).toBe(0);
  });

  it('same edit on both sides is not a conflict', async () => {
    const { fs, project, state } = await setup();
    const path = '01 Draft/01 Part One/02 Chapter 2.md';
    fs.writeText(path, fs.readText(path).replace('Morning came.', 'Same.'));
    const p2 = edit(project, 'Chapter 2', n => (n.paras = [plainPara('Same.')]));
    const r = await again(p2, fs, state);
    expect(r.report.conflicts).toBe(0);
  });

  it('app rename + folder text edit merge without conflict', async () => {
    const { fs, project, state } = await setup();
    const path = '01 Draft/01 Part One/02 Chapter 2.md';
    fs.writeText(path, fs.readText(path).replace('Morning came.', 'Folder text.'));
    const p2 = edit(project, 'Chapter 2', n => (n.title = 'Chapter Two'));
    const r = await again(p2, fs, state);
    expect(r.report.conflicts).toBe(0);
    const n = byTitle(r.project, 'Chapter Two');
    expect(text(n)).toBe('Folder text.');
    expect(fs.readText('01 Draft/01 Part One/02 Chapter Two.md')).toContain('Folder text.');
  });

  it('moved in both places: the app placement wins', async () => {
    const { fs, project, state } = await setup();
    fs.rename('01 Draft/01 Part One/02 Chapter 2.md', '02 Research/02 Chapter 2.md');
    const p2 = structuredClone(project);
    const ch2 = byTitle(p2, 'Chapter 2');
    const part = byTitle(p2, 'Part One');
    part.children.splice(part.children.indexOf(ch2), 1);
    byTitle(p2, 'Draft').children.push(ch2);
    const r = await again(p2, fs, state);
    expect(byTitle(r.project, 'Draft').children.map(c => c.title)).toContain('Chapter 2');
    expect(mdFiles(fs)).toContain('01 Draft/03 Chapter 2.md');
    expect(mdFiles(fs)).not.toContain('02 Research/02 Chapter 2.md');
  });
});

describe('deletions', () => {
  it('file deleted in the folder (app unchanged) moves the node to Trash', async () => {
    const { fs, project, state } = await setup();
    await fs.remove('01 Draft/01 Part One/02 Chapter 2.md');
    const r = await again(project, fs, state);
    expect(r.report.trashed).toBe(1);
    expect(trashOf(r.project).children.map(c => c.title)).toEqual(['Chapter 2']);
    expect(text(trashOf(r.project).children[0])).toBe('Morning came.');
    fs.resetCounters();
    await again(r.project, fs, r.state);
    expect(fs.writes).toBe(0);
  });

  it('folder deleted in the folder moves the whole subtree to Trash once', async () => {
    const { fs, project, state } = await setup();
    await fs.remove('01 Draft/01 Part One');
    const r = await again(project, fs, state);
    expect(r.report.trashed).toBe(1);
    const t = trashOf(r.project).children;
    expect(t.map(c => c.title)).toEqual(['Part One']);
    expect(t[0].children.map(c => c.title)).toEqual(['Chapter 1', 'Chapter 2']);
  });

  it('file deleted in the folder but edited in the app is recreated', async () => {
    const { fs, project, state } = await setup();
    await fs.remove('01 Draft/01 Part One/02 Chapter 2.md');
    const p2 = edit(project, 'Chapter 2', n => (n.paras = [plainPara('Edited in app.')]));
    const r = await again(p2, fs, state);
    expect(r.report.trashed).toBe(0);
    expect(fs.readText('01 Draft/01 Part One/02 Chapter 2.md')).toContain('Edited in app.');
  });

  it('node deleted in the app moves its file to .review-studio/removed/<date>/', async () => {
    const { fs, project, state } = await setup();
    const p2 = structuredClone(project);
    const part = byTitle(p2, 'Part One');
    part.children = part.children.filter(c => c.title !== 'Chapter 1');
    const r = await again(p2, fs, state);
    expect(r.report.archived).toBe(1);
    expect(fs.paths()).toContain('.review-studio/removed/2026-12-11/01 Draft/01 Part One/01 Chapter 1.md');
    expect(fs.readText('.review-studio/removed/2026-12-11/01 Draft/01 Part One/01 Chapter 1.md')).toContain('It was a dark night.');
    expect(mdFiles(fs)).toContain('01 Draft/01 Part One/01 Chapter 2.md');
    expect(mdFiles(fs).some(f => f.includes('Chapter 1'))).toBe(false);
  });

  it('node trashed in the app (folder) archives all files and removes the emptied folder', async () => {
    const { fs, project, state } = await setup();
    const p2 = structuredClone(project);
    const draft = byTitle(p2, 'Draft');
    const part = byTitle(p2, 'Part One');
    draft.children = draft.children.filter(c => c !== part);
    trashOf(p2).children.push(part);
    const r = await again(p2, fs, state);
    expect(r.report.archived).toBe(3);
    expect(fs.dirs()).not.toContain('01 Draft/01 Part One');
    expect(fs.paths().filter(p => p.startsWith('.review-studio/removed/'))).toHaveLength(3);
  });

  it('keeps a folder that holds other (non-.md) files', async () => {
    const { fs, project, state } = await setup();
    fs.writeText('01 Draft/01 Part One/cover.png', 'PNG');
    const p2 = structuredClone(project);
    const draft = byTitle(p2, 'Draft');
    draft.children = draft.children.filter(c => c.title !== 'Part One');
    const r = await again(p2, fs, state);
    expect(fs.paths()).toContain('01 Draft/01 Part One/cover.png');
    expect(r.report.lines.join('\n')).toMatch(/contains other files/);
  });

  it('a file edited after its node was trashed in the app restores the node', async () => {
    const { fs, project, state } = await setup();
    const path = '01 Draft/01 Part One/02 Chapter 2.md';
    fs.writeText(path, fs.readText(path).replace('Morning came.', 'Morning came, edited.'));
    const p2 = structuredClone(project);
    const part = byTitle(p2, 'Part One');
    const ch2 = part.children.pop()!;
    trashOf(p2).children.push(ch2);
    const r = await again(p2, fs, state);
    expect(r.report.restored).toBe(1);
    expect(byTitle(r.project, 'Part One').children.map(c => c.title)).toEqual(['Chapter 1', 'Chapter 2']);
    expect(text(byTitle(r.project, 'Chapter 2'))).toBe('Morning came, edited.');
    expect(trashOf(r.project).children).toHaveLength(0);
  });
});

describe('unicode and platform quirks', () => {
  it('treats NFD file names (macOS) as the same file', async () => {
    const { fs, project, state } = await setup();
    const nfcPath = '01 Draft/02 García Márquez- “Cien años” 🎉.md';
    fs.rename(nfcPath, nfcPath.normalize('NFD'));
    fs.resetCounters();
    const r = await again(project, fs, state);
    expect(fs.writes).toBe(0);
    expect(r.project).toBe(project);
  });

  it('round-trips curly quotes, emoji and accents edited externally', async () => {
    const { fs, project, state } = await setup();
    const path = '01 Draft/02 García Márquez- “Cien años” 🎉.md';
    fs.writeText(path, fs.readText(path).replace('😀', '😀 “¡Sí!” — ‘ok’ 👩‍👩‍👧'));
    const r = await again(project, fs, state);
    expect(text(byTitle(r.project, 'García Márquez: “Cien años” 🎉'))).toBe('Muchos años después, frente al pelotón… 😀 “¡Sí!” — ‘ok’ 👩‍👩‍👧');
  });

  it('a wiped folder (state file gone) never sends nodes to the Trash', async () => {
    const { fs, project, state } = await setup();
    for (const f of fs.paths()) await fs.remove(f);
    const r = await again(project, fs, state);
    expect(r.report.trashed).toBe(0);
    expect(mdFiles(fs)).toHaveLength(7);
  });

  it('refuses a folder that mirrors another project', async () => {
    const { fs } = await setup();
    const other = { ...sampleProject(), id: 'OTHER' };
    await expect(syncMirror(other, fs, null)).rejects.toBeInstanceOf(MirrorError);
  });

  it('adopts an existing folder of Markdown on first sync', async () => {
    const fs = createMemoryAdapter();
    fs.writeText('Book/01 One.md', 'First.');
    fs.writeText('Book/02 Two.md', 'Second.');
    const p: Project = { ...sampleProject(), root: [] };
    const r = await syncMirror(p, fs, null, { now: NOW });
    expect(r.project.root.map(n => n.title)).toEqual(['Book']);
    expect(r.project.root[0].children.map(n => n.title)).toEqual(['One', 'Two']);
    expect(layoutProject(r.project).map(x => x.path)).toEqual(['01 Book/_folder.md', '01 Book/01 One.md', '01 Book/02 Two.md']);
    expect(fs.paths().filter(x => x.endsWith('.md'))).toEqual(['01 Book/01 One.md', '01 Book/02 Two.md', '01 Book/_folder.md']);
  });
});
