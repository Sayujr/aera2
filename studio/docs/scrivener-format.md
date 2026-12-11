# Scrivener 3 formats: what Review Studio writes and why

Owner: export layer (`src/export/`). Last researched: 2026-12-11.

Literature & Latte publish no specification for the `.scriv` package or for the external-folder
sync format. Everything below comes from **real projects saved by Scrivener 3 for Mac** that other
open-source projects keep in their repositories, from what those projects' code reads and writes,
and from user reports. Each fact has a confidence level:

- **High**: seen in more than one project saved by Scrivener 3 itself, or in one plus a tool that
  reports a successful open in Scrivener.
- **Medium**: seen in one real project, or stated by one tool's code, without an independent check.
- **Low**: user reports only, or inferred by us.

Research limits: this session's network policy blocked `literatureandlatte.com` (the manual PDF and
the forum) and most blogs, so the manual itself was **not** read. Forum threads are cited from search
results only. GitHub was reachable; the real projects listed under Sources were cloned and inspected.

---

## 1. The `.scriv` package (`src/export/scriv.ts`)

### What we write

```
Name.scriv/
  Name.scrivx                        XML: binder and project settings
  Files/version.txt                  "23"
  Files/Data/<UUID>/content.rtf      text of the item (only when it has text)
  Files/Data/<UUID>/synopsis.txt     index-card synopsis, UTF-8, no trailing newline (only when set)
  Files/Data/<UUID>/notes.rtf        document notes as RTF (only when set)
```

Nothing else. Scrivener creates the rest when it opens and saves the project.

### Facts

