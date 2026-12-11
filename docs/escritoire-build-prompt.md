# Build brief: Escritoire (one app for every kind of writing, built on write-over)

Copy everything below the line into a new agent session that has access to the GitHub repository `Sayujr/aera2`.

---

You are extending an existing app in this repository, **Review Studio** (`studio/`), into **Escritoire**: one app for all of one writer's work. The writer is a qualitative researcher who writes book reviews, academic papers, a dissertation (possibly a three-paper dissertation), chapters for edited books, long-form books, and children's books. Every piece of writing is a **project** with a **kind**. All kinds share one writing core (write-over, voice, typo fixing, sources, versions, merge, finishing); each kind switches on its own extras. Book-review and Goodreads features stay, but only in Review projects. The planned reading ledger (everything the user reads) covers both books (Libby, Kindle, Audible) and papers (Zotero items with read status, dates and highlight counts). Leave room for it in the data model; building it is a later stage.

Read `studio/README.md` first, then the code it points to. Reuse that code; do not rebuild what already works.

## 0. How to work with me

- I type fast with many typos. Read my messages generously, and ask only when a decision really is mine.
- Show a clickable mockup before a big new screen. After that, deliver in stages (section 9), each one working, tested and pushed, with a short plain-language note of what to try.
- Say plainly what you verified and what you did not (for example "not tried with a real Zotero library yet").
- Develop on the branch you are given. Do not open pull requests unless I ask.

## 1. Architecture decision

Build it **in this repository, as one app, reusing and extending `studio/`'s core**. Do not create a second app, and do not fork or copy the core. Do not break existing Review Studio behaviour: its tests must keep passing. The app's name is the user's choice; it is **Escritoire** (a writer's desk with compartments).

The existing app has only one project. Add:
- **Multiple projects**, with a project switcher. Each project has its own binder, settings, sync folder and backups.
- **A kind for each project**, which sets its template, extra views, checklist and exports (section 3A).
- **Projects inside projects.** For example, a dissertation contains its chapters, and some chapters are papers (section 3B).
- **A shared library across projects:** Zotero, PDFs, the quote bank, the Useful language bank, the reading ledger, the typo memory and the tic list, plus search and a writing log covering every project.

Existing stack: Vite + React 19 + TypeScript + TipTap 3 (ProseMirror), IndexedDB (idb-keyval), Tauri 2 Mac app (`studio/src-tauri`, CI in `.github/workflows/studio-mac-app.yml` builds .dmg files), and a PWA for the phone. Tests use vitest; check the UI in a browser with Playwright.

Key existing modules:
- `studio/src/editor/ghost.ts` (+ tests): pure write-over logic.
- `studio/src/editor/writeOver.ts`: the ghost attribute and keymap.
- `studio/src/editor/registry.ts`: drag between panes, `fadeInto`.
- `studio/src/editor/DocEditor.tsx`, `studio/src/store/store.ts` (per-pane, per-document undo; revisions).
- `studio/src/ui/*`: binder, panes, corkboard, outline, dialogs.
- `studio/src/export/*`: .scriv, RTF/MD folder trees, .docx, Markdown, zip.
- `studio/src/sync/*`: two-way Markdown folder mirror, backups, Scrivener round trip.
- `studio/src/drive/*`: Google Drive, `drive.file` scope only.
- `editorial-ideas-mockups.html` (repository root): working mockups of merge, Write over+, intake, passes, shape, versions, AI and finish. Treat its behaviour as the spec where this brief is short.

## 2. Principles (do not compromise these)

1. **Write-over.** Source text lies faded under the page; you make it yours by typing over it or accepting it.
   - Tab accepts a word, Tab Tab a sentence, Tab Tab Tab a paragraph.
   - Enter splits the paragraph and carries the rest of the faded text down; Esc drops the faded text.
   - Text dragged from another pane arrives faded. Moving text within one pane keeps written text written and faded text faded.
   - Undo works everywhere.
2. **Nothing is lost.** Backspace over accepted text turns it faded again instead of deleting it. Only words the writer typed are truly deleted.
3. **Every character knows where it came from:** typed new, kept from source X, or AI suggestion. This drives the "what I kept" meter, the citation-safety check and "show source".
4. **AI never writes the writer's words.** AI output lands only as faded alternatives or margin notes. The app enforces this in code, by where it puts results; it does not rely on the prompt.
5. **The writer chooses what leaves the device.** Before any AI request, show exactly what is sent and its estimated cost. Nothing runs in the background.
6. **Security and privacy:**
   - Never ask for or store the user's passwords.
   - API keys are pasted by the user into the app, never into chat. On the Mac, store them in the Keychain. For web and phone, use a small personal relay (e.g. a Cloudflare Worker) that holds the key.
   - Google uses only the `drive.file` scope.
   - The Zotero key is read-only by default.
   - Never keep a live .scriv project inside Drive or any sync folder; zipped copies are fine.
