import { useEffect, useState } from 'react';
import type { ProjectKind } from '../model/types';
import { KINDS, kindIcon, kindLabel } from '../model/kinds';
import { store, useStore, type Removed } from '../store/store';
import { closeDialog } from './dialogs';
import { openMenu } from './Menu';
import { Ledger } from './Ledger';
import { Transfer } from './Transfer';

const ago = (iso: string) => {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 864e5);
  return days < 1 ? 'today' : days < 2 ? 'yesterday' : days < 30 ? `${days} days ago` : d.toLocaleDateString([], { dateStyle: 'medium' });
};

/** All projects, a new-project form, and the reading ledger. */
export function LibraryDialog({ tab: startTab = 'projects' }: { tab?: 'projects' | 'new' | 'ledger' | 'move' }) {
  useStore('lib', 'tree');
  const [tab, setTab] = useState(startTab);
  const [q, setQ] = useState('');
  const [kindF, setKindF] = useState<ProjectKind | ''>('');
  const [edit, setEdit] = useState<{ id: string; mode: 'rename' | 'delete'; name: string } | null>(null);
  const lib = store.library
    .filter(m => !kindF || m.kind === kindF)
    .filter(m => !q || (m.name + ' ' + (m.book?.title ?? '') + ' ' + (m.book?.author ?? '')).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.modified.localeCompare(a.modified));
  const kindsUsed = KINDS.filter(k => store.library.some(m => m.kind === k.kind));

  return (
    <div className="lib">
      <div className="libtabs" role="tablist">
        {(
          [
            ['projects', 'Projects'],
            ['new', '+ New project'],
            ['ledger', 'Reading ledger'],
            ['move', 'Sync between versions'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
        <span className="grow" />
        <button className="ib" onClick={closeDialog} aria-label="Close">
          ✕
        </button>
      </div>
      {tab === 'projects' && (
        <>
          <div className="row2">
            <input type="text" placeholder="Search projects and books" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1 }} aria-label="Search projects" />
            <select value={kindF} onChange={e => setKindF(e.target.value as ProjectKind | '')} aria-label="Kind">
              <option value="">All kinds</option>
              {kindsUsed.map(k => (
                <option key={k.kind} value={k.kind}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
          <ul className="plist">
            {lib.slice(0, 400).map(m => (
              <li key={m.id} className={m.id === store.project.id ? 'cur' : ''}>
                <button
                  className="popen"
                  onClick={async () => {
                    await store.switchProject(m.id);
                    closeDialog();
                  }}
                >
                  <span className="pic">{kindIcon(m.kind)}</span>
                  <span className="pnm">
                    <b>{m.name}</b>
                    <small>
                      {kindLabel(m.kind)}
                      {m.book?.author ? ` · ${m.book.author}` : ''} · {m.words ?? 0} words · {ago(m.modified)}
                      {m.id === store.syncId ? ' · in the synced folder' : ''}
                    </small>
                  </span>
                </button>
                <button
                  className="ib"
                  aria-label="Project actions"
                  onClick={e => {
                    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    openMenu(r.left - 160, r.bottom + 2, [
                      { label: 'Rename…', run: () => setEdit({ id: m.id, mode: 'rename', name: m.name }) },
                      {
                        label: 'Copy to another version…',
                        run: () => setTab('move'),
                      },
                      { label: 'Keep this one in the synced folder', run: () => void store.setSyncProject(m.id) },
                      '-',
                      { label: 'Delete…', run: () => setEdit({ id: m.id, mode: 'delete', name: m.name }) },
                    ]);
                  }}
                >
                  ⋯
                </button>
                {edit?.id === m.id && edit.mode === 'rename' && (
                  <form
                    className="pedit"
                    onSubmit={e => {
                      e.preventDefault();
                      if (edit.name.trim()) void store.renameProject(m.id, edit.name.trim());
                      setEdit(null);
                    }}
                  >
                    <input autoFocus value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} aria-label="New name" onKeyDown={e => e.key === 'Escape' && (e.stopPropagation(), setEdit(null))} />
                    <button className="btn primary">Rename</button>
                    <button type="button" className="btn" onClick={() => setEdit(null)}>
                      Cancel
                    </button>
                  </form>
                )}
                {edit?.id === m.id && edit.mode === 'delete' && (
                  <div className="pedit">
                    <span>Delete “{m.name}”? It stays under Recently deleted, below, for 60 days.</span>
                    <button
                      className="btn danger"
                      onClick={() => {
                        void store.deleteProject(m.id);
                        setEdit(null);
                      }}
                    >
                      Delete
                    </button>
                    <button className="btn" onClick={() => setEdit(null)}>
                      Cancel
                    </button>
                  </div>
                )}
              </li>
            ))}
            {!lib.length && <li className="empty">No projects match.</li>}
          </ul>
          <RecentlyDeleted n={store.library.length} />
        </>
      )}
      {tab === 'new' && <NewProject />}
      {tab === 'ledger' && <Ledger />}
      {tab === 'move' && <Transfer />}
    </div>
  );
}

/** Projects deleted here, whether by you or because another device did; they can come back. */
function RecentlyDeleted({ n }: { n: number }) {
  const [list, setList] = useState<Removed[]>([]);
  useEffect(() => {
    void store.removedProjects().then(setList);
  }, [n]);
  if (!list.length) return null;
  return (
    <details className="gone">
      <summary>Recently deleted ({list.length})</summary>
      <ul className="samples">
        {list.map(r => (
          <li key={r.id}>
            <span>
              {r.name} <small>· {r.words} words · deleted {ago(r.at)}</small>
            </span>
            <button className="btn" onClick={() => void store.restoreRemoved(r.id).then(() => store.removedProjects().then(setList), e => store.say((e as Error).message))}>
              Bring back
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function NewProject() {
  const [kind, setKind] = useState<ProjectKind>('review');
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [edition, setEdition] = useState('');
  const [dateRead, setDateRead] = useState('');
  const isReview = kind === 'review';
  const ready = isReview ? !!title.trim() : !!name.trim();
  return (
    <form
      onSubmit={async e => {
        e.preventDefault();
        if (!ready) return;
        await store.createProject(kind, isReview ? name.trim() || title.trim() : name, isReview ? { title: title.trim(), author: author.trim(), edition: edition.trim(), dateRead, rating: 0 } : undefined);
        closeDialog();
      }}
    >
      <div className="kinds">
        {KINDS.map(k => (
          <label key={k.kind} className={`kcard ${kind === k.kind ? 'on' : ''}`}>
            <input type="radio" name="kind" checked={kind === k.kind} onChange={() => setKind(k.kind)} />
            <span className="pic">{k.icon}</span>
            <b>{k.label}</b>
            <small>{k.blurb}</small>
          </label>
        ))}
      </div>
      {isReview ? (
        <div className="fgrid">
          <label>
            Book title
            <input type="text" value={title} onChange={e => setTitle(e.target.value)} autoFocus />
          </label>
          <label>
            Author
            <input type="text" value={author} onChange={e => setAuthor(e.target.value)} />
          </label>
          <label>
            Edition (optional)
            <input type="text" value={edition} onChange={e => setEdition(e.target.value)} placeholder="e.g. Vintage paperback, 2011" />
          </label>
          <label>
            Date read
            <input type="date" value={dateRead} onChange={e => setDateRead(e.target.value)} />
          </label>
          <label style={{ gridColumn: '1/-1' }}>
            Project name (optional)
            <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder={title || 'Same as the book title'} />
          </label>
        </div>
      ) : (
        <div className="fgrid">
          <label style={{ gridColumn: '1/-1' }}>
            Name
            <input type="text" value={name} onChange={e => setName(e.target.value)} autoFocus />
          </label>
        </div>
      )}
      <div className="acts">
        <button type="button" className="btn" onClick={closeDialog}>
          Cancel
        </button>
        <button type="submit" className="btn pri" disabled={!ready}>
          Create and open
        </button>
      </div>
    </form>
  );
}
