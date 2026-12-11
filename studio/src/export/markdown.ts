import type { Para, Run, Level } from '../model/types';
import { normalizeRuns } from '../model/util';

/** Escape characters that would otherwise be read as Markdown emphasis or headings. */
const escMd = (s: string) => s.replace(/([\\*_`])/g, '\\$1');

function runsToMd(runs: Run[]): string {
  return runs
    .map(r => {
      let t = escMd(r.text);
      // keep surrounding spaces outside the markers so `* word*` never happens
      const lead = t.match(/^\s*/)![0], trail = t.match(/\s*$/)![0];
      const core = t.slice(lead.length, t.length - trail.length);
      if (!core) return t;
      let c = core;
      if (r.b) c = `**${c}**`;
      if (r.i) c = `*${c}*`;
      return lead + c + trail;
    })
    .join('');
}

/** Paragraphs to Markdown. Faded (ghost) text is never written. */
export function parasToMarkdown(paras: Para[]): string {
  return paras
    .map(p => (p.level ? '#'.repeat(p.level) + ' ' : '') + runsToMd(p.runs))
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd() + '\n';
}

/** Parse inline *italic*, _italic_, **bold** and backslash escapes into runs. */
export function mdInline(s: string): Run[] {
  const out: Run[] = [];
  let i = 0, buf = '', it = false, bd = false;
  const flush = () => { if (buf) { out.push({ text: buf, ...(it ? { i: true } : {}), ...(bd ? { b: true } : {}) }); buf = ''; } };
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) { buf += s[i + 1]; i += 2; continue; }
    if ((c === '*' || c === '_') && s[i + 1] === c) { flush(); bd = !bd; i += 2; continue; }
    if (c === '*' || c === '_') {
      // treat _ inside a word (snake_case) as text
      if (c === '_' && /\w/.test(s[i - 1] || '') && /\w/.test(s[i + 1] || '')) { buf += c; i++; continue; }
      flush(); it = !it; i++; continue;
    }
    buf += c; i++;
  }
  flush();
  return normalizeRuns(out);
}

/** Markdown to paragraphs. Blank lines separate paragraphs; single newlines inside a paragraph become spaces. */
export function markdownToParas(md: string): Para[] {
  const blocks = md.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  return blocks.map(b => {
    const m = b.match(/^(#{1,6})\s+(.*)$/s);
    const level = (m ? Math.min(3, m[1].length) : 0) as Level;
    const body = (m ? m[2] : b).replace(/\s*\n\s*/g, ' ');
    return { runs: mdInline(body), level, ghost: '' };
  });
}
