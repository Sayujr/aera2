import type { RefItem } from '../model/types';

/** References from a file or pasted text: CSL JSON, BibTeX/BibLaTeX or RIS, which Zotero, Mendeley and EndNote all export. */
export function readRefs(text: string): RefItem[] {
  const t = text.replace(/^\ufeff/, '').trim();
  if (/^[[{]/.test(t)) {
    const j = JSON.parse(t) as RefItem[] | { items?: RefItem[] } | RefItem;
    const list = Array.isArray(j) ? j : Array.isArray((j as { items?: RefItem[] }).items) ? (j as { items: RefItem[] }).items : [j as RefItem];
    return list.filter(x => x && typeof x === 'object' && (x.title || x.author)).map(x => ({ ...x, id: String(x.id ?? keyFor(x)), type: x.type || 'document' }));
  }
  if (/^TY {2}-/m.test(t)) return ris(t);
  if (/@\w+\s*\{/.test(t)) return bibtex(t);
  return [];
}

const keyFor = (r: Partial<RefItem>): string => {
  const a = (r.author as { family?: string; literal?: string }[] | undefined)?.[0];
  const y = (r.issued as { 'date-parts'?: number[][] } | undefined)?.['date-parts']?.[0]?.[0] ?? '';
  return `${a?.family ?? a?.literal ?? 'work'}${y}${String(r.title ?? '').replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 24)}`.replace(/\s+/g, '');
};
const name = (s: string): { family?: string; given?: string; literal?: string } => {
  const t = s.trim();
  if (t.includes(',')) {
    const [family, ...given] = t.split(',');
    return { family: family.trim(), ...(given.join(',').trim() ? { given: given.join(',').trim() } : {}) };
  }
  const w = t.split(/\s+/);
  if (w.length < 2) return { literal: t };
  // “Simone de Beauvoir”: small words belong to the family name.
  let k = w.length - 1;
  while (k > 1 && /^\p{Ll}/u.test(w[k - 1])) k--;
  return { family: w.slice(k).join(' '), given: w.slice(0, k).join(' ') };
};
const date = (s: string) => {
  const m = s.match(/(\d{4})(?:[-/](\d{1,2}))?(?:[-/](\d{1,2}))?/);
  return m ? { 'date-parts': [m.slice(1).filter(Boolean).map(Number)] } : undefined;
};
const clean = (r: Record<string, unknown>): RefItem => {
  const o = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))) as RefItem;
  o.id ||= keyFor(o);
  return o;
};

