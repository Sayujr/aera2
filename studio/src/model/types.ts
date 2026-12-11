// Canonical data model shared by the editor, exporters, sync and Google Drive.
// Everything that leaves the app (Scrivener, Markdown, RTF, DOCX, Google Docs, sync folders)
// is produced from these types, never from editor internals.

/** A run of text with inline formatting. */
export interface Run {
  text: string;
  i?: boolean; // italic
  b?: boolean; // bold
}

/** Paragraph style. 0 = body, 1-3 = heading levels. */
export type Level = 0 | 1 | 2 | 3;

/** One paragraph. `ghost` is faded text from an older draft still to be written over; it is never exported. */
export interface Para {
  runs: Run[];
  level: Level;
  ghost: string;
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
}

export interface Project {
  id: string;
  name: string;
  labels: Label[];
  root: BinderNode[]; // normally [Draft-ish folder(s)..., Research, Trash]
  modified: string;
}

/** A file to write: path is relative and always uses forward slashes. */
export interface OutFile {
  path: string;
  data: string | Uint8Array;
}
