import { useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import type { Footnote } from '../model/types';
import { store, useStore } from '../store/store';
import { inlineMarks, removeFootnote, setFootnote } from '../editor/inline';

/** The document's footnotes, under the page, numbered as they stand in the text. */
export function Footnotes({ editor, nodeId }: { editor: Editor; nodeId: string }) {
  useStore('text');
  const node = store.node(nodeId);
  const list = (node?.paras ?? []).flatMap(p => p.runs.flatMap(r => (r.fn ? [r.fn] : [])));
  if (!list.length) return null;
  return (
    <div className="fnotes" aria-label="Footnotes">
      {list.map((fn, i) => (
        <Note key={fn.id} n={i + 1} fn={fn} editor={editor} />
      ))}
    </div>
  );
}

function Note({ n, fn, editor }: { n: number; fn: Footnote; editor: Editor }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }, [fn.t]);
  const back = () => {
    const hit = inlineMarks(editor, 'fnote').find(x => (x.mark.attrs.fn as Footnote).id === fn.id);
    if (!hit) return;
    // Straight away, so that the next letter typed is already in the text.
    editor.view.focus();
    editor.chain().setTextSelection(hit.to).scrollIntoView().run();
  };
  return (
    <div className="fnote1">
      <button className="fnn" title="Back to its place in the text" onClick={back}>
        {n}
      </button>
      <textarea
        ref={ref}
        rows={1}
        data-note={fn.id}
        value={fn.t}
        placeholder="Footnote text (*stars* for italics)"
        aria-label={`Footnote ${n}`}
        onChange={e => setFootnote(editor, fn.id, e.target.value.replace(/\n+/g, ' '))}
        onKeyDown={e => {
          if (e.key === 'Escape' || e.key === 'Enter') {
            e.preventDefault();
            back();
          }
        }}
      />
      <button className="ib" aria-label={`Remove footnote ${n}`} title="Remove this footnote" onClick={() => removeFootnote(editor, fn.id)}>
        ✕
      </button>
    </div>
  );
}
