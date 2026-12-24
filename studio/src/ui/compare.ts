import type { BinderNode } from '../model/types';
import { paraText, walk } from '../model/util';
import { store } from '../store/store';
import { openDialog } from './dialogs';

/** A document's paragraphs with faded text counted in, for comparing versions side by side. */
const whole = (n: BinderNode) => n.paras.map(x => ({ runs: [{ text: (paraText(x) + (x.ghost ? (paraText(x) ? ' ' : '') + x.ghost : '')).trim() }], level: x.level, ghost: '' })).filter(x => x.runs[0].text);
const src = (n: BinderNode) => (n.paras.some(x => x.alts?.[x.ai ?? 0]?.src === 'claude') ? 'claude' : n.id);

/** The document this one should be compared with: its original, or its newest version. */
export function compareTarget(n: BinderNode): BinderNode | null {
  if (n.versionOf) return store.node(n.versionOf);
  let last: BinderNode | null = null;
  walk(store.project.root, x => {
    if (x.special === 'trash') return false;
    if (x.versionOf === n.id) last = x;
  });
  return last;
}

/** Open two documents side by side, paragraph by paragraph, with the words that differ marked. */
export function compareDocs(aId: string, bId: string): void {
  const a = store.node(aId);
  const b = store.node(bId);
  if (!a || !b) return void store.say('One of the two documents isn’t here any more');
  // The older (original) on the left.
  const [l, r] = b.versionOf === a.id || !a.versionOf ? [a, b] : [b, a];
  openDialog({ kind: 'merge', left: { label: l.title, src: src(l), paras: whole(l) }, right: { label: r.title, src: src(r), paras: whole(r) } });
}
