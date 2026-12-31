import { useEffect, useState } from 'react';
import { applyChanges, type Change } from '../find/apply';
import { hideInNode, looseParts, namesInTree, namesOf, parseNames, saveNames } from '../guard/names';
import { loadTypos } from '../editor/typos';
import { walk } from '../model/util';
import { store, useStore } from '../store/store';
import { scheduleReading } from '../assist/assistant';
import { closeDialog } from './dialogs';
import { ask } from './ask';

/** The private list of real names and the pseudonyms that stand for them. */
export function RealNamesDialog() {
  useStore('text');
  const p = store.project;
  const [text, setText] = useState(() => namesOf(p.id).map(n => `${n.real} = ${n.alias}`).join('\n'));
  const [msg, setMsg] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => void loadTypos().finally(() => setReady(true)), []);
  const list = parseNames(text);
  const found = ready ? namesInTree(p.root, list) : new Map<string, number>();
  const loose = ready ? looseParts(p, list) : [];
  const total = [...found.values()].reduce((a, b) => a + b, 0);

  function save(): boolean {
    const kept = saveNames(p.id, list);
    if (!!p.guardNames !== !!list.length) store.patchProject({ guardNames: list.length ? true : undefined });
    scheduleReading(500);
    if (!kept) setMsg('This browser won’t keep the list after the page is closed. Keep a copy of it yourself.');
    return kept;
  }
  async function putIn() {
    if (list.some(n => !n.alias) && !(await ask('Some names have no pseudonym yet; those become [name]. Go on?', 'Go on'))) return;
    save();
    const changes: Change[] = [];
    walk(p.root, n => {
      const h = hideInNode(n, list);
      const now = Object.fromEntries((['title', 'synopsis', 'notes', 'paras'] as const).filter(k => h[k] !== n[k]).map(k => [k, h[k]]));
      if (Object.keys(now).length) changes.push({ id: n.id, now, was: Object.fromEntries(Object.keys(now).map(k => [k, n[k as 'paras']])) });
    });
    const undo = applyChanges(changes);
    store.say(`Pseudonyms are in, in ${changes.length} document${changes.length === 1 ? '' : 's'}`, { label: 'Undo', run: undo });
    closeDialog();
  }
  return (
    <div className="cdlg">
      <h2>Real names and pseudonyms</h2>
      <p className="sub">
        For the people in “{p.name}”. Escritoire asks before one of these names is copied, exported or sent to Claude. The list stays on this device and is never part of the project, so fill it in on each device you write on.
      </p>
      <label className="fl">
        One on each line: Real name = Pseudonym
        <textarea id="real-names" rows={8} value={text} spellCheck={false} placeholder={'Priya Sharma = Meera\nPriya = Meera\nSunrise School = Hill School'} onChange={e => setText(e.target.value)} />
      </label>
      {loose.length > 0 && (
        <div className="row2">
          <span className="note">Also in your text on their own:</span>
          {loose.map(l => (
            <button key={l.part} className="btn sm" onClick={() => setText(t => `${t.trimEnd()}\n${l.part} = ${l.alias}`)}>
              Add {l.part} ({l.n})
            </button>
          ))}
        </div>
      )}
      <p className="note">
        {list.length ? (total ? `In this project now: ${[...found].map(([n, k]) => `${n} (${k})`).join(', ')}.` : 'None of these names is in the project now.') : ''} Nicknames, places and jobs can give a person away too; add those that matter.
      </p>
      {msg && <p className="note">{msg}</p>}
      <div className="acts">
        {total > 0 && (
          <button className="btn" onClick={() => void putIn()}>
            Put the pseudonyms in now
          </button>
        )}
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Cancel
        </button>
        <button className="btn pri" onClick={() => save() && (store.say(list.length ? 'Names saved on this device' : 'The list is empty now'), closeDialog())}>
          Save
        </button>
      </div>
    </div>
  );
}
