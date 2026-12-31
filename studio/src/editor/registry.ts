import type { Editor } from '@tiptap/core';
import type { Node as PMNode, Slice } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { store } from '../store/store';
import { cleanGhost } from './ghost';
import { blockAt, currentBlock } from './writeOver';
import { similarity, SAME_PARA } from './diff';
import type { Alt, BinderNode, ParaKind } from '../model/types';
import { NOTE_CH, paraText } from '../model/util';

/** Live editors by pane key. */
export const editors = new Map<string, Editor>();

/** The editor view a drag started in, so a drop can tell "same pane" from "other pane". */
export const dragState: { view: EditorView | null } = { view: null };

export const BINDER_MIME = 'application/x-review-studio-node';
export const CARD_MIME = 'application/x-review-studio-card';

export interface Piece {
  g: string;
  l: number;
  /** Quotation or list item. */
  k?: ParaKind;
  /** Versions of this paragraph for ⇧Tab; the first is what `g` came from. */
  alts?: Alt[];
}

/** Is most of this text, in the document it comes from, Claude's? */
function fromClaude(n: BinderNode, g: string): boolean {
  if (n.origin === 'ai') return false; // the document says so itself
  const p = n.paras.find(x => cleanGhost(paraText(x) + ' ' + x.ghost).includes(g.slice(0, 80)));
  if (!p) return false;
  let c = p.ghost && p.alts?.[p.ai ?? 0]?.src === 'claude' ? p.ghost.length : 0;
  let all = p.ghost.length;
  for (const r of p.runs) {
    all += r.text.length;
    if (r.k === 'claude') c += r.text.length;
  }
  return c * 2 > all;
}

/**
 * Other versions of a paragraph: the matching paragraph in each sibling draft of the
 * document it came from (drafts 1, 2 and 2-1 of the same review, say).
 */
export function rivalsFor(srcId: string, pieces: Piece[], skipId?: string): Piece[] {
  const src = store.node(srcId);
  if (!src) return pieces;
  const sibs = store.siblings(srcId).filter(n => n.kind === 'doc' && n.id !== srcId && n.id !== skipId && !n.file);
  return pieces.map(pc => {
    // A paragraph that is itself mostly Claude's stays Claude's when it is passed on.
    const alts: Alt[] = [{ src: fromClaude(src, pc.g) ? 'claude' : srcId, label: src.title, text: pc.g }];
    if (pc.g.split(/\s+/).length >= 4) {
      for (const d of sibs) {
        let best = '';
        let bs = SAME_PARA;
        for (const p of d.paras) {
          const t = cleanGhost(paraText(p) + ' ' + p.ghost);
          if (!t || t === pc.g) continue;
          const sc = similarity(pc.g, t);
          if (sc > bs) {
            bs = sc;
            best = t;
          }
        }
        if (best && !alts.some(a => a.text === best)) alts.push({ src: fromClaude(d, best) ? 'claude' : d.id, label: d.title, text: best });
      }
    }
    return { ...pc, alts };
  });
}

/** Text of a block, written and faded together (what a sent paragraph should fade in as). */
export const fullText = (n: PMNode): string => cleanGhost(n.textContent + ' ' + String(n.attrs.ghost || ''));

/** Heading level, and quotation or list. */
export const shape = (n: PMNode): { l: number; k?: ParaKind } => (n.type.name === 'heading' ? { l: Number(n.attrs.level) || 1 } : n.attrs.kind ? { l: 0, k: n.attrs.kind as ParaKind } : { l: 0 });

export function piecesFromSlice(slice: Slice): Piece[] {
  const out: Piece[] = [];
  slice.content.descendants(n => {
    if (n.isTextblock) {
      const g = fullText(n);
      if (g) out.push({ g, ...shape(n) });
      return false;
    }
    return true;
  });
  if (!out.length) {
    const t = cleanGhost(slice.content.textBetween(0, slice.content.size, ' '));
    if (t) out.push({ g: t, l: 0 });
  }
  return out;
}

export function piecesFromSelection(editor: Editor): Piece[] {
  const { state } = editor;
  const { from, to } = state.selection;
  const out: Piece[] = [];
  state.doc.nodesBetween(from, to, (n, pos) => {
    if (!n.isTextblock) return true;
    const s = Math.max(from, pos + 1) - pos - 1;
    const e = Math.min(to, pos + 1 + n.content.size) - pos - 1;
    const whole = s <= 0 && e >= n.content.size;
    const t = cleanGhost(n.textBetween(Math.max(0, s), Math.max(0, e), ' '));
    if (t) out.push({ g: t, ...(whole ? shape(n) : { l: 0 }) });
    return false;
  });
  return out;
}

function flash(view: EditorView, from: number, count: number): void {
  requestAnimationFrame(() => {
    let pos = from;
    for (let k = 0; k < count; k++) {
      const n = view.state.doc.nodeAt(pos);
      if (!n) break;
      const dom = view.nodeDOM(pos) as HTMLElement | null;
      dom?.classList?.add('flash');
      setTimeout(() => dom?.classList?.remove('flash'), 1500);
      pos += n.nodeSize;
    }
  });
}

