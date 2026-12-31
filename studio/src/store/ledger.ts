import { useSyncExternalStore } from 'react';
import { get, set } from './kv';
import type { LedgerBook, Para, Project, ReadStatus, Run } from '../model/types';
import { nowIso, normalizeRuns, plainPara, uuid } from '../model/util';
import { store } from './store';
import { newProject } from '../model/kinds';

/**
 * The reading ledger: every book read, being read or wanted, linked to its review project
 * when there is one. Kept apart from projects so a 5,000-book list loads at once.
 */

const KEY = 'escritoire:ledger';
let books: LedgerBook[] = [];
let loaded = false;
let version = 0;
const subs = new Set<() => void>();
const emit = () => {
  version++;
  subs.forEach(f => f());
  void set(KEY, books).catch(() => {});
};

export async function loadLedger(): Promise<void> {
  if (loaded) return;
  books = ((await get(KEY)) as LedgerBook[] | undefined) ?? [];
  loaded = true;
  version++;
  subs.forEach(f => f());
}
export const ledgerBooks = (): LedgerBook[] => books;
export function useLedger(): number {
  return useSyncExternalStore(
    f => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => version,
  );
}

export function addBook(b: Partial<LedgerBook> & { title: string }): LedgerBook {
  const book: LedgerBook = { id: uuid(), author: '', status: 'read', dateRead: '', rating: 0, shelves: [], added: nowIso(), ...b };
  books.unshift(book);
  emit();
  return book;
}
export function updateBook(id: string, patch: Partial<LedgerBook>): void {
  const b = books.find(x => x.id === id);
  if (!b) return;
  Object.assign(b, patch);
  emit();
}
export function removeBook(id: string): void {
  books = books.filter(b => b.id !== id);
  emit();
}

/* ---------------- Goodreads CSV ---------------- */

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(f);
      f = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f);
      f = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else f += c;
  }
  if (f || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows;
}

const gdDate = (s: string) => {
  const m = s.trim().match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
};
const gdIsbn = (s: string) => s.replace(/^="?|"$/g, '').trim();
const gdStatus = (shelf: string): ReadStatus => {
  const s = shelf.toLowerCase();
  if (s === 'to-read') return 'want';
  if (s === 'currently-reading') return 'reading';
  if (/abandon|dnf|did-not-finish/.test(s)) return 'abandoned';
  return 'read';
};

/** Goodreads review HTML (with <br/>, <i>, <b>) → paragraphs. */
export function reviewHtmlToParas(html: string): Para[] {
  const blocks = html
    .replace(/\r/g, '')
    .split(/(?:<br\s*\/?>\s*){2,}|\n{2,}/i)
    .map(b => b.replace(/<br\s*\/?>/gi, ' ').trim())
    .filter(Boolean);
  return blocks.map(b => {
    const runs: Run[] = [];
    let i = false;
    let bo = false;
    for (const part of b.split(/(<\/?(?:i|em|b|strong)>)/i)) {
      const t = part.toLowerCase();
      if (t === '<i>' || t === '<em>') i = true;
      else if (t === '</i>' || t === '</em>') i = false;
      else if (t === '<b>' || t === '<strong>') bo = true;
      else if (t === '</b>' || t === '</strong>') bo = false;
      else {
        const text = part
          .replace(/<[^>]+>/g, '')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&#39;|&apos;/g, '’')
          .replace(/\s+/g, ' ');
        if (text) runs.push({ text, ...(i ? { i: true } : {}), ...(bo ? { b: true } : {}) });
      }
    }
    return { runs: normalizeRuns(runs), level: 0, ghost: '' } as Para;
  });
}

export interface ImportResult {
  added: number;
  updated: number;
  reviews: Project[];
}

/** Read a Goodreads "Export Library" CSV into the ledger. With `withReviews`, each written review becomes a review project. */
export function importGoodreads(csv: string, withReviews: boolean): ImportResult {
  const rows = parseCsv(csv.replace(/^﻿/, ''));
  const head = rows.shift() ?? [];
  const col = (name: string) => head.findIndex(h => h.trim().toLowerCase() === name.toLowerCase());
  const c = {
    id: col('Book Id'),
    title: col('Title'),
    author: col('Author'),
    isbn13: col('ISBN13'),
    isbn: col('ISBN'),
    rating: col('My Rating'),
    read: col('Date Read'),
    added: col('Date Added'),
    shelves: col('Bookshelves'),
    shelf: col('Exclusive Shelf'),
    review: col('My Review'),
  };
  if (c.title < 0) throw new Error('This does not look like a Goodreads export: there is no Title column.');
  const res: ImportResult = { added: 0, updated: 0, reviews: [] };
  const byGr = new Map(books.filter(b => b.goodreadsId).map(b => [b.goodreadsId!, b]));
  for (const r of rows) {
    const v = (k: number) => (k >= 0 ? (r[k] ?? '').trim() : '');
    const title = v(c.title);
    if (!title) continue;
    const data: Partial<LedgerBook> = {
      title,
      author: v(c.author),
      status: gdStatus(v(c.shelf)),
      dateRead: gdDate(v(c.read)),
      rating: Number(v(c.rating)) || 0,
      shelves: v(c.shelves)
        .split(',')
        .map(s => s.trim())
        .filter(Boolean),
      isbn: gdIsbn(v(c.isbn13)) || gdIsbn(v(c.isbn)) || undefined,
      goodreadsId: v(c.id) || undefined,
    };
    let book = data.goodreadsId ? byGr.get(data.goodreadsId) : undefined;
    if (book) {
      Object.assign(book, data);
      res.updated++;
    } else {
      book = { ...(data as LedgerBook), id: uuid(), added: gdDate(v(c.added)) || nowIso() };
      books.push(book);
      res.added++;
    }
    const review = v(c.review);
    if (withReviews && review && !book.reviewProjectId) {
      const p = newProject('review', title, { title, author: book.author, edition: '', dateRead: book.dateRead, rating: book.rating, ledgerId: book.id });
      const rev = p.root[0].children[0];
      rev.paras = [plainPara(book.author ? `${title} by ${book.author}` : title, 1), ...reviewHtmlToParas(review)];
      rev.synopsis = 'Imported from Goodreads.';
      if (book.dateRead) p.modified = new Date(book.dateRead).toISOString();
      book.reviewProjectId = p.id;
      res.reviews.push(p);
    }
  }
  emit();
  return res;
}

/** Open the review of a book, making its project the first time. */
export async function openReview(b: LedgerBook): Promise<void> {
  if (b.reviewProjectId && store.library.some(m => m.id === b.reviewProjectId)) await store.switchProject(b.reviewProjectId);
  else {
    const p = await store.createProject('review', b.title, { title: b.title, author: b.author, edition: '', dateRead: b.dateRead, rating: b.rating, ledgerId: b.id });
    updateBook(b.id, { reviewProjectId: p.id });
  }
}
