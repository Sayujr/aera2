import { describe, expect, it } from 'vitest';
import type { Para } from '../model/types';
import { decodeRtfBytes, escapeRtf, parasToRtf, plainTextToRtf, rtfToParas } from './rtf';
import { GHOST_MARKER, makeFixtureProject } from './fixtures';
import { stripGhost } from './common';

const P = (text: string, level: 0 | 1 | 2 | 3 = 0): Para => ({ runs: text ? [{ text }] : [], level, ghost: '' });

describe('parasToRtf', () => {
  it('writes a Cocoa RTF header with a serif font table', () => {
    const rtf = parasToRtf([P('Hello')]);
    expect(rtf.startsWith('{\\rtf1\\ansi\\ansicpg1252\\cocoartf')).toBe(true);
    expect(rtf).toMatch(/\{\\fonttbl\\f0\\froman\\fcharset0 Times New Roman;\}/);
    expect(rtf.endsWith('}')).toBe(true);
    expect(rtf).toContain('Hello\\par');
  });

  it('escapes backslash, braces and non-ASCII (signed 16-bit, surrogate pairs, inline \\uc0)', () => {
    expect(escapeRtf('a\\b{c}')).toBe('a\\\\b\\{c\\}');
    expect(escapeRtf('García')).toBe('Garc\\uc0\\u237 a');
    expect(escapeRtf('“q”')).toBe('\\uc0\\u8220 q\\uc0\\u8221 ');
    expect(escapeRtf('\uFFFD')).toBe('\\uc0\\u-3 '); // > 0x7fff is written negative
    expect(escapeRtf('🌙')).toBe('\\uc0\\u-10180 \\uc0\\u-8423 '); // U+1F319 = D83C DF19 = 55356, 57113
    expect(escapeRtf('a\tb\nc')).toBe('a\\tab b\\line c');
  });

  it('writes italic/bold toggles and headings as bold, larger and with an outline level', () => {
    const rtf = parasToRtf([
      { runs: [{ text: 'Title' }], level: 1, ghost: '' },
      { runs: [{ text: 'a ' }, { text: 'it', i: true }, { text: ' ' }, { text: 'bd', b: true }], level: 0, ghost: '' },
    ]);
    expect(rtf).toContain('\\outlinelevel0');
    expect(rtf).toMatch(/\\fs36[^]*\\b Title\\b0/);
    expect(rtf).toContain('\\i it\\i0 ');
    expect(rtf).toContain('\\b bd\\b0 ');
  });

  it('never writes ghost text', () => {
    const p = makeFixtureProject();
    const all = p.root.flatMap(function collect(n): Para[] { return [...n.paras, ...n.children.flatMap(collect)]; });
    expect(parasToRtf(all)).not.toContain(GHOST_MARKER);
    expect(all.some(x => x.ghost.includes(GHOST_MARKER))).toBe(true); // the fixture does have ghost text
  });
});