/**
 * Fade pieces into an editor. `at` is a block index and where to put them
 * relative to it; with no index, the block holding the editor's caret is used
 * (the caret stays put while the pane is blurred, which is how you choose
 * which paragraph fades in next).
 */
export function fadeInto(editor: Editor, pieces: Piece[], at?: { index: number; where: 'before' | 'after' }): void {
  if (!pieces.length) return;
  const { state, view } = editor;
  const { schema } = state;
  const nodes = pieces.map(p => {
    const alts = p.alts?.length ? { galts: p.alts, gi: 0 } : {};
    return p.l > 0 ? schema.nodes.heading.create({ level: Math.min(3, p.l), ghost: p.g, ...alts }) : schema.nodes.paragraph.create({ ghost: p.g, kind: p.k ?? null, ...alts });
  });
  const b = at ? blockAt(state.doc, at.index) : currentBlock(state);
  const tr = state.tr;
  let insertAt: number;
  if (!b) {
    insertAt = state.doc.content.size;
    tr.insert(insertAt, nodes);
  } else if (!b.node.textContent && !b.node.attrs.ghost) {
    insertAt = b.pos;
    tr.replaceWith(b.pos, b.pos + b.node.nodeSize, nodes);
  } else {
    insertAt = at?.where === 'before' ? b.pos : b.pos + b.node.nodeSize;
    tr.insert(insertAt, nodes);
  }
  tr.setSelection(TextSelection.create(tr.doc, insertAt + 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  flash(view, insertAt, nodes.length);
}

/** Send pieces from one pane to the pane that receives faded text. */
export function sendToWriter(fromKey: string, pieces: Piece[]): void {
  const ui = store.ui;
  if (ui.panes.length < 2) {
    store.say('Open a second pane to fade text into it');
    return;
  }
  let w = ui.writeKey;
  if (w === fromKey || !store.pane(w)) w = ui.panes.find(p => p.key !== fromKey)!.key;
  const pn = store.pane(w)!;
  if (pn.mode !== 'doc') {
    store.say('The writing pane is showing cards. Switch it to Text first');
    return;
  }
  const ed = editors.get(w);
  if (!ed) return;
  const from = store.pane(fromKey)?.id;
  fadeInto(ed, from ? rivalsFor(from, pieces, pn.id) : pieces);
  store.setUI({ writeKey: w, focusKey: w });
  // On a phone only one pane may be showing: say where it went.
  if (ui.phoneView === 'source' && typeof innerWidth === 'number' && innerWidth <= 700) store.say('Faded into your writing', { label: 'Go to Writing', run: () => store.setUI({ phoneView: 'writing' }) });
  else store.say('Faded in. Type over it, or press Tab to accept');
}

/** Remove every bit of faded text from an editor; drop lines that held nothing else. */
export function clearFaded(editor: Editor): number {
  let count = 0;
  const { state, view } = editor;
  const tr = state.tr;
  const kill: { from: number; to: number }[] = [];
  state.doc.forEach((n, pos) => {
    if (!n.attrs.ghost && !n.attrs.galts) return;
    if (n.attrs.ghost) count++;
    if (!n.textContent) kill.push({ from: pos, to: pos + n.nodeSize });
    else tr.setNodeAttribute(pos, 'ghost', '').setNodeAttribute(pos, 'galts', null).setNodeAttribute(pos, 'gi', 0);
  });
  for (const k of kill.reverse()) tr.delete(tr.mapping.map(k.from), tr.mapping.map(k.to));
  if (tr.doc.childCount === 0) tr.insert(0, state.schema.nodes.paragraph.create());
  view.dispatch(tr);
  return count;
}
/** Clear, say what went, and offer it back. */
export function clearFadedWithUndo(editor: Editor): void {
  const n = clearFaded(editor);
  if (!n) return store.say('No faded text here');
  store.say(`Cleared the faded text of ${n} paragraph${n === 1 ? '' : 's'}`, { label: 'Undo', run: () => void editor.commands.undo() });
}

export function writtenText(editor: Editor): string {
  const out: string[] = [];
  editor.state.doc.forEach(n => {
    const t = n.textContent.replaceAll(NOTE_CH, '');
    if (t) out.push(t);
  });
  return out.join('\n\n');
}

/** The selected words, if a short stretch on one line is selected (to start a search from). */
export function selectedText(): string {
  const ed = editors.get(store.ui.focusKey);
  if (!ed || ed.isDestroyed || ed.state.selection.empty) return '';
  const { from, to } = ed.state.selection;
  const t = ed.state.doc.textBetween(from, to, '\n').replaceAll(NOTE_CH, '');
  return t.length <= 80 && !t.includes('\n') ? t : '';
}
