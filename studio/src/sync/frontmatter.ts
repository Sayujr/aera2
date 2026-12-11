// Minimal YAML front matter: enough for the keys the mirror writes plus whatever other tools add.
// Values we write are always JSON-quoted strings (a subset of YAML double-quoted scalars), so any
// Unicode, quotes, colons and newlines round-trip. Keys we do not know are kept verbatim.

export interface FrontMatter {
  /** Known scalar keys (id, title, synopsis, label, kind, ...). */
  data: Record<string, string>;
  /** Raw lines of keys we don't manage (e.g. Obsidian `tags:` lists), kept when we rewrite a file. */
  extra: string[];
  /** Text after the closing `---`. */
  body: string;
  /** True when the file started with a front matter block. */
  present: boolean;
}

/** Keys the mirror owns; everything else goes to `extra`. */
export const MANAGED_KEYS = ['id', 'title', 'synopsis', 'label', 'kind'];

function unquote(v: string): string {
  const t = v.trim();
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) {
    try {
      return JSON.parse(t);
    } catch {
      return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
  }
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) return t.slice(1, -1).replace(/''/g, "'");
  return t.replace(/\s+#.*$/, ''); // plain scalar: drop trailing comment
}

export function parseFrontMatter(text: string): FrontMatter {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const empty: FrontMatter = { data: {}, extra: [], body: src, present: false };
  if (!/^---[ \t]*\n/.test(src)) return empty;
  const lines = src.split('\n');
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)[ \t]*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  if (end < 0) return empty;
  const data: Record<string, string> = {};
  const extra: string[] = [];
  let i = 1;
  while (i < end) {
    const line = lines[i];
    const m = line.match(/^([A-Za-z_][\w-]*)\s*:(.*)$/);
    if (!m) {
      if (line.trim()) extra.push(line);
      i++;
      continue;
    }
    const key = m[1];
    const raw = m[2];
    // gather continuation lines (indented, or list items) belonging to this key
    const cont: string[] = [];
    let j = i + 1;
    while (j < end && (/^[ \t]+\S/.test(lines[j]) || /^-\s/.test(lines[j]) || lines[j].trim() === '')) {
      if (lines[j].trim() === '' && !(j + 1 < end && /^[ \t]+\S/.test(lines[j + 1]))) break;
      cont.push(lines[j]);
      j++;
    }
    if (MANAGED_KEYS.includes(key)) {
      const v = raw.trim();
      if (/^[|>][+-]?$/.test(v)) {
        const ind = Math.min(...cont.filter(l => l.trim()).map(l => l.match(/^\s*/)![0].length), 99);
        const body = cont.map(l => l.slice(ind));
        data[key] = v.startsWith('|') ? body.join('\n').replace(/\n+$/, '') : body.join(' ').replace(/\s+/g, ' ').trim();
      } else if (cont.length && !v.startsWith('"') && !v.startsWith("'")) {
        // plain multi-line scalar
        data[key] = [v, ...cont.map(l => l.trim())].filter(Boolean).join(' ');
      } else {
        data[key] = unquote([v, ...cont.map(l => l.trim())].join(' '));
      }
    } else {
      extra.push(line, ...cont);
    }
    i = j;
  }
  let body = lines.slice(end + 1).join('\n');
  body = body.replace(/^\n/, '');
  return { data, extra, body, present: true };
}

const q = (s: string) => JSON.stringify(s);

/** Serialize managed keys (in the given order; empty values skipped except id/title) plus extra lines. */
export function formatFrontMatter(fields: [string, string | undefined][], extra: string[] = []): string {
  const out = ['---'];
  for (const [k, v] of fields) {
    if (v === undefined || (v === '' && k !== 'title')) continue;
    out.push(k === 'id' || k === 'kind' ? `${k}: ${v}` : `${k}: ${q(v)}`);
  }
  out.push(...extra);
  out.push('---');
  return out.join('\n') + '\n';
}

/** Fast non-cryptographic string hash (cyrb53), as 14 hex digits. */
export function hashText(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}