| Fact | Confidence | Evidence |
|---|---|---|
| A project is a folder (`.scriv`, a macOS package) containing `<name>.scrivx` at its root. The `.scrivx` name matches the folder name in every real project seen. | High | scrivener-mcp `tests/sample-project.scriv`, scriv-tools `ScrivTools.scriv` and `test/fixtures/blank.scriv` |
| Root element for Scrivener 3: `<ScrivenerProject Identifier="UUID" Version="2.0" Creator="SCRMAC-3.5.2-17487" Device="…" Author="" Modified="…" ModID="UUID">`. `Version="2.0"` is the Scrivener 3 format (Scrivener 2 wrote `Version="1.0"`, Scrivener 1.9 for Windows/Linux `Version="1.5"`). | High | Creator `SCRMAC-3.4-16639` (scrivener-mcp fixture), `SCRMAC-3.5.2-17487` (scriv-tools blank and ScrivTools projects); 1.0 in carsomyr/scrivener_starter (`SCRMAC-2.5`), 1.5 in rtiangha/ScrivenerTemplates (`SCRLIN-1.9.0.1`) |
| Order of top-level sections in a fresh Scrivener 3.5.2 project: `Binder`, `Collections`, `SectionTypes`, `LabelSettings`, `StatusSettings`, `ProjectTargets`, `RecentWritingHistory`, `PrintSettings`. Larger projects add `ProjectBookmarks`, `CustomMetaDataSettings`, `Keywords`, `TemplateFolderUUID`, `BookmarksFolderUUID`, `ExternalSyncMap`, … | High | scriv-tools `src/blank-project.ts` (a blank project as Scrivener 3.5.2 wrote it), scrivener-mcp fixture |
| Only `Binder` is needed to open: a project with just `Binder` (+ `ProjectSettings`, `SectionTypes/TypeDefinitions`, `CustomMetaDataSettings`), `Files/version.txt` = 23, `Files/Data/…` and a one-line `Settings/compile.xml` was opened, saved and reopened in Scrivener 3.5.2 on 2026-11-02. | Medium | scrivener-mcp `docs/SCRIVENER_COMPATIBILITY.md` describing `assets/sample-project/Welcome.scriv` |
| Contrary note: scriv-tools says "Scrivener refuses a project file written by hand" and builds new projects from a blank one Scrivener wrote. It does not say which part was refused. | Low | scriv-tools `src/new-project.ts` comment |
| Binder items: `<BinderItem UUID="…" Type="…" Created="…" Modified="…">` with children `Title`, `MetaData`, `TextSettings`, `Children` (nested `BinderItem`s, unlimited depth). Scrivener 3 has no numeric `ID` attribute (Scrivener 1/2 had one). | High | all three real Scrivener 3 projects |
| `Type` values: `DraftFolder`, `ResearchFolder`, `TrashFolder`, `Folder`, `Text` (plus `PDF`, `Image`, etc. for media). A `Text` item may have `Children` (a "document stack"); a `Folder` may have text in `content.rtf`. | High | real projects; a `Text` with children appears in the scrivener-mcp fixture |
| Date format: `yyyy-MM-dd HH:mm:ss ±hhmm`, e.g. `2026-10-31 01:13:04 -0400`. Scrivener 1.9 wrote `+0000`; we write UTC with `+0000`. | High (format) / Medium (UTC accepted) | real projects; `+0000` seen in Scrivener-written 1.9 projects |
| `MetaData/IncludeInCompile` is `Yes`/`No`; written for folders too. `MetaData/LabelID` holds the label's ID and is omitted when there is no label. | High | real projects |
| `LabelSettings`: `<Title>Label</Title><DefaultLabelID>-1</DefaultLabelID><Labels><Label ID="-1">No Label</Label><Label ID="0" Color="0.993495 0.701227 0.732594">Red</Label>…`. Colours are "r g b", each channel 0..1. Label IDs need not be consecutive (the 3.4 fixture uses 7-12). | High | scriv-tools blank, scrivener-mcp fixture |
| Text lives at `Files/Data/<UUID>/content.rtf`, synopsis at `…/synopsis.txt`, notes at `…/notes.rtf`. An item without text has no folder at all (Scrivener's own blank document has none). Scrivener 1/2 used `Files/Docs/<n>.rtf`, `<n>_synopsis.txt`, `<n>_notes.rtf`. | High | real projects (the blank project's empty document has no `Data` folder) |
| `Files/version.txt` contains `23` for Scrivener 3.4 and 3.5.2. Earlier 3.x releases may have written a lower number; behaviour of an older Scrivener seeing 23 is unknown. | High (value) / Low (older versions) | scrivener-mcp fixture (3.4), scriv-tools (3.5.2) |
| Optional files Scrivener creates itself: `Files/styles.xml`, `Files/search.indexes`, `Files/binder.autosave`, `Files/binder.backup`, `Files/user.lock` (while open), `Files/Data/docs.checksum`, `Files/Data/<UUID>/content.styles`, `Settings/*` (`compile.xml`, `ui-common.xml`, `ui.plist`, `recents.txt`, `projectpreferences.xml`), `QuickLook/Preview.html`, `Snapshots/`. Missing ones are rebuilt on open/save. | Medium | scrivener-mcp fixture README ("Native UI state, locks, previews and cached search text are omitted") and the 3.5.2 open check of a project lacking all of them |
| `docs.checksum` lines are `<uuid lower-case>/content.rtf=<sha1 hex>` (also `notes.rtf`, `synopsis.txt`); Scrivener uses it to notice files changed outside Scrivener. A wrong checksum may trigger "externally modified" handling; a missing file does not. **We do not write it.** | Medium | scriv-tools `src/save.ts`, `src/search-index.ts`; scrivener-mcp docs |
| content.rtf as Scrivener writes it: Cocoa RTF (`\cocoartf2822`), `\uc0` with `\uN ` escapes, paragraphs ended by a backslash before the newline, and Scrivener style markers as literal text: `<$Scr_H::1>` (heading level 1), `<$Scr_Ps::0>` (paragraph style 0 of `styles.xml`), `<!$Scr_…>` (style end), `<$ScrKeepWithNext>`. | High | `ScrivTools.scriv/Files/Data/…/content.rtf` saved by 3.5.2; `rtfToParas` strips the markers and uses `<$Scr_H::n>` as the heading level |
| Any valid RTF is accepted as content.rtf (Scrivener converts it to its own form when the document is edited). | Medium | scrivener-mcp writes `{\rtf1\ansi\deff0\uc1 …}` and reports the 3.5.2 round trip |