7. **Calm, dense, Mac-like UI.** Paper on grey; serif for text (Newsreader); oxblood accent. Match the existing app.

## 3A. Project kinds and their extras

| Kind | Extras |
|---|---|
| Review | Reading ledger, review prompts, Goodreads and X versions (as today) |
| Paper | Everything in sections 3–7 below; journal word limits; a submission pack (cover letter, anonymised copy, response to reviewers); status: drafting → submitted → under review → revise and resubmit → accepted → published |
| Dissertation (monograph or three-paper) | Chapters as projects inside it. Automatic numbering and cross-references for figures, tables and sections; footnotes; front matter (abstract, contents, lists of figures and tables); a university template; supervisor and committee feedback rounds (send a version, bring their comments or edited copy back, merge); progress by chapter; export to Word with styles, or LaTeX |
| Book chapter (edited volume) | The editor's guidelines brought in as a checklist (word limit, house style, citation style, abstract, keywords, author bio); chapter-level references; the volume's contents and other chapters as sources, to cross-reference; editor feedback rounds (their edited or tracked-changes .docx comes back through merge); a permissions list for quotes and figures; a final submission pack |
| Long-form book (fiction or non-fiction) | Chapters and scenes with status, point of view and date; a story bible of characters, places and terms, with mentions recognised in the text and inconsistencies flagged; timeline and plot-thread boards; chapter balance; a beta-reader package with feedback merged back; standard manuscript .docx, EPUB, and print PDF at a chosen trim size |
| Children's book | A spread view (a 32-page picture book is about 14 spreads) with page-turn markers, words per spread and illustration notes kept separate from the text; a thumbnail storyboard ("dummy"); read-aloud with timing; a rhythm and rhyme helper (syllables, metre, rhyme suggestions offline); a reading-level check per age band; a refrain and repetition tracker; a manuscript with art notes, and a dummy PDF. Early readers and middle grade also get the long-form extras |

## 3B. One piece of writing, several homes

A paper may also be a dissertation chapter, a chapter in an edited book, or the start of a book chapter. Model this as **linked variants**, not one shared text:

- **Reuse:** "Use in…" adds a project to another one, for example a paper to a dissertation as Chapter 3. It creates a **variant**: a copy starting from a chosen version, which remembers its origin.
- **Independent histories:** each variant has its own history. The journal version can follow reviewer comments while the chapter version gains longer methods and bridging text.
- **Keeping in step:** the app tracks differences between linked variants. When one changes, it tells you, e.g. "the paper changed since Chapter 3 was made: 4 paragraphs". It then opens the **merge view** to bring chosen changes across, in either direction. Paragraph-level provenance records which variant each paragraph came from.
- **The family view:** every variant of a piece, with its status. For example: journal version (published 2027) · dissertation Ch. 3 · edited-volume chapter (with editor).

Three-paper dissertation extras:
- an introduction or framing chapter, linking texts between papers, and a conclusion that pulls the papers together;
- one combined bibliography, or one per chapter (a setting, since universities differ);
- per-paper notes: publication status, the required "published as… reprinted with permission" note, and co-author contribution statements;
- a check that each paper uses the same terms (a glossary);
- an **overlap check** that finds near-identical paragraphs across the papers and against their published versions, to avoid self-plagiarism and repetition;
- front matter for the whole work, and export as one formatted document.

## 3. A paper project

Each paper is a project with this binder, nestable and pinnable as in Review Studio:

- **Draft**: sections from a template (section 7).
- **My versions**: the writer's own earlier drafts, to build on (write over them, merge them).
- **Sources**:
  - PDFs of papers;
  - Zotero-linked folders;
  - notes, interview transcripts and pasted text.
- **Quote bank** and **Useful language** (section 4).
- **Codes**: a qualitative codebook (section 6).
- **Notes / memos**, and **Trash**.

Panes: 1, 2 or 3 panes with per-pane zoom; the corkboard; the outline; drag any binder item onto any pane to open it there.

