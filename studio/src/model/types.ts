// Canonical data model shared by the editor, exporters, sync and Google Drive.
// Everything that leaves the app (Scrivener, Markdown, RTF, DOCX, Google Docs, sync folders)
// is produced from these types, never from editor internals.

/** A run of text with inline formatting. */
export interface Run {
  text: string;
  i?: boolean; // italic
  b?: boolean; // bold
  /** Where the words came from when they were kept from faded text (a binder id, or "claude"); absent for new writing. Never exported. */
  k?: string;
}

/** Paragraph style. 0 = body, 1-3 = heading levels. */
export type Level = 0 | 1 | 2 | 3;

/** One paragraph. `ghost` is faded text from an older draft still to be written over; it is never exported. */
export interface Para {
  runs: Run[];
  level: Level;
  ghost: string;
  /** Rival versions of this paragraph that ⇧Tab cycles through (whole-paragraph texts). */
  alts?: Alt[];
  /** Which of `alts` the faded text is from. */
  ai?: number;
}

/** One version of a paragraph that can sit under the page. `src` is a binder id or "claude". */
export interface Alt {
  src: string;
  label: string;
  text: string;
}

/** A PDF (or other file) kept in the project. The bytes live in IndexedDB under `key`. */
export interface FileRef {
  type: 'pdf';
  key: string;
  name: string;
  /** How to cite it in the faded text, e.g. "Kermode 1967". */
  cite: string;
  highlights: Highlight[];
  /** The printed page number of the PDF's first page, for citing. */
  firstPage?: number;
}
export interface Highlight {
  id: string;
  page: number;
  /** Rectangles as fractions of the page size. */
  rects: { x: number; y: number; w: number; h: number }[];
  text: string;
  color: string;
}

export type NodeKind = 'folder' | 'doc';

/** Scrivener's three special root folders. */
export type Special = 'draft' | 'research' | 'trash';

export interface Label {
  id: number; // Scrivener label IDs: -1 = no label, 0.. = labels
  name: string;
  color: string; // CSS hex, e.g. #b23b3b
}

/** A binder item. Any item, folder or document, can have children (Scrivener "document stacks"). */
export interface BinderNode {
  id: string; // stable UUID (upper-case, Scrivener style) used across exports and syncs
  title: string;
  kind: NodeKind;
  special?: Special;
  paras: Para[];
  synopsis: string; // index-card text
  notes: string; // document notes (plain text)
  labelId: number; // -1 = none
  includeInCompile: boolean;
  pinned: boolean;
  open: boolean;
  created: string; // ISO 8601
  modified: string; // ISO 8601
  children: BinderNode[];
  file?: FileRef;
}

export type ProjectKind = 'general' | 'review' | 'paper' | 'dissertation' | 'three-paper' | 'chapter' | 'book' | 'children';

export interface BookInfo {
  title: string;
  author: string;
  edition: string;
  dateRead: string; // YYYY-MM-DD or ''
  rating: number; // 0 = none, 1-5
  ledgerId?: string;
}

export interface Project {
  id: string;
  name: string;
  kind?: ProjectKind; // absent in projects made before kinds existed = 'general'
  book?: BookInfo;
  labels: Label[];
  root: BinderNode[]; // normally [Draft-ish folder(s)..., Research, Trash]
  modified: string;
}

/** What the library lists for each project without loading it. */
export interface ProjectMeta {
  id: string;
  name: string;
  kind: ProjectKind;
  modified: string;
  created: string;
  book?: { title: string; author: string };
  words?: number;
}

export type ReadStatus = 'want' | 'reading' | 'read' | 'abandoned';
export interface LedgerBook {
  id: string;
  title: string;
  author: string;
  status: ReadStatus;
  dateRead: string;
  rating: number;
  shelves: string[];
  isbn?: string;
  goodreadsId?: string;
  reviewProjectId?: string;
  added: string;
}

/** A file to write: path is relative and always uses forward slashes. */
export interface OutFile {
  path: string;
  data: string | Uint8Array;
}