### Choices

- **Minimal package, Scrivener-shaped `.scrivx`.** We write the sections a blank Scrivener 3.5.2
  project has (Binder, Collections, SectionTypes, LabelSettings, StatusSettings, ProjectTargets,
  PrintSettings), with the same element order and indentation, so the `.scrivx` looks like
  Scrivener's own. We skip `RecentWritingHistory` (statistics) and all files Scrivener rebuilds.
  This sits between the two pieces of evidence: it is a superset of the project scrivener-mcp
  verified, and structurally the same as the blank project scriv-tools copies.
- **No `Settings/compile.xml`, no `styles.xml`.** Scrivener falls back to its defaults (Compile
  will ask for a format; section types Heading/Sub-Heading/Section exist but are not tied to a
  compile layout). Text formatting is carried in the RTF itself.
- **UUIDs** are our `node.id`, upper-cased. Ids that are not UUIDs are hashed into a stable UUID
  (`toUuid`), so the same project always exports the same package. The Draft/Research/Trash
  folders we create get UUIDs derived from the project id.
- **Special folders.** `special: 'draft'|'research'|'trash'` at the top level map to
  `DraftFolder`/`ResearchFolder`/`TrashFolder`. Only the first of each kind is special; nested or
  duplicate specials become ordinary folders. If there is no Draft folder, every top-level item
  without a special role goes into a new Draft; a missing Research is inserted before Trash and a
  missing Trash is added last.
- **`nodeIds`** exports just those subtrees (skipping descendants of an already chosen node) into the
  Draft folder of a new project with empty Research and Trash. Choosing the Draft folder itself
  exports its contents.
- **Notes** are plain text in our model; we write each line as an RTF paragraph.
- **Status** is not in our model: the standard Status list is written and no item has one.
- **Creator** is `ReviewStudio-1.0`, not a Scrivener build string (the scrivener-mcp check shows a
  non-Scrivener Creator opens).

### Sample

`samples/Sample.scriv` (and `samples/Sample.scriv.zip`) is generated from `src/export/fixtures.ts`
by `npx vitest run src/export` (`src/export/samples.test.ts`).

---

## 2. Folder tree for File > Import > Files… (`src/export/folderTree.ts`)

| Fact | Confidence | Evidence |
|---|---|---|
| Importing a folder with File > Import > Files… brings in supported files **and sub-folders**, keeping the Finder structure as binder folders, at the selected binder location. The Draft folder only accepts text. | Medium | Scrivener tutorial/manual excerpt quoted in search results (scribd copies of the manual); manual not read directly |
| Order of imported items | Unknown | No source found. We do not rely on it. |
| Imported item titles come from the file names (without extension). | Medium | general Scrivener behaviour; also how sync imports new files |

Layout we write:

```
01 Manuscript/
  01 Part One/
    01 Chapter One- Arrival.md
    02 Chapter Two/            a document with children becomes a folder ...
      00 Chapter Two.md        ... and its own text is the first file inside, prefixed 00
      01 Scene 2.1.md
    03 Cut Scene.md
02 Research/
  01 Notes on Colombia.md
```

- Numeric prefixes (`01`, zero-padded to the sibling count, minimum two digits) keep binder order
  whichever way Finder, Scrivener or Drive sorts. The cost: the prefix becomes part of the binder
  title after import (the writer can remove it, or pass `numbered: false`).
- A node with children becomes a folder; if it has text of its own, that text is written as
  `00 <title>.<ext>` inside the folder, so it sorts first and nothing is lost. After import the
  writer gets a folder whose first document is the original text (Scrivener cannot import a
  "folder with text" from files).
