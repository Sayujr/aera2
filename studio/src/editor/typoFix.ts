import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { fixWord, keepWord, loadTypos } from './typos';

/**
 * Fix the word just finished when the writer types a space or punctuation. Only real key
 * presses count, so dictated text is never changed. The fix flashes; Backspace straight
 * after puts the original back and remembers it.
 */

interface Last {
  from: number;
  to: number;
  orig: string;
  fixed: string;
}
interface FixState {
  last: Last | null;
  flash: DecorationSet;
}
const key = new PluginKey<FixState>('typoFix');
const ENDERS = new Set([' ', '.', ',', ';', ':', '!', '?', ')', '”', '"']);

export const TypoFix = Extension.create<{ enabled: () => boolean; say: (m: string) => void }>({
  name: 'typoFix',
  priority: 1100,
  addOptions() {
    return { enabled: () => true, say: () => {} };
  },
  onCreate() {
    void loadTypos();
  },
  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => {
        const st = key.getState(editor.state);
        const last = st?.last;
        const { state } = editor;
        if (!last || !state.selection.empty) return false;
        // Right after the fix: the caret sits after the fixed word and the key that ended it.
        if (state.selection.head !== last.to + 1 && state.selection.head !== last.to) return false;
        if (state.doc.textBetween(last.from, last.to) !== last.fixed) return false;
        const tr = state.tr.insertText(last.orig, last.from, last.to).setMeta('typoFix', 'undo').setMeta(key, { last: null });
        editor.view.dispatch(tr);
        keepWord(last.orig);
        this.options.say(`Kept “${last.orig}”. It won’t be changed again`);
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    const opts = this.options;
    return [
      new Plugin({
        key,
        state: {
          init: (): FixState => ({ last: null, flash: DecorationSet.empty }),
          apply(tr, v: FixState): FixState {
            const meta = tr.getMeta(key) as { last: Last | null; flash?: DecorationSet } | undefined;
            if (meta) return { last: meta.last, flash: meta.flash ?? DecorationSet.empty };
            if (!tr.docChanged) return v;
            const flash = v.flash.map(tr.mapping, tr.doc);
            // Anything typed after the key that ended the word ends the chance to undo.
            const last = v.last && tr.getMeta('typoFix') !== 'fix' && tr.steps.length && tr.selection.head > v.last.to + 1 ? null : v.last;
            return { last: last && { ...last, from: tr.mapping.map(last.from), to: tr.mapping.map(last.to, -1) }, flash };
          },
        },
        props: {
          decorations: state => key.getState(state)?.flash,
          handleKeyDown(view, e) {
            if (!ENDERS.has(e.key) || e.metaKey || e.ctrlKey || e.altKey || view.composing || !opts.enabled()) return false;
            const { state } = view;
            const sel = state.selection;
            if (!sel.empty) return false;
            const $h = sel.$head;
            const before = $h.parent.textBetween(0, $h.parentOffset, undefined, '￼');
            const m = before.match(/(\p{L}+)$/u);
            if (!m) return false;
            const fixed = fixWord(m[1]);
            if (!fixed || fixed === m[1]) return false;
            const to = sel.head;
            const from = to - m[1].length;
            const tr = state.tr.insertText(fixed, from, to);
            const end = from + fixed.length;
            const flash = DecorationSet.create(tr.doc, [Decoration.inline(from, end, { class: 'typofix', title: `Was “${m[1]}”. Backspace puts it back` })]);
            tr.setMeta('typoFix', 'fix').setMeta(key, { last: { from, to: end, orig: m[1], fixed }, flash });
            view.dispatch(tr);
            setTimeout(() => {
              if (key.getState(view.state)?.flash !== DecorationSet.empty) view.dispatch(view.state.tr.setMeta(key, { last: key.getState(view.state)?.last ?? null, flash: DecorationSet.empty }));
            }, 1600);
            return false; // the space (or stop) is still typed
          },
        },
      }),
    ];
  },
});
