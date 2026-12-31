import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { applyChanges, reveal, type Change } from '../find/apply';
import { findAll, matcher, replaceNode, replaceParas, type Hit, type Part } from '../find/find';
import { walk } from '../model/util';
import { store, useStore } from '../store/store';
import { selectedText } from '../editor/registry';

let open = false;
let seed = '';
const subs = new Set<() => void>();
export function openFind(): void {
  seed = selectedText();
  open = true;
  subs.forEach(f => f());
  // Open already: start again from what is selected.
  const box = document.querySelector<HTMLInputElement>('#find-q');
  box?.focus();
  box?.select();
}
function close(): void {
  open = false;
  subs.forEach(f => f());
}
export function FindHost() {
  const on = useSyncExternalStore(f => (subs.add(f), () => subs.delete(f)), () => open);
  return on ? <FindPanel /> : null;
}

const WHERE: Record<Part, string> = { text: '', faded: 'faded', footnote: 'footnote', card: 'card', title: 'title', synopsis: 'synopsis', notes: 'notes' };

function FindPanel() {
  useStore('text', 'tree', 'ui');
  const [q, setQ] = useState(seed);
  const [to, setTo] = useState('');
  const [all, setAll] = useState(false);
  const [matchCase, setCase] = useState(false);
  const [whole, setWhole] = useState(false);
  const [at, setAt] = useState(-1);
  const [msg, setMsg] = useState<{ text: string; undo?: () => void } | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const docId = store.pane(store.ui.focusKey)?.id ?? store.ui.selId;
  const re = useMemo(() => matcher(q, { matchCase, whole }), [q, matchCase, whole]);
  const hits: Hit[] = re ? findAll(store.project, all ? null : docId, re) : [];
  const swap = hits.filter(h => !h.fixed);
  useEffect(() => box.current?.select(), []);
  useEffect(() => {
    list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const go = (i: number, focus = false) => {
    if (!hits.length) return;
    const k = (i + hits.length) % hits.length;
    setAt(k);
    reveal(hits[k], focus);
  };
  function replaceOne() {
    const h = hits[at];
    if (!h || !re) return go(0);
    const n = store.node(h.doc);
    if (!n || h.fixed) return go(at + 1);
    const once = (s: string) => s.replace(re, (...a) => (a.find((x, i) => i > 0 && typeof x === 'number') === h.at ? to : (a[0] as string)));
    const change: Change =
      h.para < 0
        ? { id: h.doc, was: { [h.part]: n[h.part as 'title'] }, now: { [h.part]: once(n[h.part as 'title']) } }
        : { id: h.doc, was: { paras: n.paras }, now: { paras: replaceParas(n.paras, re, () => to, h) } };
    setMsg({ text: 'Replaced', undo: applyChanges([change]) });
    // What was the next hit is now at this place in the list, unless the new words match too.
    const again = findAll(store.project, all ? null : docId, re);
    const next = again.length < hits.length ? at : at + 1;
    if (again.length) {
      setAt(next % again.length);
      reveal(again[next % again.length], false);
    } else setAt(-1);
  }
  function replaceAll() {
    if (!re || !swap.length) return;
    const list: Change[] = [];
    walk(store.project.root, n => {
      if (all ? n.special : n.id !== docId) return;
      const now = replaceNode(n, re, () => to);
      if (Object.keys(now).length) list.push({ id: n.id, now, was: Object.fromEntries(Object.keys(now).map(k => [k, n[k as 'paras']])) });
    });
    const undo = applyChanges(list);
    setMsg({ text: `Replaced ${swap.length}${all ? ` in ${list.length} document${list.length === 1 ? '' : 's'}` : ''}`, undo });
    setAt(-1);
  }

  let lastDoc = '';
  return (
    <div
      className="find"
      role="search"
      aria-label="Find and replace"
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className="row2">
        <input
          id="find-q"
          ref={box}
          autoFocus
          type="text"
          value={q}
          placeholder="Find"
          aria-label="Find"
          onChange={e => {
            setQ(e.target.value);
            setAt(-1);
            setMsg(null);
          }}
          onKeyDown={e => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            go(e.shiftKey ? at - 1 : at + 1);
          }}
        />
        <button className="ib" title="Previous (⇧Return)" aria-label="Previous" onClick={() => go(at - 1)}>
          ↑
        </button>
        <button className="ib" title="Next (Return)" aria-label="Next" onClick={() => go(at + 1)}>
          ↓
        </button>
        <button className="ib" aria-label="Close" title="Close (Esc)" onClick={close}>
          ✕
        </button>
      </div>
      <div className="row2">
        <input type="text" value={to} placeholder="Replace with" aria-label="Replace with" onChange={e => setTo(e.target.value)} />
        <button className="btn sm" disabled={!swap.length} onClick={replaceOne}>
          Replace
        </button>
        <button className="btn sm" disabled={!swap.length} onClick={replaceAll}>
          All
        </button>
      </div>
      <div className="row2 opts">
        <label>
          <input type="checkbox" checked={all} onChange={e => (setAll(e.target.checked), setAt(-1))} /> whole project
        </label>
        <label>
          <input type="checkbox" checked={matchCase} onChange={e => setCase(e.target.checked)} /> match case
        </label>
        <label>
          <input type="checkbox" checked={whole} onChange={e => setWhole(e.target.checked)} /> whole words
        </label>
      </div>
      <div className="note" aria-live="polite">
        {q.trim() ? (hits.length ? `${at >= 0 ? `${at + 1} of ` : ''}${hits.length === 2000 ? '2000 or more' : hits.length} found${hits.length - swap.length ? `; ${hits.length - swap.length} inside citations stay as they are` : ''}` : msg ? '' : 'Nothing found') : 'Faded text, footnotes, cards, notes and titles are searched too.'}
        {msg && (
          <>
            {' '}
            {msg.text}{' '}
            {msg.undo && (
              <button
                className="msgact"
                onClick={() => {
                  msg.undo!();
                  setMsg(null);
                }}
              >
                Undo
              </button>
            )}
          </>
        )}
      </div>
      {hits.length > 0 && (
        <ol ref={list}>
          {hits.slice(0, 300).map((h, i) => {
            const head = all && h.doc !== lastDoc ? store.node(h.doc)?.title : null;
            lastDoc = h.doc;
            return (
              <li key={i}>
                {head && <b className="fdoc">{head}</b>}
                <button className={i === at ? 'on' : ''} onClick={() => go(i, true)}>
                  {WHERE[h.part] && <i>{WHERE[h.part]}: </i>}…{h.before.slice(-24)}
                  <mark>{h.hit}</mark>
                  {h.after}
                </button>
              </li>
            );
          })}
          {hits.length > 300 && <li className="note">The first 300 are listed; Replace all covers every one.</li>}
        </ol>
      )}
    </div>
  );
}