- Characters not allowed in names (`/ \ : * ? " < > |`) become `-` (`safeName`), so
  "Chapter One: Arrival" is written "Chapter One- Arrival".
- Empty folders (no children, no text) are omitted: an `OutFile` list cannot hold an empty folder.
- Trash is skipped. `includeInCompile` is ignored (this is a structure export, not a compile).
- **Synopsis and notes are not written by default.** Any extra file would be imported as a document.
  With `sidecars: true` they go next to the document as `NN Title.synopsis.txt` and
  `NN Title.notes.txt` (useful for Drive, not for Scrivener import). The `.scriv` export carries
  them properly.
- Formats: `md` (via `markdown.ts`; Scrivener imports Markdown as plain text unless the MultiMarkdown
  import option is used), `rtf` (keeps italics/bold), `txt` (one paragraph per line, the way
  Scrivener splits imported plain text).

---

## 3. Sync with External Folder (`src/export/scrivSync.ts`)

File > Sync > with External Folder… in Scrivener for Mac keeps a folder of plain files in step with
the project. Scrivener syncs when the project opens or closes (if set) or when the writer chooses
Sync now. Our Mac app can share that folder so text edited in Review Studio flows into Scrivener and
back.

### What the folder looks like

```
<chosen folder>/
  Draft/
    001 Chapter One- Arrival [1].rtf
    002 Chapter Two [2].rtf
    003 Scene 2.1 [3].rtf
  Notes/
    001 Notes on Colombia [5].rtf
```

| Fact | Confidence | Evidence |
|---|---|---|
| Two sub-folders: `Draft` (documents in the Draft folder) and `Notes` (other text documents, e.g. Research), the latter optional in the dialog. Renaming `Draft` breaks the sync; it stays `Draft` even when the project's draft folder has another name. | Medium | L&L forum threads "Sync has odd behavior…", "Folder sync - change folder name?" (via search results); mcp-writing `importer.js` reads `<folder>/Draft` |
| The folder is **flat**: binder hierarchy is not reproduced, files are listed in binder order. | Medium | forum: "it generates a flat list of files", "Sync with External Folder process will flatten this structure" (search results) |
| File name: optional binder-order prefix, the binder title, then the item's sync number in square brackets: `011 Scene Sebastian [10].txt`. The prefix comes from "Prefix file names with numbers" (on by default) and changes when the binder is reordered; the bracketed number must never be changed — it links the file to the binder item. | Medium | mcp-writing `importer.js` regex `^(\d+)\s+(.+?)\s*\[(\d+)\]\.(txt|md)$` and its PRD; forum "External folder filenames"; Obsidian forum post |
| Prefix padding: zero-padded (`001`) in mcp-writing's Scrivener 3 test data; an older guide shows `23 - Title`. Older versions did not pad (`1, 10, 11, 2…`). | Low | mcp-writing fixtures; forum wish-list thread |
| The bracketed number is Scrivener's own sync number, stored in the project as `<ExternalSyncMap><SyncItem ID="<binder UUID>">10</SyncItem></ExternalSyncMap>` in the `.scrivx`. | High | scriv-tools `src/scrivx.ts` codec; skribisto `observed_shape.json` (from real projects); mcp-writing `scrivener-direct.js` maps number → UUID the same way |
| A file **without** `[number]` in `Draft`/`Notes` is imported by Scrivener on the next sync as a new document (Draft files into the Draft folder — reportedly at its end —, Notes files into a chosen container, Research by default); it then gets renamed with its number. New/changed documents appear in an "Updated Documents" collection. | Medium | forum post quoted in search results; Take Control of Scrivener excerpt |
| Formats: Draft and Notes formats are chosen separately in the dialog: rich text (RTF) or plain text (with a choice of extension; users report `.txt` and `.md`), plus Final Draft/Fountain for scripts. | Low | forum/blog snippets; manual not read |
| Change detection is by modification date and content against Scrivener's last sync; Scrivener can take snapshots of documents it is about to update. | Low | inferred from dialog option names reported in forums; not verified |
| Hidden files: no state file inside the sync folder was reported; Scrivener's state lives in the project (`ExternalSyncMap` and project settings). | Low | absence of evidence |

