import { Extension, InputRule } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { accept, ghostShown, reconcile, skipWord, type AcceptKind } from './ghost';

/**
 * Write-over editing: every paragraph and heading carries a `ghost` attribute
 * holding faded text. The faded text is drawn after the typed text with CSS
 * (`::after { content: attr(data-ghost) }`), so it is never selectable, never
 * copied as text and never exported.
 */

export const GhostAttr = Extension.create({
  name: 'ghostAttr',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          ghost: {
            default: '',
            keepOnSplit: false,
            parseHTML: el => el.getAttribute('data-g') || '',
            renderHTML: attrs => (attrs.ghost ? { 'data-g': attrs.ghost } : {}),
          },
        },
      },
    ];
  },
});

export interface Block {
  node: PMNode;
  pos: number;
}

/** The top-level textblock that holds the selection head. */
export function currentBlock(state: EditorState): Block | null {
  const { $head } = state.selection;
  for (let d = $head.depth; d > 0; d--) {
    const n = $head.node(d);
    if (n.isTextblock) return { node: n, pos: $head.before(d) };
  }
  // NodeSelection on a block
  const sel = state.selection as { node?: PMNode; from: number };
  if (sel.node?.isTextblock) return { node: sel.node, pos: sel.from };
  return null;
}

export function blockAt(doc: PMNode, index: number): Block | null {
  let pos = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const n = doc.child(i);
    if (i === index) return { node: n, pos };
    pos += n.nodeSize;
  }
  return null;
}

export function blockIndexAt(doc: PMNode, pos: number): number {
  const $p = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  return $p.depth >= 1 ? $p.index(0) : Math.min($p.index(0), doc.childCount - 1);
}

export const writeOverKey = new PluginKey('writeOver');
const META = 'writeOver';

export interface WriteOverOptions {
  say: (msg: string) => void;
}

interface WriteOverStorage {
  tabN: number;
  tabT: number;
}

const ghostOf = (n: PMNode): string => String(n.attrs.ghost || '');

function setGhost(tr: Transaction, pos: number, ghost: string): Transaction {
  return tr.setNodeAttribute(pos, 'ghost', ghost);
}

function buildDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.forEach((n, pos) => {
    const g = ghostOf(n);
    if (!g) return;
    const shown = ghostShown(n.textContent, g);
    decos.push(Decoration.node(pos, pos + n.nodeSize, { 'data-ghost': shown, class: n.textContent ? 'gh' : 'gh gh-empty' }));
  });
  return DecorationSet.create(doc, decos);
}

function acceptTab(editor: Editor, kind: AcceptKind): boolean {
  const { state, view } = editor;
  const b = currentBlock(state);
  if (!b) return false;
  const g = ghostOf(b.node);
  const t = b.node.textContent;
  const { insert, ghost } = accept(t, g, kind);
  const end = b.pos + b.node.nodeSize - 1;
  const tr = state.tr;
  if (insert) tr.insert(end, state.schema.text(insert));
  setGhost(tr, b.pos, ghost);
  tr.setSelection(TextSelection.create(tr.doc, end + insert.length));
  tr.setMeta(META, 'tab');
  view.dispatch(tr.scrollIntoView());
  return true;
}

