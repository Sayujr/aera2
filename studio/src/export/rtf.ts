// RTF writer and tolerant reader.
//
// The writer produces Cocoa-flavoured RTF 1 (the dialect TextEdit and Scrivener for Mac write),
// so the files open cleanly in Scrivener, TextEdit, Word and Pages. The reader is good enough
// for RTF written by Scrivener (Mac and Windows), TextEdit, Word and this writer: it keeps
// paragraphs, italic, bold and headings and throws everything else away.
//
// Ghost text (Para.ghost) is never written.

import type { Level, Para, Run } from '../model/types';
import { normalizeRuns } from '../model/util';

// ---------------------------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------------------------

/** Body text size in half-points (12 pt), and heading sizes for levels 1-3. */
const BODY_HALF_POINTS = 24;
const HEADING_HALF_POINTS: Record<1 | 2 | 3, number> = { 1: 36, 2: 30, 3: 26 };

const RTF_HEADER =
  '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2822\n' +
  '\\cocoatextscaling0\\cocoaplatform0{\\fonttbl\\f0\\froman\\fcharset0 Times New Roman;}\n' +
  '{\\colortbl;\\red255\\green255\\blue255;}\n' +
  '{\\*\\expandedcolortbl;;}\n' +
  '\\uc0\\deff0\n';

/**
 * Escape text for RTF. Backslash and braces are escaped; tab and newline become \tab and \line;
 * everything outside printable ASCII becomes \uN (signed 16-bit UTF-16 code units, so astral
 * characters become a surrogate pair of two \u escapes), each preceded by \uc0 (no fallback
 * character) exactly as TextEdit and Scrivener write them. The "\uN?" form with \uc1 is equally
 * valid RTF, but pandoc 3.1 mis-reads it (drops the character after the "?"), and pandoc also
 * forgets a header-level \uc0 at every \pard; the inline form works everywhere.
 */
export function escapeRtf(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ch = s[i];
    if (ch === '\\' || ch === '{' || ch === '}') out += '\\' + ch;
    else if (ch === '\t') out += '\\tab ';
    else if (ch === '\n') out += '\\line ';
    else if (ch === '\r') continue;
    else if (c >= 0x20 && c < 0x7f) out += ch;
    else if (c < 0x20) continue; // other control characters cannot be represented
    else out += `\\uc0\\u${c > 0x7fff ? c - 0x10000 : c} `;
  }
  return out;
}

function paraToRtf(p: Para): string {
  const heading = p.level > 0;
  const size = heading ? HEADING_HALF_POINTS[p.level as 1 | 2 | 3] : BODY_HALF_POINTS;
  let s = '\\pard\\pardirnatural\\partightenfactor0';
  if (heading) s += `\\outlinelevel${p.level - 1}\\sb240\\sa120`;
  else s += '\\sa120';
  s += `\\f0\\fs${size}\\cf0 `;
  // Headings are bold throughout; inside them only italics is toggled.
  let i = false;
  let b = heading;
  if (heading) s += '\\b ';
  for (const r of normalizeRuns(p.runs)) {
    const wantI = !!r.i;
    const wantB = heading || !!r.b;
    if (wantI !== i) { s += wantI ? '\\i ' : '\\i0 '; i = wantI; }
    if (wantB !== b) { s += wantB ? '\\b ' : '\\b0 '; b = wantB; }
    s += escapeRtf(r.text);
  }
  if (i) s += '\\i0 ';
  if (b) s += '\\b0 ';
  return s + '\\par\n';
}

/** Paragraphs to a complete RTF document. Never writes ghost text. */
export function parasToRtf(paras: Para[]): string {
  return RTF_HEADER + paras.map(paraToRtf).join('') + '}';
}

/** Plain text (e.g. document notes) to RTF: one paragraph per line. */
export function plainTextToRtf(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return parasToRtf(lines.map(line => ({ runs: line ? [{ text: line }] : [], level: 0 as Level, ghost: '' })));
}

// ---------------------------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------------------------

