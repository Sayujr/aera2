import type { BinderNode, Para, Project } from '../model/types';
import { findNode, makeNode, nowIso, paraText, plainPara, walk, wordCount } from '../model/util';

/**
 * What an assistant outside Escritoire (Claude Duet) may hand over, and how it is put into a
 * project. The assistant only ever adds records to an inbox; Escritoire takes each one in
 * itself. A revision always arrives as a new document beside the original, in faded text,
 * counted as Claude's. Nothing already written is changed.
 */

export const PIECE = 150_000; // characters of text per inbox record

export type ItemKind = 'revision' | 'document' | 'note' | 'prefer' | 'project';

export interface InboxItem {
  item: string;
  kind: ItemKind;
  /** Project id (not needed for kind "project"). */
  project?: string;
  /** revision: the original document. document: put it after this one. note, prefer: the document meant. */
  doc?: string;
  title?: string;
  /** Plain text: paragraphs separated by blank lines, headings starting with #. For kind "project": the JSON text of a saved .escritoire file. */
  text: string;
  /** What changed and why, kept in the new document's notes. */
  note?: string;
  /** Whose words `text` is: "claude" (the default) arrives faded; "mine" (the writer's own words, taken down as spoken) arrives as text. */
  words?: 'claude' | 'mine';
  /** Tag the new document as the preferred version. */
  preferred?: boolean;
  from?: string;
  at?: string;
}

/** Put the pieces of one item back together. Null until every piece is there. */
export function joinPieces(records: Record<string, unknown>[]): InboxItem | null {
  const first = records.find(r => Number(r.part ?? 0) === 0);
  if (!first) return null;
  const kind = String(first.kind ?? '') as ItemKind;
  if (!['revision', 'document', 'note', 'prefer', 'project'].includes(kind)) throw new Error(`Unknown kind “${String(first.kind)}”`);
  const parts = Math.max(1, Number(first.parts ?? 1));
  const bits: string[] = [];
  for (let i = 0; i < parts; i++) {
    const r = records.find(x => Number(x.part ?? 0) === i);
    if (!r) return null;
    bits.push(String(r.text ?? ''));
  }
  const str = (k: string) => (typeof first[k] === 'string' && first[k] ? String(first[k]) : undefined);
  return {
    item: String(first.item ?? ''),
    kind,
    project: str('project'),
    doc: str('doc'),
    title: str('title'),
    text: bits.join(''),
    note: str('note'),
    words: first.words === 'mine' ? 'mine' : 'claude',
    preferred: first.preferred === true,
    from: str('from'),
    at: str('at'),
  };
}

