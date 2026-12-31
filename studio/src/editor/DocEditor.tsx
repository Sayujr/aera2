import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { EditorState, NodeSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { store, useStore } from '../store/store';
import { docToParas, parasToDoc } from './convert';
import { TypoFix } from './typoFix';
import { GhostAttr, Kept, Spoken, WriteOver, blockAt, blockIndexAt } from './writeOver';
import { Memos } from './memos';
import { CiteMark, FNote, cleanPaste, forOthers } from './inline';
import { Footnotes } from '../ui/Footnotes';
import { touch } from '../sync/presence';
import { NOTE_CH } from '../model/util';
import { openDialog } from '../ui/dialogs';
import { noticeCopied } from '../guard/check';
import { record, removedWords } from '../progress/progress';
import { ReplaceStep } from '@tiptap/pm/transform';
import { BINDER_MIME, dragState, editors, fadeInto, fullText, piecesFromSelection, piecesFromSlice, rivalsFor, sendToWriter, shape } from './registry';

/** Saved editor states per pane and document, so each document keeps its own undo history. */
const stateCache = new Map<string, Map<string, { state: EditorState; rev: number }>>();
store.onProjectReplaced.push(() => stateCache.clear());

interface Props {
  paneKey: string;
  nodeId: string;
  zoom: number;
}

export function DocEditor({ paneKey, nodeId, zoom }: Props) {
  useStore('ui');
  const loaded = useRef<{ id: string; rev: number } | null>(null);
  const idRef = useRef(nodeId);
  idRef.current = nodeId;
  const pageRef = useRef<HTMLDivElement>(null);
  const [gut, setGut] = useState<{ top: number; index: number } | null>(null);
  const [chip, setChip] = useState<{ x: number; y: number } | null>(null);
  const grabbed = useRef<number | null>(null);
  const isWriter = store.ui.writeKey === paneKey;
  const multi = store.ui.panes.length > 1;

  const editor = useEditor({
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        blockquote: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        listKeymap: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        strike: false,
        link: false,
        underline: false,
        hardBreak: false,
        trailingNode: false,
        dropcursor: { color: 'var(--acc)', width: 2 },
      }),
      GhostAttr,
      Kept,
      Spoken,
      FNote,
      CiteMark,
      Memos.configure({ say: m => store.say(m), holdRewrites: () => store.ui.holdRewrites !== false }),
      WriteOver.configure({ say: m => store.say(m) }),
      TypoFix.configure({ enabled: () => store.ui.typos !== false, say: m => store.say(m), doc: () => idRef.current }),
    ],
    content: parasToDoc(store.node(nodeId)?.paras ?? []),
    editorProps: {
      attributes: { class: 'ed', spellcheck: 'true' },
      handleDOMEvents: {
        dragstart: view => {
          dragState.view = view;
          return false;
        },
        dragend: () => {
          setTimeout(() => (dragState.view = null), 0);
          return false;
        },
        focus: () => {
          if (store.ui.focusKey !== paneKey) store.setUI({ focusKey: paneKey, selId: idRef.current });
          return false;
        },
      },
      transformPastedHTML: cleanPaste,
      handleClick: (view, pos, event) => {
        if (!event.altKey && openInline(event, paneKey)) return true;
        if (!event.altKey) return false;
        const idx = blockIndexAt(view.state.doc, pos);
        const b = blockAt(view.state.doc, idx);
        if (!b) return false;
        const g = fullText(b.node);
        if (g) sendToWriter(paneKey, [{ g, ...shape(b.node) }]);
        return true;
      },
      handleDrop: (view, event, slice) => {
        const dt = event.dataTransfer;
        if (dt && [...dt.types].includes(BINDER_MIME)) return true; // the pane opens it
        const src = dragState.view;
        if (src && src !== view) {
          let pieces = piecesFromSlice(slice);
          if (!pieces.length) return true;
          const ed = editors.get(paneKey);
          if (!ed) return false;
          const at = dropTarget(view, event);
          const fromPane = [...editors].find(([, e]) => e.view === src)?.[0];
          const fromId = fromPane ? store.pane(fromPane)?.id : undefined;
          if (fromId) pieces = rivalsFor(fromId, pieces, idRef.current);
          fadeInto(ed, pieces, at);
          store.setUI({ writeKey: paneKey, focusKey: paneKey });
          store.say('Dropped in faded. Type over it, or press Tab to accept');
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed, transaction }) => {
      if (!transaction.docChanged) return;
      const at = store.rev.get(idRef.current);
      if (at && loaded.current?.id === idRef.current && at.n !== loaded.current.rev && at.by !== paneKey) {
        // Another device's text arrived in this document in the middle of a keystroke (an input
        // method composing, say). Neither goes: theirs is kept beside this one.
        if (at.by === 'sync') store.keepBeside(idRef.current);
      }
      const before = store.node(idRef.current)?.paras ?? [];
      const after = docToParas(ed.state.doc);
      const hist = transaction.getMeta('history$') as { redo?: boolean } | undefined;
      if (hist) record(store.project, idRef.current, before, after, 0, Date.now(), 'undo');
      else {
        const cut: string[] = [];
        transaction.steps.forEach((st, i) => {
          if (st instanceof ReplaceStep) {
            const { from, to } = st as unknown as { from: number; to: number };
            if (to > from) cut.push(transaction.docs[i].textBetween(from, to, ' '));
          }
        });
        const ui = transaction.getMeta('uiEvent') as string | undefined;
        record(store.project, idRef.current, before, after, removedWords(cut), Date.now(), transaction.getMeta('style') ? 'style' : ui === 'cut' ? 'cut' : ui === 'paste' || transaction.getMeta('paste') ? 'paste' : 'type');
        touch(idRef.current);
      }
      store.setParas(idRef.current, after, paneKey);
      loaded.current = { id: idRef.current, rev: store.rev.get(idRef.current)?.n ?? 0 };
    },
    onSelectionUpdate: ({ editor: ed }) => updateChip(ed),
    onBlur: () => setTimeout(() => setChip(null), 150),
  });

  function updateChip(ed: Editor) {
    const sel = ed.state.selection;
    if (sel.empty || store.ui.writeKey === paneKey || store.ui.panes.length < 2 || !ed.isFocused) {
      setChip(null);
      return;
    }
    const c = ed.view.coordsAtPos(sel.to);
    setChip({ x: Math.min(c.right, window.innerWidth - 200), y: Math.max(8, c.top - 40) });
  }

  // Register for cross-pane sending.
  useEffect(() => {
    editors.set(paneKey, editor);
    return () => {
      if (editors.get(paneKey) === editor) editors.delete(paneKey);
    };
  }, [editor, paneKey]);

  // Load the document when the pane switches to another one; keep each document's history.
  useEffect(() => {
    const cache = stateCache.get(paneKey) ?? new Map();
    stateCache.set(paneKey, cache);
    const prev = loaded.current;
    if (prev && prev.id !== nodeId) cache.set(prev.id, { state: editor.state, rev: store.rev.get(prev.id)?.n ?? 0 });
    if (prev?.id === nodeId) return;
    const rev = store.rev.get(nodeId)?.n ?? 0;
    const hit = cache.get(nodeId);
    if (hit && hit.rev === rev) editor.view.updateState(hit.state);
    else loadFresh(editor, nodeId);
    loaded.current = { id: nodeId, rev };
  }, [editor, nodeId, paneKey]);

  // Follow edits made to the same document in another pane.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const unsub = store.subscribe(() => {
      const r = store.rev.get(idRef.current);
      const cur = loaded.current;
      if (!r || !cur || cur.id !== idRef.current || r.n === cur.rev || r.by === paneKey) return;
      clearTimeout(t);
      const reload = () => {
        const sel = editor.state.selection;
        loadFresh(editor, idRef.current);
        try {
          const max = editor.state.doc.content.size;
          editor.commands.setTextSelection({ from: Math.min(sel.from, max), to: Math.min(sel.to, max) });
        } catch {
          /* selection out of range */
        }
        loaded.current = { id: idRef.current, rev: store.rev.get(idRef.current)?.n ?? 0 };
      };
      // From another device: at once, so no key can land on the old text. From the other pane:
      // when its typing pauses.
      if (r.by === 'sync' && !editor.view.composing) reload();
      else t = setTimeout(reload, 300);
    });
    return () => {
      clearTimeout(t);
      unsub();
    };
  }, [editor, paneKey]);

  /* ---------- paragraph gutter: drag handle and "fade into writing pane" ---------- */
  function onMove(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest('.gut') || grabbed.current !== null) return;
    const view = editor.view;
    const found = view.posAtCoords({ left: Math.min(e.clientX, view.dom.getBoundingClientRect().right - 4), top: e.clientY });
    if (!found) return setGut(null);
    const idx = blockIndexAt(view.state.doc, found.pos);
    const b = blockAt(view.state.doc, idx);
    if (!b) return setGut(null);
    const dom = view.nodeDOM(b.pos) as HTMLElement | null;
    const page = pageRef.current;
    if (!dom || !page) return;
    setGut({ top: dom.getBoundingClientRect().top - page.getBoundingClientRect().top, index: idx });
  }

  function onHandleDragStart(e: React.DragEvent) {
    const index = grabbed.current ?? gut?.index;
    if (index === undefined) return;
    const view = editor.view;
    const b = blockAt(view.state.doc, index);
    if (!b) return;
    const sel = NodeSelection.create(view.state.doc, b.pos);
    view.dispatch(view.state.tr.setSelection(sel));
    const slice = sel.content();
    const { dom, text } = view.serializeForClipboard(slice);
    e.dataTransfer.clearData();
    e.dataTransfer.setData('text/html', dom.innerHTML);
    e.dataTransfer.setData('text/plain', text);
    e.dataTransfer.effectAllowed = 'copyMove';
    const ghostEl = view.nodeDOM(b.pos) as HTMLElement | null;
    if (ghostEl) e.dataTransfer.setDragImage(ghostEl, 10, 10);
    (view as { dragging: EditorView['dragging'] }).dragging = { slice, move: true };
    dragState.view = view;
  }

  function onHandleDragEnd() {
    grabbed.current = null;
    setTimeout(() => {
      dragState.view = null;
      (editor.view as { dragging: EditorView['dragging'] }).dragging = null;
    }, 0);
  }

  function sendBlock() {
    if (!gut) return;
    const b = blockAt(editor.state.doc, gut.index);
    if (!b) return;
    const g = fullText(b.node);
    if (g) sendToWriter(paneKey, [{ g, ...shape(b.node) }]);
  }

  return (
    <div className="page" style={{ ['--z' as string]: zoom }} ref={pageRef} onCopy={cleanClipboard} onCut={cleanClipboard} onMouseMove={onMove} onMouseLeave={() => setGut(null)}>
      <EditorContent editor={editor} />
      <Footnotes editor={editor} nodeId={nodeId} />
      {gut && (
        <div className="gut" style={{ top: gut.top }}>
          <button className="hd" draggable onMouseDown={() => (grabbed.current = gut.index)} onMouseUp={() => (grabbed.current = null)} onDragStart={onHandleDragStart} onDragEnd={onHandleDragEnd} title="Drag this paragraph" aria-label="Drag paragraph">
            ⠿
          </button>
          {multi && !isWriter && (
            <button className="fa" onClick={sendBlock} title="Fade this paragraph into the writing pane" aria-label="Fade into writing pane">
              →
            </button>
          )}
        </div>
      )}
      {chip && (
        <button
          className="selchip"
          style={{ left: chip.x, top: chip.y }}
          onMouseDown={e => e.preventDefault()}
          onClick={() => {
            sendToWriter(paneKey, piecesFromSelection(editor));
            setChip(null);
          }}
        >
          Fade into writing pane →
        </button>
      )}
    </div>
  );
}

