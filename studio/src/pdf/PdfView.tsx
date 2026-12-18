import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { BinderNode, Highlight, Para } from '../model/types';
import { plainPara, uuid, walk } from '../model/util';
import { QUOTE_BANK, USEFUL_LANGUAGE } from '../model/kinds';
import { store } from '../store/store';
import { fileBytes } from '../store/blobs';
import { sendToWriter } from '../editor/registry';
import { CLEAN_STEPS, cleanText } from './clean';

let pdfjsP: Promise<typeof import('pdfjs-dist')> | null = null;
export function pdfjs() {
  pdfjsP ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([m, w]) => {
    m.GlobalWorkerOptions.workerSrc = w.default;
    return m;
  });
  return pdfjsP;
}

const cleanOn = new Set(CLEAN_STEPS.map(s => s.id));

interface Chip {
  x: number;
  y: number;
  text: string;
  page: number;
  rects: Highlight['rects'];
}

/**
 * A PDF in a pane: select a passage and fade it into the draft (with the citation and page),
 * put it in the quote bank, or keep its phrasing in Useful language. Highlights stay.
 */
export function PdfView({ paneKey, node, zoom }: { paneKey: string; node: BinderNode; zoom: number }) {
  const f = node.file!;
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [err, setErr] = useState('');
  const [chip, setChip] = useState<Chip | null>(null);
  const [, bump] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const scale = 1.25 * zoom;

  useEffect(() => {
    let dead = false;
    setDoc(null);
    setErr('');
    void (async () => {
      try {
        const [m, bytes] = await Promise.all([pdfjs(), fileBytes(f.key)]);
        if (!bytes) throw new Error('The PDF’s file is not on this device.');
        const d = await m.getDocument({ data: new Uint8Array(bytes) }).promise;
        if (!dead) setDoc(d);
      } catch (e) {
        if (!dead) setErr((e as Error).message || String(e));
      }
    })();
    return () => {
      dead = true;
    };
  }, [f.key]);

  useEffect(() => {
    const onUp = () =>
      setTimeout(() => {
        const sel = getSelection();
        if (!sel || sel.isCollapsed || !box.current?.contains(sel.anchorNode)) return setChip(null);
        const range = sel.getRangeAt(0);
        const pageEl = (range.startContainer.parentElement ?? null)?.closest('.pdfpage') as HTMLElement | null;
        if (!pageEl) return setChip(null);
        const pr = pageEl.getBoundingClientRect();
        const rects = [...range.getClientRects()]
          .filter(r => r.width > 1 && r.top >= pr.top - 2 && r.bottom <= pr.bottom + 2)
          .map(r => ({ x: (r.left - pr.left) / pr.width, y: (r.top - pr.top) / pr.height, w: r.width / pr.width, h: r.height / pr.height }));
        const last = range.getBoundingClientRect();
        setChip({ x: Math.min(last.left, innerWidth - 330), y: Math.max(8, last.top - 44), text: sel.toString(), page: Number(pageEl.dataset.page), rects });
      }, 0);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('touchend', onUp);
    return () => {
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('touchend', onUp);
    };
  }, []);

  const printed = (page: number) => page - 1 + (f.firstPage ?? 1);
  const cite = (page: number) => `${f.cite || node.title}, p. ${printed(page)}`;

  function highlight(c: Chip, color = 'var(--hl)') {
    const h: Highlight = { id: uuid(), page: c.page, rects: c.rects, text: c.text, color };
    store.update(node.id, { file: { ...f, highlights: [...f.highlights, h] } });
  }

  function act(kind: 'fade' | 'quote' | 'lang' | 'hl') {
    if (!chip) return;
    const text = cleanText(chip.text, cleanOn);
    if (kind !== 'lang') highlight(chip);
    if (kind === 'fade') {
      sendToWriter(
        paneKey,
        text.split(/\n\s*\n/).map((t, i, a) => ({ g: t.replace(/\s+/g, ' ') + (i === a.length - 1 ? ` (${cite(chip.page)})` : ''), l: 0 })),
      );
    } else if (kind === 'quote') {
      appendTo(QUOTE_BANK, `“${text.replace(/\s+/g, ' ')}” (${cite(chip.page)})`);
      store.say('Added to the quote bank');
    } else if (kind === 'lang') {
      appendTo(USEFUL_LANGUAGE, `${text.replace(/\s+/g, ' ')} (${cite(chip.page)})`);
      store.say('Kept in Useful language: phrasing to reuse, not to quote');
    }
    getSelection()?.removeAllRanges();
    setChip(null);
  }

  return (
    <div className="pdfv" ref={box}>
      <div className="pdfbar">
        <label>
          Cite as <input value={f.cite} onChange={e => store.update(node.id, { file: { ...f, cite: e.target.value } })} placeholder="Author year" />
        </label>
        <label>
          first page is p. <input type="number" value={f.firstPage ?? 1} style={{ width: '4.5em' }} onChange={e => store.update(node.id, { file: { ...f, firstPage: Number(e.target.value) || 1 } })} />
        </label>
        <details className="cleanopts">
          <summary>Clean text</summary>
          {CLEAN_STEPS.map(s => (
            <label key={s.id}>
              <input
                type="checkbox"
                checked={cleanOn.has(s.id)}
                onChange={e => {
                  if (e.target.checked) cleanOn.add(s.id);
                  else cleanOn.delete(s.id);
                  bump(x => x + 1);
                }}
              />{' '}
              {s.label}
            </label>
          ))}
        </details>
        <span className="grow" />
        <span>{f.highlights.length} highlights</span>
      </div>
      {err && <p className="note">This PDF could not be opened: {err}</p>}
      {!doc && !err && <p className="note">Opening the PDF…</p>}
      {doc && (
        <div className="pdfpages">
          {Array.from({ length: doc.numPages }, (_, i) => (
            <PdfPage key={i} doc={doc} n={i + 1} scale={scale} highlights={f.highlights.filter(h => h.page === i + 1)} onRemove={id => store.update(node.id, { file: { ...f, highlights: f.highlights.filter(h => h.id !== id) } })} />
          ))}
        </div>
      )}
      {chip && (
        <div className="pdfchip" style={{ left: chip.x, top: chip.y }} onMouseDown={e => e.preventDefault()}>
          <button onClick={() => act('fade')} title="Fade into the writing pane, with the citation and page">
            Fade into draft →
          </button>
          <button onClick={() => act('quote')}>Quote bank</button>
          <button onClick={() => act('lang')} title="Phrasing to reuse in your own words, not to quote">
            Useful language
          </button>
          <button onClick={() => act('hl')}>Highlight</button>
        </div>
      )}
    </div>
  );
}

