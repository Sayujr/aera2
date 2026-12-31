import type { Para, ParaKind, Run, Level } from '../model/types';
import { NOTE_CH, normalizeRuns, uuid } from '../model/util';

/** Escape characters that would otherwise be read as Markdown emphasis or headings. */
const escMd = (s: string) => s.replace(/([\\*_`])/g, '\\$1');

function runsToMd(runs: Run[], next?: () => number): string {
  return runs
    .map(r => {
      if (r.fn) return next ? `[^${next()}]` : '';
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

/** Paragraphs to Markdown. Faded (ghost) text is never written. Footnotes follow the text, numbered from `n0` + 1. */
export function parasToMarkdown(paras: Para[], n0 = 0): string {
  let n = n0;
  let item = 0;
  const notes: string[] = [];
  const body = paras.map(p => {
    const t = runsToMd(p.runs, () => ++n);
    for (const r of p.runs) if (r.fn) notes.push(`[^${n0 + notes.length + 1}]: ${r.fn.t.replace(/\s+/g, ' ').trim()}`);
    item = !p.level && p.kind === 'number' ? item + 1 : 0;
    if (p.level) return '#'.repeat(p.level) + ' ' + t;
    if (!t) return '';
    if (p.kind === 'quote') return '> ' + t;
    if (p.kind === 'bullet') return '- ' + t;
    if (p.kind === 'number') return `${item}. ${t}`;
    // Text that only looks like a list or a quotation.
    return t.replace(/^(>|[-+](?=\s))/, '\\$1').replace(/^(\d+)([.)])(?=\s)/, '$1\\$2');
  });
  return [...body, ...notes].join('\n\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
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
  const notes = new Map<string, string>();
  const text = md.replace(/\r\n?/g, '\n').replace(/^\[\^([^\]\n]+)\]:[ \t]*(.*(?:\n(?![ \t]*\n|\[\^).+)*)/gm, (_, id: string, t: string) => {
    notes.set(id, t.replace(/\s*\n\s*/g, ' ').trim());
    return '';
  });
  const inline = (s: string): Run[] =>
    s.split(/(\[\^[^\]\n]+\])/).flatMap(bit => {
      const id = bit.match(/^\[\^([^\]]+)\]$/)?.[1];
      return id !== undefined && notes.has(id) ? [{ text: NOTE_CH, fn: { id: uuid(), t: notes.get(id)! } }] : mdInline(bit);
    });
  const out: Para[] = [];
  const push = (t: string, level: Level, kind?: ParaKind) => out.push({ runs: normalizeRuns(inline(t)), level, ...(kind ? { kind } : {}), ghost: '' });
  const ITEM = /^\s*(?:([-+*])|\d+[.)])\s+/;
  for (const b of text.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean)) {
    const m = b.match(/^(#{1,6})\s+(.*)$/s);
    if (m) {
      push(m[2].replace(/\s*\n\s*/g, ' '), Math.min(3, m[1].length) as Level);
      continue;
    }
    if (/^>\s?/.test(b)) {
      const inner = b.split('\n').map(l => l.replace(/^\s*>\s?/, '')).join('\n');
      for (const q of inner.split(/\n\s*\n/)) if (q.trim()) push(q.trim().replace(/\s*\n\s*/g, ' '), 0, 'quote');
      continue;
    }
    if (ITEM.test(b)) {
      // A list written without blank lines is one block of items.
      let cur: { t: string; kind: ParaKind } | null = null;
      for (const line of b.split('\n')) {
        const i = line.match(ITEM);
        if (i) {
          if (cur) push(cur.t, 0, cur.kind);
          cur = { t: line.slice(i[0].length), kind: i[1] ? 'bullet' : 'number' };
        } else cur!.t += ' ' + line.trim();
      }
      push(cur!.t, 0, cur!.kind);
      continue;
    }
    push(b.replace(/\s*\n\s*/g, ' '), 0);
  }
  return out;
}