### What `scrivSyncPlan` does

Input: our root nodes, a listing of the folder (`{path, data}` for every file), the `SyncState`
saved from the last run, the formats chosen in Scrivener's dialog, and optionally the
`ExternalSyncMap` read from the `.scrivx` (`parseExternalSyncMap`). Output: files to write,
updates for our nodes, new Scrivener documents, missing files, conflicts, ignored files, warnings
and the state to save. Pure: the sync engineer wires it to a `FolderAdapter`.

Identity: Scrivener's sync number (`[N]`). Links are kept in our state as
`{nodeId, syncId, path, baseHash}`. On the first run files are linked through the
`ExternalSyncMap` (when the Scrivener project came from our `.scriv` export, UUIDs are our node
ids), or else by exact title when exactly one unlinked node in the same folder has it.

Change detection is three-way per document, on a canonical form (paragraph text, italics, bold,
heading level for RTF; text only for plain text; ghost text never counts), so Scrivener re-saving a
file in its own RTF dialect is not taken as an edit:

| theirs vs base | ours vs base | result |
|---|---|---|
| same | same | nothing |
| changed | same | `updates` (parsed paragraphs) |
| same | changed | `writes` (same path, same name) |
| changed | changed, different | `conflicts` (default), or ours/theirs wins on request |

Safety rules:

- Existing files are only rewritten in place under their exact name. We never rename or delete a
  file in the shared folder (a title changed in Review Studio is not pushed to the file name; a
  title changed in Scrivener is read back from the file name).
- Files without `[N]` that we did not write are left for Scrivener (`ignored`): importing them too
  would create a duplicate.
- New files for our new documents are written only with `createNew: true`, as `Draft/<Title>.rtf`
  (no prefix, no number). Scrivener imports them and renames them `NNN Title [N].rtf`; the next run
  re-links them by title.
- Files in sub-folders, outside `Draft`/`Notes`, hidden files and other extensions are ignored.
- A linked file that disappears is reported in `missing`, never deleted on our side.
- Plain-text sync loses italics, bold and headings; a warning is returned when our text has them.

### Must be verified on a Mac with Scrivener 3

1. The exact folder and file names Scrivener 3.5 writes (padding of the prefix, the space before
   `[N]`, what happens to `:` and `/` in titles, behaviour with "Prefix file names with numbers"
   off).
2. Whether folders (and documents with children) get files of their own, and whether documents
   with no text are written.
3. Where a new file (no `[N]`) dropped in `Draft/` lands in the binder, and that Scrivener renames
   it with a number afterwards (our re-linking depends on the title staying the same).
4. Whether Scrivener notices a file we rewrote in place (it presumably compares modification dates;
   check that our writes are picked up on "Sync now", and whether Scrivener snapshots first).
5. Whether Scrivener reads a title change from a renamed file (we never rename, but users might).
6. Plain-text encoding (UTF-8 assumed) and line endings Scrivener writes and expects.
7. That RTF we write into the folder (Cocoa RTF, inline `\uc0\uN`, `\outlinelevel`) is read with
   italics/bold intact.

---

## 4. RTF dialect we write (`src/export/rtf.ts`)

- Header: `{\rtf1\ansi\ansicpg1252\cocoartf2822 \cocoatextscaling0\cocoaplatform0`, a font table
  with Times New Roman (`\froman`), colour tables, `\uc0`. Same shape as Scrivener/TextEdit output.
- Paragraphs: `\pard … \par`; body 12 pt (`\fs24`), headings bold at 18/15/13 pt with
  `\outlinelevel0-2` (which our reader uses to restore the level).