/** Windows-1252 code points for bytes 0x80-0x9F (undefined bytes map to themselves). */
const CP1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d, 0x017d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
];
const cp1252 = (byte: number): string => String.fromCharCode(byte >= 0x80 && byte <= 0x9f ? CP1252_HIGH[byte - 0x80] : byte);

/** Groups whose content is never text. Any group starting with \* is skipped as well. */
const SKIP_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'expandedcolortbl', 'stylesheet', 'listtable', 'listoverridetable', 'info', 'pict',
  'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'footnote', 'annotation',
  'object', 'nonshppict', 'shp', 'shpinst', 'themedata', 'colorschememapping', 'latentstyles', 'datastore',
  'xmlnstbl', 'rsidtbl', 'generator', 'listtext', 'pntext', 'pntxta', 'pntxtb', 'fldinst', 'filetbl', 'revtbl',
  'mmathPr', 'NeXTGraphic', 'bkmkstart', 'bkmkend', 'template', 'docvar', 'title', 'author', 'operator',
  'keywords', 'comment', 'subject', 'doccomm', 'company', 'category',
]);

/** Control words that stand for a single character. */
const CHAR_WORDS: Record<string, string> = {
  tab: '\t', line: '\n', lquote: '\u2018', rquote: '\u2019', ldblquote: '\u201c', rdblquote: '\u201d',
  endash: '\u2013', emdash: '\u2014', bullet: '\u2022', emspace: '\u2003', enspace: '\u2002', qmspace: '\u2005',
  zwj: '\u200d', zwnj: '\u200c', ltrmark: '', rtlmark: '',
};

const SCR_HEADING = /<\$Scr_H::(\d+)>/;
const SCR_MARKER = /<!?\$Scr[A-Za-z_]*(?:::\d+)?>/g;

/** Control words that end a paragraph. */
const PAR_WORDS = new Set(['par', 'page', 'sect', 'row']);

interface GroupState {
  i: boolean;
  b: boolean;
  uc: number;
  skip: boolean;
}

/**
 * Decode RTF bytes to a string for rtfToParas. RTF is 7-bit ASCII by specification, but some
 * writers emit raw 8-bit text: valid UTF-8 is kept, anything else is read as Windows-1252.
 */
export function decodeRtfBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    let s = '';
    for (const byte of bytes) s += cp1252(byte);
    return s;
  }
}