/**
 * Faded text, paragraph versions and memo cards ride along as hidden attributes when a
 * paragraph is copied. Take them out, so they never reach another app (or another paragraph).
 */
function cleanClipboard(e: React.ClipboardEvent) {
  const html = e.clipboardData.getData('text/html');
  if (!html) return;
  const out = forOthers(html);
  if (out !== html) e.clipboardData.setData('text/html', out);
  const plain = e.clipboardData.getData('text/plain');
  noticeCopied(plain.replaceAll(NOTE_CH, ''));
  if (plain.includes(NOTE_CH)) e.clipboardData.setData('text/plain', plain.replaceAll(NOTE_CH, ''));
}

/** A click on a footnote's number or on a citation opens it. */
function openInline(event: MouseEvent, paneKey: string): boolean {
  const t = event.target as HTMLElement;
  const fn = t.closest?.('[data-fn]');
  if (fn) {
    const id = (JSON.parse(fn.getAttribute('data-fn') || '{}') as { id?: string }).id;
    const box = t.closest('.page')?.querySelector<HTMLTextAreaElement>(`textarea[data-note="${id}"]`);
    box?.focus();
    box?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return !!box;
  }
  const c = t.closest?.('[data-cite]');
  if (!c) return false;
  openDialog({ kind: 'cite', paneKey, citeId: (JSON.parse(c.getAttribute('data-cite') || '{}') as { id?: string }).id });
  return true;
}

function loadFresh(editor: Editor, id: string) {
  const doc = editor.schema.nodeFromJSON(parasToDoc(store.node(id)?.paras ?? []));
  editor.view.updateState(EditorState.create({ doc, plugins: editor.state.plugins }));
}

function dropTarget(view: EditorView, event: DragEvent): { index: number; where: 'before' | 'after' } | undefined {
  const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!found) return undefined;
  const index = blockIndexAt(view.state.doc, found.pos);
  const b = blockAt(view.state.doc, index);
  if (!b) return undefined;
  const dom = view.nodeDOM(b.pos) as HTMLElement | null;
  const r = dom?.getBoundingClientRect();
  return { index, where: r && event.clientY < r.top + r.height / 2 ? 'before' : 'after' };
}

/** Index of a heading paragraph → document position, for the outline. */
export function scrollToBlock(paneKey: string, index: number) {
  const ed = editors.get(paneKey);
  if (!ed) return;
  const b = blockAt(ed.state.doc, index);
  if (!b) return;
  ed.chain().focus().setTextSelection(b.pos + 1).run();
  (ed.view.nodeDOM(b.pos) as HTMLElement | null)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