- Non-ASCII: `\uc0\uN ` inline per character (signed 16-bit; astral characters as surrogate pairs).
  We deviate from the more common `\uN?` + `\uc1` because pandoc 3.1 mis-reads that form (drops
  the character after `?`) and forgets a header `\uc0` at each `\pard`; the inline form is what
  TextEdit writes. Checked: LibreOffice 7 and pandoc 3.1 read our files correctly (pandoc does
  not join surrogate pairs; LibreOffice and Cocoa do).
- Reader: groups, `\par`/`\page`/`\sect`/`\row`, Cocoa backslash-newline breaks, `\i`/`\b`
  (with `0`), `\plain`, `\pard`, `\outlinelevel`, `\uN` with `\ucN` fallback skipping, `\'hh` as
  Windows-1252, `\tab`, `\line`, quote/dash words, field results; skips `\*` groups and
  fonttbl/colortbl/expandedcolortbl/stylesheet/info/listtable/pict/header/footer/footnote and
  similar. Scrivener's `<$Scr_…>` markers are removed and `<$Scr_H::n>` sets the heading level.
  Bold in headings is dropped (headings are bold by style).

---

## Sources

Real projects saved by Scrivener 3 for Mac (cloned and inspected):

- writerslogic/scrivener-mcp, `tests/sample-project.scriv` (Creator `SCRMAC-3.4-16639`):
  https://github.com/writerslogic/scrivener-mcp/tree/main/tests/sample-project.scriv
- Magicians-Trunk/scriv-tools, `ScrivTools.scriv` and `src/blank-project.ts` (Creator `SCRMAC-3.5.2-17487`):
  https://github.com/Magicians-Trunk/scriv-tools

Code and documentation of tools that read/write the formats:

- scrivener-mcp format notes: https://github.com/writerslogic/scrivener-mcp/blob/main/docs/scrivener-format.md
- scrivener-mcp 3.5.2 open/save check of a minimal project: https://github.com/writerslogic/scrivener-mcp/blob/main/docs/SCRIVENER_COMPATIBILITY.md and `assets/sample-project/Welcome.scriv`
- scriv-tools `src/scrivx.ts` (ExternalSyncMap codec), `src/new-project.ts`, `src/save.ts`, `src/search-index.ts`
- jacquetc/skribisto `crates/scrivener_fixtures/observed_shape.json`: https://github.com/jacquetc/skribisto
- hannasdev/mcp-writing `src/sync/importer.js`, `src/sync/scrivener-direct.js`, `docs/initiatives/done/import-sync/prd.md`: https://github.com/hannasdev/mcp-writing
- Older formats for contrast: rtiangha/ScrivenerTemplates (Scrivener 1.9, `Version="1.5"`), carsomyr/scrivener_starter (Scrivener 2.5, `Version="1.0"`)

User reports (read through search-result excerpts only; the sites were blocked for direct reading):

- https://forum.literatureandlatte.com/t/sync-has-odd-behavior-that-makes-it-unusable/10075
- https://forum.literatureandlatte.com/t/folder-sync-change-folder-name/149986
- https://forum.literatureandlatte.com/t/external-folder-filenames/143374
- https://forum.literatureandlatte.com/t/sync-with-external-folder-and-folders-inside-the-project/124997
- https://forum.literatureandlatte.com/t/prepend-sync-filenames-with-a-0-when-there-are-more-than-9-files/35303
- https://forum.obsidian.md/t/sync-scrivener-to-external-folder-in-obsidian-obsidian-internal-links-workaround/28023
- https://talk.macpowerusers.com/t/plain-text-alternative-to-scriveners-scrivenings-view-and-its-ability-to-rearrange-and-order-files/27193
- Scrivener 3 manual copies on scribd (import of folders keeps sub-folders): https://www.scribd.com/document/936064417/Scrivener-Manual-Mac
- Not read (blocked): https://www.literatureandlatte.com/docs/Scrivener_Manual-Mac.pdf