const RIS_TYPE: Record<string, string> = { BOOK: 'book', CHAP: 'chapter', JOUR: 'article-journal', MGZN: 'article-magazine', NEWS: 'article-newspaper', THES: 'thesis', CONF: 'paper-conference', CPAPER: 'paper-conference', RPRT: 'report', ELEC: 'webpage', BLOG: 'post-weblog', EDBOOK: 'book' };
function ris(t: string): RefItem[] {
  const out: RefItem[] = [];
  let f: Record<string, string[]> = {};
  const one = (...k: string[]) => k.map(x => f[x]?.[0]).find(Boolean);
  for (const line of t.split(/\r?\n/)) {
    const m = line.match(/^([A-Z][A-Z0-9]) {2}- ?(.*)$/);
    if (!m) continue;
    if (m[1] === 'TY') f = {};
    if (m[1] !== 'ER') {
      (f[m[1]] ??= []).push(m[2].trim());
      continue;
    }
    const type = RIS_TYPE[f.TY?.[0] ?? ''] ?? 'document';
    const [sp, ep] = [one('SP'), one('EP')];
    out.push(
      clean({
        type,
        title: one('TI', 'T1', 'CT'),
        author: [...(f.AU ?? []), ...(f.A1 ?? [])].filter(Boolean).map(name),
        editor: [...(f.ED ?? []), ...(type === 'chapter' ? (f.A2 ?? []) : [])].filter(Boolean).map(name),
        issued: date(one('PY', 'Y1', 'DA') ?? ''),
        'container-title': type === 'book' ? undefined : one('T2', 'JO', 'JF', 'BT', 'JA'),
        publisher: one('PB'),
        'publisher-place': one('CY'),
        volume: one('VL'),
        issue: one('IS'),
        page: sp && ep && !sp.includes('-') ? `${sp}-${ep}` : sp,
        edition: one('ET'),
        DOI: one('DO')?.replace(/^https?:\/\/(dx\.)?doi\.org\//, ''),
        URL: one('UR'),
      }),
    );
  }
  return out;
}

const BIB_TYPE: Record<string, string> = { book: 'book', collection: 'book', article: 'article-journal', incollection: 'chapter', inbook: 'chapter', inproceedings: 'paper-conference', conference: 'paper-conference', phdthesis: 'thesis', mastersthesis: 'thesis', thesis: 'thesis', techreport: 'report', report: 'report', online: 'webpage' };
const ACC: Record<string, string> = { "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', c: '\u0327', v: '\u030c', '=': '\u0304', '.': '\u0307', u: '\u0306', H: '\u030b', k: '\u0328', r: '\u030a' };
const SPECIAL: Record<string, string> = { ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', o: 'ø', O: 'Ø', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł', i: 'i' };
const latex = (s: string): string =>
  s
    .replace(/\\(['`^"~=.]|[cvuHkr](?=[\s{]))\s*\{?\\?([A-Za-z])\}?/g, (_, a: string, c: string) => (c + ACC[a]).normalize('NFC'))
    .replace(/\\(ss|ae|AE|oe|OE|o|O|aa|AA|l|L|i)(?![A-Za-z])\s?(?:\{\})?/g, (_, k: string) => SPECIAL[k])
    .replace(/\\(?:emph|textit|textbf|enquote)\s*/g, '')
    .replace(/\\([&%$#_{}])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
function bibtex(t: string): RefItem[] {
  const out: RefItem[] = [];
  const re = /@(\w+)\s*\{\s*([^,\s]*)\s*,/g;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const kind = m[1].toLowerCase();
    if (/^(comment|string|preamble)$/.test(kind)) continue;
    const f: Record<string, string> = {};
    let i = re.lastIndex;
    while (i < t.length) {
      const k = t.slice(i).match(/^[\s,]*([\w-]+)\s*=\s*/);
      if (!k) break;
      i += k[0].length;
      let v = '';
      if (t[i] === '{' || t[i] === '"') {
        const quote = t[i] === '"';
        let depth = quote ? 0 : 1;
        const from = ++i;
        for (; i < t.length; i++) {
          if (t[i] === '\\') i++;
          else if (t[i] === '{') depth++;
          else if (t[i] === '}' && --depth === 0 && !quote) break;
          else if (quote && t[i] === '"' && depth === 0) break;
        }
        v = t.slice(from, i++);
      } else {
        v = t.slice(i).match(/^[^,}\n]*/)![0];
        i += v.length;
      }
      f[k[1].toLowerCase()] = v;
    }
    re.lastIndex = i;
    const names = (s?: string) =>
      s
        ?.split(/\s+and\s+/)
        .map(x => (/^\{.*\}$/.test(x.trim()) ? { literal: latex(x) } : name(latex(x))))
        .filter(x => (x as { family?: string }).family || (x as { literal?: string }).literal);
    const L = (k: string) => (f[k] ? latex(f[k]) : undefined);
    const type = BIB_TYPE[kind] ?? 'document';
    out.push(
      clean({
        id: m[2],
        type,
        title: L('subtitle') ? `${L('title')}: ${L('subtitle')}` : L('title'),
        author: names(f.author),
        editor: names(f.editor),
        translator: names(f.translator),
        issued: date(f.year ?? f.date ?? ''),
        'container-title': L('journal') ?? L('journaltitle') ?? L('booktitle'),
        publisher: L('publisher') ?? L('school') ?? L('institution'),
        'publisher-place': L('address') ?? L('location'),
        volume: L('volume'),
        issue: L('number') ?? L('issue'),
        page: L('pages')?.replace(/–/g, '-'),
        edition: L('edition'),
        DOI: L('doi'),
        URL: f.url,
      }),
    );
  }
  return out;
}
