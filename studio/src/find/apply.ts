import type { Editor } from '@tiptap/core';
import type { BinderNode, Para } from '../model/types';
import { NOTE_CH } from '../model/util';
import { docToParas, parasToDoc } from '../editor/convert';
import { editors } from '../editor/registry';
import { store } from '../store/store';
import type { Hit } from './find';

/** The open editor on a document, the writing pane first. */
export function editorOn(id: string): Editor | null {
  const keys = [store.ui.writeKey, store.ui.focusKey, ...store.ui.panes.map(p => p.key)];
  for (const k of keys) if (store.pane(k)?.id === id && store.pane(k)?.mode === 'doc') {
    const ed = editors.get(k);
    if (ed && !ed.isDestroyed) return ed;
  }
  return null;
}

/** Put changed paragraphs in, one step to undo with ⌘Z if the document is open. */
export function putParas(id: string, next: Para[]): void {
  const n = store.node(id);
  if (!n) return;
  const ed = editorOn(id);
  const now = ed ? docToParas(ed.state.doc) : n.paras;
  if (!ed || now.length !== next.length || ed.state.doc.childCount !== next.length) {
    store.setParas(id, next, 'find');
    return;
  }
  const tr = ed.state.tr;
  const starts: number[] = [];
  ed.state.doc.forEach((_, pos) => void starts.push(pos));
  for (let i = next.length - 1; i >= 0; i--) {
    if (JSON.stringify(next[i]) === JSON.stringify(now[i])) continue;
    const old = ed.state.doc.child(i);
    tr.replaceWith(starts[i], starts[i] + old.nodeSize, ed.schema.nodeFromJSON(parasToDoc([next[i]]).content![0]));
  }
  if (tr.docChanged) ed.view.dispatch(tr.setMeta('style', true).setMeta('writeOver', 'replace'));
}

export type Change = { id: string; was: Partial<BinderNode>; now: Partial<BinderNode> };

/** Apply changes to several documents; the function returned takes them back where nothing has changed since. */
export function applyChanges(list: Change[]): () => void {
  const put = (id: string, patch: Partial<BinderNode>) => {
    const { paras, ...rest } = patch;
    if (Object.keys(rest).length) store.update(id, rest);
    if (paras) putParas(id, paras);
  };
  for (const c of list) put(c.id, c.now);
  const after = new Map(list.map(c => [c.id, JSON.stringify(store.node(c.id)?.paras)]));
  return () => {
    let kept = 0;
    for (const c of list) {
      if (c.was.paras && JSON.stringify(store.node(c.id)?.paras) !== after.get(c.id)) {
        kept++;
        continue;
      }
      put(c.id, c.was);
    }
    store.say(kept ? `Undone, except in ${kept} document${kept === 1 ? '' : 's'} you have changed since` : 'Undone');
  };
}

/** Where a hit is in an open editor. */
export function rangeOf(ed: Editor, h: Hit): { from: number; to: number } | null {
  if (h.para < 0 || h.para >= ed.state.doc.childCount) return null;
  let pos = 0;
  ed.state.doc.forEach((_, p, i) => void (i === h.para && (pos = p)));
  const n = ed.state.doc.child(h.para);
  if (h.part === 'text') return n.textContent.slice(h.at, h.at + h.len).replaceAll(NOTE_CH, '') === h.hit ? { from: pos + 1 + h.at, to: pos + 1 + h.at + h.len } : null;
  const end = pos + 1 + n.content.size;
  return { from: end, to: end };
}

/** Open the document a hit is in, and show it there. */
export function reveal(h: Hit, focus: boolean): void {
  const open = store.ui.panes.find(p => p.id === h.doc && p.mode === 'doc');
  const key = open?.key ?? store.ui.writeKey ?? store.ui.focusKey;
  if (!open) store.openIn(key, h.doc);
  if (store.pane(key)?.mode !== 'doc') store.patchPane(key, { mode: 'doc' });
  const go = (tries: number) => {
    const ed = editors.get(key);
    const r = ed && !ed.isDestroyed && store.pane(key)?.id === h.doc ? rangeOf(ed, h) : null;
    if (!r) {
      if (tries && h.para >= 0) setTimeout(() => go(tries - 1), 60);
      return;
    }
    ed!.commands.setTextSelection(r);
    if (focus) ed!.commands.focus();
    const at = ed!.view.domAtPos(r.from).node;
    ((at.nodeType === 1 ? at : at.parentElement) as HTMLElement | null)?.scrollIntoView({ block: 'center' });
    mark(ed!, r, h);
  };
  go(20);
}

/** A passing highlight over the hit, since the caret may still be in the search box. */
function mark(ed: Editor, r: { from: number; to: number }, h: Hit): void {
  document.querySelectorAll('.findhit').forEach(e => e.remove());
  const page = ed.view.dom.parentElement;
  if (!page) return;
  const rects: DOMRect[] = [];
  if (r.to > r.from) {
    const range = document.createRange();
    const a = ed.view.domAtPos(r.from);
    const b = ed.view.domAtPos(r.to);
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    rects.push(...range.getClientRects());
  } else {
    let pos = 0;
    ed.state.doc.forEach((_, p, i) => void (i === h.para && (pos = p)));
    const el = ed.view.nodeDOM(pos) as HTMLElement | null;
    if (el?.getBoundingClientRect) rects.push(el.getBoundingClientRect());
  }
  for (const q of rects) {
    const d = document.createElement('div');
    d.className = 'findhit';
    Object.assign(d.style, { left: q.left + 'px', top: q.top + 'px', width: q.width + 'px', height: q.height + 'px' });
    document.body.append(d);
    setTimeout(() => d.remove(), 1600);
  }
}
