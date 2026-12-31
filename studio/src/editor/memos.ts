import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Memo } from '../model/types';
import { uuid } from '../model/util';
import { currentBlock } from './writeOver';
import { diffWords } from './diff';
import { parasToDoc } from './convert';

/**
 * Memos: cards under a paragraph. Your spoken notes ("note: …"), Claude's questions, the marks
 * a revision pass leaves, the reverse outline, and text that replaced a selection all at once
 * (held here until you say whose words they are). None of it is part of the text or exported.
 */

export const memosOf = (n: PMNode): Memo[] => (Array.isArray(n.attrs.memos) ? (n.attrs.memos as Memo[]) : []);

export function newMemo(m: Omit<Memo, 'id' | 't'>): Memo {
  return { ...m, id: uuid(), t: new Date().toISOString() };
}

function setMemos(tr: Transaction, pos: number, memos: Memo[]): Transaction {
  return tr.setNodeAttribute(pos, 'memos', memos.length ? memos : null);
}

/** Pin a memo to the paragraph with the caret (or the one at index). */
export function addMemo(editor: Editor, m: Memo, index?: number): boolean {
  const { state } = editor;
  let pos = -1;
  let node: PMNode | null = null;
  if (index === undefined) {
    const b = currentBlock(state);
    if (b) {
      pos = b.pos;
      node = b.node;
    }
  } else {
    let i = 0;
    state.doc.forEach((n, p) => {
      if (i++ === index) {
        pos = p;
        node = n;
      }
    });
  }
  if (!node || pos < 0) return false;
  editor.view.dispatch(setMemos(state.tr, pos, [...memosOf(node), m]).setMeta('memo', true).setMeta('addToHistory', true));
  return true;
}

/** Find the paragraph that holds a quote; else -1. */
export function blockWithQuote(state: EditorState, quote: string): number {
  const q = norm(quote);
  if (!q) return -1;
  let found = -1;
  let i = 0;
  state.doc.forEach(n => {
    if (found < 0 && norm(n.textContent).includes(q)) found = i;
    i++;
  });
  if (found < 0) {
    // Fall back to the first few words.
    const head = q.split(' ').slice(0, 4).join(' ');
    i = 0;
    state.doc.forEach(n => {
      if (found < 0 && head.length > 8 && norm(n.textContent).includes(head)) found = i;
      i++;
    });
  }
  return found;
}