export const WriteOver = Extension.create<WriteOverOptions, WriteOverStorage>({
  name: 'writeOver',
  priority: 1000,

  addOptions() {
    return { say: () => {} };
  },

  addStorage() {
    return { tabN: 0, tabT: 0 };
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^(#{1,3})\s$/,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          const blk = $from.parent;
          if (!blk.isTextblock) return null;
          const pos = $from.before();
          const level = match[1].length;
          state.tr.delete(range.from, range.to).setNodeMarkup(pos, state.schema.nodes.heading, { level, ghost: ghostOf(blk) });
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    const say = (m: string) => this.options.say(m);
    const storage = this.storage;
    return {
      Tab: ({ editor }) => {
        const b = currentBlock(editor.state);
        if (!b || !ghostOf(b.node)) {
          say('Nothing faded here. ⌥-click a paragraph in another pane, select text there, or drag it in');
          return true;
        }
        const now = performance.now();
        storage.tabN = now - storage.tabT < 450 ? storage.tabN + 1 : 1;
        storage.tabT = now;
        const kind: AcceptKind = storage.tabN === 1 ? 'w' : storage.tabN === 2 ? 's' : 'p';
        acceptTab(editor, kind);
        say({ w: 'Word accepted', s: 'Sentence accepted', p: 'Paragraph accepted' }[kind]);
        return true;
      },
      'Shift-Tab': () => true,
      Escape: ({ editor }) => {
        const b = currentBlock(editor.state);
        if (!b || !ghostOf(b.node)) return false;
        editor.view.dispatch(setGhost(editor.state.tr, b.pos, '').setMeta(META, 'esc'));
        say('Faded text dropped for this paragraph');
        return true;
      },
      'Alt-ArrowRight': ({ editor }) => {
        const { state } = editor;
        const b = currentBlock(state);
        if (!b || !ghostOf(b.node) || !state.selection.empty) return false;
        if (state.selection.$head.parentOffset < b.node.content.size) return false;
        editor.view.dispatch(setGhost(state.tr, b.pos, skipWord(ghostOf(b.node))).setMeta(META, 'skip'));
        return true;
      },
      Enter: ({ editor }) => splitWithGhost(editor, false, say),
      'Shift-Enter': ({ editor }) => splitWithGhost(editor, true, say),
      Backspace: ({ editor }) => {
        const { state } = editor;
        const sel = state.selection;
        if (!sel.empty || sel.$head.parentOffset !== 0) return false;
        const b = currentBlock(state);
        if (!b) return false;
        const g = ghostOf(b.node);
        if (!b.node.textContent && g) {
          editor.view.dispatch(setGhost(state.tr, b.pos, '').setMeta(META, 'clear'));
          say('Faded paragraph cleared. Backspace again removes the line');
          return true;
        }
        const $pos = state.doc.resolve(b.pos);
        const prev = $pos.nodeBefore;
        if (!prev || !prev.isTextblock) return false;
        const prevPos = b.pos - prev.nodeSize;
        const merged = [ghostOf(prev), g].filter(Boolean).join(' ');
        const tr = state.tr.join(b.pos);
        setGhost(tr, prevPos, merged);
        tr.setSelection(TextSelection.create(tr.doc, prevPos + 1 + prev.content.size));
        editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
      'Mod-Alt-0': ({ editor }) => setLevel(editor, 0),
      'Mod-Alt-1': ({ editor }) => setLevel(editor, 1),
      'Mod-Alt-2': ({ editor }) => setLevel(editor, 2),
      'Mod-Alt-3': ({ editor }) => setLevel(editor, 3),
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    let cacheDoc: PMNode | null = null;
    let cacheSet: DecorationSet = DecorationSet.empty;
    return [
      new Plugin({
        key: writeOverKey,
        props: {
          decorations(state) {
            if (state.doc !== cacheDoc) {
              cacheDoc = state.doc;
              cacheSet = buildDecorations(state.doc);
            }
            return cacheSet;
          },
        },
        appendTransaction(trs, _old, state) {
          const typed = trs.some(tr => tr.docChanged && !tr.getMeta(META) && !tr.getMeta('history$') && !tr.getMeta('uiEvent'));
          if (trs.some(tr => tr.docChanged && tr.getMeta(META) !== 'tab')) storage.tabN = 0;
          if (!typed || !state.selection.empty) return null;
          const b = currentBlock(state);
          if (!b) return null;
          const g = ghostOf(b.node);
          if (!g) return null;
          const t = b.node.textContent;
          if (state.selection.$head.parentOffset !== b.node.content.size || !/\s$/.test(t)) return null;
          const ng = reconcile(t, g);
          if (ng === g) return null;
          return setGhost(state.tr, b.pos, ng).setMeta(META, 'reconcile');
        },
      }),
    ];
  },
});

function splitWithGhost(editor: Editor, soft: boolean, say: (m: string) => void): boolean {
  const { state, view } = editor;
  const sel = state.selection;
  if (!sel.empty) return false;
  const b = currentBlock(state);
  if (!b) return false;
  const g = ghostOf(b.node);
  const off = sel.$head.parentOffset;
  const atEnd = off >= b.node.content.size;
  const para = state.schema.nodes.paragraph;
  if (!soft && atEnd && !g) {
    // Step into an already faded empty paragraph below instead of adding a blank line.
    const next = state.doc.resolve(b.pos + b.node.nodeSize).nodeAfter;
    if (next && !next.textContent && ghostOf(next)) {
      const tr = state.tr.setSelection(TextSelection.create(state.doc, b.pos + b.node.nodeSize + 1));
      view.dispatch(tr.scrollIntoView());
      return true;
    }
    return false; // default split
  }
  if (!g && !soft) return false;
  const tr = state.tr;
  const typeAfter = atEnd ? para : b.node.type;
  const attrsAfter = atEnd ? { ghost: g.replace(/^\s+/, '') } : { ...b.node.attrs, ghost: g };
  tr.split(sel.head, 1, [{ type: typeAfter, attrs: attrsAfter }]);
  setGhost(tr, b.pos, '');
  tr.setMeta(META, 'split');
  view.dispatch(tr.scrollIntoView());
  if (g && atEnd) say('Paragraph break; the rest of the faded text moved down');
  return true;
}

export function setLevel(editor: Editor, level: number): boolean {
  const { state, view } = editor;
  const { from, to } = state.selection;
  const tr = state.tr;
  state.doc.nodesBetween(from, to, (n, pos) => {
    if (!n.isTextblock) return true;
    const type = level > 0 ? state.schema.nodes.heading : state.schema.nodes.paragraph;
    tr.setNodeMarkup(pos, type, level > 0 ? { level, ghost: ghostOf(n) } : { ghost: ghostOf(n) });
    return false;
  });
  view.dispatch(tr.setMeta(META, 'style'));
  return true;
}
