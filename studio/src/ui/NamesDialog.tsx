import { useEffect, useMemo, useState } from 'react';
import { ledgerBooks, loadLedger } from '../store/ledger';
import { isCommonWord, loadTypos } from '../editor/typos';
import { paraText, walk } from '../model/util';
import { store } from '../store/store';
import { closeDialog } from './dialogs';

/**
 * Names dictation tends to mishear (authors, titles, characters, theorists, places, pseudonyms),
 * gathered from your reading ledger and this project, for a dictation dictionary such as
 * Claude Quick Write's.
 */
export function gatherNames(projectOnly: boolean): string[] {
  const count = new Map<string, number>();
  const bump = (w: string, n = 1) => {
    const t = w.trim().replace(/[’']s$/, '');
    if (t.length < 3 || /^\d/.test(t)) return;
    count.set(t, (count.get(t) ?? 0) + n);
  };
  const names = (s: string, n = 1) => {
    // Capitalised words that are not at the start of a sentence, and not everyday words.
    const words = s.match(/[\p{Lu}][\p{L}’'-]+(?:\s+[\p{Lu}][\p{L}’'-]+)*/gu) ?? [];
    for (const w of words) {
      const parts = w.split(/\s+/).filter(p => !isCommonWord(p));
      if (!parts.length) continue;
      if (parts.length === w.split(/\s+/).length && parts.length > 1) bump(w, n);
      else for (const p of parts) bump(p, n);
    }
  };
  walk(store.project.root, n => {
    if (n.special === 'trash') return false;
    names(n.title, 2);
    for (const p of n.paras) names(paraText(p));
    if (n.file?.cite) names(n.file.cite, 2);
  });
  if (store.project.book) {
    names(store.project.book.author, 3);
    names(store.project.book.title, 3);
  }
  if (!projectOnly)
    for (const b of ledgerBooks()) {
      names(b.author, 3);
      names(b.title, 1);
    }
  // A single name that is part of a longer one in the list ("García" beside "García Márquez") is dropped.
  const inLonger = new Set<string>();
  for (const w of count.keys()) if (w.includes(' ')) for (const part of w.split(' ')) inLonger.add(part);
  return [...count]
    .filter(([w, n]) => (n >= 2 || w.includes(' ')) && !(!w.includes(' ') && inLonger.has(w)))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([w]) => w)
    .slice(0, 600);
}

export function NamesDialog() {
  const [only, setOnly] = useState(false);
  const [ready, setReady] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    void Promise.all([loadTypos(), loadLedger()]).then(() => setReady(true));
  }, []);
  const list = useMemo(() => (ready ? gatherNames(only) : []), [ready, only]);
  const text = list.join('\n');
  return (
    <div className="cdlg">
      <h2>Names for your dictation dictionary</h2>
      <p className="sub">
        Names dictation tends to mishear, from {only ? 'this project' : 'your reading ledger and this project'}. Copy them into your dictation app’s custom dictionary (in Claude’s desktop app: Settings → Desktop app → Quick Write). Remove any that are wrong first.
      </p>
      <div className="row2">
        <label>
          <input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} /> Only this project
        </label>
        <span style={{ color: 'var(--mut)' }}>{ready ? `${list.length} names` : 'Gathering…'}</span>
      </div>
      <textarea className="cbox ans" rows={12} readOnly value={text} aria-label="Names" />
      <div className="acts">
        {msg && <span>{msg}</span>}
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        <button
          className="btn pri"
          disabled={!list.length}
          onClick={async () => {
            await navigator.clipboard?.writeText(text).then(
              () => setMsg('Copied'),
              () => setMsg('Couldn’t copy; select the list and copy it'),
            );
          }}
        >
          Copy list
        </button>
      </div>
    </div>
  );
}