const norm = (s: string) => s.replace(/[“”"‘’']/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

/** Remove every memo of some kinds (a pass run again replaces its marks). */
export function clearMemos(editor: Editor, keep: (m: Memo) => boolean): void {
  const tr = editor.state.tr;
  editor.state.doc.forEach((n, pos) => {
    const ms = memosOf(n);
    if (ms.length && ms.some(m => !keep(m))) setMemos(tr, pos, ms.filter(keep));
  });
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('memo', true));
}

const LABEL: Record<Memo['kind'], string> = {
  note: 'Memo',
  q: 'Claude asks',
  flag: 'Flag',
  outline: 'Outline',
  rewrite: 'Held: this replaced your selection all at once',
  other: 'Also changed on another device',
};

function memoDom(view: EditorView, getPos: () => number | undefined, n: PMNode, say: (m: string) => void): HTMLElement {
  const box = document.createElement('div');
  box.className = 'memos';
  box.contentEditable = 'false';
  const blockPos = () => {
    const at = getPos();
    if (at === undefined) return -1;
    const before = view.state.doc.resolve(at).nodeBefore;
    return before ? at - before.nodeSize : -1;
  };
  const drop = (id: string) => {
    const p = blockPos();
    if (p < 0) return;
    const node = view.state.doc.nodeAt(p);
    if (!node) return;
    view.dispatch(setMemos(view.state.tr, p, memosOf(node).filter(m => m.id !== id)).setMeta('memo', true));
  };
  for (const m of memosOf(n)) {
    const c = document.createElement('div');
    c.className = `memo k-${m.kind} by-${m.by}`;
    const h = document.createElement('b');
    h.textContent = m.kind === 'flag' && m.pass ? m.pass : m.kind === 'note' && m.by === 'claude' ? 'Claude' : LABEL[m.kind];
    c.append(h);
    const body = document.createElement('span');
    body.className = 'mt';
    body.textContent = m.kind === 'rewrite' ? `“${m.alt ?? ''}”` : m.text;
    c.append(body);
    if (m.kind === 'other' && m.para) {
      h.textContent = m.text;
      body.textContent = '';
      // What differs from the paragraph above is marked.
      const them = m.para.runs.map(r => r.text).join('');
      if (them) for (const [op, w] of diffWords(n.textContent, them)) {
        const el = op === '=' ? document.createTextNode(w) : document.createElement(op === '+' ? 'ins' : 'del');
        if (op !== '=') el.textContent = w;
        body.append(el);
      }
      if (m.para.ghost) {
        const g = document.createElement('span');
        g.className = 'gtext';
        g.textContent = ' ' + m.para.ghost;
        body.append(g);
      }
    }
    if (m.kind === 'rewrite' && m.quote) {
      const was = document.createElement('span');
      was.className = 'mw';
      was.textContent = `In place of: “${m.quote}”`;
      c.append(was);
    }
    const acts = document.createElement('span');
    acts.className = 'ma';
    const btn = (label: string, title: string, run: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.onmousedown = e => e.preventDefault();
      b.onclick = e => {
        e.preventDefault();
        run();
      };
      acts.append(b);
    };
    if (m.kind === 'rewrite') {
      btn('Use as Claude’s', 'Put it in, counted as words taken from Claude', () => useRewrite(view, blockPos(), m, true, say));
      btn('These are my words', 'Put it in as your own writing (for dictation over a selection)', () => useRewrite(view, blockPos(), m, false, say));
    }
    if (m.kind === 'other' && m.para) {
      const put = (instead: boolean) => {
        const p = blockPos();
        const node = p >= 0 ? view.state.doc.nodeAt(p) : null;
        if (!node) return;
        const mine = memosOf(node).filter(x => x.id !== m.id);
        const other = view.state.schema.nodeFromJSON(parasToDoc([instead ? { ...m.para!, ...(mine.length ? { memos: mine } : {}) } : m.para!]).content![0]);
        const tr = view.state.tr;
        if (instead) tr.replaceWith(p, p + node.nodeSize, other);
        else setMemos(tr.insert(p + node.nodeSize, other), p, mine);
        view.dispatch(tr.setMeta('style', true).setMeta('memo-use', true));
        say(instead ? 'The other device’s version is in. ⌘Z brings yours back' : 'Both kept, one after the other');
      };
      btn('Use this one', 'Put this version in place of the paragraph above', () => put(true));
      btn('Keep both', 'Add this version as a paragraph of its own', () => put(false));
    }
    btn(m.kind === 'other' ? 'Keep mine' : m.kind === 'q' ? 'Answered' : 'Dismiss', 'Remove this card', () => drop(m.id));
    c.append(acts);
    box.append(c);
  }
  return box;
}

function useRewrite(view: EditorView, pos: number, m: Memo, claude: boolean, say: (m: string) => void) {
  const node = pos >= 0 ? view.state.doc.nodeAt(pos) : null;
  if (!node || !m.quote || m.alt === undefined) return;
  const at = node.textContent.indexOf(m.quote);
  const tr = view.state.tr;
  if (at < 0) {
    say('The words it replaced have changed since; copy it from the card instead');
    return;
  }
  const from = pos + 1 + at;
  const schema = view.state.schema;
  const marks = claude ? [schema.marks.kept.create({ src: 'claude' })] : [];
  tr.replaceWith(from, from + m.quote.length, m.alt ? schema.text(m.alt, marks) : []);
  const fresh = tr.doc.nodeAt(pos);
  if (fresh) setMemos(tr, pos, memosOf(fresh).filter(x => x.id !== m.id));
  view.dispatch(tr.setMeta('memo-use', true));
  say(claude ? 'Put in, counted as Claude’s words' : 'Put in as your own words');
}

function build(doc: PMNode, say: (m: string) => void): DecorationSet {
  const decos: Decoration[] = [];
  doc.forEach((n, pos) => {
    const ms = memosOf(n);
    if (!ms.length) return;
    const t = n.textContent;
    for (const m of ms) {
      if (!m.quote || m.kind === 'outline') continue;
      const i = t.indexOf(m.quote);
      if (i >= 0) decos.push(Decoration.inline(pos + 1 + i, pos + 1 + i + m.quote.length, { class: `mq mq-${m.kind}` }));
    }
    decos.push(
      Decoration.widget(pos + n.nodeSize, (view, getPos) => memoDom(view, getPos, n, say), {
        side: -1,
        key: 'memo-' + ms.map(m => m.id).join('.') + ':' + t.length,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
  });
  return DecorationSet.create(doc, decos);
}

export interface MemoOptions {
  say: (m: string) => void;
  /** Hold text that replaces a selection all at once (an assistant's rewrite) as a card. */
  holdRewrites: () => boolean;
}

export const Memos = Extension.create<MemoOptions>({
  name: 'memos',
  addOptions() {
    return { say: () => {}, holdRewrites: () => true };
  },
  addProseMirrorPlugins() {
    const opts = this.options;
    let cacheDoc: PMNode | null = null;
    let cacheSet = DecorationSet.empty;
    let pasteKey = 0;
    /** Keep the selected words; hold the text that would replace them as a card. */
    const hold = (view: EditorView, from: number, to: number, text: string): boolean => {
      if (from === to || !opts.holdRewrites() || !/\S\s+\S/.test(text)) return false;
      const $f = view.state.doc.resolve(from);
      const $t = view.state.doc.resolve(to);
      if ($f.depth < 1 || !$f.sameParent($t)) return false;
      const pos = $f.before(1);
      const node = view.state.doc.nodeAt(pos);
      if (!node) return false;
      const quote = view.state.doc.textBetween(from, to);
      if (!/\S\s+\S/.test(quote)) return false; // a word swapped for a phrase is ordinary editing
      const m = newMemo({ text: '', by: 'claude', kind: 'rewrite', quote, alt: text.trim() });
      view.dispatch(setMemos(view.state.tr, pos, [...memosOf(node), m]).setMeta('memo', true));
      opts.say('Your words stay; the new text is held in a card under the paragraph');
      return true;
    };
    return [
      new Plugin({
        key: new PluginKey('memos'),
        props: {
          decorations(state) {
            if (state.doc !== cacheDoc) {
              cacheDoc = state.doc;
              cacheSet = build(state.doc, opts.say);
            }
            return cacheSet;
          },
          handleKeyDown(_view, e) {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') pasteKey = Date.now();
            return false;
          },
          handleTextInput(view, from, to, text) {
            // A whole phrase replacing a selected phrase in one go is an assistant (a rewrite
            // shortcut), not typing.
            return text.length >= 2 && hold(view, from, to, text);
          },
          handlePaste(view, _e, slice) {
            // The same arriving as a paste you did not make with ⌘V.
            if (Date.now() - pasteKey < 1500) return false;
            const { from, to } = view.state.selection;
            return hold(view, from, to, slice.content.textBetween(0, slice.content.size, ' '));
          },
        },
      }),
    ];
  },
});
