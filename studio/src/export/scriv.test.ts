/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OutFile, Project } from '../model/types';
import { buildScriv, scrivColor, scrivDate } from './scriv';
import { GHOST_MARKER, makeFixtureProject } from './fixtures';
import { rtfToParas } from './rtf';
import { zipFiles } from './zip';

/** Minimal XML well-formedness check: balanced tags, quoted attributes, known entities. */
function assertWellFormed(xml: string): void {
  const body = xml.replace(/^<\?xml[^?]*\?>\s*/, '');
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[A-Za-z_][\w.-]*="[^"<]*")*)\s*(\/?)>|<|&(?!(?:amp|lt|gt|quot|apos);)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    if (m[0] === '<') throw new Error(`Stray < at ${m.index}: ${body.slice(m.index, m.index + 60)}`);
    if (m[0] === '&') throw new Error(`Bad entity at ${m.index}`);
    const [, close, name, , selfClose] = m;
    if (close) {
      const open = stack.pop();
      if (open !== name) throw new Error(`</${name}> closes <${open}>`);
    } else if (!selfClose) stack.push(name);
  }
  if (stack.length) throw new Error(`Unclosed: ${stack.join(' > ')}`);
}

const byPath = (files: OutFile[]) => new Map(files.map(f => [f.path, f.data as string]));

