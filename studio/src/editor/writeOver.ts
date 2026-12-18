import { Extension, InputRule, Mark } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { accept, ghostFromAlt, ghostShown, reconcile, reconcileChunk, skipWord, unfade, type AcceptKind } from './ghost';
import type { Alt } from '../model/types';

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
          // Rival versions of the paragraph (⇧Tab) and which one is under the page.
          galts: {
            default: null,
            keepOnSplit: false,
            parseHTML: el => {
              try {
                return JSON.parse(el.getAttribute('data-alts') || 'null');
              } catch {
                return null;
              }
            },
            renderHTML: attrs => (attrs.galts ? { 'data-alts': JSON.stringify(attrs.galts) } : {}),
          },
          memos: {
            default: null,
            keepOnSplit: false,
            parseHTML: el => {
              try {
                return JSON.parse(el.getAttribute('data-memos') || 'null');
              } catch {
                return null;
              }
            },
            renderHTML: attrs => (attrs.memos ? { 'data-memos': JSON.stringify(attrs.memos) } : {}),
          },
          gi: {
            default: 0,
            keepOnSplit: false,
            parseHTML: el => Number(el.getAttribute('data-gi')) || 0,
            renderHTML: attrs => (attrs.gi ? { 'data-gi': String(attrs.gi) } : {}),
          },
        },
      },
    ];
  },
});

/** A stable colour per source, for tinting kept words. */
export const srcHue = (src: string): number => {
  if (src === 'claude') return 28;
  if (src === 'talk' || src === 'start') return 210;
  let h = 0;
  for (const c of src) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (h * 7) % 360;
};

/**
 * Words kept from faded text carry where they came from. Typing next to them makes new
 * words (`inclusive: false`), so the meter can tell kept from new.
 */
export const Kept = Mark.create({
  name: 'kept',
  inclusive: false,
  addAttributes() {
    return {
      src: {
        default: '',
        parseHTML: el => el.getAttribute('data-k') || '',
        renderHTML: a => (a.src ? { 'data-k': a.src, style: `--kh:${srcHue(String(a.src))}` } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-k]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0];
  },
});

/** Words spoken in Escritoire rather than typed. Typing next to them is typing (`inclusive: false`). */
export const Spoken = Mark.create({
  name: 'spoken',
  inclusive: false,
  parseHTML() {
    return [{ tag: 'span[data-v]' }];
  },
  renderHTML() {
    return ['span', { 'data-v': '1' }, 0];
  },
});

export const altsOf = (n: PMNode): Alt[] => (Array.isArray(n.attrs.galts) ? (n.attrs.galts as Alt[]) : []);
/** Where the faded text in a block came from. */
export const ghostSrc = (n: PMNode): string => altsOf(n)[Number(n.attrs.gi) || 0]?.src || 'faded';
const keptMark = (schema: Schema, src: string) => schema.marks.kept.create({ src });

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
  toldUnfade: boolean;
}

const ghostOf = (n: PMNode): string => String(n.attrs.ghost || '');

function setGhost(tr: Transaction, pos: number, ghost: string): Transaction {
  return tr.setNodeAttribute(pos, 'ghost', ghost);
}

function buildDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.forEach((n, pos) => {
    const g = ghostOf(n);
    const alts = altsOf(n);
    if (alts.length > 1 && g) {
      const gi = Number(n.attrs.gi) || 0;
      const a = alts[gi];
      decos.push(
        Decoration.widget(
          pos + 1,
          () => {
            const el = document.createElement('span');
            el.className = 'altchip';
            el.contentEditable = 'false';
            el.title = '⇧Tab: the next version of this paragraph';
            el.textContent = `${gi + 1}/${alts.length} · ${a?.label || 'version'}`;
            el.style.setProperty('--kh', String(srcHue(a?.src || '')));
            return el;
          },
          { side: -1, key: `alt-${gi}-${alts.length}-${a?.label}`, ignoreSelection: true },
        ),
      );
    }
    if (!g) return;
    const shown = ghostShown(n.textContent, g);
    decos.push(Decoration.node(pos, pos + n.nodeSize, { 'data-ghost': shown, class: n.textContent ? 'gh' : 'gh gh-empty' }));
  });
  return DecorationSet.create(doc, decos);
}

