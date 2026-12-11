import { describe, expect, it } from 'vitest';
import { buildFolderTree } from './folderTree';
import { GHOST_MARKER, makeFixtureProject } from './fixtures';
import { rtfToParas } from './rtf';

describe('buildFolderTree', () => {
  const p = makeFixtureProject();

  it('mirrors the binder with numbered names; a document with children becomes a folder with its own text first', () => {
    const files = buildFolderTree(p.root, 'md');
    expect(files.map(f => f.path)).toEqual([
      '01 Manuscript/01 Part One/01 Chapter One- Arrival.md',
      '01 Manuscript/01 Part One/02 Chapter Two/00 Chapter Two.md',
      '01 Manuscript/01 Part One/02 Chapter Two/01 Scene 2.1.md',
      '01 Manuscript/01 Part One/03 Cut Scene.md',
      '02 Research/01 Notes on Colombia.md',
    ]);
    const ch1 = files[0].data as string;
    expect(ch1).toContain('# The Arrival');
    expect(ch1).toContain('*Cien años de soledad*');
    expect(ch1).toContain('**very**');
  });

  it('skips Trash and never writes ghost text, synopsis or notes into the text', () => {
    for (const fmt of ['md', 'rtf', 'txt'] as const) {
      const all = buildFolderTree(p.root, fmt).map(f => f.data as string).join('\n');
      expect(all).not.toContain(GHOST_MARKER);
      expect(all).not.toContain('TRASHEDTEXT');
      expect(all).not.toContain('Check the dates');
    }
  });

  it('writes valid RTF and plain text with one paragraph per line', () => {
    const rtf = buildFolderTree(p.root, 'rtf');
    expect(rtfToParas(rtf[0].data as string)[0].runs[0].text).toBe('The Arrival');
    const txt = buildFolderTree(p.root, 'txt');
    expect((txt[1].data as string)).toBe('Chapter two has its own opening text.\nSecond line.\n');
  });

  it('can write synopsis and notes as sidecars, under a root folder', () => {
    const files = buildFolderTree(p.root[0].children, 'md', { sidecars: true, root: 'Sample Novel' });
    const paths = files.map(f => f.path);
    expect(paths).toContain('Sample Novel/01 Part One/01 Chapter One- Arrival.synopsis.txt');
    expect(paths).toContain('Sample Novel/01 Part One/01 Chapter One- Arrival.notes.txt');
    expect(paths).toContain('Sample Novel/01 Part One/02 Chapter Two/01 Scene 2.1.synopsis.txt');
  });
});
