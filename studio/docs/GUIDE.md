# Escritoire guide

## Start here {#start}

Escritoire is a writing studio built around one idea: **you write over a draft**. A source sits faded in the page (an old draft, your notes, a quotation, Claude's suggestion) and you type over it, taking a word, a sentence or a paragraph at a time with Tab. Everything you take is still typed by you, so the finished text is yours.

Around that sit a Scrivener-style binder, several panes side by side, projects of different kinds (reviews, papers, a dissertation, books), a PDF reader that sends quotations into your draft with the citation, a typo fixer that learns your slips, dictation, and Claude.

### The versions

Escritoire is one app in four places. They look and work the same; what differs is what each place allows.

| Version | Best for | Can't do |
| --- | --- | --- |
| **Mac app** | Everyday writing. Saves Scrivener files straight to a folder; works offline. | Ask Claude directly (it copies your text to claude.ai instead) |
| **Chrome on a computer** | The same, on any computer, nothing to install | Remembering a folder across restarts without one click |
| **Phone (Chrome on Android)** | Reading, small edits, dictating; sharing a passage from another app into Escritoire | Reaching a folder on your computer |
| **claude.ai** | Asking Claude in one click; quick edits from anywhere you have Claude | Saving files in a browser tab (installed as a desktop app it can) |

Where to find each: the Mac app's .dmg on the repository's Releases page (see the FAQ); Chrome and the phone at **https://sayujr.github.io/aera2/**; the claude.ai version from the **↗ claude.ai** button in the top bar.

### Your first session

A **Setup** window opens the first time you use each version (and again from **? → ⚙ Setup**). It takes you through these steps:

1. **See write-over work.** The sample project opens with a source on the left and a faded copy on the right. Click in the right-hand pane and press `Tab` a few times, then `Tab` `Tab`, then type over a few words yourself.
2. **Set up the library folder** (Mac app, Chrome, or the claude.ai desktop app): choose *Google Drive › My Drive › Escritoire Library*. Do the same in each version you use.
3. **Start a project**: **+ New project**, pick a kind, give it a name. A review asks for the book's details.
4. **Bring in your material**: paste or drag an old draft, notes or a quotation into the left pane; add PDFs with **+ PDF**; import your Goodreads books from **Projects → Reading ledger**.
5. **Write**: ⌥-click a paragraph on the left to fade it into the right-hand pane, and take or type over it.
6. **Get it out**: **Export** to Scrivener, Word or Markdown, or **Copy formatted**.

### Keeping them in step

Each version keeps its own copy of your writing. To have the same projects everywhere, set up a **shared library folder** in Google Drive (see *Shared library folder*). Where a version can't reach the folder (a claude.ai browser tab, the phone), move a project by hand with **Copy project** (see *Moving a project by hand*).

## The writing screen {#screen}

- **Top bar**, left to right: show or hide the binder, the project (click to switch or start one), undo and redo, one, two or three panes, **Swap panes**, then today's ring, dictation 🎤 (▾ for the other voice modes), **✦ Claude ▾**, **Tools ▾** (Merge two versions, Fix typos as I type), **Clear faded**, **Copy draft**, and **Files ▾** (Export, Google Drive, synced folder and backups). **?** opens this guide.
- **Binder** on the left: the project's documents and folders.
- **Panes**: each shows one document, with its own toolbar (document, Text or Cards, Outline, Style, and where faded text lands) and its own footer (zoom, word count, faded count, and in the writing pane the *What I kept* meter).
- **Status bar** at the bottom: the main keys, and messages, sometimes with an **Undo** button.

## Writing over a draft {#write-over}

Faded text is a suggestion lying under the page. It is never part of your writing until you take it.

| Key | Does |
| --- | --- |
| `Tab` | take the next faded word |
| `Tab` `Tab` | take the rest of the sentence |
| `Tab` `Tab` `Tab` | take the rest of the paragraph |
| `⇧Tab` | show the next version of this paragraph, when there is more than one |
| `Esc` | drop the faded text in this paragraph |
| `⌥⇧→` | skip the faded sentence: yours has taken its place |
| `⌥→` | skip one faded word |
| `Backspace` at the end of what you took | give the last character back to the faded text |
| `Enter` at the end of a line | break the paragraph; the rest of the faded text moves down |

Typing the same words as the faded text counts as taking them, so you can also just type along.

### Getting faded text into a pane

One pane is marked **Fades land here**. Make any pane that pane with **Send fades here** in its toolbar. Then:

- **⌥-click a paragraph** in another pane to fade it over into that pane;
- **select text** and choose **Fade into writing pane →**;
- **drag** a paragraph's ⠿ handle, or any selection, into another pane; it arrives faded.

### Versions of a paragraph

When the same paragraph exists in more than one document (two drafts, or your draft and Claude's), the faded text carries all of them. A small chip such as *1/2 · Draft 2* shows which one you see; `⇧Tab` moves to the next.

### What I kept

The meter in the writing pane's footer shows how much of the page is **yours** (typed, spoken, or taken from your own talk or your own start), how much you took from **Claude**, and how much from **other drafts**. Spoken words show as a lighter part of the bar. **Tint** colours the words you took by where they came from, and underlines spoken words with dots. It is there to show you how far you have made a text your own.

**Whose words were they?** Escritoire can't know whether an old draft in your binder is your own writing or an AI's. Say so once: **whose?** in the meter, or **Whose words are these?** in the binder's ⋯ menu on that document (*mine*, *an AI's*, *someone else's*). Words you take from it are then counted rightly, here and in your day's words. Until you say, they show as *other drafts* and don't count.

### Clear faded and Copy draft

**Clear faded** removes all faded text left in the writing pane, says how many paragraphs it cleared, and offers **Undo**. **Copy draft** copies only what you have written, without any faded text.

## Panes, zoom and views {#panes}

- **1, 2 or 3 panes** from the top bar; **Swap panes** swaps the outer two.
- **Zoom** each pane on its own with −, the percentage, + and **Fit**. On a phone or trackpad, pinch.
- **Text** shows the document; **Cards** shows the items inside a folder or document as index cards you can reorder.
- **Outline** lists the headings in the document; click one to go there.
- **Style** sets the paragraph style: body or heading 1–3 (`⌘⌥1`–`⌘⌥3`, `⌘⌥0` for body). Typing `#`, `##` or `###` and a space also makes a heading.
- Undo and redo work per document.

## On a phone {#phone}

On a narrow screen Escritoire rearranges itself:

- **A short toolbar**: binder, project, undo and redo, today's ring, 🎤, and **⋯** for everything else (Claude, voice modes, Clear faded, Copy draft, Swap panes, Merge, progress, export).
- **Source · Writing · Both**: show the source, the writing, or both stacked. In **Both**, drag the bar between them to give one more room.
- **Write-over buttons** above the keyboard, since a phone keyboard has no Tab key: **Word**, **Sentence**, **Paragraph**, **Skip** (the faded sentence), and **⋯** for one word, the next version, or dropping the rest. They act on the paragraph the cursor is in. With **Source** showing, the bar is one button: **Fade this paragraph into my writing**.
- **Two fingers** on a pane zoom its text.
- **The binder** slides in from the left and closes when you pick a document.
- Messages appear just above the write-over buttons.

## Claude Duet and other assistants {#assistant}

On claude.ai, an assistant outside Escritoire (Claude Duet) can read your drafts and hand you revisions, without ever changing what you wrote.

- **It reads a plain copy.** A few seconds after each save, Escritoire writes every document of the open project as plain text with numbered paragraphs, so the assistant can read it aloud and you can say "paragraph three". A project appears there once you have opened it.
- **It hands things over through an inbox.** The assistant only adds items; Escritoire takes them in itself, within about half a minute, whenever it is open on any device.
- **A revision arrives beside the original.** It comes in as a new document right after the original, tagged *version*, in faded text counted as Claude's. The original is never replaced. Write over the faded text or take what you want with Tab (or the phone's write-over buttons).
- **A banner tells you**: *New from Claude Duet*, with **Review**, which opens the original and the new version together.
- **Prefer a version.** In the binder's ⋯ menu on a document with versions: **Prefer this version** tags it *✓ preferred*; **Compare with…** opens the two side by side in the merge view. Both versions always stay.
- The assistant can also add a note to a document, a new document, or a whole project (always added, never replacing one).

Escritoire's own records (projects, the project list) are never written by the assistant.

### The Mac app, live

The Mac app keeps its own copy on the Mac, so it follows along through the shared library folder. Both it and the installed claude.ai app check the folder every 10 seconds and a few seconds after each save. With **both open on the Mac**, what you write on the phone reaches the Mac app in about 15 to 30 seconds, and the other way round; Claude Duet's revisions arrive the same way. If the installed claude.ai app is closed, the Mac app waits until it is opened.

To have that happen without keeping a window open: in the installed claude.ai Escritoire, **Projects → Sync between versions → Keep syncing in the background**. It then stays in the Mac's menu bar (✎), and closing its window only hides it. To start it with the Mac, add it in System Settings → General → Login Items.

### When something can't be saved or reached

- **Not saved yet** appears as a banner if a save fails (no connection, a limit). Escritoire keeps trying by itself; leave it open until the banner goes. It won't switch projects meanwhile.
- **Your writing couldn't be reached** fills the screen if claude.ai doesn't answer at the start. Nothing is lost: press **Try again**.
- **Library folder problems** (Google Drive signed out, a folder moved, a half-arrived file) stop the syncing and say so. They never delete or overwrite anything.
- **Deleted projects** stay for 60 days under **Projects → Recently deleted**, with **Bring back**, whether you deleted them or another device did.

### Two devices at once

**Being edited elsewhere.** When you are typing in a document on one device, the others show **Being edited on your phone** (or *the Mac app*, and so on) on that pane, and a dot on it in the binder. If you start typing there anyway, Escritoire says so once. Between claude.ai copies this shows within a second or two; to and from the Mac app it travels through the shared folder and takes 10 to 20 seconds.

**If it happens anyway.** Before every save Escritoire looks at whether another open copy has saved the same project, and brings those changes in first: a document changed only there is taken, one changed only here is kept, and moves, renames, labels, targets and the Trash travel the same way. A document changed in both is combined **paragraph by paragraph**: each paragraph comes from the side that changed it, and new paragraphs from both are kept.

**The same paragraph changed on both** stays as it is where you are, with a blue card under it, *From another device*, holding the other version with the differing words marked. **Use this one** swaps it in, **Keep both** adds it as a paragraph of its own, **Keep mine** puts the card away.

In one case the whole document is still kept twice, side by side, titled *(from another device)*: when the two copies last met before this feature existed. A banner says so, with **Compare**.

**Keep every copy up to date.** Quotations, lists, footnotes and citations are lost from a document if it is edited in an older version that doesn't know them.

**Compare.** Opens the two versions side by side, paragraph by paragraph. Paragraphs that are the same are folded away; in the ones that differ, the words that differ are marked (struck through on one side, highlighted on the other). For each, choose **Left**, **Right** or **Both**, then **Save as document** or **Write over the merge**. You can open it any time from the **Compare** button in a pane's header, the **version · compare** tag in the binder, or the binder's ⋯ menu. When you are done, move the version you don't need to the Trash.

The project list is put together the same way.

## Quotations, lists, footnotes {#formatting}

- **Block quotation**: type `>` and a space at the start of a paragraph, or choose it under **Style**. It is indented, and its words are not counted as yours. Return on an empty line ends it.
- **Lists**: `-` and a space for bullets, `1.` and a space for numbers. Return adds an item; Return on an empty item ends the list. Backspace at the start of an item makes it plain text.
- **Footnotes**: **Insert ▾ → Footnote**, or `⌘⌥F`. A number appears in the text, and you write the note under the page; Return takes you back. Put *stars* around words for italics. Click a number to go to its note. Notes renumber themselves.
- Lists and quotations pasted from Word or a web page stay lists and quotations.
- Word, RTF, Google Docs and Markdown get all of these; Word gets real footnotes. In a **.scriv**, footnotes are written in the text as *[Footnote: …]*.

On a phone these are in the ⋯ menu at the top.

## Find and replace {#find}

`⌘F` (or **Tools ▾**; ⋯ on a phone) looks through the document, or the whole project: written and faded text, footnotes, memo cards, titles, synopses and notes. Return goes to the next one; click a line to go there and edit. **Replace** changes the one you are on, **All** every one, with **Undo**. Words inside a citation are left alone.

## Citations and Zotero {#citations}

**Bring your works in**, once: **Tools ▾ → Citations and reference list → Zotero and files**.

- *Mac app and Chrome*: on zotero.org go to Settings → Security → Applications → **Create new private key**, tick **Allow library access** and nothing else, and paste the key. It stays on this device and is only sent to Zotero. Your personal library is copied in; group libraries are not yet. **Bring in again** refreshes it.
- *claude.ai* can't reach Zotero, so there bring a file: in Zotero, **File → Export Library**, CSL JSON. BibTeX and RIS work too, from any reference manager.

**Cite**: **Insert ▾ → Citation**, or `⌘⌥C`. Type an author, year or title, press Return to take the first, add a page, and **Insert**. Several works can go in one citation. Tick **The author is part of my sentence** for *Kermode (1967) argues*. Click a citation to change it. If you edit its text by hand, Escritoire leaves it as you wrote it.

**The reference list** makes itself. The style (APA 7, Chicago author–date or MLA 9) is set for the whole project under **References**. When you export, the list of what is cited goes at the end; untick it in Export if you don't want it. Works you cite are kept in the project, so citations work on every device.

Citations go to Word as text, not as live Zotero fields.

## From excerpt to claim {#excerpt}

**Insert ▾ → Interview excerpt → claim**. Select an excerpt first, or paste one, and answer three questions: *what is happening here, what does it show, what complicates it*. The excerpt goes in as a quotation, and your answers appear faded under it for you to write over. No AI is involved, and the words count as yours.

## Real names and pseudonyms {#names}

**Tools ▾ → Real names and pseudonyms**. One per line: *Priya Sharma = Meera*. From then on Escritoire asks before one of those names leaves in **Copy draft**, an export, Google Drive or a question to Claude: use the pseudonyms, leave the names in, or cancel. Copying a selection can't wait for an answer, so it tells you and offers **Copy with pseudonyms**. The reading copies for Claude Duet always have the pseudonyms.

- **The list stays on this device.** It is never in the project, a backup or the shared folder, so fill it in on each device. On a device without it, Escritoire says it can't check.
- **Put the pseudonyms in now** changes the project itself. Until then the real names are in your project as you wrote them, wherever that is kept: on claude.ai, in the shared folder, in backups. The synced Markdown or Scrivener folder also holds your text as written.
- It finds only what is in the list. Nicknames, places and jobs can identify someone too.

## The binder {#binder}

- **Click** an item to open it in the focused pane; **drag** it onto any pane to open it there.
- Items nest without limit. Drag one before, after or into another.
- **Double-click** or `F2` to rename. Right-click for more: new document or folder here, rename, duplicate, label, export, send to Google Drive, move to Trash.
- **☆** on a row pins it; pinned items are listed at the top of the binder.
- **Trash** keeps deleted items until you empty it.
- **⌘Z** while the binder has focus undoes binder changes (moving, renaming, deleting); the **↶** button at the foot of the binder does the same.
- **+ PDF** adds a PDF to Research; you can also drop PDFs onto the binder.

## Projects and kinds {#projects}

Click the project name in the top bar (or `⇧⌘O`) to open **Projects**.

- **Projects**: search, filter by kind, open. The **⋯** menu renames, copies to another version, keeps a project in the synced Markdown folder, or deletes it.
- **+ New project**: choose a kind. Each starts with a template that suits it: book review, academic paper, dissertation, three-paper dissertation, edited-volume chapter, long-form book, children's book, or other writing.
- **Reading ledger**: your books (see *Book reviews*).
- **Sync between versions**: the shared library folder and moving projects by hand.

## Book reviews and the reading ledger {#reviews}

A review project holds the book's details (title, author, edition, date read, rating), a review template, prompts to get you started, a quote bank and a page of useful language.

The **Reading ledger** lists your books with their status (want to read, reading, read, abandoned), date and rating. **Import from Goodreads** takes the CSV from Goodreads' *Import and export* page; it can also turn every review you wrote there into a review project. Books already in the ledger are not added twice. From any book, **Write review** starts a review project, or **Open review** opens it.

**Ten-minute review** (**10 min** beside a book, or **Tools ▾**) asks three questions: what stayed with you, what the book is trying to do and whether it manages, and who it is for. Talk or type, about three minutes each. Your answers go into the book's review as your own faded draft, to write over.

## Reading PDFs {#pdf}

Add a PDF with **+ PDF** in the binder, or drop it on the binder. It opens in a reading pane.

- **Cite as** sets how quotations are cited, for example *Kermode 1967*; **first page is p.** sets the printed page number of the PDF's first page so citations match the book.
- **Select text** and a small bar appears:
  - **Fade into draft →** puts the passage faded into the writing pane with the citation and page, for example *(Kermode 1967, p. 42)*;
  - **Quote bank** and **Useful language** add it to those pages in Research;
  - **Highlight** marks it. Double-click a highlight to remove it.
- Text taken from a PDF is cleaned on the way: hyphens at line ends joined, broken lines mended, footnote numbers dropped. **Clean text** chooses which of these happen.

## The typo fixer {#typos}

With **Tools ▾ → Fix typos as I type** on, a clear slip of the fingers is corrected as you type the space, stop or Enter after it, and flashes briefly. **Backspace** straight after puts your word back, and the fixer remembers to leave it alone.

It is careful, because a wrong fix makes a real word no spelling check will ever find:

- It never touches words in capitals (*AERA*, *ABD*), names inside a sentence, or nearly 500 terms and names of qualitative research and theory (*habitus*, *decolonial*, *Dalit*).
- Any word already in your project, or in the authors and titles of your reading ledger, is left alone.
- It learns your own slips from typos Claude corrects for you.

**Tools ▾ → Look over what was fixed** lists every change since you opened the app, each with **Put back**. The fixer needs a keyboard that types letter by letter; many phone keyboards don't, and have their own correction.

## Voice {#voice}

Click **🎤** and speak; your words go in at the cursor, marked as spoken. Click again to stop. On claude.ai this uses Claude's own dictation; in Chrome, Chrome's speech recognition. The **▾** beside it has the other ways to use your voice.

**Spoken commands** (while dictating). Say the whole phrase on its own:

| Say | Does |
| --- | --- |
| “take” | take a faded word (Tab) |
| “take sentence” | take the faded sentence |
| “take paragraph” | take the rest of the faded paragraph |
| “other version” | next version of the paragraph (⇧Tab) |
| “skip” | skip a faded word |
| “drop the faded text” | drop the paragraph's faded text (Esc) |
| “new paragraph” | start a new paragraph |
| “scratch that” or “undo” | undo |
| “skip sentence” | skip the faded sentence |
| “make a note …” or “note: …” | pin what follows as a memo under the paragraph, not in the text. A sentence that begins “Note that…” or “Memo writing…” is written as usual |
| “stop” | stop listening |

Anything else you say is written. Turn commands off in the ▾ menu if they get in the way.

**Talk it through first.** Choose it from ▾ and talk about what you want to say. Your talk becomes the paragraph's faded text, as a version called *my talk*. Then write over your own thinking, keeping the good phrases with Tab. Words you keep from your talk count as yours.

**Listen and answer.** Escritoire reads the next faded sentence aloud. Answer in your own words and your version replaces it; or say “take”, “skip” or “again”. Useful on a walk, or to hear a sentence before deciding whether it is yours.

**In the Mac app** Escritoire's own microphone is not available (its engine has no speech recognition), so the 🎤 modes say so; use the Mac's Dictation or Quick Write there, and the voice modes on claude.ai.

**Other voice typing** (the Mac's Dictation, Claude's Quick Write, a phone keyboard's microphone) also works: it types at the cursor and the faded text moves along under it. Escritoire can't tell those words were spoken, so they count as typed.

**Rewrites are held, not put in.** If a whole phrase replaces a selected phrase in one go (typed in by another app, or pasted without you pressing ⌘V), Escritoire keeps your words and holds the new text in a card under the paragraph: **Use as Claude's**, **These are my words** (if it was your own dictation), or **Dismiss**. Turn this off in the ▾ menu.

**Names for your dictation dictionary** (▾ menu) lists the authors, titles, characters and terms in your reading ledger and project that dictation tends to mishear, with a Copy button, for a dictation app's custom dictionary.

**Tidy what I said** (✦ Claude ▾ → Revise or check) asks Claude to remove false starts and fillers from dictated text. The result opens in the merge view, so you choose.

## Working with Claude {#claude}

**✦ Claude ▾ → Revise or check** (or `⇧⌘T` for typos) sends the document, or your selection, with a request:

- **Fix typos only**: spelling and typing slips, nothing else;
- **Tighten**: cut padding and repetition, keep your voice;
- **What's unclear?**: a list of unclear places, without rewriting;
- **Tidy what I said**: false starts and fillers out of dictated text;
- **My own request**.

Claude's answer never replaces your words. It comes back as:

- **Open in merge view**: compare it with yours paragraph by paragraph and choose;
- **Add as ⇧Tab versions**: each paragraph's alternative lies under yours, and `⇧Tab` shows it;
- **Add to notes**: for *What's unclear?*.

**On claude.ai** the answer arrives directly and counts against your Claude plan. **Elsewhere** Escritoire copies the request, opens claude.ai, and you paste Claude's answer back with **Paste Claude's answer**.

**Claude inside the Mac app or Chrome, with an API key.** **✦ Claude ▾ → Claude API key** takes a key from the Claude Console (platform.claude.com → API keys). Claude then answers inside that version, in every Claude feature. Anthropic bills the key per use, separately from a Claude plan. The key stays on that computer only: it is never put in a project, the library folder or a backup. Remove it in the same place.

### Claude asks, you write

The rest of the **✦ Claude ▾** menu helps without writing for you:

- **Interview me**: 3 to 5 questions about the paragraph or document, pinned as cards under the paragraphs they are about. Answer in your own words; **Answered** clears a card.
- **Revision passes**: one pass at a time, Claude marks places and says what is wrong, without rewriting. **Clarity** (reader expectations, after Gopen and Swan), **Claims** (where a citation, page or excerpt is needed), **Habits** (words you overuse; uses your style note), **Outline** (a reverse outline, one line per paragraph). Running a pass again replaces its marks.
- **A paragraph from my sources**: tick PDFs and Research notes; Claude drafts one paragraph from them alone, with citations, and pages taken from page marks in the PDF text (set the PDF's first printed page number for them to be right), and it goes in faded after your paragraph. Write over it, or take what is right.
- **My style note**: give samples of your writing (files, a whole folder, pasted text, links, or this project's documents) and Claude writes a short note on how you write. Edit it. With **Use it when Claude suggests words** on, it goes with *Tighten*, *My own request* and *From my sources*, so suggestions sound more like you. They still arrive faded and still count as Claude's. Links: most sites can't be read from inside the app; Escritoire then sends them to a claude.ai chat, where Claude can read them, or you paste their text.

Cards under paragraphs are never exported, copied or counted. Faded text and cards are stripped from anything you copy.

Your style note travels between versions through the shared library folder (the note only, not the samples).

## Targets and progress {#progress}

The ring in the toolbar shows today: words written, or words against today's target. Click it for **Progress and charts**, **Targets**, **End this session** and **Today**.

**Targets** (per project). Either *a total by a date* (say 20,000 words by 29 January) or *a steady amount* (500 words a day, or 2,500 a week). Measure in words or pages (you choose words per page). Choose the writing days and add days off. Escritoire works out today's number from what is left and the writing days left, and recalculates each morning: a good day lowers tomorrow's number, a missed one spreads across the rest.

**What counts.** By default only your own words: typed, spoken, or kept from your talk, your own start, or a document you have said is yours. Words taken from Claude or from drafts you haven't said are yours are shown but not counted (choose *All words* to count them). Every word you write counts for the day, and cutting never takes it back: words you cut or replace show as **revised**. Undoing takes back what it removes and never adds; moving a paragraph by cut and paste is not writing it again. So a day of writing 300 words and cutting 400 is 300 written and 400 revised, not minus 100. Research and the Trash are not counted. Minutes are minutes in which you wrote.

**Where it shows.** The ring; **+N this session · M min** in the pane footer; a thin bar on binder documents with a **Target length** (binder ⋯ menu); and the **Progress** view:

- **Am I on pace?** the draft against a steady line to the deadline, with how far ahead or behind, in words and writing days;
- **Words per day**, split into typed, spoken, from Claude, and revised;
- **Words per week**, **When I write** (a calendar), and **Is it more my own?** (your share of the draft, week by week);
- **Writing days**: a missed writing day is *repaired* by writing extra the next writing day, once a week; a break shows as a gap, never a reset;
- **What moved**, from your end-of-session lines, and **This week, to share**, with **Copy** and **Copy for X** (280 characters).
- **All writing** shows every project together.

**End this session.** One line on what moved, when and what you will write next, and, if you like, a half-sentence to start from. That half-sentence waits faded at the end of the document you chose; tomorrow you start with Tab. After 20 quiet minutes in a session with some writing, Escritoire offers to wrap up.

**Today.** Once a day, for a project with a target or a plan, Escritoire opens with today's number, your plan, and your run of writing days. On a Monday or the first of a month it offers a fresh start: a moment to reset the target.

## Merge view {#merge}

**Tools ▾ → Merge two versions** compares two documents (or yours and Claude's) paragraph by paragraph, with the words that differ marked.

| Key | Does |
| --- | --- |
| `↑` `↓` (or `k` `j`) | previous, next paragraph |
| `←` | take the left one |
| `→` | take the right one |
| `B` | take both |
| `X` or `Delete` | take neither |

**Write over the merge** puts the result faded in the writing pane, with the other version of each paragraph under `⇧Tab`, so you still type the final text. **Save as document** keeps the result as it is, with anything still faded left faded; it isn't offered when one side is Claude's.

## Shared library folder {#library}

The shared library folder keeps your projects the same in every version that can reach it: the Mac app, Chrome on a computer, and Escritoire on claude.ai installed as a desktop app. Put it in Google Drive and it follows you across computers too.

### Setting it up

Do this once in each version, choosing the **same folder** each time.

1. Install **Google Drive for desktop** on your Mac if it isn't there, and sign in. Google Drive then appears in Finder.
2. Open **Projects → Sync between versions**.
3. **Mac app**: **Choose folder…**, go to Google Drive › My Drive, make a folder called *Escritoire Library* and choose it.
4. **Chrome**: the same, then let Chrome edit files in it. After you restart Chrome, a **Reconnect library** button appears in the top bar: one click and it carries on.
5. **claude.ai desktop app**: your Google Drive folder is suggested. **Use this folder**, then allow file access when asked.

### What happens then

- Each version checks the folder every 10 seconds, a few seconds after each save, when you come back to it, and when you press **Sync now**. ✓ Library in the top bar means it is up to date.
- Every project goes in the folder as one file holding everything: binder, text, faded text, versions, notes, highlights. PDFs go alongside.
- New projects appear in the other versions; changes made in one are taken by the others.
- **If the same project changed in two versions** before they synced, the two are combined into one: a document changed in only one version is taken from it, and a document changed in both is combined paragraph by paragraph (see [Two devices at once](#assistant)).
- **Deleting** a project deletes it in the other versions too, but its file is moved to the folder's *removed* folder, never destroyed (see the FAQ to bring one back). If a version had changed it in the meantime, it comes back instead.

### Good habits

- Let Google Drive finish syncing before you switch computers (its icon in the menu bar shows when it's done).
- Don't edit the files in the folder by hand.
- It is safe to keep this folder in Google Drive. (The warning about Google Drive is for live Scrivener projects, not for this folder.)

## Moving a project by hand {#move}

Where a version can't reach the library folder (a claude.ai browser tab, the phone), carry a project across yourself, in **Projects → Sync between versions**:

1. In the version you are leaving, choose the project and **Copy project**. It goes onto the clipboard, PDFs included up to 15 MB.
2. In the other version, paste it into **Bring a project in**.
3. If the project is already there, choose **Replace it with this copy** or **Keep both**. You are warned if the copy is older than what is there.

**Save project file…** (not on claude.ai) saves a *.escritoire* file with all the PDFs instead; bring it in with **Or choose a project file…**.

## Bringing a Scrivener project in {#scriv-in}

**Projects → Sync between versions → Bring a project in** also takes a Scrivener project:

- **Choose a file…** and pick the project **zipped** (.scriv.zip or .zip). This is how a .scriv travels on a phone, and what Escritoire's own Scrivener export makes in some versions. On a Mac: right-click the .scriv in Finder → Compress.
- **Choose a Scrivener folder (.scriv)…** on a computer, and pick the .scriv itself.

The binder, text (headings, italics, bold), notes, synopses, labels and PDFs come across, as a **new project**. Images and web pages are left out and listed. Your Scrivener project is not changed. Scrivener 3 and Scrivener 2 projects both work.

## Export, Scrivener and Google Drive {#export}

**Export** (**Files ▾** in the top bar, or right-click a binder item) writes the selected item or the whole project as:

- a **Scrivener project** (.scriv) that opens in Scrivener 3, with the binder, text, synopses, notes, labels and compile settings;
- a **folder of RTF files** for Scrivener's *File › Import › Files*;
- a **folder of Markdown files**;
- one **Word** file (.docx) or one **Markdown** file.

Faded text is never exported. **Copy formatted** and **Copy as Markdown** copy the text instead, to paste into Word, Google Docs, Pages or Scrivener.

Where the files go:

- **Mac app**: **Save into a folder…** writes them straight to a folder you choose; **Save as .zip** also works.
- **Chrome**: **Save into a folder…**, or a .zip download.
- **claude.ai installed as a desktop app**: **Save** writes to the folder in the box, *~/Documents/Escritoire* unless you change it; **Show in Finder** opens it.
- **claude.ai in a browser tab**: files can't be saved; use the copy buttons, install the app, or move the project to the Mac app.

**Files ▾ → Send to Google Drive** sends a document or folder to Google Drive as Google Docs (folders become Drive folders), as one compiled Google Doc, or as files. Escritoire can only see the files it creates in your Drive, nothing else.

## Markdown folder, backups and Scrivener round trip {#sync}

**Files ▾ → Synced folder and backups** (Mac app and Chrome) offers three more things, for one project at a time:

- a **two-way Markdown folder**: the project as plain .md files you can edit in Obsidian, iA Writer or any editor; changes come back into Escritoire. Faded text, notes and PDFs are not written to it;
- a **backup folder** of dated .zip files;
- a **round trip with Scrivener**, through the folder Scrivener's *File › Sync › with External Folder* uses.

Keep live Scrivener projects (.scriv) out of Google Drive and other synced folders: Scrivener's makers warn that syncing an open project can damage it.

## Escritoire on claude.ai {#claude-ai}

The claude.ai version has the same writing screen, plus:

- **Ask Claude** in one click, on your Claude plan;
- **dictation** from claude.ai;
- **saving** in your own private space on claude.ai, which follows you to any device where you use Claude. Nobody else who opens the page can read it. The top bar says *Saved on claude.ai*;
- **PDFs** up to 32 MB each;
- **Install app**, from the Claude desktop app: Escritoire gets its own window and icon, and can then save files and use the shared library folder.

It is private to you until you share it from claude.ai.

## Keyboard shortcuts {#keys}

| Keys | Does |
| --- | --- |
| `Tab`, `Tab Tab`, `Tab Tab Tab` | take a word, sentence, paragraph |
| `⇧Tab` | next version of the paragraph |
| `Esc` | drop the faded text in the paragraph |
| `⌥⇧→` | skip the faded sentence |
| `⌥→` | skip a faded word |
| `⌥`-click | fade a paragraph into the writing pane |
| `⌘Z`, `⇧⌘Z` | undo, redo (in the binder: binder changes) |
| `⌘⌥1`–`⌘⌥3`, `⌘⌥0` | heading 1–3, body |
| `⌘⌥4`, `⌘⌥5`, `⌘⌥6` | block quotation, bullets, numbers |
| `⌘⌥F` | footnote |
| `⌘⌥C` | citation |
| `⌘F` | find and replace |
| `⇧⌘O` | Projects |
| `⇧⌘T` | ask Claude to fix typos |
| `F2` | rename in the binder |
| `F1` or `⌘/` | this guide |
| “take”, “take sentence”, “skip sentence”, “make a note …” | spoken commands while dictating |

## Privacy and where your writing lives {#privacy}

- **Mac app, Chrome, phone**: on the device. Nothing leaves it unless you export, sync to a folder, send to Drive, or ask Claude.
- **claude.ai**: in your private space on claude.ai.
- **Google Drive**: Escritoire asks only for access to the files it creates, not your whole Drive.
- **Claude** sees only what you send with ✦ Claude.
- **Zotero**: with a key, Escritoire reads your library and never writes to it.
- **Real names**: the list of names and pseudonyms stays on the device you typed it on.
- Claude's words are never put into your writing by Escritoire: they arrive faded or as notes, and you choose what to take.

## FAQ {#faq}

### Which version should I use day to day?

The Mac app, with the shared library folder in Google Drive. Use claude.ai when you want Claude's help in one click or are away from your Mac, and the phone for reading and small edits.

### I wrote on claude.ai. How do I get it into the Mac app?

If you installed Escritoire from the Claude desktop app and set up the library folder there, it is already in the folder and the Mac app takes it within half a minute. In a claude.ai browser tab, use **Copy project** and paste it into the Mac app (*Moving a project by hand*).

### Do I need the shared library folder?

Only if you use more than one version. With just the Mac app, everything is saved on the Mac; use **Files ▾ → Synced folder and backups** for backups.

### What happens if I edit the same project on two computers at once?

Nothing is lost, and you still have one project. When they sync, each paragraph is taken from the computer that changed it, and new ones from both are kept. If you changed the same paragraph on both, the other version is in a card under it: choose one, or keep both.

### I deleted a project by mistake.

If you use the library folder, its file is in the *removed* folder inside it: in Finder, move that file back into the *projects* folder next to it, and the project returns everywhere within half a minute, PDFs included. Deleted binder items are in the Trash until you empty it, and **⌘Z** in the binder undoes recent binder changes.

### Chrome keeps asking about the folder.

Chrome asks once each time it starts, for safety. Click **Reconnect library** in the top bar.

### Why can't claude.ai save a Scrivener file?

A web page on claude.ai isn't allowed to save files. Install Escritoire as an app from the Claude desktop app (the **Install app** button), or use the Mac app, or copy the text.

### Does asking Claude cost extra?

On claude.ai it counts against your Claude plan, like any chat. Elsewhere it opens claude.ai, which is the same.

### Can Claude change my writing behind my back?

No. Claude's suggestions only ever arrive faded, as versions under `⇧Tab`, in the merge view, or as notes. Text becomes yours only when you take it.

### The typo fixer changed a word I meant.

Press **Backspace** straight away: your word comes back and the fixer leaves it alone from then on. Turn the fixer off in **Tools ▾**.

### Can I keep the library folder somewhere other than Google Drive?

Yes: iCloud Drive or Dropbox work the same way. Use one folder for all versions.

### Is it safe to put my projects in Google Drive?

The library folder, yes: each project is a single file. Live Scrivener projects, no: export a .scriv outside Google Drive, or keep zipped copies there.

### How do I get my Goodreads reviews in?

Projects → Reading ledger → Import from Goodreads, with the CSV from Goodreads' *Import and export* page. Tick the option to make each written review a project.

### Where is the phone version, and the Chrome version?

Both are at **https://sayujr.github.io/aera2/**. On a computer, open it in Chrome; Chrome's address bar offers to install it as an app. On Android, open it in Chrome, then ⋮ → **Install app** (or *Add to Home screen*). Once installed, Escritoire appears in Android's **Share** menu: sharing a passage from a browser or reader puts it in Research in the open project.

### Do I have to reinstall to get fixes?

No. Every version updates itself:

- **Mac app**: it checks for a new version when it starts and every few hours, downloads it in the background, and shows **↻ Restart to update** in the top bar. Click it when convenient; your writing is saved first.
- **Chrome and the phone**: each time you open Escritoire you get the newest version. If a window has been open a long time, **↻ Update ready: reload** appears.
- **claude.ai**: always the newest version, including when installed as a desktop app.

### What counts toward my target?

Your own words: typed, spoken, and words kept from your own talk or your own start. Words you take from Claude or from other drafts are shown separately and count only if you choose *All words* in Targets. Block quotations and citations are not counted as yours. See [Targets and progress](#progress).

### Does Claude's Quick Write (or the Mac's Dictation) work with Escritoire?

Yes. It types at the cursor and the faded text moves along. Its rewrite shortcut, used on a selection, is held in a card so your words stay until you choose. Escritoire's own 🎤 adds spoken commands, talk-it-through and listen-and-answer, and counts the words as spoken.

### Where do I get the Mac app?

From the repository's Releases page: https://github.com/Sayujr/aera2/releases. Take the newest *Escritoire* release and download *Escritoire_…_aarch64.dmg* for an Apple Silicon Mac (M1 to M4) or *…_x64.dmg* for an Intel Mac. Open the .dmg, drag Escritoire to Applications, then the first time right-click it and choose **Open** (it isn't notarised by Apple yet, so a double-click is refused once).