describe('rtfToParas', () => {
  it('round-trips our own output, including Unicode, braces and formatting', () => {
    const p = makeFixtureProject();
    const ch1 = p.root[0].children[0].children[0];
    const back = rtfToParas(parasToRtf(ch1.paras));
    expect(back).toEqual(stripGhost(ch1.paras));
    expect(back[1].runs.map(r => r.text).join('')).toContain('García Márquez on the train, “wide awake”');
    expect(back[1].runs.map(r => r.text).join('')).toContain('🌙');
  });

  it('round-trips empty paragraphs, tabs, line breaks and all heading levels', () => {
    const paras: Para[] = [P('H1', 1), P(''), P('H2', 2), P('a\tb\nc'), P('H3', 3), P('')];
    expect(rtfToParas(parasToRtf(paras))).toEqual(paras);
  });

  it('reads RTF as Scrivener 3 for Mac writes it (\\uc0, Cocoa line ends, style markers, list tables)', () => {
    // Header and structure copied from a content.rtf saved by Scrivener 3.5.2 (scriv-tools repo, Apache-2.0),
    // with text changed to exercise \uc0, \'hh and italics.
    const rtf = [
      '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2822',
      '\\cocoatextscaling0\\cocoaplatform0{\\fonttbl\\f0\\fswiss\\fcharset0 Helvetica;\\f1\\fswiss\\fcharset0 Menlo-Regular;}',
      '{\\colortbl;}',
      '{\\*\\listtable{\\list\\listtemplateid1\\listhybrid{\\listlevel\\levelnfc23{\\*\\levelmarker \\{disc\\}}{\\leveltext\\leveltemplateid1\\\'01\\\'95;}{\\levelnumbers;}\\fi-360\\li720\\lin720}{\\listname ;}\\listid1}}',
      '{\\*\\listoverridetable{\\listoverride\\listid1\\listoverridecount0\\ls1}}',
      '\\uc0',
      '\\pard\\sa280\\pardirnatural\\partightenfactor0',
      '',
      '\\f0 \\fs26 \\cf0 <$ScrKeepWithNext>',
      '\\fs40 \\b <$Scr_H::1><$Scr_Ps::0>Garc\\u237 a M\\\'e1rquez\\',
      '',
      '\\plain \\f0 \\fs26 \\cf0 <!$Scr_H::1><!$Scr_Ps::0>She said \\u8220 hi\\u8221  and read ',
      '\\i Cien a\\u241 os',
      '\\i0  today.\\',
      'Second line with \\\'93cp1252 quotes\\\'94 and \\{braces\\}.}',
    ].join('\n');
    expect(rtfToParas(rtf)).toEqual([
      { runs: [{ text: 'García Márquez' }], level: 1, ghost: '' },
      { runs: [{ text: 'She said “hi” and read ' }, { text: 'Cien años', i: true }, { text: ' today.' }], level: 0, ghost: '' },
      { runs: [{ text: 'Second line with “cp1252 quotes” and {braces}.' }], level: 0, ghost: '' },
    ]);
  });

  it('honours \\uc1 fallback skipping, including a \\\'hh fallback', () => {
    expect(rtfToParas("{\\rtf1\\uc1 caf\\u233\\'e9 ok\\par}")[0].runs[0].text).toBe('café ok');
    expect(rtfToParas('{\\rtf1\\uc2 x\\u233 ??y\\par}')[0].runs[0].text).toBe('xéy');
  });

  it('reads TextEdit/Word style: \\b0, \\plain, \\line, \\tab, \\emdash, info and stylesheet groups', () => {
    const rtf = '{\\rtf1\\ansi{\\info{\\title Secret Title}{\\author Me}}{\\stylesheet{\\s0 Normal;}}' +
      '\\pard Plain \\b bold\\b0  and\\tab tab\\line next\\emdash end\\par\\pard{\\*\\generator Word;}After\\par}';
    expect(rtfToParas(rtf)).toEqual([
      { runs: [{ text: 'Plain ' }, { text: 'bold', b: true }, { text: ' and\ttab\nnext—end' }], level: 0, ghost: '' },
      { runs: [{ text: 'After' }], level: 0, ghost: '' },
    ]);
  });

  it('keeps the visible result of fields and drops the instruction', () => {
    const rtf = '{\\rtf1 See {\\field{\\*\\fldinst HYPERLINK "https://x.y"}{\\fldrslt the site}}.\\par}';
    expect(rtfToParas(rtf)[0].runs[0].text).toBe('See the site.');
  });

  it('survives unbalanced braces and truncated input', () => {
    expect(() => rtfToParas('{\\rtf1 abc}}}{\\b x')).not.toThrow();
    expect(rtfToParas('{\\rtf1 abc}}}')[0].runs[0].text).toBe('abc');
  });

  it('plainTextToRtf makes one paragraph per line', () => {
    expect(rtfToParas(plainTextToRtf('one\ntwo'))).toEqual([P('one'), P('two')]);
  });

  it('decodeRtfBytes accepts UTF-8 and falls back to Windows-1252', () => {
    expect(decodeRtfBytes(new TextEncoder().encode('{\\rtf1 é}'))).toBe('{\\rtf1 é}');
    expect(decodeRtfBytes(new Uint8Array([0x7b, 0x93, 0xe9, 0x7d]))).toBe('{“é}');
  });
});
