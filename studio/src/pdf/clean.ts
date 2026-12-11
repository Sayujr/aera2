/**
 * Text taken from a PDF arrives tidied: words broken across lines joined, running heads and
 * page numbers dropped, lines rejoined into paragraphs, spacing fixed, straight quotes curled,
 * and bracketed note numbers marked as notes. Each step can be switched off.
 */

export interface CleanStep {
  id: string;
  label: string;
  run: (s: string) => string;
}

export const CLEAN_STEPS: CleanStep[] = [
  { id: 'hy', label: 'Join hyphenated words', run: s => s.replace(/(\p{L})[-­]\s*\n\s*(\p{Ll})/gu, '$1$2') },
  {
    id: 'run',
    label: 'Drop running heads and page numbers',
    run: s =>
      s
        .split('\n')
        .filter(l => !/^\s*(\d+\s{2,}[\p{Lu}\s.,:’'-]+|[\p{Lu}][\p{Lu}\s.,:’'-]+\s{2,}\d+|\d{1,4})\s*$/u.test(l))
        .join('\n'),
  },
  { id: 'lb', label: 'Rejoin broken lines', run: s => s.replace(/([^\n])\n(?=[^\n])/g, '$1 ') },
  { id: 'sp', label: 'Fix spacing', run: s => s.replace(/[ \t]{2,}/g, ' ').replace(/ ([,.;:!?)\]])/g, '$1').replace(/([(\[]) /g, '$1') },
  {
    id: 'q',
    label: 'Curly quotes',
    run: s =>
      s
        .replace(/(^|[\s(\[—–-])"/g, '$1“')
        .replace(/"/g, '”')
        .replace(/(^|[\s(\[—–-])'/g, '$1‘')
        .replace(/'/g, '’'),
  },
  { id: 'fn', label: '[12] → note mark', run: s => s.replace(/\s?\[(\d{1,3})\]/g, (_, n) => toSup(n)) },
];

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const toSup = (n: string) => [...n].map(d => SUP[+d]).join('');

export function cleanText(raw: string, on: Set<string> = new Set(CLEAN_STEPS.map(s => s.id))): string {
  let s = raw.replace(/\r/g, '');
  for (const st of CLEAN_STEPS) if (on.has(st.id)) s = st.run(s);
  return s.replace(/\n{3,}/g, '\n\n').trim();
}
