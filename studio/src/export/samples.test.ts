/// <reference types="node" />
// Writes every export of the fixture project to samples/ so they can be opened by hand
// (samples/Sample.scriv in Scrivener 3 for Mac, the .docx in Word/Pages, the folders via
// Scrivener's File > Import > Files...).
import { describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OutFile } from '../model/types';
import { buildDocx } from './docx';
import { buildFolderTree } from './folderTree';
import { GHOST_MARKER, makeFixtureProject } from './fixtures';
import { compileHtml } from './html';
import { buildScriv } from './scriv';
import { zipFiles } from './zip';

// `UPDATE_SAMPLES=1 npx vitest run src/export` rewrites samples/; an ordinary run leaves the repository alone.
const OUT = process.env.UPDATE_SAMPLES ? fileURLToPath(new URL('../../samples', import.meta.url)) : mkdtempSync(join(tmpdir(), 'escritoire-samples-'));

function writeAll(files: OutFile[], under = ''): void {
  for (const f of files) {
    const target = join(OUT, under, f.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, f.data);
  }
}

describe('sample files', () => {
  it('writes samples/Sample.scriv, its zip, and the other exports', async () => {
    const project = makeFixtureProject();
    for (const old of ['Sample.scriv', 'Sample folders (md)', 'Sample folders (rtf)']) rmSync(join(OUT, old), { recursive: true, force: true });

    const scriv = buildScriv(project, { name: 'Sample' });
    writeAll(scriv);
    writeFileSync(join(OUT, 'Sample.scriv.zip'), zipFiles(scriv));

    writeAll(buildFolderTree(project.root, 'md', { root: 'Sample folders (md)' }));
    writeAll(buildFolderTree(project.root, 'rtf', { root: 'Sample folders (rtf)' }));
    writeFileSync(join(OUT, 'Sample.html'), compileHtml(project.root, { title: project.name }));
    writeFileSync(join(OUT, 'Sample.docx'), await buildDocx(project.root, { title: project.name }));

    for (const f of scriv) expect(String(f.data)).not.toContain(GHOST_MARKER);
  });
});
