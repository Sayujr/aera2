import { useEffect, useRef, useState } from 'react';
import type { Cite, CiteItem, Para, RefItem } from '../model/types';
import { onClaudeAi } from '../ai/claude';
import { bibliography, citedKeys, citesIn, findRefs, labels, listName, people, styleOf, STYLES, yearOf } from '../cite/engine';
import { addRefs, checkKey, fetchLibrary, forgetRefs, loadRefs, saveZoteroKey, zoteroKey, type Library } from '../cite/library';
import { readRefs } from '../cite/import';
import { fillRefs, keepRefs, restyle } from '../cite/project';
import { docToParas } from '../editor/convert';
import { inlineMarks, putCite, relabel, removeCite } from '../editor/inline';
import { editors } from '../editor/registry';
import { parasToHtml } from '../export/html';
import { paraText, uuid } from '../model/util';
import { store, useStore } from '../store/store';
import { closeDialog } from './dialogs';
import { ask } from './ask';

export function CiteDialog({ paneKey, citeId, tab: first }: { paneKey?: string; citeId?: string; tab?: 'cite' | 'refs' | 'library' }) {
  useStore('text');
  const [tab, setTab] = useState(first ?? 'cite');
  const [lib, setLib] = useState<Library | null | undefined>(undefined);
  useEffect(() => {
    void loadRefs().then(l => {
      setLib(l);
      // Nothing to cite from yet: start by bringing works in.
      if (!l && !first && !citeId && !Object.keys(store.project.refs ?? {}).length) setTab('library');
    });
  }, [first, citeId]);
  const style = styleOf(store.project);
  return (
    <div className="cdlg citedlg">
      <h2>Citations</h2>
      <div className="tabs4" role="tablist">
        {(
          [
            ['cite', citeId ? 'This citation' : 'Cite'],
            ['refs', listName(style)],
            ['library', 'Zotero and files'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'cite' && lib !== undefined && <Pick lib={lib} paneKey={paneKey ?? store.ui.writeKey ?? store.ui.focusKey} citeId={citeId} style={style} />}
      {tab === 'refs' && <Refs style={style} />}
      {tab === 'library' && lib !== undefined && <Works lib={lib} setLib={setLib} />}
    </div>
  );
}

const nameOf = (r: RefItem) => `${people(r) || String(r.title ?? '')}${yearOf(r) ? `, ${yearOf(r)}` : ''}`;

function Pick({ lib, paneKey, citeId, style }: { lib: Library | null; paneKey: string; citeId?: string; style: string }) {
  const ed = editors.get(paneKey);
  const old = ed && citeId ? (inlineMarks(ed, 'cite').find(x => (x.mark.attrs.cite as Cite).id === citeId) ?? null) : null;
  const was = old?.mark.attrs.cite as Cite | undefined;
  const [q, setQ] = useState('');
  const [items, setItems] = useState<CiteItem[]>(was?.items ?? []);
  const [inText, setInText] = useState(!!was?.inText);
  const [show, setShow] = useState('');
  const [busy, setBusy] = useState(false);
  const refs = store.project.refs ?? {};
  // The project's own works first: most citations repeat.
  const pool = [...Object.values(refs), ...(lib?.items ?? []).filter(r => !refs[r.id])];
  const by = new Map(pool.map(r => [r.id, r]));
  const found = findRefs(pool, q, 30);
  const known = Object.fromEntries(items.map(i => [i.key, by.get(i.key)]).filter(x => x[1])) as Record<string, RefItem>;
  const id = useRef(citeId ?? uuid()).current;
  const draft: Cite = { id, items, l: '', ...(inText ? { inText: true } : {}) };
  const key = JSON.stringify(draft) + style;
  useEffect(() => {
    let on = true;
    if (!items.length) setShow('');
    else void labels([draft], known, style).then(m => on && setShow(m.get(id) ?? ''), () => on && setShow(''));
    return () => {
      on = false;
    };
  }, [key]);
  if (!ed || ed.isDestroyed) return <p>Open the document you want to cite in first.</p>;

  const patch = (k: number, p: Partial<CiteItem>) => setItems(items.map((x, i) => (i === k ? { ...x, ...p } : x)));
  async function put() {
    if (!ed || !items.length) return;
    setBusy(true);
    try {
      keepRefs(Object.values(known));
      // Work it out with the document's other citations: two works by one author in a year become a and b.
      const others = citesIn(docToParas(ed.state.doc)).map(c => c.cite).filter(c => c.id !== id);
      const made = await labels([...others, draft], store.project.refs ?? {}, style);
      const l = made.get(id);
      if (!l) return;
      closeDialog();
      putCite(ed, { ...draft, l });
      relabel(ed, made);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <input
        id="cite-q"
        type="text"
        autoFocus
        value={q}
        placeholder={pool.length ? `Search ${pool.length} works: author, year, title` : 'No works yet: bring some in under “Zotero and files”'}
        aria-label="Search your works"
        onChange={e => setQ(e.target.value)}
        onKeyDown={e => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (q.trim() && found[0]) {
            setItems([...items, { key: found[0].id }]);
            setQ('');
          } else if (items.length) void put();
        }}
      />
      {(q.trim() || !items.length) && (
        <ul className="refs">
          {found.map(r => (
            <li key={r.id}>
              <button
                onClick={() => {
                  setItems([...items, { key: r.id }]);
                  setQ('');
                }}
              >
                <b>{nameOf(r)}</b> {String(r.title ?? '')}
              </button>
            </li>
          ))}
          {q.trim() && !found.length && <li className="note">Nothing matches.</li>}
        </ul>
      )}
      {items.map((x, k) => (
        <div className="citem" key={k}>
          <div className="row2">
            <b className="grow">{by.get(x.key) ? nameOf(by.get(x.key)!) : 'A work this project doesn’t have'}</b>
            <button className="ib" aria-label="Take this work out" title="Take this work out" onClick={() => setItems(items.filter((_, i) => i !== k))}>
              ✕
            </button>
          </div>
          <div className="row2">
            <input type="text" value={x.loc ?? ''} placeholder="Page: 12, 12–14, ch. 3" aria-label="Page or place" onChange={e => patch(k, { loc: e.target.value })} />
            <input type="text" value={x.pre ?? ''} placeholder="Before: see" aria-label="Words before" onChange={e => patch(k, { pre: e.target.value })} />
            <input type="text" value={x.suf ?? ''} placeholder="After: for a review" aria-label="Words after" onChange={e => patch(k, { suf: e.target.value })} />
          </div>
        </div>
      ))}
      {items.length > 0 && (
        <>
          <label className="row2">
            <input type="checkbox" checked={inText} onChange={e => setInText(e.target.checked)} /> The author is part of my sentence: Kermode (1967) argues…
          </label>
          <p className="preview">{show || '…'}</p>
        </>
      )}
      {was && old!.text !== was.l && <p className="note">You have edited this citation by hand. Saving here writes it afresh.</p>}
      <div className="acts">
        {was && (
          <button
            className="btn danger"
            onClick={() => {
              removeCite(ed, id);
              closeDialog();
            }}
          >
            Remove
          </button>
        )}
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Cancel
        </button>
        <button className="btn pri" disabled={!items.length || !show || busy} onClick={() => void put()}>
          {was ? 'Save' : 'Insert'}
        </button>
      </div>
    </>
  );
}

function Refs({ style }: { style: string }) {
  const [list, setList] = useState<Para[] | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  const keys = citedKeys(store.project);
  useEffect(() => {
    let on = true;
    void fillRefs()
      .then(m => (on && setMissing(m), bibliography(keys, store.project.refs ?? {}, style)))
      .then(l => on && setList(l));
    return () => {
      on = false;
    };
  }, [style, keys.join()]);
  return (
    <>
      <label className="fl">
        Style for the whole project
        <select value={style} onChange={e => void restyle(e.target.value)}>
          {STYLES.map(s => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <p className="sub">Every work cited in this project. The list is made afresh when you export and goes at the end, so there is no need to keep one in your text.</p>
      {missing.length > 0 && <p className="note">{missing.length} cited work{missing.length === 1 ? ' isn’t' : 's aren’t'} known here (pasted from another project?). Bring in your library, and open this again.</p>}
      <div className="reflist">
        {list?.map((p, i) => (
          <p key={i}>{p.runs.map((r, k) => (r.i ? <i key={k}>{r.text}</i> : <span key={k}>{r.text}</span>))}</p>
        ))}
        {list && !list.length && <p className="note">Nothing is cited yet.</p>}
      </div>
      <div className="acts">
        {msg && <span className="note">{msg}</span>}
        <span className="grow" />
        <button
          className="btn"
          disabled={!list?.length}
          onClick={() => {
            const text = list!.map(paraText).join('\n');
            const done = () => setMsg('Copied');
            const no = () => setMsg('The clipboard was refused');
            if (typeof ClipboardItem !== 'undefined') void navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([parasToHtml(list!)], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]).then(done, no);
            else void navigator.clipboard.writeText(text).then(done, no);
          }}
        >
          Copy the list
        </button>
        <button className="btn pri" onClick={closeDialog}>
          Done
        </button>
      </div>
    </>
  );
}

function Works({ lib, setLib }: { lib: Library | null; setLib: (l: Library | null) => void }) {
  const claude = onClaudeAi();
  const [key, setKey] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [text, setText] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => {
    void zoteroKey().then(k => setSaved(!!k));
    return () => stop.current?.abort();
  }, []);
  async function pull() {
    setMsg('');
    setBusy('Asking Zotero…');
    stop.current = new AbortController();
    try {
      const k = key.trim() || (await zoteroKey());
      const who = await checkKey(k);
      if (key.trim()) {
        if (who.canWrite && !(await ask('This key can also change your Zotero library. Escritoire only reads, so a read-only key is safer. Use it anyway?', 'Use it'))) return setBusy('');
        await saveZoteroKey(k);
        setSaved(true);
        setKey('');
      }
      const l = await fetchLibrary(k, (n, of) => setBusy(`${n} of ${of} works…`), stop.current.signal);
      setLib(l);
      setMsg(`${l.items.length} works are here.`);
    } catch (e) {
      if (!stop.current.signal.aborted) setMsg((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  async function take(t: string, from: string) {
    try {
      const items = readRefs(t);
      if (!items.length) return setMsg('No works were found in that. Export from Zotero as CSL JSON, BibTeX or RIS.');
      setLib(await addRefs(items, from));
      setText('');
      setMsg(`${items.length} work${items.length === 1 ? '' : 's'} brought in.`);
    } catch {
      setMsg('That couldn’t be read. Export from Zotero as CSL JSON, BibTeX or RIS.');
    }
  }
  return (
    <>
      <p>{lib ? `${lib.items.length} works, from ${lib.from}, ${new Date(lib.when).toLocaleDateString()}.` : 'No works have been brought in yet.'}</p>
      {!claude && (
        <fieldset>
          <legend>Straight from Zotero</legend>
          <p className="note">
            On zotero.org, go to Settings → Security → Applications → <i>Create new private key</i>, tick “Allow library access” and nothing else, and paste the key here. It stays on this device and goes only to Zotero.
          </p>
          <div className="row2">
            <input id="zotero-key" type="password" autoComplete="off" spellCheck={false} value={key} placeholder={saved ? 'A key is saved' : 'Paste the key'} aria-label="Zotero key" onChange={e => setKey(e.target.value)} />
            <button className="btn pri" disabled={!!busy || (!saved && !key.trim())} onClick={() => void pull()}>
              {saved && !key.trim() ? 'Bring in again' : 'Connect'}
            </button>
            {saved && (
              <button className="btn" disabled={!!busy} onClick={() => void saveZoteroKey('').then(() => setSaved(false))}>
                Forget the key
              </button>
            )}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend>From a file</legend>
        <p className="note">
          {claude ? 'claude.ai pages can’t reach Zotero, so bring a file here. ' : ''}In Zotero: File → Export Library, format CSL JSON (BibTeX and RIS work too).
        </p>
        <div className="row2">
          <button className="btn" onClick={() => file.current?.click()}>
            Choose a file…
          </button>
          <input
            ref={file}
            type="file"
            hidden
            accept=".json,.bib,.ris,.txt,application/json,text/plain"
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) void f.text().then(t => take(t, f.name));
              e.target.value = '';
            }}
          />
        </div>
        <textarea rows={3} value={text} placeholder="Or paste references here" aria-label="Paste references" onChange={e => setText(e.target.value)} />
        {text.trim() && (
          <button className="btn" onClick={() => void take(text, 'pasted references')}>
            Bring these in
          </button>
        )}
      </fieldset>
      {busy && <p className="note">{busy}</p>}
      {msg && <p className="note">{msg}</p>}
      <div className="acts">
        {lib && (
          <button className="btn danger" onClick={() => void ask('Take this copy of your library off this device? Works already cited stay with their projects, and Zotero is not touched.', 'Take it off', true).then(async y => {
              if (!y) return;
              await forgetRefs();
              setLib(null);
            })}>
            Remove this copy
          </button>
        )}
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
      </div>
    </>
  );
}
