import { Fragment, useEffect, useMemo, useState } from 'react';
import type { Alt, Para } from '../model/types';
import { paraText, plainPara, walk } from '../model/util';
import { alignParas, diffWords, wordSwaps } from '../editor/diff';
import { cleanGhost } from '../editor/ghost';
import { store } from '../store/store';
import { learnSwaps } from '../editor/typos';
import { closeDialog } from './dialogs';

export interface MergeSide {
  label: string;
  /** Binder id, or "claude" for Claude's version. */
  src: string;
  paras: Para[];
}

type Pick = 'L' | 'R' | 'B' | 'X' | 'S';

const text = (p: Para | undefined) => (p ? cleanGhost(paraText(p) + ' ' + p.ghost) : '');

/**
 * Two versions side by side, paragraph by paragraph. For each paragraph that differs choose
 * left, right, both, or (when only one side has it) keep or leave out. The result can be
 * written over (it arrives faded, with the other side under ⇧Tab) or, when both sides are
 * your own words, saved as a new document.
 */
export function MergeView({ left: left0, right: right0, intoId }: { left?: MergeSide; right?: MergeSide; intoId?: string }) {
  const [left, setLeft] = useState<MergeSide | undefined>(left0 ?? sideOf(store.ui.panes[0]?.id));
  const [right, setRight] = useState<MergeSide | undefined>(right0 ?? sideOf(store.ui.panes[store.ui.panes.length - 1]?.id));
  const fromClaude = left?.src === 'claude' || right?.src === 'claude';
  const L = left?.paras.filter(p => text(p)) ?? [];
  const R = right?.paras.filter(p => text(p)) ?? [];
  const rows = useMemo(
    () =>
      alignParas(
        L.map(p => text(p)),
        R.map(p => text(p)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [left, right],
  );
  const [picks, setPicks] = useState<Pick[]>([]);
  useEffect(() => setPicks(rows.map(r => (r.l !== null && r.r !== null && text(L[r.l]) === text(R[r.r]) ? 'S' : r.l !== null && r.r !== null ? ('' as Pick) : ('' as Pick)))), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = rows.map((_, i) => i).filter(i => picks[i] !== 'S');
  const [cur, setCur] = useState(0);
  const decided = open.filter(i => picks[i]).length;

  const pick = (i: number, p: Pick) => setPicks(ps => ps.map((x, k) => (k === i ? (x === p ? ('' as Pick) : p) : x)));
  const next = () => setCur(c => open[Math.min(open.length - 1, open.indexOf(c) + 1)] ?? c);
  const prev = () => setCur(c => open[Math.max(0, open.indexOf(c) - 1)] ?? c);
  useEffect(() => {
    if (open.length && !open.includes(cur)) setCur(open[0]);
  }, [open.join(), cur]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('select,input,textarea')) return;
      const r = rows[cur];
      if (!r) return;
      const one = r.l === null || r.r === null;
      const map: Record<string, Pick | undefined> = {
        ArrowLeft: one ? (r.l !== null ? 'L' : 'X') : 'L',
        ArrowRight: one ? (r.r !== null ? 'R' : 'X') : 'R',
        b: one ? undefined : 'B',
        x: 'X',
        Delete: 'X',
      };
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        prev();
      } else if (map[e.key]) {
        e.preventDefault();
        pick(cur, map[e.key]!);
        next();
      }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  });
  useEffect(() => {
    document.querySelector('.mrow.cur')?.scrollIntoView({ block: 'nearest' });
  }, [cur]);

  /** The merged paragraphs, each with the versions it could have been. */
  function result(): { para: Para; alts: Alt[] }[] {
    const out: { para: Para; alts: Alt[] }[] = [];
    rows.forEach((r, i) => {
      const p = picks[i];
      const lp = r.l !== null ? L[r.l] : undefined;
      const rp = r.r !== null ? R[r.r] : undefined;
      const la: Alt | null = lp && left ? { src: left.src, label: left.label, text: text(lp) } : null;
      const ra: Alt | null = rp && right ? { src: right.src, label: right.label, text: text(rp) } : null;
      // The same words on both sides: the copy where more of them is written, not just faded.
      if (p === 'S' && lp) out.push(rp && paraText(rp).length > paraText(lp).length ? { para: rp, alts: [ra!] } : { para: lp, alts: [la!] });
      else if (p === 'L' && lp) out.push({ para: lp, alts: [la!, ...(ra ? [ra] : [])] });
      else if (p === 'R' && rp) out.push({ para: rp, alts: [ra!, ...(la ? [la] : [])] });
      else if (p === 'B') {
        if (lp) out.push({ para: lp, alts: [la!] });
        if (rp) out.push({ para: rp, alts: [ra!] });
      } else if (!p && lp) out.push({ para: lp, alts: [la!, ...(ra ? [ra] : [])] }); // undecided: keep mine for now
    });
    return out;
  }

  function writeOver() {
    const res = result();
    const paras: Para[] = res.map(({ para, alts }) => ({ ...plainPara('', para.level, text(para)), alts, ai: 0 }));
    const title = `Merge: ${left?.label} + ${right?.label}`;
    learnFrom();
    const target = intoId && store.node(intoId);
    let id: string;
    if (target) {
      // Claude's version of a document: write over it in place.
      target.paras = paras;
      store.setParas(target.id, paras, 'merge');
      id = target.id;
    } else id = store.addNode('doc', left && left.src !== 'claude' ? left.src : store.ui.selId, { title, paras }).id;
    const w = store.ui.writeKey;
    store.openIn(w, id);
    store.say('The merge is faded under the page. Tab accepts, ⇧Tab shows the other version');
    closeDialog();
  }

  function saveAsDoc() {
    // Written text as written, faded text still faded, each with its own source.
    const paras = structuredClone(result().map(r => r.para));
    const faded = paras.filter(p => p.ghost).length;
    const n = store.addNode('doc', left?.src, { title: `Merge: ${left?.label} + ${right?.label}`, paras });
    store.openIn(store.ui.focusKey, n.id);
    store.say(`Saved “${n.title}”${faded ? `. ${faded} paragraph${faded === 1 ? ' is' : 's are'} still faded, to write over` : ''}`);
    closeDialog();
  }

  /** Typo pairs Claude fixed (one word for one word) teach the typo fixer. */
  function learnFrom() {
    if (!fromClaude) return;
    const pairs: [string, string][] = [];
    rows.forEach((r, i) => {
      if (r.l === null || r.r === null || picks[i] === 'L') return;
      const mine = left?.src === 'claude' ? text(R[r.r]) : text(L[r.l]);
      const theirs = left?.src === 'claude' ? text(L[r.l]) : text(R[r.r]);
      pairs.push(...wordSwaps(mine, theirs));
    });
    if (pairs.length) learnSwaps(pairs);
  }

  const docs: { id: string; label: string }[] = [];
  walk(store.project.root, (n, _p, d) => {
    if (n.special === 'trash') return false;
    if (n.kind === 'doc' && !n.file) docs.push({ id: n.id, label: '  '.repeat(d) + n.title });
  });
  const chooser = (side: MergeSide | undefined, set: (s: MergeSide | undefined) => void) =>
    side?.src === 'claude' ? (
      <b>{side.label}</b>
    ) : (
      <select value={side?.src ?? ''} onChange={e => set(sideOf(e.target.value))} aria-label="Version">
        {docs.map(o => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    );

  return (
    <div className="merge">
      <div className="mhead">
        <h2>Merge versions</h2>
        {chooser(left, setLeft)}
        <span>with</span>
        {chooser(right, setRight)}
        <span className="grow" />
        <span className="mcount">
          {open.length ? `${decided} of ${open.length} decided` : 'The two versions are the same'}
        </span>
        <button className="btn" onClick={closeDialog}>
          Cancel
        </button>
        {!fromClaude && (
          <button className="btn" onClick={saveAsDoc} title="Save the merged text as a new document. What is still faded stays faded">
            Save as document
          </button>
        )}
        <button className="btn pri" onClick={writeOver} title="Open the merge faded, to write over it">
          Write over the merge
        </button>
      </div>
      <p className="mkeys">
        <kbd>↑</kbd>
        <kbd>↓</kbd> paragraph · <kbd>←</kbd> left · <kbd>→</kbd> right · <kbd>B</kbd> both · <kbd>X</kbd> leave out · undecided paragraphs keep the left
        {fromClaude && ' · Claude’s words only ever arrive faded, for you to write over'}
      </p>
      <div className="mgrid">
        <div className="mrows">
          {rows.map((r, i) => {
            const lt = r.l !== null ? text(L[r.l]) : '';
            const rt = r.r !== null ? text(R[r.r]) : '';
            if (picks[i] === 'S') {
              return (
                <div key={i} className="msame">
                  same in both · {lt.slice(0, 90)}
                  {lt.length > 90 ? '…' : ''}
                </div>
              );
            }
            const d = diffWords(lt, rt);
            const one = !lt || !rt;
            const p = picks[i];
            const side = (t: string, s: 'L' | 'R') => (
              <div className={`mside ${t ? '' : 'empty'} ${p === s || p === 'B' ? 'pick' : ''} ${p && p !== 'B' && p !== s && t ? 'dim' : ''}`} onClick={() => t && pick(i, s)}>
                {t
                  ? d.map(([o, w], k) =>
                      o === '=' ? (
                        <Fragment key={k}>{w}</Fragment>
                      ) : o === '-' && s === 'L' ? (
                        <del key={k}>{w}</del>
                      ) : o === '+' && s === 'R' ? (
                        <ins key={k}>{w}</ins>
                      ) : null,
                    )
                  : `Not in ${s === 'L' ? left?.label : right?.label}`}
              </div>
            );
            const btn = (k: Pick, lab: string) => (
              <button key={k} className={p === k ? 'on' : ''} onClick={() => pick(i, k)}>
                {lab}
              </button>
            );
            return (
              <div key={i} className={`mrow ${i === cur ? 'cur' : ''}`} onMouseDown={() => setCur(i)}>
                {side(lt, 'L')}
                <div className="mmid">{one ? [btn(lt ? 'L' : 'R', 'Keep'), btn('X', 'Leave out')] : [btn('L', '← Left'), btn('R', 'Right →'), btn('B', 'Both')]}</div>
                {side(rt, 'R')}
              </div>
            );
          })}
        </div>
        <div className="mres" aria-label="Merged result">
          <h4>Result</h4>
          {result().map((r, i) => (
            <p key={i} className={r.para.level ? 'h' : ''}>
              {paraText(r.para)}
              {r.para.ghost && <span className="gtext">{(paraText(r.para) && !/\s$/.test(paraText(r.para)) ? ' ' : '') + r.para.ghost}</span>}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}

function sideOf(id: string | undefined): MergeSide | undefined {
  const n = id ? store.node(id) : null;
  return n ? { label: n.title, src: n.id, paras: n.paras } : undefined;
}
