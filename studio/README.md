# Escritoire

A Scrivener-style writing studio built around **write-over**: an older draft lies faded in
the page and you type over it.

**The full guide, with an FAQ, is [docs/GUIDE.md](docs/GUIDE.md)**; it is also inside the app (the **?** button, or F1).

One codebase runs as:

- **Web app**: `npm run dev`, then open http://localhost:5173 in Chrome.
- **Mac app (.dmg)**: built by GitHub Actions (`.github/workflows/studio-mac-app.yml`) on
  every push that changes `studio/`. Download the .dmg from the repository's **Releases**
  page (`aarch64` = Apple Silicon, `x64` = Intel). It isn't notarised yet: the first time,
  right-click the app in Applications and choose **Open**.
- **Web and phone**: https://sayujr.github.io/aera2/, published by `.github/workflows/studio-web.yml` on every push. On Android, Chrome ⋮ → **Install app**; Escritoire then appears in the Share menu.
- **claude.ai**: https://claude.ai/artifact/SuxJvHvF99RaLeah4Qaa5R, with Claude, dictation and storage built in. Rebuild it with `npm run build:claude` and publish `dist-claude/`.

The versions share projects through a **shared library folder** (for example in Google Drive), or by hand with Copy project: see the guide.

## Writing over a draft

| Key | Does |
| --- | --- |
| Tab | accept the next faded word |
| Tab Tab | accept the rest of the sentence |
| Tab Tab Tab | accept the rest of the paragraph |
| Esc | drop the faded text in this paragraph |
| ⌥→ | skip one faded word |
| Enter at the end of a line | break the paragraph; the rest of the faded text moves down |
| ⌥-click a paragraph | fade it into the writing pane (the one marked **Fades land here**) |
| Select text → **Fade into writing pane →** | fade a selection over |
| Drag a paragraph's ⠿ handle or any selection | move it within the document (written stays written, faded stays faded), or drop it in another pane, where it arrives faded |
| `#`, `##`, `###` + space | heading; ⌘⌥1–3 and ⌘⌥0 set the style |
| ⌘Z / ⇧⌘Z | undo and redo, per document |

Clicking a binder item opens it in the focused pane; dragging it onto any pane opens it
there. Binder items nest without limit, can be pinned, renamed (double-click or F2), given
labels, and dragged before, after or into each other. **Cards** shows a folder or
document's children as index cards; **Outline** lists the headings in the document.

## Getting work out

- **Export** (toolbar or right-click a binder item):
  - a real Scrivener project (`.scriv`);
  - a folder of RTF or Markdown files for Scrivener's File › Import › Files;
  - Word or Markdown files.
- **Sync** (Mac app, or Chrome/Edge on a computer):
  - a two-way synced folder of Markdown files you can edit in any app;
  - a backup folder of timestamped .zip files (project, Markdown copy, Scrivener copy);
  - a round trip with the folder Scrivener's File › Sync › with External Folder writes to.
  Format notes and what still needs checking on a real Mac are in
  [docs/scrivener-format.md](docs/scrivener-format.md).
- **Drive** (toolbar or right-click): sends a document or folder to Google Drive in one of three ways:
  - as Google Docs (folders become Drive folders);
  - as one compiled Google Doc;
  - as files (.md, .docx or a zipped .scriv).

  Setup is in [docs/google-drive-setup.md](docs/google-drive-setup.md).

## Code map

| Folder | What lives there |
| --- | --- |
| `src/model` | The project, binder tree and paragraphs. Everything is exported from these, never from editor internals. |
| `src/editor` | TipTap 3 / ProseMirror editor. The write-over rules are in `ghost.ts` (pure, tested) and `writeOver.ts`. |
| `src/ui` | Binder, panes, corkboard, outline and dialogs. |
| `src/store` | App state, saved to IndexedDB. |
| `src/export` | Scrivener, RTF, Markdown, HTML, DOCX and zip writers. |
| `src/sync` | Folder adapters (web, Mac, memory), the shared library folder (`library.ts`), the two-way mirror and backups. |
| `src/drive` | Google Drive sign-in, upload and the three send modes. |
| `src-tauri` | Mac app shell. |

```bash
npm install
```

```bash
npm run dev
```

```bash
npx vitest run
```

```bash
npm run build
```