## 4. PDFs: reading papers and borrowing their language

- A PDF reader pane using `pdfjs-dist`, with selectable text, zoom, search and a page thumbnail strip.
- Highlight in the PDF with colours, and add a comment. Store each highlight as page, positions, text, colour and comment.
- Select text in the PDF and then:
  - **Fade into draft** (it arrives faded in the writing pane, with its citation and page attached); or
  - **Save to quote bank** (exact words, to be quoted with quotation marks); or
  - **Save to Useful language** (phrasing or a sentence pattern to reuse, *not* to quote). For example, keep "This raises the question of whether…" as a pattern, with the specifics removed into placeholders.
- Clicking a passage's page number jumps back to that spot in the PDF.
- Handle the text a PDF extracts badly: rejoin hyphenated words and broken lines, drop running heads and page numbers, convert ligatures, turn [12] into footnotes. The mockup's "Get text in" tab shows this.
- Mac app: PDFs can stay where they are (in Zotero's storage); the app keeps a path. Web and phone: copy the PDF into IndexedDB or OPFS.

## 5. Zotero (the user syncs to zotero.org and uses APA)

### Connections

- **Z1, Mac app:** Zotero's local API at `http://localhost:23119/api/`. Reading needs no key, but the user must enable "Allow other applications on this computer to communicate with Zotero". Call it from the Rust/Tauri side. Check whether it returns PDF annotations; if not, use Z2 for those.
- **Z2, everywhere:** the Zotero Web API with a read-only key the user creates on zotero.org and pastes into the app. Use incremental sync with library version numbers (`since=`).
- **Optional:** if Better BibTeX is installed, use its citation keys. Otherwise generate stable author–year keys.

### Linking a binder folder

Right-click a folder and choose **Link to Zotero…**:

- **Library:** personal or a group library.
- **What to pull in:** a collection (optionally with its subcollections), one or more tags (any or all), or a saved search.
- **Filters:** item type, year, has PDF, has highlights.
- **Layout:**
  - *Mirror*: subcollections become subfolders;
  - *Flat*;
  - *By tag*: one subfolder per tag.
- **Each item becomes a source document** containing:
  - the APA reference, with a `zotero://` link to open the PDF;
  - the abstract;
  - the user's Zotero notes;
  - the PDF highlights, each a passage with page, colour and comment. These also go into the quote bank.
  - a **My notes** section that sync never touches.
- **Colour rules** are configurable, e.g. yellow = quote, red = disagree, green = method. They map to codes or tags.
- **Sync behaviour:**

| When this happens in Zotero | The app does this |
|---|---|
| A new item is added | It goes to the folder's Inbox, with a badge |
| New highlights are added | They are appended, with a badge |
| Metadata changes | Updated quietly |
| An item is removed or deleted | Moved to "No longer in Zotero"; never deleted |
| The same item is in two linked folders | One source shown in both places |

- **Timing:** about every minute on the Mac while Zotero is running; on open and every few minutes elsewhere.
- **Direction:** one way (Zotero → app). Writing notes and codes back to Zotero is a later, opt-in feature that needs a write key.
- **Research Rabbit:** the user may collect papers in Research Rabbit, which syncs to Zotero collections. They then arrive through the link above, so no direct integration is needed.

### Citing

- ⌘⇧C opens a citation search over the linked libraries and inserts a citation chip, e.g. *(Kermode, 1967, p. 18)*. You can add a page, a prefix, or "suppress author".
- Passages dragged from sources carry their citation automatically.
- A placeholder `[? topic]` marks a citation still to find; the Finish checklist lists these.
- Format citations with `citeproc-js` and CSL styles. APA 7 is the default; let the user choose other styles.
- On export, build the bibliography automatically, for .docx, Markdown (Pandoc `[@key]` as an option), Scrivener and Google Docs.

## 6. Writing features to build (carry over from Review Studio and extend)

1. **Merge versions paragraph by paragraph**, like resolving a code merge.
   - Paragraphs are aligned by similarity, with word-level differences marked. Identical paragraphs are folded away.
   - For each difference choose left, right or both; keys ↑↓ ← → B.
   - A live merged result shows, and "Write over the merge" opens it faded.
   - Use it to compare any two documents: two of my versions, my draft and a co-author's copy, or my text and Claude's (section 8).
2. **Write over+:**
   - **Alternatives:** a faded paragraph can hold 2–3 rival versions (from my versions, notes or AI). **⇧Tab cycles them**, even mid-paragraph, continuing from the aligned point. Plain Tab still accepts.
   - **Backspace un-fades** (principle 2).
   - **"What I kept" meter:** kept from each source, new writing, still faded, with a tint toggle showing where words came from.
3. **Citation safety.** Using principle 3, warn when a run of N+ words (configurable, default 8) is kept verbatim from a source without quotation marks and a citation. Offer two fixes: quote it with a citation, or rewrite it.
4. **The source scrolls with you.** With a source open beside the draft, writing over a paragraph scrolls the source pane to the passage it came from.
5. **Qualitative coding**, a light version of NVivo or ATLAS.ti:
   - Select any passage in any source (a transcript, a PDF highlight, a note) and apply one or more codes.
   - Codes form a tree in the binder, with a codebook (definitions, examples).
   - "All passages for this code" opens as a document, and you can drag passages faded into the draft with their sources attached.
   - Show code counts and code co-occurrence.
   - Import interview transcripts (.docx, .txt, .vtt/.srt) with speaker turns kept.
6. **Editing passes**, one concern at a time:
   - long sentences;
   - words repeated nearby;
   - filler and hedges;
   - passive voice;
   - my own tic list, also searched across all projects;
   - academic extras: unsupported claims (no citation in the paragraph), nominalisations, sentences that start with "This" and no noun;
   - read aloud, and typewriter focus.
7. **Shape:**
   - a paragraph map, sized by length, with roles (Claim / Evidence / Quote / Turn / Context) and one-line summaries;
   - drag blocks to reorder the real paragraphs;
   - a reverse outline that flags gaps.
8. **Versions:** automatic snapshots plus named ones; a timeline; "changes since…"; track-changes view; margin comments attached to text that work as a checklist.
9. **Search and editing tools:** ⌘K search across everything; find and replace across the project, with regular expressions as an option; split a document at the cursor; join documents; undo for binder actions; word targets per section, words written today, and the kept/new ratio.
10. **Finish checklist:**
    - word count, with and without references;
    - faded text not yet written over;
    - open comments;
    - `[? …]` placeholders;
    - citation-safety warnings;
    - every citation present in the bibliography;
    - journal word limit.
11. **Voice:**
    - (A) macOS and iOS system dictation must work in the editor, with dictated text treated properly by write-over.
    - (B) A mic button records you talking loosely; the transcript lands **faded**, as a source you write over, with spoken commands ("new paragraph", "scratch that"). Transcribe on the Mac with Whisper (whisper.cpp through Tauri), offline. On the phone, use the keyboard mic into a "Spoken" box that drops in faded.
12. **Typo fixing** (the user makes many neighbouring-key typos, e.g. "abd" for and, "tgar" for that, "fir" for for):
    - **As you type:** correct the word on space, using keyboard-neighbour distance, word frequency and context words. It learns the user's personal patterns and the project's vocabulary (author names, terms). Each fix flashes; Backspace right after undoes it.
    - **AI "Fix typos"** (⌘⇧T) on a selection or the whole document. Use `claude-haiku-5-5` (Sonnet 5.5 as the stronger option) with a "spelling and typos only" instruction. Results open in the merge view. Reject in code any change that is not a near-spelling edit.
    - Skip a separate grammar checker for now.
13. **Getting text in:** paste or drop text, PDF, .docx, transcripts, and web article text (fetching by link only in the Mac app). Clean it on arrival; every paragraph remembers its source.
14. **Export and sync:** keep everything Review Studio already does — Scrivener (.scriv, folder trees, the two-way synced folder plus backups), Google Drive in all three modes, .docx and Markdown — now per project and with the bibliography.

## 7. Templates

- **Built-in:**
  - qualitative paper (introduction, literature review, methods: sampling, data, analysis; findings by theme; discussion; limitations; conclusion);
  - quantitative paper (introduction, methods, results, discussion, with hypotheses);
  - mixed methods, in its convergent, explanatory and exploratory designs;
  - systematic or literature review (PRISMA);
  - conceptual or theoretical essay;
  - thesis chapter;
  - conference abstract;
  - response to reviewers (one section per reviewer comment).
- Each section's guidance shows as **faded text to write over**, with a word target. APA 7 settings apply.
- **Template from a paper:** drop in a PDF or .docx of a paper. Extract its headings, order and section-length proportions into a new template. Keep the structure only, never its text.
- **Template file format:** a template is a project file (shareable). Import and export Scrivener `.scrivtemplate`. Inspect a real one before relying on its format (it is believed to be a zipped Scrivener project); `src/export/scriv.ts` already writes .scriv projects.

## 8. AI (the Claude API)

Use the official Anthropic TypeScript SDK on the relay or Tauri side, or a direct call from the Mac app.
- **Models:** `claude-opus-5-5` by default for critique, alternatives and citation work; `claude-haiku-5-5` for typos and summaries; `claude-sonnet-5-5` as the middle option.
- **Output:** use structured outputs (`output_config.format`) so answers come back as notes pinned to paragraphs, alternative versions, or citation candidates — never free rewrites.
- **Caching:** use prompt caching when the same long source (a whole PDF) is asked about repeatedly.
- **Cost:** show an estimate before every request, a monthly running total, and a hard monthly limit.
- Check current model IDs and prices before shipping.

Features, in this order:
1. **Claude round trip without the API**, using the user's subscription:
   - (a) **Send to Claude:** copy the selection or document with a chosen instruction ("Fix typos only", "Tighten", "What's unclear?", custom) and open Claude.
   - (b) **Bring back from Claude:** read the clipboard on a button press and open the merge view of mine vs Claude's, or add Claude's version as a ⇧Tab alternative.
   - (c) **Hand-off folder:** `to-claude/` and `from-claude/` inside the synced folder. Watch `from-claude/` and open the merge view automatically.
2. **AI Fix typos** (section 6, item 12).
3. **Critique tools:** where the argument is weakest; which paragraph could go; what a hostile reviewer would say; the reviewer-2 checklist for this paper type. Answers are margin notes and flags.
4. **Alternatives for a paragraph:** answers arrive as faded ⇧Tab alternatives, in the writer's voice, with their source marked "AI".
5. **Citation finder:** highlight a sentence or section and ask for supporting citations.
   - It searches the user's Zotero library first, then OpenAlex and Semantic Scholar.
   - Claude reads the candidates and returns, for each: the reference, *why* it supports the claim, the supporting passage with page or section, a DOI link, and an "Add to Zotero" button (which needs a write key).
   - **Only works actually retrieved may be suggested.** Validate every DOI and title in code, so the app cannot show an invented reference.
   - Suggestions arrive faded. Nothing enters the draft until the writer accepts it.
6. **Related works panel** for a source: earlier, later and similar works (OpenAlex or Semantic Scholar).
7. **Later:** a Claude connector (an MCP server in the Mac app) so the user can say "fix the typos in my selection in Paper Studio" from the Claude desktop app, with results arriving as suggestions.

## 9. Delivery stages (each one working, tested, pushed and demoed)

1. **Core:**
   - project types and the project switcher;
   - the Paper project binder;
   - the PDF reader with highlights, fade-into-draft, quote bank and Useful language;
   - Write over+ (alternatives, un-fade, meter);
   - merge;
   - voice A;
   - the as-you-type typo fixer;
   - Claude round trip (a, b, c);
   - binder undo;
   - a hosted web URL (e.g. GitHub Pages) so the phone app works.
   - **Review projects in full:** one project per book review, with book details (title, author, edition, date read). It also needs:
     - a review template with review prompts;
     - Goodreads plain text and an X thread splitter with copy buttons (as in the mockups);
     - a simple reading ledger (books with status and date, each linked to its review), with manual entry and a Goodreads CSV import. Libby, Kindle and Audible imports come later.
2. **Sources:** Zotero Z1 and Z2 with folder linking; citations (⌘⇧C, APA, bibliography on export); citation safety; the source pane that scrolls with you; qualitative coding with transcript import.
3. **Shaping and finishing:** templates (built-in, from a paper, .scrivtemplate); editing passes; shape; versions and comments; ⌘K and find and replace; split and join; targets; the Finish checklist; voice B with Whisper.
4. **AI:** the API key setup (Keychain plus relay), the cost meter and limit; AI Fix typos; critique; alternatives; citation finder; related works.

## 10. Definition of done for each stage

- vitest passes, including the existing Review Studio tests. Add tests for new pure logic (alignment, citation formatting, Zotero sync planning, typo fixer, citation safety).
- `npm run build` passes, and the Mac CI build passes.
- A Playwright walkthrough of the stage's main flows runs with no console errors, at desktop width and at 390 px.
- `studio/README.md`, or a new `paper/README.md`, explains how to use the new features.
- A short note to me: what to try, what was verified, what was not.
