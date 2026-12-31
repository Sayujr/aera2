import { useEffect, useRef, useState } from 'react';
import type { BinderNode, ParaKind } from '../model/types';
import { paraText, walk, wordCount } from '../model/util';
import { ZOOMS, labelColor, store, useStore, type PaneState } from '../store/store';
import { DocEditor, scrollToBlock } from '../editor/DocEditor';
import { PdfView } from '../pdf/PdfView';
import { BINDER_MIME, CARD_MIME, editors } from '../editor/registry';
import { setStyle, srcHue } from '../editor/writeOver';
import { SessionCount } from './Progress';
import { usePinchZoom } from './Phone';
import { openMenu, type MenuItem } from './Menu';
import { useEditingElsewhere } from '../sync/presence';
import { openDialog } from './dialogs';
import { addFootnote } from '../editor/inline';
import { compareDocs, compareTarget } from './compare';

const PAGE_EM = 38.5; // page width in em at 17px

export function Pane({ pane, index }: { pane: PaneState; index: number }) {
  useStore('ui', 'tree');
  const [over, setOver] = useState(false);
  const scRef = useRef<HTMLDivElement>(null);
  const [fitZ, setFitZ] = useState(1);
  const node = store.node(pane.id);
  const ui = store.ui;
  const isWriter = ui.writeKey === pane.key && ui.panes.length > 1;

  useEffect(() => {
    const el = scRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setFitZ(Math.max(0.7, Math.min(2.2, el.clientWidth / (17 * PAGE_EM)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const z = pane.z === 'fit' ? fitZ : pane.z;
  const elsewhere = useEditingElsewhere(pane.id);
  usePinchZoom(scRef, z, nz => store.patchPane(pane.key, { z: nz }));
  if (!node) return <section className="pane" />;

  const opts: { id: string; label: string }[] = [];
  walk(store.project.root, (n, _p, d) => {
    if (n.special === 'trash') return false;
    opts.push({ id: n.id, label: '  '.repeat(d) + n.title });
  });

  const binderDrag = (e: React.DragEvent) => [...e.dataTransfer.types].includes(BINDER_MIME);

  return (
    <section
      className={`pane ${isWriter ? 'wr' : ''} ${ui.focusKey === pane.key ? 'foc' : ''} ${over ? 'dz' : ''}`}
      data-pane={index}
      aria-label={node.title}
      onPointerDown={() => ui.focusKey !== pane.key && store.setUI({ focusKey: pane.key })}
      onDragOverCapture={e => {
        if (binderDrag(e)) {
          e.preventDefault();
          e.stopPropagation();
          setOver(true);
        }
      }}
      onDragLeave={e => {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDropCapture={e => {
        const id = e.dataTransfer.getData(BINDER_MIME);
        setOver(false);
        if (id) {
          e.preventDefault();
          e.stopPropagation();
          store.openIn(pane.key, id);
        }
      }}
    >
      <div className="ph">
        <select aria-label="Document in this pane" title="Choose what this pane shows" value={pane.id} onChange={e => store.openIn(pane.key, e.target.value)}>
          {opts.map(o => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
          {store.inTrash(pane.id) && <option value={pane.id}>{node.title} (in Trash)</option>}
        </select>
        <span className="seg">
          <button className={pane.mode === 'doc' ? 'on' : ''} onClick={() => store.patchPane(pane.key, { mode: 'doc' })} title="Text">
            Text
          </button>
          <button className={pane.mode === 'cork' ? 'on' : ''} onClick={() => store.patchPane(pane.key, { mode: 'cork' })} title="Corkboard of the items inside">
            Cards
          </button>
        </span>
        {pane.mode === 'doc' && !node.file && (
          <>
            <button className={`ib ${pane.ol ? 'on' : ''}`} onClick={() => store.patchPane(pane.key, { ol: !pane.ol })} title="Headings outline">
              Outline
            </button>
            <select
              aria-label="Paragraph style"
              title="Paragraph style (⌘⌥0 body, 1–3 headings, 4 quotation, 5 bullets, 6 numbers)"
              value=""
              onChange={e => {
                const ed = editors.get(pane.key);
                if (ed) {
                  const v = e.target.value;
                  setStyle(ed, /^\d$/.test(v) ? Number(v) : (v as ParaKind));
                  ed.commands.focus();
                }
              }}
            >
              <option value="" disabled>
                Style
              </option>
              <option value="0">Body</option>
              <option value="1">Heading 1</option>
              <option value="2">Heading 2</option>
              <option value="3">Heading 3</option>
              <option value="quote">Block quotation</option>
              <option value="bullet">Bulleted list</option>
              <option value="number">Numbered list</option>
            </select>
          </>
        )}
        {pane.mode === 'doc' && !node.file && (
          <button
            className="ib"
            title="Put in a citation or a footnote"
            onMouseDown={e => e.preventDefault()}
            onClick={e => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              openMenu(r.left, r.bottom + 4, [
                { label: 'Citation… (⌘⌥C)', run: () => openDialog({ kind: 'cite', paneKey: pane.key }) },
                { label: 'Footnote (⌘⌥F)', run: () => void (editors.get(pane.key) && addFootnote(editors.get(pane.key)!)) },
                '-',
                { label: 'Interview excerpt → claim…', run: () => openDialog({ kind: 'excerpt', paneKey: pane.key }) },
              ]);
            }}
          >
            Insert ▾
          </button>
        )}
        {pane.mode === 'doc' && !node.file && compareTarget(node) && (
          <button
            className="ib"
            title="Compare this document with its other version, side by side, with the differences marked"
            onClick={() => {
              const o = compareTarget(node);
              if (o) compareDocs(o.id, node.id);
            }}
          >
            Compare
          </button>
        )}
        <span className="grow" />
        {elsewhere && (
          <span className="badge live" title="Changes from both are combined. If you both change the same paragraph, the other version appears in a card under it.">
            Being edited on {elsewhere}
          </span>
        )}
        {ui.panes.length > 1 &&
          (isWriter ? (
            <span className="badge" title="Faded text you send or drop arrives here">
              Fades land here
            </span>
          ) : (
            <button className="ib" onClick={() => store.setUI({ writeKey: pane.key })} title="Make this the pane that receives faded text">
              Send fades here
            </button>
          ))}
      </div>
      <div className={`pbody ${pane.ol && pane.mode === 'doc' ? 'withol' : ''}`}>
        {pane.mode === 'doc' && pane.ol && <Outline paneKey={pane.key} node={node} />}
        <div className={`sc ${store.ui.tint ? 'tint' : ''}`} ref={scRef}>
          {pane.mode === 'doc' && node.file ? (
            <PdfView paneKey={pane.key} node={node} zoom={z} />
          ) : pane.mode === 'doc' ? (
            <DocEditor paneKey={pane.key} nodeId={pane.id} zoom={z} />
          ) : (
            <Corkboard paneKey={pane.key} node={node} zoom={z} />
          )}
        </div>
      </div>
      <div className="pf">
        <button className="ib" aria-label="Zoom out" onClick={() => store.patchPane(pane.key, { z: step(pane.z, -1) })}>
          −
        </button>
        <select aria-label="Zoom" value={String(pane.z)} onChange={e => store.patchPane(pane.key, { z: e.target.value === 'fit' ? 'fit' : Number(e.target.value) })}>
          <option value="fit">Fit</option>
          {ZOOMS.map(v => (
            <option key={v} value={String(v)}>
              {Math.round(v * 100)}%
            </option>
          ))}
        </select>
        <button className="ib" aria-label="Zoom in" onClick={() => store.patchPane(pane.key, { z: step(pane.z, 1) })}>
          +
        </button>
        <span className="grow" />
        {pane.mode === 'doc' && !node.file && <Meter node={node} />}
        {!node.file && <SessionCount nodeId={node.id} />}
        {!node.file && <WordCount node={node} />}
      </div>
      <div className="over">Open here</div>
    </section>
  );
}

function step(z: PaneState['z'], d: number): number {
  const cur = z === 'fit' ? 1 : z;
  let k = ZOOMS.indexOf(cur);
  if (k < 0) k = 1;
  return ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, k + d))];
}

const visible = (s: string) => s.replace(/\s/g, '').length;

/** What I kept: characters kept from each source, new writing, and what is still faded. */
export function keptCounts(node: BinderNode): { by: Map<string, number>; kept: number; fresh: number; spoken: number; faded: number } {
  const by = new Map<string, number>();
  let fresh = 0;
  let spoken = 0;
  let faded = 0;
  for (const p of node.paras) {
    faded += visible(p.ghost);
    if (p.kind === 'quote') continue; // quoted words are nobody's draft
    for (const r of p.runs) {
      if (r.cite || r.fn) continue;
      const n = visible(r.text);
      if (r.k) by.set(r.k, (by.get(r.k) ?? 0) + n);
      else fresh += n;
      if (!r.k && r.v) spoken += n;
    }
  }
  let kept = 0;
  for (const v of by.values()) kept += v;
  return { by, kept, fresh, spoken, faded };
}

const srcName = (src: string) =>
  src === 'claude' ? 'Claude' : src === 'talk' ? 'your talk' : src === 'start' ? 'your own start' : src === 'faded' ? 'faded text' : (store.node(src)?.title ?? 'another draft');

/** Say whose words a document is, so what you take from it is counted rightly. */
export function originItems(n: BinderNode): MenuItem[] {
  const set = (origin: BinderNode['origin']) => () => {
    store.update(n.id, { origin });
    store.emit('text');
  };
  const t = (o: BinderNode['origin']) => (n.origin === o ? '✓ ' : '');
  return [
    { label: t('mine') + 'My own words', run: set('mine') },
    { label: t('ai') + 'An AI’s words', run: set('ai') },
    { label: t('other') + 'Someone else’s words', run: set('other') },
    ...(n.origin ? [{ label: 'Not said', run: set(undefined) }] : []),
  ];
}

function Meter({ node }: { node: BinderNode }) {
  useStore('text', 'ui');
  const c = keptCounts(node);
  if (!c.kept && !c.faded) return null;
  const tot = c.kept + c.fresh + c.faded || 1;
  const writ = c.kept + c.fresh || 1;
  const lines = [...c.by].map(([s, n]) => `kept from ${srcName(s)}: ${n}`);
  lines.push(`new writing: ${c.fresh}${c.spoken ? ` (spoken: ${c.spoken}, typed: ${c.fresh - c.spoken})` : ''}`, `still faded: ${c.faded}`, '(letters, not counting spaces; your talk and your own start count as yours; block quotations and citations are left out)');
  let mine = c.fresh;
  let fromClaude = 0;
  const unsaid: { n: BinderNode; k: number }[] = [];
  for (const [src, k] of c.by) {
    const from = store.node(src);
    if (src === 'talk' || src === 'start' || from?.origin === 'mine') mine += k;
    else if (src === 'claude' || from?.origin === 'ai') fromClaude += k;
    else if (from && !from.origin && !from.file) unsaid.push({ n: from, k });
  }
  unsaid.sort((a, b) => b.k - a.k);
  return (
    <span className="meter" title={'What I kept\n' + lines.join('\n')}>
      <span className="mbar" aria-hidden>
        {[...c.by].map(([s, n]) => (
          <i key={s} style={{ width: `${(n / tot) * 100}%`, background: `hsl(${srcHue(s)} 55% 55%)` }} />
        ))}
        <i style={{ width: `${((c.fresh - c.spoken) / tot) * 100}%`, background: 'var(--acc)' }} />
        <i style={{ width: `${(c.spoken / tot) * 100}%`, background: 'color-mix(in srgb, var(--acc) 55%, var(--paper))' }} />
      </span>
      <span>
        <b>{Math.round((mine / writ) * 100)}%</b> yours{fromClaude ? (
          <>
            {' · '}
            <b>{Math.round((fromClaude / writ) * 100)}%</b> {c.by.has('claude') && fromClaude === c.by.get('claude') ? 'Claude' : 'AI'}
          </>
        ) : null}
        {c.kept + c.fresh - fromClaude - mine > 0 ? (
          <>
            {' · '}
            <b>{Math.round(((c.kept + c.fresh - fromClaude - mine) / writ) * 100)}%</b> other drafts
          </>
        ) : null}
      </span>
      {unsaid.length > 0 && (
        <button
          className="linkbtn"
          title={`Some of this was taken from “${unsaid[0].n.title}”. Say whose words that document is, and they are counted rightly here and in your day’s words`}
          onClick={e => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            openMenu(r.left, r.top - 130, [{ label: `Whose words is “${unsaid[0].n.title}”?`, run: () => {}, disabled: true }, ...originItems(unsaid[0].n)]);
          }}
        >
          whose?
        </button>
      )}
      <button className={`ib tint ${store.ui.tint ? 'on' : ''}`} onClick={() => store.setUI({ tint: !store.ui.tint })} title="Tint kept words by the draft they came from">
        Tint
      </button>
    </span>
  );
}

function WordCount({ node }: { node: BinderNode }) {
  useStore('text');
  const tw = node.paras.reduce((a, p) => a + wordCount(paraText(p)), 0);
  const gw = node.paras.reduce((a, p) => a + wordCount(p.ghost), 0);
  return (
    <span className="wc">
      <b>{tw}</b> words{gw > 0 && (
        <>
          {' · '}
          <b>{gw}</b> faded
        </>
      )}
    </span>
  );
}

function Outline({ paneKey, node }: { paneKey: string; node: BinderNode }) {
  useStore('text');
  const heads = node.paras.map((p, i) => ({ p, i })).filter(x => x.p.level > 0);
  return (
    <div className="ol" aria-label="Outline">
      <h4>Outline</h4>
      {heads.length ? (
        heads.map(({ p, i }) => {
          const t = paraText(p);
          return (
            <button key={i} className={`o${p.level} ${t ? '' : 'fd'}`} onClick={() => scrollToBlock(paneKey, i)}>
              {(t || p.ghost).slice(0, 70) || 'Untitled heading'}
            </button>
          );
        })
      ) : (
        <p>Headings appear here. Type # at the start of a line, or use the style menu.</p>
      )}
    </div>
  );
}

function Corkboard({ paneKey, node, zoom }: { paneKey: string; node: BinderNode; zoom: number }) {
  useStore('tree', 'text');
  const [drop, setDrop] = useState<{ id: string; side: 'l' | 'r' } | null>(null);
  const LABELS = [-1, ...store.project.labels.map(l => l.id)];
  return (
    <div
      className="cork"
      style={{ ['--z' as string]: zoom }}
      onDragOver={e => {
        if ([...e.dataTransfer.types].includes(CARD_MIME)) e.preventDefault();
      }}
    >
      {node.children.map(k => {
        const preview = k.paras
          .map(p => paraText(p) || p.ghost)
          .join(' ')
          .split(/\s+/)
          .slice(0, 22)
          .join(' ');
        return (
          <div
            key={k.id}
            className={`card ${drop?.id === k.id ? 'd-' + drop.side : ''}`}
            draggable
            onDragStart={e => {
              e.dataTransfer.setData(CARD_MIME, k.id);
              e.dataTransfer.setData('text/plain', k.title);
            }}
            onDragOver={e => {
              e.preventDefault();
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              setDrop({ id: k.id, side: e.clientX < r.left + r.width / 2 ? 'l' : 'r' });
            }}
            onDragLeave={() => setDrop(null)}
            onDrop={e => {
              const id = e.dataTransfer.getData(CARD_MIME);
              if (!id) return;
              e.preventDefault();
              e.stopPropagation();
              const side = drop?.side ?? 'r';
              setDrop(null);
              if (id !== k.id) store.moveNode(id, k.id, side === 'l' ? 'before' : 'after');
            }}
            onDoubleClick={e => {
              if (!(e.target as HTMLElement).closest('input,textarea,button')) store.openIn(paneKey, k.id);
            }}
          >
            <button
              className="pin"
              title="Change label colour"
              style={{ background: labelColor(k.labelId) || undefined }}
              onClick={() => store.update(k.id, { labelId: LABELS[(LABELS.indexOf(k.labelId) + 1) % LABELS.length] })}
            />
            <input value={k.title} aria-label="Card title" onChange={e => store.update(k.id, { title: e.target.value })} />
            <textarea value={k.synopsis} placeholder={preview} aria-label="Synopsis" onChange={e => store.update(k.id, { synopsis: e.target.value })} />
            <div className="cf">
              <span>{k.children.length ? `${k.children.length} inside · ` : ''}{k.paras.reduce((a, p) => a + wordCount(paraText(p)), 0)} words</span>
              <button onClick={() => store.openIn(paneKey, k.id)}>Open</button>
            </div>
          </div>
        );
      })}
      <button className="card add" onClick={() => store.addNode('doc', node.id, { inside: true })}>
        + New card
      </button>
      {!node.children.length && <p className="empty">Nothing inside “{node.title}” yet. Add a card, or drag binder items here.</p>}
    </div>
  );
}
