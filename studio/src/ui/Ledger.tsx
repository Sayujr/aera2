import { ask } from './ask';
import { useEffect, useRef, useState } from 'react';
import type { LedgerBook, ReadStatus } from '../model/types';
import { store } from '../store/store';
import { addBook, importGoodreads, ledgerBooks, loadLedger, removeBook, updateBook, useLedger } from '../store/ledger';
import { closeDialog } from './dialogs';

const STATUS: Record<ReadStatus, string> = { read: 'Read', reading: 'Reading', want: 'Want to read', abandoned: 'Stopped' };

export function Ledger() {
  useLedger();
  const [q, setQ] = useState('');
  const [st, setSt] = useState<ReadStatus | ''>('');
  const [year, setYear] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState('');
  const [withReviews, setWithReviews] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => void loadLedger(), []);
  const all = ledgerBooks();
  const years = [...new Set(all.map(b => b.dateRead.slice(0, 4)).filter(Boolean))].sort().reverse();
  const list = all
    .filter(b => !st || b.status === st)
    .filter(b => !year || b.dateRead.startsWith(year))
    .filter(b => !q || (b.title + ' ' + b.author + ' ' + b.shelves.join(' ')).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (b.dateRead || b.added).localeCompare(a.dateRead || a.added));

  async function onFile(f: File) {
    setBusy('Reading ' + f.name + '…');
    try {
      const r = importGoodreads(await f.text(), withReviews);
      if (r.reviews.length) {
        setBusy(`Making ${r.reviews.length} review projects…`);
        await store.addProjects(r.reviews, n => setBusy(`Making review projects: ${n} of ${r.reviews.length}…`));
      }
      setBusy(`${r.added} books added, ${r.updated} updated${r.reviews.length ? `, ${r.reviews.length} reviews made into projects` : ''}.`);
    } catch (e) {
      setBusy('Could not read that file: ' + ((e as Error).message || e));
    }
  }

  async function writeReview(b: LedgerBook) {
    if (b.reviewProjectId && store.library.some(m => m.id === b.reviewProjectId)) {
      await store.switchProject(b.reviewProjectId);
    } else {
      const p = await store.createProject('review', b.title, { title: b.title, author: b.author, edition: '', dateRead: b.dateRead, rating: b.rating, ledgerId: b.id });
      updateBook(b.id, { reviewProjectId: p.id });
    }
    closeDialog();
  }

  return (
    <div>
      <div className="row2">
        <input type="text" placeholder={`Search ${all.length} books`} value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1, minWidth: 140 }} aria-label="Search books" />
        <select value={st} onChange={e => setSt(e.target.value as ReadStatus | '')} aria-label="Status">
          <option value="">Any status</option>
          {Object.entries(STATUS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select value={year} onChange={e => setYear(e.target.value)} aria-label="Year read">
          <option value="">Any year</option>
          {years.map(y => (
            <option key={y}>{y}</option>
          ))}
        </select>
        <button className="btn" onClick={() => setAdding(a => !a)}>
          + Book
        </button>
      </div>
      {adding && <AddBook done={() => setAdding(false)} />}
      <div className="note row2" style={{ margin: '4px 0 8px' }}>
        <span>
          Import a Goodreads export (Goodreads › My Books › Import and export › <i>Export Library</i>).
        </span>
        <label>
          <input type="checkbox" checked={withReviews} onChange={e => setWithReviews(e.target.checked)} /> make each written review a project
        </label>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          Import CSV…
        </button>
        <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={e => e.target.files?.[0] && void onFile(e.target.files[0])} />
        {busy && <b style={{ width: '100%' }}>{busy}</b>}
      </div>
      <table className="ledger">
        <thead>
          <tr>
            <th>Title</th>
            <th>Author</th>
            <th>Status</th>
            <th>Read</th>
            <th>★</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.slice(0, 300).map(b => (
            <tr key={b.id}>
              <td>{b.title}</td>
              <td>{b.author}</td>
              <td>
                <select value={b.status} onChange={e => updateBook(b.id, { status: e.target.value as ReadStatus })} aria-label="Status">
                  {Object.entries(STATUS).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input type="date" value={b.dateRead} onChange={e => updateBook(b.id, { dateRead: e.target.value })} aria-label="Date read" />
              </td>
              <td>
                <select value={b.rating} onChange={e => updateBook(b.id, { rating: Number(e.target.value) })} aria-label="Rating">
                  {[0, 1, 2, 3, 4, 5].map(n => (
                    <option key={n} value={n}>
                      {n ? n : '–'}
                    </option>
                  ))}
                </select>
              </td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button className="btn sm" onClick={() => void writeReview(b)}>
                  {b.reviewProjectId && store.library.some(m => m.id === b.reviewProjectId) ? 'Open review' : 'Write review'}
                </button>
                <button className="ib" aria-label="Remove" title="Remove from the ledger" onClick={() => void ask(`Remove “${b.title}” from the ledger?`, 'Remove', true).then(y => y && removeBook(b.id))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length > 300 && <p className="note">Showing 300 of {list.length}. Search to narrow the list.</p>}
      {!all.length && <p className="note">No books yet. Add one, or import your Goodreads library.</p>}
    </div>
  );
}

function AddBook({ done }: { done: () => void }) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [status, setStatus] = useState<ReadStatus>('read');
  const [dateRead, setDateRead] = useState(new Date().toISOString().slice(0, 10));
  return (
    <form
      className="fgrid"
      style={{ margin: '6px 0 10px' }}
      onSubmit={e => {
        e.preventDefault();
        if (!title.trim()) return;
        addBook({ title: title.trim(), author: author.trim(), status, dateRead: status === 'read' ? dateRead : '' });
        done();
      }}
    >
      <label>
        Title
        <input type="text" value={title} onChange={e => setTitle(e.target.value)} autoFocus />
      </label>
      <label>
        Author
        <input type="text" value={author} onChange={e => setAuthor(e.target.value)} />
      </label>
      <label>
        Status
        <select value={status} onChange={e => setStatus(e.target.value as ReadStatus)}>
          {Object.entries(STATUS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label>
        Date read
        <input type="date" value={dateRead} onChange={e => setDateRead(e.target.value)} disabled={status !== 'read'} />
      </label>
      <div className="acts" style={{ gridColumn: '1/-1', marginTop: 0 }}>
        <button type="button" className="btn" onClick={done}>
          Cancel
        </button>
        <button className="btn pri" disabled={!title.trim()}>
          Add book
        </button>
      </div>
    </form>
  );
}
