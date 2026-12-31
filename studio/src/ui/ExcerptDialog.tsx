import { useEffect, useState } from 'react';
import type { Para } from '../model/types';
import { parasToDoc } from '../editor/convert';
import { editors } from '../editor/registry';
import { loadTypos } from '../editor/typos';
import { countNames, hideNames, namesOf } from '../guard/names';
import { NOTE_CH, plainPara } from '../model/util';
import { store } from '../store/store';
import { closeDialog } from './dialogs';

const ASKS = [
  ['What is happening here?', 'She answers for her daughter, twice, before the daughter speaks.'],
  ['What does it show?', 'That deciding is something the family does aloud, together.'],
  ['What complicates it?', 'The daughter later says she had already filled in the form.'],
] as const;

/** Your own faded text: yours to write over, and counted as yours. */
export const ownFaded = (text: string, src: 'start' | 'talk', label: string): Para => ({ runs: [], level: 0, ghost: text, alts: [{ src, label, text }], ai: 0 });

/** From an interview excerpt to a claim, in your words only: the quotation, then your answers faded under it. */
export function ExcerptDialog({ paneKey }: { paneKey?: string }) {
  const key = paneKey ?? store.ui.writeKey ?? store.ui.focusKey;
  const [sel] = useState(() => {
    for (const k of [key, store.ui.focusKey, ...store.ui.panes.map(p => p.key)]) {
      const ed = editors.get(k);
      if (!ed || ed.isDestroyed || ed.state.selection.empty) continue;
      const { from, to } = ed.state.selection;
      return { key: k, from, to, text: ed.state.doc.textBetween(from, to, '\n').replaceAll(NOTE_CH, '') };
    }
    return null;
  });
  const [quote, setQuote] = useState(sel?.text ?? '');
  const [who, setWho] = useState('');
  const [a, setA] = useState(['', '', '']);
  const [hide, setHide] = useState(true);
  const [ready, setReady] = useState(false);
  useEffect(() => void loadTypos().finally(() => setReady(true)), []);
  const names = namesOf(store.project.id);
  const found = ready ? [...countNames([quote, who, ...a].join('\n'), names).keys()] : [];
  const node = store.node(store.pane(key)?.id ?? '');

  function put() {
    const swap = (s: string) => (hide && found.length ? hideNames(s, names) : s);
    const lines = quote.split(/\n+/).map(s => swap(s.trim())).filter(Boolean);
    if (who.trim()) lines[lines.length - 1] += ` (${swap(who.trim())})`;
    const answers = a.map(s => swap(s.trim())).filter(Boolean).map(s => (/[.!?…”"]$/.test(s) ? s : s + '.')).join(' ');
    const paras: Para[] = [...lines.map(l => ({ ...plainPara(l), kind: 'quote' as const })), ...(answers ? [ownFaded(answers, 'start', 'your answers')] : [])];
    const ed = editors.get(key);
    if (!ed || ed.isDestroyed || !node) return;
    const { state } = ed;
    const $to = state.doc.resolve(state.selection.to);
    const at = $to.depth ? $to.after(1) : state.doc.content.size;
    const nodes = parasToDoc(paras).content!.map(j => state.schema.nodeFromJSON(j));
    const tr = state.tr;
    // The excerpt was selected in this very paragraph, all of it: turn it into the quotation instead of repeating it.
    const block = $to.depth ? state.doc.resolve($to.before(1)).nodeAfter : null;
    const whole = sel?.key === key && block && !block.attrs.ghost && block.textContent.replaceAll(NOTE_CH, '').trim() === sel.text.trim() && !block.textContent.includes(NOTE_CH);
    const empty = block && !block.textContent && !block.attrs.ghost;
    const from = whole || empty ? $to.before(1) : at;
    if (whole || empty) tr.replaceWith(from, at, nodes);
    else tr.insert(at, nodes);
    const size = nodes.reduce((s, n) => s + n.nodeSize, 0);
    ed.view.dispatch(tr.setMeta('uiEvent', 'excerpt').setMeta('style', true));
    closeDialog();
    ed.chain().focus().setTextSelection(from + size - 1).scrollIntoView().run();
    store.say(answers ? 'Your answers are faded under the excerpt. Write over them' : 'The excerpt is in');
  }
  return (
    <div className="cdlg">
      <h2>From excerpt to claim</h2>
      <p className="sub">Your words only. The excerpt goes in as a quotation, and your three answers appear faded under it for you to write over.</p>
      <label className="fl">
        The excerpt
        <textarea id="excerpt-q" rows={5} value={quote} onChange={e => setQuote(e.target.value)} placeholder="Paste it here, or select it in the text first" />
      </label>
      <label className="fl">
        Who, and where it is from
        <input type="text" value={who} onChange={e => setWho(e.target.value)} placeholder="Meera, interview 3" />
      </label>
      {found.length > 0 && (
        <label className="row2">
          <input type="checkbox" checked={hide} onChange={e => setHide(e.target.checked)} /> Use the pseudonym for {found.join(', ')}
        </label>
      )}
      {ASKS.map(([q, eg], i) => (
        <label className="fl" key={q}>
          {q}
          <textarea rows={2} value={a[i]} placeholder={eg} onChange={e => setA(a.map((x, k) => (k === i ? e.target.value : x)))} />
        </label>
      ))}
      <div className="acts">
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Cancel
        </button>
        <button className="btn pri" disabled={!quote.trim() || !node || !!node.file} onClick={put}>
          Put it in “{node?.title ?? ''}”
        </button>
      </div>
    </div>
  );
}