describe('buildScriv', () => {
  const project = makeFixtureProject();
  const files = buildScriv(project, { name: 'Sample' });
  const map = byPath(files);
  const scrivx = map.get('Sample.scriv/Sample.scrivx')!;

  it('writes the package layout Scrivener 3 uses', () => {
    expect(scrivx).toBeDefined();
    expect(map.get('Sample.scriv/Files/version.txt')).toBe('23');
    for (const f of files) expect(f.path.startsWith('Sample.scriv/')).toBe(true);
    const data = files.filter(f => f.path.includes('/Files/Data/'));
    for (const f of data) expect(f.path).toMatch(/^Sample\.scriv\/Files\/Data\/[0-9A-F-]{36}\/(content\.rtf|synopsis\.txt|notes\.rtf)$/);
  });

  it('writes a well-formed .scrivx with the Scrivener 3 root element', () => {
    assertWellFormed(scrivx);
    expect(scrivx.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<ScrivenerProject Identifier="0A1B2C3D-0000-4000-8000-0000000000FF" Version="2.0" ')).toBe(true);
    for (const section of ['<Binder>', '<Collections>', '<SectionTypes>', '<LabelSettings>', '<StatusSettings>', '<ProjectTargets', '<PrintSettings']) {
      expect(scrivx).toContain(section);
    }
  });

  it('maps kinds, nesting, titles, labels, compile flags and dates', () => {
    expect(scrivx).toContain('<BinderItem UUID="0A1B2C3D-0000-4000-8000-000000000001" Type="DraftFolder" Created="2026-03-01 09:30:00 +0000" Modified="2026-03-05 17:45:10 +0000">');
    expect(scrivx).toContain('UUID="0A1B2C3D-0000-4000-8000-000000000002" Type="ResearchFolder"');
    expect(scrivx).toContain('UUID="0A1B2C3D-0000-4000-8000-000000000003" Type="TrashFolder"');
    expect(scrivx).toContain('UUID="0A1B2C3D-0000-4000-8000-000000000010" Type="Folder"');
    expect(scrivx).toContain('UUID="0A1B2C3D-0000-4000-8000-000000000011" Type="Text"');
    expect(scrivx).toContain('<Title>Chapter One: Arrival</Title>');
    expect(scrivx).toMatch(/000000000011"[^]*?<LabelID>1<\/LabelID>/);
    expect(scrivx).toMatch(/000000000030"[^]*?<IncludeInCompile>No<\/IncludeInCompile>/);
    expect(scrivx).toContain('<Label ID="1" Color="0.184314 0.435294 0.690196">Needs Work</Label>');
    expect(scrivx).toContain('<Label ID="-1">No Label</Label>');
    // the scene is nested inside chapter two (a text with children)
    expect(scrivx).toMatch(/000000000020" Type="Text"[^]*?<Children>\s*<BinderItem UUID="0A1B2C3D-0000-4000-8000-000000000021"/);
  });

  it('writes text, synopsis and notes per item, never ghost text', () => {
    const dir = 'Sample.scriv/Files/Data/0A1B2C3D-0000-4000-8000-000000000011';
    const content = map.get(`${dir}/content.rtf`)!;
    expect(rtfToParas(content)[1].runs[1]).toEqual({ text: 'Cien años de soledad', i: true });
    expect(map.get(`${dir}/synopsis.txt`)).toBe('Ana arrives in Macondo and meets the García Márquez family.');
    expect(rtfToParas(map.get(`${dir}/notes.rtf`)!).map(p => p.runs[0]?.text)).toEqual(['Check the dates.', 'Maybe move the café scene.']);
    for (const f of files) expect(String(f.data)).not.toContain(GHOST_MARKER);
    // folders without text get no content.rtf
    expect(map.has('Sample.scriv/Files/Data/0A1B2C3D-0000-4000-8000-000000000010/content.rtf')).toBe(false);
  });

  it('is deterministic', () => {
    expect(buildScriv(makeFixtureProject(), { name: 'Sample' })).toEqual(files);
  });

  it('exports only the chosen subtrees into the Draft of a new project', () => {
    const sub = byPath(buildScriv(project, { name: 'Part', nodeIds: ['0A1B2C3D-0000-4000-8000-000000000020', '0A1B2C3D-0000-4000-8000-000000000040'] }));
    const x = sub.get('Part.scriv/Part.scrivx')!;
    assertWellFormed(x);
    expect(x.match(/Type="DraftFolder"/g)).toHaveLength(1);
    expect(x.match(/Type="ResearchFolder"/g)).toHaveLength(1);
    expect(x.match(/Type="TrashFolder"/g)).toHaveLength(1);
    expect(x).toContain('<Title>Chapter Two</Title>');
    expect(x).toContain('<Title>Scene 2.1</Title>');
    expect(x).toContain('<Title>Notes on Colombia</Title>');
    expect(x).not.toContain('Chapter One');
    expect(x).not.toContain('Deleted Thing');
    // both chosen items sit directly inside the new Draft folder
    const draftStart = x.indexOf('Type="DraftFolder"');
    const research = x.indexOf('Type="ResearchFolder"');
    expect(x.indexOf('<Title>Chapter Two</Title>')).toBeGreaterThan(draftStart);
    expect(x.indexOf('<Title>Notes on Colombia</Title>')).toBeLessThan(research);
  });

  it('wraps a project without special folders into Draft and adds Research and Trash', () => {
    const plain: Project = { ...makeFixtureProject(), root: makeFixtureProject().root[0].children };
    const x = byPath(buildScriv(plain, { name: 'Plain' })).get('Plain.scriv/Plain.scrivx')!;
    assertWellFormed(x);
    const order = ['DraftFolder', 'ResearchFolder', 'TrashFolder'].map(t => x.indexOf(`Type="${t}"`));
    expect(order.every(i => i > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(x.indexOf('<Title>Part One</Title>')).toBeLessThan(order[1]);
  });

  it('formats dates and colours as Scrivener does', () => {
    expect(scrivDate('2026-12-11T08:05:03.123Z')).toBe('2026-12-11 08:05:03 +0000');
    expect(scrivColor('#ffffff')).toBe('1 1 1');
    expect(scrivColor('#000')).toBe('0 0 0');
  });

  it('escapes XML special characters in titles and label names', () => {
    const p = makeFixtureProject();
    p.root[0].children[0].title = 'Tom & Jerry <"draft">';
    p.labels[0].name = 'A&B';
    const x = byPath(buildScriv(p, { name: 'Esc' })).get('Esc.scriv/Esc.scrivx')!;
    assertWellFormed(x);
    expect(x).toContain('<Title>Tom &amp; Jerry &lt;&quot;draft&quot;&gt;</Title>');
  });

  it('writes the sample project to samples/ for trying in Scrivener', () => {
    const out = fileURLToPath(new URL('../../samples', import.meta.url));
    rmSync(join(out, 'Sample.scriv'), { recursive: true, force: true });
    for (const f of files) {
      const target = join(out, f.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, f.data);
    }
    writeFileSync(join(out, 'Sample.scriv.zip'), zipFiles(files));
  });
});
