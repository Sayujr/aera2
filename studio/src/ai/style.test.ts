import { describe, expect, it } from 'vitest';
import { sampleText, stylePrompt } from './style';
import { docxText, rtfText } from './extract';
import { zipSync, strToU8 } from 'fflate';

describe('style samples', () => {
  it('shares the budget between samples and lists unread links for Claude to read', () => {
    const s = [
      { id: '1', name: 'A', kind: 'paste' as const, text: 'a'.repeat(100) },
      { id: '2', name: 'B', kind: 'file' as const, text: 'b'.repeat(100) },
      { id: '3', name: 'https://example.com/r/1', kind: 'link' as const, text: '', ok: false },
    ];
    expect(sampleText(s, 100)).toBe('### A\n' + 'a'.repeat(50) + '\n\n### B\n' + 'b'.repeat(50));
    expect(stylePrompt(s)).toContain('https://example.com/r/1');
  });
  it('reads Word and RTF text', () => {
    const xml = '<w:document><w:body><w:p><w:r><w:t>First &amp; best</w:t></w:r></w:p><w:p><w:r><w:t>Second</w:t></w:r></w:p></w:body></w:document>';
    expect(docxText(zipSync({ 'word/document.xml': strToU8(xml) }))).toBe('First & best\n\nSecond');
    expect(rtfText('{\\rtf1\\ansi {\\fonttbl}Hello\\par World}')).toContain('Hello\nWorld');
  });
});
