import { describe, expect, it } from 'vitest';
import { compileHtml, parasToHtml } from './html';
import { GHOST_MARKER, makeFixtureProject } from './fixtures';

describe('parasToHtml', () => {
  it('writes headings, paragraphs, em/strong and escapes text', () => {
    const html = parasToHtml([
      { runs: [{ text: 'Head & <tail>' }], level: 2, ghost: '' },
      { runs: [{ text: 'a ' }, { text: 'it', i: true }, { text: ' ' }, { text: 'bd', b: true }, { text: ' "q"\nx' }], level: 0, ghost: 'G' },
    ]);
    expect(html).toBe('<h2>Head &amp; &lt;tail&gt;</h2>\n<p>a <em>it</em> <strong>bd</strong> &quot;q&quot;<br>x</p>');
  });
});

describe('compileHtml', () => {
  const p = makeFixtureProject();
  const html = compileHtml(p.root, { title: 'Sample Novel' });

  it('is a self-contained UTF-8 document', () => {
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<title>Sample Novel</title>');
    expect(html).not.toMatch(/<script|<link|<style|src=/);
  });

  it('turns titles into headings by depth and nests text headings below them', () => {
    expect(html).toContain('<h1>Sample Novel</h1>');
    expect(html).toContain('<h2>Part One</h2>');
    expect(html).toContain('<h3>Chapter One: Arrival</h3>');
    expect(html).toContain('<h4>The Arrival</h4>'); // level-1 heading inside a depth-1 document
    expect(html).toContain('<h4>Scene 2.1</h4>');
    expect(html).not.toContain('<h2>Manuscript</h2>'); // the Draft folder title is not written
  });

  it('keeps document order, text before children, and Unicode', () => {
    const iCh2 = html.indexOf('Chapter two has its own opening text.');
    const iScene = html.indexOf('The scene under chapter two.');
    expect(iCh2).toBeGreaterThan(0);
    expect(iScene).toBeGreaterThan(iCh2);
    expect(html).toContain('<em>Cien años de soledad</em>');
    expect(html).toContain('García Márquez');
    expect(html).toContain('🌙');
  });

  it('respects includeInCompile, skips Trash and never writes ghost text', () => {
    expect(html).not.toContain('Cut Scene');
    expect(html).not.toContain('TRASHEDTEXT');
    expect(html).not.toContain(GHOST_MARKER);
  });

  it('can leave titles out', () => {
    const plain = compileHtml(p.root, { titlesAsHeadings: false });
    expect(plain).not.toContain('Part One');
    expect(plain).toContain('<h1>The Arrival</h1>');
  });
});