/** Plain text to paragraphs; Claude's words faded, the writer's own as text. */
export function textToParas(text: string, words: 'claude' | 'mine', label: string): Para[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map(b => b.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
    .map(b => {
      const m = b.match(/^(#{1,3})\s+(.*)$/);
      const level = (m ? m[1].length : 0) as 0 | 1 | 2 | 3;
      const t = m ? m[2] : b;
      if (words === 'mine') return plainPara(t, level);
      return { runs: [], level, ghost: t, alts: [{ src: 'claude', label, text: t }], ai: 0 };
    });
}

/** The document a set of versions hangs from. */
export const versionRoot = (p: Project, n: BinderNode): string => (n.versionOf && findNode(p, n.versionOf) ? n.versionOf : n.id);

/** Tag one document as preferred among its versions (or untag it). */
export function setPreferred(p: Project, id: string, on = true): void {
  const n = findNode(p, id)?.node;
  if (!n) return;
  const root = versionRoot(p, n);
  walk(p.root, x => {
    if (x.id === root || x.versionOf === root) {
      if (x.preferred) {
        x.preferred = false;
        x.modified = nowIso();
      }
    }
  });
  if (on) {
    n.preferred = true;
    n.modified = nowIso();
  }
}

export interface Applied {
  docId: string;
  origId?: string;
  title: string;
  result: string;
}

/** Put one item into a project, in place. Throws with a plain reason when it can't. */
export function applyItem(p: Project, it: InboxItem, when = new Date()): Applied {
  const from = it.from || 'Claude Duet';
  const date = when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const target = it.doc ? findNode(p, it.doc) : null;
  const inTrash = (id: string) => {
    const t = p.root.find(n => n.special === 'trash');
    let hit = false;
    if (t) walk([t], n => void (n.id === id && (hit = true)));
    return hit;
  };
  if (it.kind === 'prefer') {
    if (!target) throw new Error('That document isn’t in this project');
    setPreferred(p, target.node.id, true);
    return { docId: target.node.id, title: target.node.title, result: `“${target.node.title}” tagged as the preferred version` };
  }
  if (it.kind === 'note') {
    if (!target) throw new Error('That document isn’t in this project');
    if (!it.text.trim()) throw new Error('The note is empty');
    target.node.notes = (target.node.notes ? target.node.notes + '\n\n' : '') + `${from}, ${date}:\n${it.text.trim()}`;
    target.node.modified = nowIso();
    return { docId: target.node.id, title: target.node.title, result: `Note added to “${target.node.title}”` };
  }
  if (!it.text.trim()) throw new Error('The text is empty');
  if (it.kind === 'revision' && (!target || target.node.file || inTrash(target.node.id))) throw new Error('The original document isn’t in this project');
  const orig = it.kind === 'revision' ? target!.node : null;
  const title = (it.title || (orig ? `${orig.title} (${from}, ${date})` : `From ${from}, ${date}`)).slice(0, 200);
  const n = makeNode(title, 'doc', textToParas(it.text, it.words ?? 'claude', from));
  if (it.note) n.notes = `${from}, ${date}:\n${it.note.trim()}`;
  if (orig) n.versionOf = versionRoot(p, orig);
  // Beside the original (or the document named); otherwise at the end of the draft.
  const after = target && !target.node.special ? target : null;
  if (after) {
    const sibs = after.parent ? after.parent.children : p.root;
    sibs.splice(sibs.indexOf(after.node) + 1, 0, n);
  } else {
    const draft = (target?.node.special ? target.node : null) ?? p.root.find(x => x.special === 'draft') ?? p.root[0];
    if (draft && draft.kind === 'folder') draft.children.push(n);
    else p.root.unshift(n);
  }
  if (it.preferred) setPreferred(p, n.id, true);
  return {
    docId: n.id,
    origId: orig?.id,
    title,
    result: orig ? `Added “${title}” beside “${orig.title}”; the original is unchanged` : `Added “${title}”`,
  };
}

/* ---------- the reading copy ---------- */

/** A document as numbered paragraphs, for reading aloud and for "paragraph three". */
export function readingText(n: BinderNode): { text: string; words: number; faded: number } {
  const out: string[] = [];
  let words = 0;
  let faded = 0;
  let i = 0;
  for (const p of n.paras) {
    const t = paraText(p).trim();
    const g = p.ghost.trim();
    if (!t && !g) continue;
    i++;
    words += wordCount(t);
    faded += wordCount(g);
    const head = p.level ? '#'.repeat(p.level) + ' ' : '';
    out.push(`[${i}] ${head}${t}${g ? `${t ? ' ' : ''}{faded, not yet written: ${g}}` : ''}`);
  }
  return { text: out.join('\n\n'), words, faded };
}

/** Where a document sits in the binder: "Draft / Chapter 2 / Methods". */
export function pathOf(p: Project, id: string): string {
  const parts: string[] = [];
  let cur = findNode(p, id);
  while (cur) {
    parts.unshift(cur.node.title);
    cur = cur.parent ? findNode(p, cur.parent.id) : null;
  }
  return parts.join(' / ');
}

export const split = (s: string, size = PIECE): string[] => {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out.length ? out : [''];
};

export const INSTRUCTIONS = `ESCRITOIRE, FOR AN ASSISTANT (version 1)

Escritoire is the writer's writing studio. You may read their drafts and hand things over. You never change what is already there.

READ
- This record's "docs" lists every document: project, doc (its id), title, path, words, modified, record, parts, versionOf, preferred.
- Each document's text is in the collection "read" beside this record, at the id in "record" (more pieces at "<record>~1", "<record>~2" when parts > 1; join their "text"). Paragraphs are numbered [1], [2] … Text inside {faded, not yet written: …} is a suggestion the writer has not taken; it is not their writing.
- Reading copies are rewritten a few seconds after the writer saves.

WRITE: ONLY ADD RECORDS TO THE COLLECTION "inbox" BESIDE THIS RECORD
- Never write, change or delete anything else: not the escritoire:project, escritoire:library, escritoire:active or escritoire:rev records, not the "read" or "taken" collections, not this record.
- One item = one record with id <item> (letters, digits, - and _), plus "<item>~1", "<item>~2" … when the text is longer than 150,000 characters. Write all pieces of an item in one commit.
- Fields of every piece: escritoire: 1, item, part (0 for the first), parts (how many pieces), text (this piece of the text). Fields of the first piece only: kind, project, doc, title, note, words, preferred, from, at.
- kind "revision": project, doc = the original document's id, text = the whole revised text (paragraphs separated by blank lines, headings start with #). It arrives as a NEW document beside the original, in faded text, counted as Claude's. The original is never replaced. Optional: title, note (what changed and why), preferred: true.
- kind "document": a new document; project, optional doc (put it after that one), title, text.
- kind "note": project, doc, text; added to that document's notes.
- kind "prefer": project, doc; tags that document as the preferred one among its versions.
- kind "project": text = the full text of a saved .escritoire file (JSON beginning {"escritoire":1, with "project" and "files"), split into pieces. It is added as a new project; if a project with that id is already here, both are kept.
- words: "claude" (the default) for anything you wrote or reworded; "mine" only for the writer's own words taken down as they said them.

KNOWING IT WAS TAKEN IN
- Escritoire takes items in when it is open (within about half a minute), then deletes the inbox records and writes a record with the same id in the collection "taken": item, kind, ok (true or false), result (what was done) or error (why not), project, doc (the new document's id), orig, title, from, at.
- An item still in "inbox" has not been taken in yet: Escritoire is not open anywhere.`;
