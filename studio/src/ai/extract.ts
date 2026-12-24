import { unzipSync, strFromU8 } from 'fflate';
import { pdfjs } from '../pdf/PdfView';

/**
 * Plain text out of the files you give as writing samples: text, Markdown, HTML, Word (.docx),
 * RTF and PDF. Anything else is skipped.
 */
export const SAMPLE_TYPES = /\.(txt|md|markdown|html?|docx|rtf|pdf)$/i;

export function htmlText(html: string): string {
  const d = new DOMParser().parseFromString(html, 'text/html');
  d.querySelectorAll('script,style,nav,header,footer').forEach(e => e.remove());
  d.querySelectorAll('p,div,br,li,h1,h2,h3,h4,blockquote').forEach(e => e.append('\n'));
  return (d.body?.textContent ?? '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
}

export function docxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: f => f.name === 'word/document.xml' });
  const xml = files['word/document.xml'];
  if (!xml) return '';
  return strFromU8(xml)
    .replace(/<w:tab\/>/g, ' ')
    .replace(/<\/w:p>/g, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function rtfText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?\s?/g, '\n')
    .replace(/\{\\\*[^{}]*\}/g, '')
    .replace(/\\'[0-9a-f]{2}/gi, '')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** `firstPage`: mark each page with its printed number, "[p. 12]", so quotes can be cited. */
export async function pdfText(bytes: ArrayBuffer, maxPages = 40, firstPage?: number): Promise<string> {
  const m = await pdfjs();
  const doc = await m.getDocument({ data: new Uint8Array(bytes) }).promise;
  const out: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const page = await doc.getPage(i);
    const c = await page.getTextContent();
    out.push((firstPage !== undefined ? `[p. ${firstPage + i - 1}] ` : '') + c.items.map(it => ('str' in it ? it.str : '')).join(' '));
  }
  return out.join('\n\n');
}

export async function fileText(f: File): Promise<string> {
  const n = f.name.toLowerCase();
  if (n.endsWith('.pdf')) return pdfText(await f.arrayBuffer());
  if (n.endsWith('.docx')) return docxText(new Uint8Array(await f.arrayBuffer()));
  const t = await f.text();
  if (/\.html?$/.test(n)) return htmlText(t);
  if (n.endsWith('.rtf')) return rtfText(t);
  return t;
}