export function acceptTab(editor: Editor, kind: AcceptKind): boolean {
  const { state, view } = editor;
  const b = currentBlock(state);
  if (!b) return false;
  const g = ghostOf(b.node);
  const t = b.node.textContent;
  const { insert, ghost } = accept(t, g, kind);
  const end = b.pos + b.node.nodeSize - 1;
  const tr = state.tr;
  const src = ghostSrc(b.node);
  if (insert) {
    tr.insert(end, state.schema.text(insert, [keptMark(state.schema, src)]));
    // Finishing a half-typed word keeps the whole word.
    const part = (t.match(/(\S*)$/) as RegExpMatchArray)[1];
    if (part && !/^\s/.test(insert)) tr.addMark(end - part.length, end, keptMark(state.schema, src));
  }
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
    return { tabN: 0, tabT: 0, toldUnfade: false };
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
          state.tr.delete(range.from, range.to).setNodeMarkup(pos, state.schema.nodes.heading, { level, ghost: ghostOf(blk), galts: blk.attrs.galts, gi: blk.attrs.gi, memos: blk.attrs.memos });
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
      'Shift-Tab': ({ editor }) => {
        const { state } = editor;
        const b = currentBlock(state);
        if (!b) return true;
        const alts = altsOf(b.node);
        if (alts.length < 2) {
          say(alts.length ? 'Only one version of this paragraph. Other drafts in the same folder, or Claude’s version, add more' : 'Nothing faded here to swap');
          return true;
        }
        const gi = ((Number(b.node.attrs.gi) || 0) + 1) % alts.length;
        const t = b.node.textContent;
        const ghost = ghostFromAlt(t, alts[gi].text);
        const tr = state.tr.setNodeAttribute(b.pos, 'gi', gi);
        setGhost(tr, b.pos, ghost).setMeta(META, 'cycle');
        editor.view.dispatch(tr);
        say(`Version ${gi + 1} of ${alts.length} (${alts[gi].label || 'untitled'}) is under the page${t.trim() ? ', from where you are' : ''}`);
        return true;
      },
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
        if (!sel.empty) return false;
        if (sel.$head.parentOffset > 0) {
          // Un-fade: a kept character at the end of the paragraph goes back under the page.
          const b = currentBlock(state);
          if (!b || sel.$head.parentOffset !== b.node.content.size) return false;
          const at = sel.head - 1;
          const kept = state.doc.rangeHasMark(at, sel.head, state.schema.marks.kept);
          if (!kept) return false;
          const t = b.node.textContent;
          const ch = t.slice(-1);
          const ng = unfade(t.slice(0, -1), ch, ghostOf(b.node));
          const tr = state.tr.delete(at, sel.head);
          setGhost(tr, b.pos, ng).setMeta(META, 'unfade');
          editor.view.dispatch(tr);
          if (!storage.toldUnfade) {
            storage.toldUnfade = true;
            say('Un-faded: kept words go back under the page, not into the bin. Esc drops them');
          }
          return true;
        }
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
        appendTransaction(trs, old, state) {
          const typed = trs.some(tr => tr.docChanged && !tr.getMeta(META) && !tr.getMeta('history$') && !tr.getMeta('uiEvent') && !tr.getMeta('typoFix'));
          if (trs.some(tr => tr.docChanged && tr.getMeta(META) !== 'tab')) storage.tabN = 0;
          if (!typed || !state.selection.empty) return null;
          const b = currentBlock(state);
          if (!b) return null;
          const g = ghostOf(b.node);
          if (!g) return null;
          const t = b.node.textContent;
          if (state.selection.$head.parentOffset !== b.node.content.size) return null;
          // What was there before: typing adds to the end; dictation and pastes add whole chunks.
          const ob = currentBlock(old);
          const oldT = ob && ob.pos === b.pos ? ob.node.textContent : null;
          if (oldT === null || !t.startsWith(oldT) || t.length === oldT.length) {
            if (!/\s$/.test(t)) return null;
            const ng = reconcile(t, g);
            return ng === g ? null : setGhost(state.tr, b.pos, ng).setMeta(META, 'reconcile');
          }
          const part = (oldT.match(/(\S*)$/) as RegExpMatchArray)[1];
          const before = oldT.slice(0, oldT.length - part.length);
          const chunk = t.slice(before.length);
          const isChunk = t.length - oldT.length > 1;
          const r = reconcileChunk(before, chunk, g, isChunk);
          if (r.ghost === g) return null;
          const tr = setGhost(state.tr, b.pos, r.ghost).setMeta(META, 'reconcile');
          const src = ghostSrc(b.node);
          for (const [s0, e0] of r.kept) tr.addMark(b.pos + 1 + s0, b.pos + 1 + e0, keptMark(state.schema, src));
          return tr;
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
  const alts = b.node.attrs.galts && g ? { galts: b.node.attrs.galts, gi: b.node.attrs.gi } : {};
  const attrsAfter = atEnd ? { ghost: g.replace(/^\s+/, ''), ...alts } : { ...b.node.attrs, ghost: g };
  tr.split(sel.head, 1, [{ type: typeAfter, attrs: attrsAfter }]);
  setGhost(tr, b.pos, '');
  if (g) tr.setNodeAttribute(b.pos, 'galts', null);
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
    const keep = { ghost: ghostOf(n), galts: n.attrs.galts, gi: n.attrs.gi, memos: n.attrs.memos };
    tr.setNodeMarkup(pos, type, level > 0 ? { level, ...keep } : keep);
    return false;
  });
  view.dispatch(tr.setMeta(META, 'style'));
  return true;
}