/** Read RTF into paragraphs. Tolerant: unknown control words are ignored, unbalanced braces survive. */
export function rtfToParas(rtf: string): Para[] {
  const paras: Para[] = [];
  let runs: Run[] = [];
  let level: Level = 0;
  let st: GroupState = { i: false, b: false, uc: 1, skip: false };
  const stack: GroupState[] = [];
  let groupStart = false; // true right after '{', until the first token of the group
  let pendingSkip = 0; // fallback characters still to drop after a \uN

  const emit = (text: string) => {
    if (st.skip || !text) return;
    const last = runs[runs.length - 1];
    if (last && !!last.i === st.i && !!last.b === st.b) last.text += text;
    else runs.push({ text, ...(st.i ? { i: true } : {}), ...(st.b ? { b: true } : {}) });
  };
  const endPara = () => {
    // Scrivener 3 stores its styles as literal markers in the text: <$Scr_H::1> opens a level-1
    // heading, <$Scr_Ps::0> a paragraph style, <!$Scr_...> closes one, <$ScrKeepWithNext> etc.
    const joined = runs.map(x => x.text).join('');
    const h = joined.match(SCR_HEADING);
    const lv: Level = h && level === 0 ? (Math.min(3, Math.max(1, parseInt(h[1], 10))) as Level) : level;
    if (joined.includes('$Scr')) runs = runs.map(x => ({ ...x, text: x.text.replace(SCR_MARKER, '') }));
    let r = normalizeRuns(runs);
    // Headings are bold by style: bold is part of the heading, not of the words.
    if (lv > 0) r = normalizeRuns(r.map(x => ({ text: x.text, ...(x.i ? { i: true } : {}) })));
    paras.push({ runs: r, level: lv, ghost: '' });
    runs = [];
  };

  const n = rtf.length;
  let pos = 0;
  while (pos < n) {
    const ch = rtf[pos];
    if (ch === '{') {
      stack.push(st);
      st = { ...st };
      groupStart = true;
      pendingSkip = 0;
      pos++;
      continue;
    }
    if (ch === '}') {
      st = stack.pop() ?? st;
      groupStart = false;
      pendingSkip = 0;
      pos++;
      continue;
    }
    if (ch === '\r' || ch === '\n') { pos++; continue; }
    if (ch !== '\\') {
      groupStart = false;
      if (pendingSkip > 0) { pendingSkip--; pos++; continue; }
      emit(ch);
      pos++;
      continue;
    }
    // Backslash: control symbol or control word.
    const next = rtf[pos + 1];
    if (next === undefined) break;
    if (next === '\\' || next === '{' || next === '}') {
      groupStart = false;
      if (pendingSkip > 0) pendingSkip--;
      else emit(next);
      pos += 2;
      continue;
    }
    if (next === '\'') {
      groupStart = false;
      const hex = rtf.slice(pos + 2, pos + 4);
      pos += 4;
      if (pendingSkip > 0) { pendingSkip--; continue; }
      const byte = parseInt(hex, 16);
      if (!Number.isNaN(byte)) emit(cp1252(byte));
      continue;
    }
    if (next === '*') {
      if (groupStart) st.skip = true;
      pos += 2;
      continue;
    }
    if (next === '\n' || next === '\r') {
      // Cocoa writes a paragraph break as a backslash before the newline.
      groupStart = false;
      if (!st.skip) endPara();
      pos += 2;
      continue;
    }
    if (!/[a-zA-Z]/.test(next)) {
      groupStart = false;
      if (pendingSkip > 0) { pendingSkip--; pos += 2; continue; }
      if (next === '~') emit('\u00a0');
      else if (next === '_') emit('\u2011');
      // \- (optional hyphen), \| \: and others: ignore
      pos += 2;
      continue;
    }
    // Control word: letters, optional signed number, optional single space delimiter.
    let j = pos + 1;
    while (j < n && /[a-zA-Z]/.test(rtf[j])) j++;
    const word = rtf.slice(pos + 1, j);
    let k = j;
    if (rtf[k] === '-' || /[0-9]/.test(rtf[k] ?? '')) {
      k++;
      while (k < n && /[0-9]/.test(rtf[k])) k++;
    }
    const paramText = rtf.slice(j, k);
    const param = paramText === '' || paramText === '-' ? null : parseInt(paramText, 10);
    if (rtf[k] === ' ') k++;
    pos = k;

    const first = groupStart;
    groupStart = false;
    if (first && SKIP_DESTINATIONS.has(word)) { st.skip = true; continue; }
    if (pendingSkip > 0) { pendingSkip--; continue; }

    switch (word) {
      case 'u': {
        if (param !== null) {
          emit(String.fromCharCode(param < 0 ? param + 0x10000 : param));
          pendingSkip = st.uc;
        }
        break;
      }
      case 'uc':
        st.uc = param ?? 1;
        break;
      case 'i':
        st.i = param !== 0;
        break;
      case 'b':
        st.b = param !== 0;
        break;
      case 'plain':
        st.i = false;
        st.b = false;
        break;
      case 'pard':
        level = 0;
        break;
      case 'outlinelevel':
        level = (param !== null && param >= 0 && param <= 2 ? param + 1 : 0) as Level;
        break;
      case 'cell':
        emit('\t');
        break;
      default:
        if (PAR_WORDS.has(word)) { if (!st.skip) endPara(); }
        else if (word in CHAR_WORDS) emit(CHAR_WORDS[word]);
      // everything else (fonts, sizes, colours, spacing) is formatting we do not keep
    }
  }
  if (runs.length) endPara();
  return paras;
}
