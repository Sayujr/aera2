import { ask } from './ask';
import { useEffect, useRef, useState } from 'react';
import type { BinderNode } from '../model/types';
import { paraText, walk, wordCount } from '../model/util';
import { labelColor, store, useStore } from '../store/store';
import { BINDER_MIME, CARD_MIME, editors } from '../editor/registry';
import { markdownToParas } from '../export/markdown';
import { openMenu, type MenuItem } from './Menu';
import { openDialog } from './dialogs';
import { setPreferred } from '../assist/items';
import { originItems } from './Pane';
import { compareDocs, compareTarget } from './compare';
import { editingElsewhere, usePresenceTick } from '../sync/presence';
import { addPdf } from '../pdf/add';

type DropWhere = 'before' | 'after' | 'in';

export function Binder() {
  useStore('tree', 'ui');
  usePresenceTick();
  const [drop, setDrop] = useState<{ id: string; where: DropWhere } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const p = store.project;
  const pins: BinderNode[] = [];
  walk(p.root, n => {
    if (n.pinned) pins.push(n);
  });

  function focusRow(id: string) {
    requestAnimationFrame(() => treeRef.current?.querySelector<HTMLElement>(`.row[data-id="${id}"]`)?.focus());
  }

  function visibleIds(): string[] {
    const out: string[] = [];
    const w = (arr: BinderNode[]) =>
      arr.forEach(n => {
        out.push(n.id);
        if (n.open && n.children.length) w(n.children);
      });
    w(p.root);
    return out;
  }

  function onKey(e: React.KeyboardEvent, n: BinderNode) {
    if (renaming) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) store.redoTree();
      else store.undoTree();
      return;
    }
    const ids = visibleIds();
    const i = ids.indexOf(n.id);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const nx = ids[Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      store.setUI({ selId: nx });
      focusRow(nx);
    } else if (e.key === 'Enter') {
      store.openIn(store.ui.focusKey, n.id);
    } else if (e.key === 'F2') {
      setRenaming(n.id);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !n.special && !store.inTrash(n.id)) {
      store.toTrash(n.id);
    } else if (e.key === 'ArrowRight' && n.children.length) {
      store.update(n.id, { open: true });
      focusRow(n.id);
    } else if (e.key === 'ArrowLeft' && n.children.length) {
      store.update(n.id, { open: false });
      focusRow(n.id);
    }
  }

  function whereFor(e: React.DragEvent, n: BinderNode): DropWhere {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    if (n.special) return 'in';
    return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'in';
  }

  function onDrop(e: React.DragEvent, n: BinderNode) {
    e.preventDefault();
    e.stopPropagation();
    const where = whereFor(e, n);
    setDrop(null);
    const pdfs = [...e.dataTransfer.files].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
    if (pdfs.length) {
      for (const f of pdfs) void addPdf(f, n.kind === 'folder' ? n.id : undefined);
      return;
    }
    const id = e.dataTransfer.getData(BINDER_MIME) || e.dataTransfer.getData(CARD_MIME);
    if (id) {
      store.moveNode(id, n.id, where);
      return;
    }
    const text = e.dataTransfer.getData('text/plain');
    if (text.trim()) {
      // Text dropped from a pane (or another app) becomes a new document.
      const title = text.trim().split(/\s+/).slice(0, 6).join(' ').slice(0, 60);
      const made = store.addNode('doc', n.id, { title, paras: markdownToParas(text), inside: where === 'in' });
      store.say(`New document “${made.title}”`);
    }
  }

  function menuFor(n: BinderNode): MenuItem[] {
    const panes = store.ui.panes;
    const names = panes.length === 1 ? ['the pane'] : panes.length === 2 ? ['left pane', 'right pane'] : ['left pane', 'middle pane', 'right pane'];
    const items: MenuItem[] = panes.map((pn, i) => ({ label: `Open in ${names[i]}`, run: () => store.openIn(pn.key, n.id) }));
    items.push('-');
    items.push({ label: 'New document here', run: () => newDoc(n.id) });
    items.push({ label: 'New folder here', run: () => store.addNode('folder', n.id) });
    if (!n.special) {
      items.push({ label: 'Rename', run: () => setRenaming(n.id) });
      items.push({ label: 'Duplicate', run: () => store.duplicate(n.id) });
    }
    items.push({ label: n.pinned ? 'Unpin' : 'Pin to top', run: () => store.update(n.id, { pinned: !n.pinned }) });
    if (n.kind === 'doc' && !n.file && !store.inTrash(n.id)) {
      let versions = !!n.versionOf;
      if (!versions) walk(p.root, x => void (x.versionOf === n.id && (versions = true)));
      if (versions) {
        items.push({
          label: n.preferred ? 'No longer the preferred version' : 'Prefer this version',
          run: () => {
            store.snap(`preferred version “${n.title}”`);
            setPreferred(store.project, n.id, !n.preferred);
            store.emit('tree', 'text');
          },
        });
        const other = compareTarget(n);
        if (other) items.push({ label: `Compare with “${other.title}”…`, run: () => compareDocs(other.id, n.id) });
      }
    }
    if (n.kind === 'doc' && !n.file && !n.special) {
      items.push({
        label: `Whose words are these? ${n.origin === 'mine' ? '(mine)' : n.origin === 'ai' ? '(an AI’s)' : n.origin === 'other' ? '(someone else’s)' : ''}…`,
        run: () => {
          const r = document.querySelector(`.row[data-id="${n.id}"]`)?.getBoundingClientRect();
          setTimeout(() => openMenu(r?.left ?? 40, r?.bottom ?? 80, originItems(n)), 0);
        },
      });
    }
    if (n.kind === 'doc' && !n.file) items.push({ label: n.target ? `Target length (${n.target.toLocaleString()} words)…` : 'Target length…', run: () => openDialog({ kind: 'doctarget', nodeId: n.id }) });
    items.push('-');
    items.push({ label: 'Label: none', run: () => store.update(n.id, { labelId: -1 }) });
    for (const l of p.labels) items.push({ label: `Label: ${l.name}`, swatch: l.color, run: () => store.update(n.id, { labelId: l.id }) });
    items.push('-');
    items.push({ label: 'Export to Scrivener or files…', run: () => openDialog({ kind: 'export', nodeId: n.id }) });
    items.push({ label: 'Send to Google Drive…', run: () => openDialog({ kind: 'drive', nodeId: n.id }) });
    items.push('-');
    if (n.special === 'trash') items.push({ label: 'Empty Trash', run: () => void ask('Delete everything in the Trash for good?', 'Empty Trash', true).then(y => y && store.emptyTrash()) });
    else if (!n.special && !store.inTrash(n.id)) items.push({ label: 'Move to Trash', run: () => store.toTrash(n.id) });
    return items;
  }

  function row(n: BinderNode, depth: number, pinnedRow = false) {
    const kids = n.children.length;
    const ic = n.kind === 'folder' || n.special ? 'f' : n.file ? 'pdf' : kids ? 'st' : '';
    const here = editingElsewhere(n.id);
    const sel = n.id === store.ui.selId;
    const dz = drop && drop.id === n.id && !pinnedRow ? 'd-' + drop.where : '';
    return (
      <li key={(pinnedRow ? 'pin-' : '') + n.id}>
        <div
          className={`row ${sel ? 'on' : ''} ${dz}`}
          style={{ ['--d' as string]: depth }}
          draggable={!n.special && renaming !== n.id}
          data-id={n.id}
          tabIndex={0}
          role="treeitem"
          aria-selected={sel}
          aria-expanded={kids ? n.open : undefined}
          onClick={() => {
            store.openIn(store.ui.focusKey, n.id);
          }}
          onDoubleClick={() => !n.special && setRenaming(n.id)}
          onKeyDown={e => onKey(e, n)}
          onContextMenu={e => {
            e.preventDefault();
            openMenu(e.clientX, e.clientY, menuFor(n));
          }}
          onDragStart={e => {
            e.dataTransfer.setData(BINDER_MIME, n.id);
            e.dataTransfer.setData('text/plain', n.title);
            e.dataTransfer.effectAllowed = 'copyMove';
          }}
          onDragOver={e => {
            e.preventDefault();
            const where = whereFor(e, n);
            if (!drop || drop.id !== n.id || drop.where !== where) setDrop({ id: n.id, where });
          }}
          onDragLeave={() => setDrop(d => (d?.id === n.id ? null : d))}
          onDrop={e => onDrop(e, n)}
        >
          {kids && !pinnedRow ? (
            <button
              className={`tw ${n.open ? '' : 'shut'}`}
              aria-label={n.open ? 'Collapse' : 'Expand'}
              onClick={e => {
                e.stopPropagation();
                store.update(n.id, { open: !n.open });
              }}
            >
              <svg width="9" height="9" viewBox="0 0 9 9">
                <path d="M1 2.5 4.5 6 8 2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </button>
          ) : (
            <span />
          )}
          <span className={`ic ${ic}`} />
          {renaming === n.id ? (
            <RenameBox
              value={n.title}
              done={v => {
                setRenaming(null);
                if (v !== null && v.trim()) store.update(n.id, { title: v.trim() });
                focusRow(n.id);
              }}
            />
          ) : (
            <span className="nm">
              {n.title}
              {n.labelId >= 0 && labelColor(n.labelId) && <i className="lb" style={{ background: labelColor(n.labelId) }} />}
              {n.preferred ? (
                <i className="vtag pref" title="The version you prefer">
                  ✓ preferred
                </i>
              ) : n.versionOf ? (
                <button
                  className="vtag"
                  title="Another version of a document; both are kept. Click to compare them, with the differences marked"
                  onClick={e => {
                    e.stopPropagation();
                    const o = compareTarget(n);
                    if (o) compareDocs(o.id, n.id);
                  }}
                >
                  version · compare
                </button>
              ) : null}
              {here && (
                <i className="live" title={`Being edited on ${here}`}>
                  ●
                </i>
              )}
              {n.target ? <TargetBar node={n} /> : null}
            </span>
          )}
          <span className="tools">
            <button
              className={n.pinned ? 'pinned' : ''}
              title={n.pinned ? 'Unpin' : 'Pin to top'}
              aria-label="Pin"
              onClick={e => {
                e.stopPropagation();
                store.update(n.id, { pinned: !n.pinned });
              }}
            >
              {n.pinned ? '★' : '☆'}
            </button>
            <button
              title="More"
              aria-label="More actions"
              onClick={e => {
                e.stopPropagation();
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                openMenu(r.left, r.bottom + 2, menuFor(n));
              }}
            >
              ⋯
            </button>
          </span>
        </div>
        {kids > 0 && n.open && !pinnedRow && <ul role="group">{n.children.map(k => row(k, depth + 1))}</ul>}
      </li>
    );
  }

  return (
    <nav className="binder" aria-label="Binder">
      <div className="tree" ref={treeRef}>
        {pins.length > 0 && (
          <>
            <div className="sect">Pinned</div>
            <ul>{pins.map(n => row(n, 0, true))}</ul>
            <div className="sect">Project</div>
          </>
        )}
        <ul role="tree">{p.root.map(n => row(n, 0))}</ul>
      </div>
      <div className="bfoot">
        <button className="ib" onClick={() => newDoc(store.ui.selId)} title="New document after the selected item, or inside a selected folder">
          + Document
        </button>
        <button className="ib" onClick={() => store.addNode('folder', store.ui.selId)} title="New folder">
          + Folder
        </button>
        <label className="ib" title="Add a PDF to read, quote and fade from">
          + PDF
          <input type="file" accept="application/pdf,.pdf" hidden multiple onChange={e => [...(e.target.files ?? [])].forEach(f => void addPdf(f))} />
        </label>
        <span className="grow" />
        <button className="ib" onClick={() => store.undoTree()} disabled={!store.canUndoTree()} title={store.canUndoTree() ? `Undo ${store.canUndoTree()} (⌘Z in the binder)` : 'Nothing to undo in the binder'} aria-label="Undo binder change">
          ↶
        </button>
        <div className="hint">Click opens in the focused pane. Drag an item onto any pane to open it there.</div>
      </div>
    </nav>
  );
}

function RenameBox({ value, done }: { value: string; done: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (v: string | null) => {
    if (finished.current) return;
    finished.current = true;
    done(v);
  };
  return (
    <input
      ref={ref}
      className="rn"
      defaultValue={value}
      aria-label="Rename"
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(e.currentTarget.value);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={e => finish(e.currentTarget.value)}
    />
  );
}

/** A new document opens at once, with the cursor in it. */
function newDoc(ref: string) {
  const n = store.addNode('doc', ref);
  store.openIn(store.ui.focusKey, n.id);
  setTimeout(() => editors.get(store.ui.focusKey)?.commands.focus('end'), 60);
}

/** A thin bar under a document with a target length. */
function TargetBar({ node }: { node: BinderNode }) {
  useStore('text');
  const w = node.paras.reduce((a, p) => a + wordCount(paraText(p)), 0);
  const f = Math.min(1, w / (node.target || 1));
  return (
    <span className={`tbar ${f >= 1 ? 'done' : ''}`} title={`${w.toLocaleString()} of ${node.target!.toLocaleString()} words`} aria-hidden>
      <i style={{ width: `${f * 100}%` }} />
    </span>
  );
}
