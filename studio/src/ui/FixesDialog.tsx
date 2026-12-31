import { useState } from 'react';
import type { Run } from '../model/types';
import { paraText } from '../model/util';
import { dropFix, keepWord, recentFixes, type Fixed } from '../editor/typos';
import { store } from '../store/store';
import { closeDialog } from './dialogs';

/** Put a word back where the fixer changed it, found again by the words before it. */
export function putBack(f: Fixed): boolean {
  const n = store.node(f.doc);
  if (!n) return false;
  const want = f.before + f.fixed;
  const i = n.paras.findIndex(p => paraText(p).includes(want));
  if (i < 0) return false;
  const p = n.paras[i];
  const at = paraText(p).indexOf(want) + f.before.length;
  let pos = 0;
  let left = f.fixed.length;
  const runs: Run[] = [];
  for (const r of p.runs) {
    const from = Math.max(0, at - pos);
    const to = Math.min(r.text.length, at + f.fixed.length - pos);
    if (to > from) {
      const first = left === f.fixed.length;
      runs.push({ ...r, text: r.text.slice(0, from) + (first ? f.orig : '') + r.text.slice(to) });
      left -= to - from;
    } else runs.push(r);
    pos += r.text.length;
  }
  store.setParas(
    n.id,
    n.paras.map((x, k) => (k === i ? { ...x, runs: runs.filter(r => r.text) } : x)),
    'fixes',
  );
  return true;
}

/** Everything the typo fixer changed since the app was opened. */
export function FixesDialog() {
  const [, tick] = useState(0);
  const [msg, setMsg] = useState('');
  const list = recentFixes();
  return (
    <div className="cdlg">
      <h2>What the typo fixer changed</h2>
      <p className="sub">Since Escritoire was opened, newest first. Putting a word back also teaches the fixer to leave it alone from now on.</p>
      <ul className="samples fixes">
        {list.map((f, i) => (
          <li key={i}>
            <span>
              …{f.before.slice(-28)}
              <del>{f.orig}</del> <b>{f.fixed}</b>
            </span>
            <button
              className="btn"
              onClick={() => {
                keepWord(f.orig);
                setMsg(putBack(f) ? `“${f.orig}” is back, and won’t be changed again` : `“${f.orig}” won’t be changed again; its place in the text has changed since, so put it back by hand`);
                dropFix(f);
                tick(x => x + 1);
              }}
            >
              Put back
            </button>
          </li>
        ))}
        {!list.length && <li>Nothing left to look over.</li>}
      </ul>
      {msg && <p className="mut">{msg}</p>}
      <div className="acts">
        <button className="btn pri" onClick={closeDialog}>
          Done
        </button>
      </div>
    </div>
  );
}
