import { describe, expect, it, vi } from 'vitest';
import type { FolderAdapter, FolderEntry } from '../sync/adapter';
import { GHOST, makeProject, node } from './testFixtures';

vi.mock('../export/html', () => ({ parasToHtml: () => '<p></p>', compileHtml: () => '<p></p>' }));
vi.mock('../export/docx', () => ({
  buildDocx: async (nodes: any[], opts: any) => new TextEncoder().encode(`DOCX:${opts.title}:${JSON.stringify(nodes)}`),
}));
vi.mock('../export/scriv', () => ({ buildScriv: (_p: any, opts: any) => [{ path: `${opts.name}.scriv/a`, data: 'a' }] }));
vi.mock('../export/zip', () => ({ zipFiles: () => new Uint8Array([80, 75]) }));

import { looksLikeDriveFolder, sendToDriveFolder, suggestDriveDesktopPath } from './desktopFolder';

function memAdapter(): FolderAdapter & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const enc = new TextEncoder();
  return {
    label: 'My Drive',
    files,
    async list(): Promise<FolderEntry[]> { return []; },
    async read(p) { return files.get(p)!; },
    async write(p, d) { files.set(p, typeof d === 'string' ? enc.encode(d) : d); },
    async remove(p) { files.delete(p); },
    async exists(p) { return [...files.keys()].some(k => k === p || k.startsWith(p + '/')); },
  };
}

const now = new Date(2026, 11, 11, 14, 30);

describe('sendToDriveFolder', () => {
  it('mode docs writes one .docx per document in the same tree, with a disk-safe export name', async () => {
    const { project, part } = makeProject();
    const a = memAdapter();
    const res = await sendToDriveFolder(project, [part.id], { kind: 'docs' }, a, { now });
    expect(res.folderPath).toBe('Review Studio/Part One — 2026-12-11 14-30');
    expect([...a.files.keys()]).toEqual([
      'Review Studio/Part One — 2026-12-11 14-30/Part One/Chapter 1.docx',
      'Review Studio/Part One — 2026-12-11 14-30/Part One/Chapter 2/Chapter 2.docx',
      'Review Studio/Part One — 2026-12-11 14-30/Part One/Chapter 2/Scene- A.docx',
    ]);
    // each .docx holds only its own document (children go in their own files)
    const ch2 = new TextDecoder().decode(a.files.get(res.files[1].path));
    expect(ch2).toContain('"children":[]');
    expect(ch2).toContain('"includeInCompile":true');
    for (const d of a.files.values()) expect(new TextDecoder().decode(d)).not.toContain(GHOST);
  });

  it('never overwrites an earlier send in the same minute', async () => {
    const { project, ch1 } = makeProject();
    const a = memAdapter();
    await sendToDriveFolder(project, [ch1.id], { kind: 'docs' }, a, { now });
    const r2 = await sendToDriveFolder(project, [ch1.id], { kind: 'docs' }, a, { now });
    expect(r2.folderPath).toBe('Review Studio/Chapter 1 — 2026-12-11 14-30 (2)');
    expect(a.files.size).toBe(2);
  });

  it('compiled writes one .docx; files/md and scriv work too', async () => {
    const { project, part } = makeProject();
    const a = memAdapter();
    await sendToDriveFolder(project, [part.id], { kind: 'compiled' }, a, { now, rootFolderName: 'Backups' });
    await sendToDriveFolder(project, [part.id], { kind: 'files', format: 'scriv' }, a, { now, rootFolderName: 'Backups' });
    await sendToDriveFolder(project, [part.id], { kind: 'files', format: 'md', single: true }, a, { now, rootFolderName: 'Backups' });
    expect([...a.files.keys()]).toEqual([
      'Backups/Part One — 2026-12-11 14-30/Part One.docx',
      'Backups/Part One — 2026-12-11 14-30 (2)/yesteryear.scriv.zip',
      'Backups/Part One — 2026-12-11 14-30 (3)/Part One.md',
    ]);
    const md = new TextDecoder().decode(a.files.get('Backups/Part One — 2026-12-11 14-30 (3)/Part One.md'));
    expect(md).toBe('# Part One\n\n## Chapter 1\n\nIt was a dark night.\n\n*italic* **bold**\n\n## Chapter 2\n\n# Chapter two intro\n\n### Scene: A\n\nScene text\n');
  });

  it('gives same-named siblings unique names (case-insensitive, like macOS)', async () => {
    const { project } = makeProject();
    const f = node('F', 'folder', [], [node('Note', 'doc'), node('note', 'doc'), node('Note', 'doc')]);
    project.root.unshift(f);
    const a = memAdapter();
    await sendToDriveFolder(project, [f.id], { kind: 'files', format: 'md' }, a, { now });
    expect([...a.files.keys()].map(k => k.split('/').pop())).toEqual(['Note.md', 'note (2).md', 'Note (3).md']);
  });

  it('suggests where Drive for desktop lives', () => {
    expect(suggestDriveDesktopPath('mac')).toContain('~/Library/CloudStorage/GoogleDrive-');
    expect(suggestDriveDesktopPath('windows')).toContain('My Drive');
    expect(looksLikeDriveFolder('/Users/a/Library/CloudStorage/GoogleDrive-a@gmail.com/My Drive')).toBe(true);
    expect(looksLikeDriveFolder('/Users/a/Documents')).toBe(false);
  });
});
