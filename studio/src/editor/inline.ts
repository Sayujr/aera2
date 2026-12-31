import { Mark } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Mark as PMMark } from '@tiptap/pm/model';
import type { Cite, Footnote } from '../model/types';
import { NOTE_CH, uuid } from '../model/util';

/**
 * Footnotes and citations inside a line. Both are ordinary characters carrying a mark, so
 * positions in the text and in the editor stay the same: a footnote is one character without
 * width whose number is drawn by CSS; a citation is its own text, “(Kermode, 1967)”.
 */

const json = (s: string | null): unknown => {
  try {
    return JSON.parse(s || 'null');
  } catch {
    return null;
  }
};

export const FNote = Mark.create({
  name: 'fnote',
  inclusive: false,
  excludes: '',
  addAttributes() {
    return { fn: { default: null, parseHTML: el => json(el.getAttribute('data-fn')), renderHTML: a => (a.fn ? { 'data-fn': JSON.stringify(a.fn), title: (a.fn as Footnote).t || 'An empty footnote' } : {}) } };
  },
  parseHTML: () => [{ tag: 'span[data-fn]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', { ...HTMLAttributes, class: 'fn' }, 0],
  addKeyboardShortcuts() {
    return { 'Mod-Alt-f': ({ editor }) => addFootnote(editor) };
  },
});

export const CiteMark = Mark.create({
  name: 'cite',
  inclusive: false,
  addAttributes() {
    return { cite: { default: null, parseHTML: el => json(el.getAttribute('data-cite')), renderHTML: a => (a.cite ? { 'data-cite': JSON.stringify(a.cite) } : {}) } };
  },
  parseHTML: () => [{ tag: 'span[data-cite]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', { ...HTMLAttributes, class: 'cite', title: 'Citation. Click to change it' }, 0],
});

/** Where each footnote or citation is, in order. */
export function inlineMarks(editor: Editor, name: 'fnote' | 'cite'): { from: number; to: number; text: string; mark: PMMark }[] {
  const out: { from: number; to: number; text: string; mark: PMMark }[] = [];
  editor.state.doc.descendants((n, pos) => {
    if (!n.isText) return;
    const mark = n.marks.find(m => m.type.name === name);
    if (!mark) return;
    const last = out[out.length - 1];
    // Italics inside a citation split its text; it is still one citation.
    if (last && last.to === pos && last.mark.eq(mark) && name === 'cite') {
      last.to = pos + n.nodeSize;
      last.text += n.text;
    } else out.push({ from: pos, to: pos + n.nodeSize, text: n.text ?? '', mark });
  });
  return out;
}

export function addFootnote(editor: Editor): boolean {
  const { state } = editor;
  const at = state.selection.to;
  if (!state.doc.resolve(at).parent.isTextblock) return false;
  const fn: Footnote = { id: uuid(), t: '' };
  editor.view.dispatch(state.tr.insert(at, state.schema.text(NOTE_CH, [state.schema.marks.fnote.create({ fn })])).setMeta('uiEvent', 'note'));
  const go = (n: number) => {
    const box = editor.view.dom.closest('.page')?.querySelector<HTMLTextAreaElement>(`textarea[data-note="${fn.id}"]`);
    if (box) box.focus();
    else if (n) setTimeout(() => go(n - 1), 40);
  };
  go(15);
  return true;
}

export function setFootnote(editor: Editor, id: string, t: string): void {
  const hit = inlineMarks(editor, 'fnote').find(x => (x.mark.attrs.fn as Footnote).id === id);
  if (!hit) return;
  const type = editor.schema.marks.fnote;
  editor.view.dispatch(editor.state.tr.removeMark(hit.from, hit.to, type).addMark(hit.from, hit.to, type.create({ fn: { id, t } })).setMeta('uiEvent', 'note'));
}
export function removeFootnote(editor: Editor, id: string): void {
  const hit = inlineMarks(editor, 'fnote').find(x => (x.mark.attrs.fn as Footnote).id === id);
  if (hit) editor.view.dispatch(editor.state.tr.delete(hit.from, hit.to).setMeta('uiEvent', 'note'));
}

/** Put a citation at the caret, or in place of the one with the same id. */
export function putCite(editor: Editor, cite: Cite): void {
  const { state } = editor;
  const mark = state.schema.marks.cite.create({ cite });
  const old = inlineMarks(editor, 'cite').find(x => (x.mark.attrs.cite as Cite).id === cite.id);
  const tr = state.tr;
  if (old) tr.replaceWith(old.from, old.to, state.schema.text(cite.l, [mark]));
  else {
    const at = state.selection.to;
    const before = state.doc.textBetween(Math.max(0, at - 1), at, ' ');
    const gap = before && !/[\s(\u201c]/.test(before) ? ' ' : '';
    tr.insert(at, [...(gap ? [state.schema.text(gap)] : []), state.schema.text(cite.l, [mark])]);
  }
  editor.view.dispatch(tr.setMeta('uiEvent', 'cite').setMeta('writeOver', 'cite'));
  editor.commands.focus();
}
export function removeCite(editor: Editor, id: string): void {
  const old = inlineMarks(editor, 'cite').find(x => (x.mark.attrs.cite as Cite).id === id);
  if (old) editor.view.dispatch(editor.state.tr.delete(old.from, old.to).setMeta('uiEvent', 'cite'));
}

/**
 * A new citation can change others (two works by one author in a year become 2020a and 2020b):
 * rewrite those whose text is still as it was made.
 */
export function relabel(editor: Editor, labels: Map<string, string>): void {
  const tr = editor.state.tr;
  for (const x of inlineMarks(editor, 'cite').reverse()) {
    const c = x.mark.attrs.cite as Cite;
    const l = labels.get(c.id);
    if (!l || l === c.l || x.text !== c.l) continue;
    tr.replaceWith(x.from, x.to, editor.schema.text(l, [editor.schema.marks.cite.create({ cite: { ...c, l } })]));
  }
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('uiEvent', 'cite').setMeta('writeOver', 'cite'));
}

/* ---------------- copying in and out ---------------- */

/** Pasted lists and quotations become ours; copied footnotes get a life of their own. */
export function cleanPaste(html: string): string {
  if (!/<(blockquote|ul|ol)\b|data-(fn|cite)=/i.test(html)) return html;
  const d = new DOMParser().parseFromString(html, 'text/html');
  const kindOf = (el: Element) => (el.tagName === 'BLOCKQUOTE' ? 'quote' : el.closest('ol,ul')?.tagName === 'OL' ? 'number' : 'bullet');
  // Loose text in a quotation or list item goes into a paragraph of its own.
  for (const box of [...d.querySelectorAll('blockquote,li')]) {
    const kind = kindOf(box);
    let p: HTMLElement | null = null;
    for (const c of [...box.childNodes]) {
      const block = c.nodeType === 1 && /^(P|DIV|H[1-6]|UL|OL|BLOCKQUOTE)$/.test((c as Element).tagName);
      if (block) {
        p = null;
        if (/^(P|DIV)$/.test((c as Element).tagName) && !(c as Element).hasAttribute('data-kind')) (c as Element).setAttribute('data-kind', kind);
        continue;
      }
      if (!p) {
        if (!c.textContent?.trim()) continue;
        p = d.createElement('p');
        p.setAttribute('data-kind', kind);
        c.before(p);
      }
      p.append(c);
    }
  }
  for (const box of [...d.querySelectorAll('li,ul,ol,blockquote')]) box.replaceWith(...box.childNodes);
  for (const name of ['data-fn', 'data-cite'])
    for (const el of d.querySelectorAll(`[${name}]`)) {
      const v = json(el.getAttribute(name));
      if (v) el.setAttribute(name, JSON.stringify({ ...(v as object), id: uuid() }));
    }
  return d.body.innerHTML;
}

/**
 * What is copied for other apps: no faded text, versions or memo cards; quotations and lists
 * as such. (Pasting back into Escritoire turns them into ours again.)
 */
export function forOthers(html: string): string {
  if (!/data-(g|alts|gi|memos|kind|k|v)=/.test(html)) return html;
  const d = new DOMParser().parseFromString(html, 'text/html');
  for (const el of d.querySelectorAll('[data-g],[data-alts],[data-gi],[data-memos]')) for (const a of ['data-g', 'data-alts', 'data-gi', 'data-memos']) el.removeAttribute(a);
  let list: HTMLElement | null = null;
  for (const p of [...d.querySelectorAll('p[data-kind]')]) {
    const kind = p.getAttribute('data-kind');
    const tag = kind === 'quote' ? 'blockquote' : kind === 'number' ? 'ol' : 'ul';
    p.removeAttribute('data-kind');
    if (!list || list.tagName.toLowerCase() !== tag || list.nextElementSibling !== p) {
      list = d.createElement(tag);
      p.before(list);
    }
    if (tag === 'blockquote') list.append(p);
    else {
      const li = d.createElement('li');
      list.append(li);
      li.append(p);
    }
  }
  return d.body.innerHTML;
}
