// Export the binder as nested folders of files, for Scrivener's File > Import > Files... (which
// keeps sub-folders as binder folders) and for uploading to Google Drive.
//
// Layout (see docs/scrivener-format.md, "Folder tree export"):
//   01 Part One/
//     00 Part One.md          <- the folder's own text, only if it has any
//     01 Chapter One.md
//     02 Chapter Two/          <- a document with children becomes a folder ...
//       00 Chapter Two.md      <- ... and its own text goes first inside it, prefixed 00
//       01 Scene 2.1.md
// Numeric prefixes keep binder order whatever order the importer or file browser sorts by.
// Trash is skipped. Synopsis and notes are not written into the text; with `sidecars` they are
// written next to the document as "NN Title.synopsis.txt" / "NN Title.notes.txt".
// Ghost text is never written.

import type { BinderNode, OutFile, Para } from '../model/types';
import { joinPath, safeName } from '../sync/adapter';
import { hasText, parasPlain } from './common';
import { parasToMarkdown } from './markdown';
import { parasToRtf } from './rtf';

export type TreeFormat = 'md' | 'rtf' | 'txt';

export interface FolderTreeOptions {
  /** Folder to put everything under, e.g. the project name. Default: none. */
  root?: string;
  /** Write synopsis and notes as sidecar .txt files next to each document. Default false. */
  sidecars?: boolean;
  /** Prefix names with order numbers (default true). */
  numbered?: boolean;
}

/** Render paragraphs in a tree format. */
export function renderParas(paras: Para[], format: TreeFormat): string {
  if (format === 'rtf') return parasToRtf(paras);
  if (format === 'md') return parasToMarkdown(paras);
  // Plain text: one paragraph per line, which is how Scrivener splits imported plain text.
  return paras.length ? parasPlain(paras) + '\n' : '';
}

const prefix = (i: number, width: number) => String(i).padStart(width, '0');

export function buildFolderTree(nodes: BinderNode[], format: TreeFormat, opts: FolderTreeOptions = {}): OutFile[] {
  const out: OutFile[] = [];
  const numbered = opts.numbered ?? true;

  const visit = (list: BinderNode[], dir: string) => {
    const kept = list.filter(n => n.special !== 'trash');
    const width = Math.max(2, String(kept.length).length);
    kept.forEach((n, idx) => {
      const name = (numbered ? prefix(idx + 1, width) + ' ' : '') + safeName(n.title);
      const own = hasText(n.paras);
      const sidecars = (base: string) => {
        if (!opts.sidecars) return;
        if (n.synopsis.trim()) out.push({ path: joinPath(base + '.synopsis.txt'), data: n.synopsis.trimEnd() + '\n' });
        if (n.notes.trim()) out.push({ path: joinPath(base + '.notes.txt'), data: n.notes.trimEnd() + '\n' });
      };
      if (n.children.length) {
        const sub = joinPath(dir, name);
        if (own || (opts.sidecars && (n.synopsis.trim() || n.notes.trim()))) {
          const selfName = (numbered ? prefix(0, Math.max(2, String(n.children.length).length)) + ' ' : '') + safeName(n.title);
          if (own) out.push({ path: joinPath(sub, `${selfName}.${format}`), data: renderParas(n.paras, format) });
          sidecars(joinPath(sub, selfName));
        }
        visit(n.children, sub);
      } else if (n.kind === 'doc' || own) {
        out.push({ path: joinPath(dir, `${name}.${format}`), data: renderParas(n.paras, format) });
        sidecars(joinPath(dir, name));
      }
      // An empty folder with no children has no file to carry it and is omitted.
    });
  };

  visit(nodes, opts.root ? safeName(opts.root) : '');
  return out;
}
