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
  /** Spoken rather than typed (dictated in Escritoire). Never exported. */
  v?: 1;
  /** A footnote: the run is one invisible character (NOTE_CH) standing where the number goes. `t` may hold *italics*. */
  fn?: Footnote;
  /** A citation: the run's text is what shows, e.g. “(Kermode, 1967, p. 4)”. */
  cite?: Cite;
}
export interface Footnote {
  id: string;
  t: string;
}
export interface Cite {
  id: string;
  items: CiteItem[];
  /** The text as last made. If the run's text differs, you have edited it, and it is left alone. */
  l: string;
  /** Written into the sentence: Kermode (1967) argues… */
  inText?: boolean;
}
export interface CiteItem {
  /** Key in Project.refs. */
  key: string;
  /** Page or other place in the work. */
  loc?: string;
  /** Before and after, inside the brackets: “see”, “for a review”. */
  pre?: string;
  suf?: string;
}
/** A cited work (CSL-JSON, as Zotero gives it). */
export type RefItem = { id: string; type: string; title?: string } & Record<string, unknown>;

/** What a body paragraph is, when it is not plain text (ref: an entry in a reference list, with a hanging indent). */
export type ParaKind = 'quote' | 'bullet' | 'number' | 'ref';

/** Paragraph style. 0 = body, 1-3 = heading levels. */
export type Level = 0 | 1 | 2 | 3;

/** One paragraph. `ghost` is faded text from an older draft still to be written over; it is never exported. */
export interface Para {
  runs: Run[];
  level: Level;
  /** A block quotation, or an item of a list (level 0 only). */
  kind?: ParaKind;
  ghost: string;
  /** Rival versions of this paragraph that ⇧Tab cycles through (whole-paragraph texts). */
  alts?: Alt[];
  /** Which of `alts` the faded text is from. */
  ai?: number;
  /** Memos pinned to this paragraph: spoken notes, Claude's questions and flags. Never exported. */
  memos?: Memo[];
}

/** A note pinned to a paragraph, shown as a card under it. */
export interface Memo {
  id: string;
  text: string;
  by: 'me' | 'claude';
  /** note: your own memo · q: a question to answer · flag: a revision pass mark · outline: a reverse-outline line · rewrite: text that replaced a selection all at once · other: this paragraph as another device left it */
  kind: 'note' | 'q' | 'flag' | 'outline' | 'rewrite' | 'other';
  /** For 'other': the whole paragraph as it was there. */
  para?: Para;
  /** The words it is about (highlighted in the paragraph). */
  quote?: string;
  /** For a rewrite: the new text, used only if you choose to. */
  alt?: string;
  /** Pass name for flags, e.g. "Clarity". */
  pass?: string;
  t: string;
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
  /** Target length in words, shown as a bar in the binder. */
  target?: number;
  /** This document is another version of that one (its id); both are kept. */
  versionOf?: string;
  /** The version you prefer, among a document and its versions. */
  preferred?: boolean;
  /** Whose words this document is, as you have said; unsaid = unknown. */
  origin?: 'mine' | 'ai' | 'other';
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
  targets?: Targets;
  /** Writing done, day by day (local dates, YYYY-MM-DD). */
  stats?: { days: Record<string, DayStat> };
  /** The next session, as planned at the end of the last one. */
  plan?: SessionPlan;
  /** Which save this content is (a fresh id each time it is stored), for telling copies apart. */
  rev?: string;
  /** Works cited in this project, by key, so that citations work without Zotero at hand. */
  refs?: Record<string, RefItem>;
  /** Someone keeps a private list of real names for this project (the list itself is never in it). */
  guardNames?: true;
  /** Citation style: apa, chicago-author-date or modern-language-association. */
  citeStyle?: string;
  /** Items an assistant handed over that are already in this project (the latest few). */
  taken?: string[];
}

/** Word counts by where the words came from: [typed, spoken, from your talk or notes, from Claude, from your other drafts]. */
export type Counts = [number, number, number, number, number];

export interface DayStat {
  /** Per document: counts when the day's first edit began, and now. */
  docs: Record<string, { b: Counts; c: Counts }>;
  /** Own words written today: every word added counts; cutting does not take it back. */
  add?: number;
  /** The same, counting words taken from Claude and other drafts too. */
  addAll?: number;
  /** Words cut or replaced. */
  rev: number;
  /** Minutes with writing in them. */
  min: number;
  /** Writing sessions (a gap of 30 minutes starts a new one). */
  sess: number;
  /** Minute stamp (ms / 60000) of the last edit. */
  last?: number;
  /** One line each from the end of a session: what moved. */
  moved?: string[];
  /** Share of your own words in the draft at the end of the day, 0–1. */
  share?: number;
  /** Words in the draft (counted toward the target) at the end of the day. */
  total?: number;
}

export interface Targets {
  /** 'deadline': a total by a date · 'steady': a fixed amount per day or week. */
  mode: 'deadline' | 'steady';
  /** Total to reach (deadline mode), in words. */
  total: number;
  /** Words per day or per week (steady mode). */
  amount: number;
  unit: 'words' | 'pages';
  /** Words per page when unit is pages. */
  wpp: number;
  /** YYYY-MM-DD */
  deadline: string;
  /** Writing days, 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Days off, YYYY-MM-DD. */
  off: string[];
  per: 'day' | 'week';
  /** Count only your own words, or everything in the draft. */
  count: 'own' | 'all';
  /** When the target was set, and the draft's size then. */
  since: string;
  sinceWords: number;
}

export interface SessionPlan {
  /** When the next session is meant to start (local date-time, YYYY-MM-DDTHH:mm), or ''. */
  when: string;
  what: string;
  docId: string;
  /** A half-sentence left as tomorrow's faded start. */
  start: string;
  made: string;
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
  /** Own words written per day, for charts across all projects (last 120 days). */
  daily?: Record<string, number>;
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
