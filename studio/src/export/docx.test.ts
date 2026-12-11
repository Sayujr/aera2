import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildDocx } from './docx';
import { GHOST_MARKER, makeFixtureProject } from './fixtures';

describe('buildDocx', () => {
  it('produces a valid .docx zip with headings, italics, bold and no ghost text', async () => {
    const p = makeFixtureProject();
    const bytes = await buildDocx(p.root, { title: 'Sample Novel' });
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes[0]).toBe(0x50); // P
    expect(bytes[1]).toBe(0x4b); // K
    const zip = unzipSync(bytes);
    expect(Object.keys(zip)).toContain('word/document.xml');
    const xml = strFromU8(zip['word/document.xml']);
    expect(xml).toContain('Chapter One: Arrival');
    expect(xml).toContain('García Márquez');
    expect(xml).toContain('🌙');
    expect(xml).toMatch(/w:pStyle w:val="Heading2"\/><\/w:pPr><w:r><w:t xml:space="preserve">Part One/);
    expect(xml).not.toContain('w:val="false"');
    expect(xml).toMatch(/w:pStyle w:val="Title"/);
    expect(xml).toMatch(/<w:i\/>[^]*Cien años de soledad/);
    expect(xml).toMatch(/<w:b\/>[^]*very/);
    expect(xml).not.toContain(GHOST_MARKER);
    expect(xml).not.toContain('TRASHEDTEXT');
    expect(xml).not.toContain('This scene is not compiled.');
  });
});