function PdfPage({ doc, n, scale, highlights, onRemove }: { doc: PDFDocumentProxy; n: number; scale: number; highlights: Highlight[]; onRemove: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [seen, setSeen] = useState(n <= 2);
  const page = useRef<PDFPageProxy | null>(null);

  useEffect(() => {
    void doc.getPage(n).then(p => {
      page.current = p;
      const v = p.getViewport({ scale });
      setSize({ w: v.width, h: v.height });
    });
  }, [doc, n, scale]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(es => es.some(e => e.isIntersecting) && setSeen(true), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const p = page.current;
    if (!seen || !p || !size || !canvas.current || !text.current) return;
    let cancelled = false;
    const v = p.getViewport({ scale });
    const dpr = Math.min(2, devicePixelRatio || 1);
    const c = canvas.current;
    c.width = Math.floor(v.width * dpr);
    c.height = Math.floor(v.height * dpr);
    const task = p.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: v, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
    task.promise.catch(() => {});
    void pdfjs().then(m => {
      if (cancelled || !text.current) return;
      text.current.replaceChildren();
      const tl = new m.TextLayer({ textContentSource: p.streamTextContent(), container: text.current, viewport: v });
      void tl.render().catch(() => {});
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [seen, size, scale]);

  return (
    <div className="pdfpage" data-page={n} ref={ref} style={{ width: size?.w ?? 600 * scale, height: size?.h ?? 780 * scale, ['--total-scale-factor' as string]: scale, ['--scale-factor' as string]: scale }}>
      <canvas ref={canvas} style={{ width: '100%', height: '100%' }} />
      {highlights.map(h =>
        h.rects.map((r, k) => (
          <i
            key={h.id + k}
            className="pdfhl"
            title={`${h.text.slice(0, 80)}… (double-click to remove)`}
            style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%`, background: h.color }}
            onDoubleClick={() => onRemove(h.id)}
          />
        )),
      )}
      <div className="textLayer" ref={text} />
      <span className="pgno">{n}</span>
    </div>
  );
}

/** Add a paragraph to the project's quote bank or useful-language document, making it if needed. */
function appendTo(title: string, line: string) {
  let target: BinderNode | null = null;
  walk(store.project.root, n => {
    if (n.special === 'trash') return false;
    if (!target && n.kind === 'doc' && n.title === title) target = n;
  });
  if (!target) {
    const research = store.project.root.find(n => n.special === 'research') ?? store.project.root[0];
    target = store.addNode('doc', research.id, { title, inside: true, paras: [] });
  }
  const t = target as BinderNode;
  const paras: Para[] = t.paras.filter(p => p.runs.some(r => r.text.trim()) || p.ghost);
  paras.push(plainPara(line));
  store.setParas(t.id, paras, 'pdf');
}
