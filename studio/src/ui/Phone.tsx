import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { onClaudeAi } from '../ai/claude';
import { startVoice } from '../ai/voiceControl';
import { clearFadedWithUndo, editors, fullText, sendToWriter, shape } from '../editor/registry';
import { acceptTab, currentBlock, setStyle, skipSentence } from '../editor/writeOver';
import { addFootnote } from '../editor/inline';
import { copyDraft } from '../guard/check';
import { openFind } from './FindPanel';
import { kindIcon } from '../model/kinds';
import { store, useStore } from '../store/store';
import { DictateButton } from './DictateButton';
import { openMenu, type MenuItem } from './Menu';
import { TodayRing } from './Progress';
import { openDialog } from './dialogs';

/**
 * The phone layout: a short toolbar with everything else under ⋯, Source / Writing / Both
 * tabs (Both stacks the panes with a divider to drag), and a bar of write-over buttons above
 * the keyboard, since a phone keyboard has no Tab key.
 */

const mq = typeof matchMedia === 'function' ? matchMedia('(max-width: 700px)') : null;
const subPhone = (f: () => void) => {
  mq?.addEventListener('change', f);
  return () => mq?.removeEventListener('change', f);
};
export const usePhone = (): boolean => useSyncExternalStore(subPhone, () => !!mq?.matches);

export type PhoneView = 'source' | 'writing' | 'both';

/** Keep the app as tall as what is visible, so the keyboard never covers the write-over bar. */
export function useVisibleHeight(on: boolean): void {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!on || !vv) {
      root.style.removeProperty('--vvh');
      return;
    }
    const fit = () => {
      root.style.setProperty('--vvh', vv.height + 'px');
      if (window.scrollY) window.scrollTo(0, 0);
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
      root.style.removeProperty('--vvh');
    };
  }, [on]);
}

const writer = () => editors.get(store.ui.panes.length > 1 ? store.ui.writeKey : store.ui.focusKey) ?? editors.get(store.ui.focusKey);

export function PhoneBar({ onBinder }: { onBinder: () => void }) {
  useStore('ui', 'tree');
  const ui = store.ui;
  const focused = () => editors.get(ui.focusKey);

  function more(e: React.MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const items: MenuItem[] = [
      { label: '✦ Claude: revise or check…', run: () => openDialog({ kind: 'claude' }) },
      { label: '✦ Claude asks, I write…', run: () => openDialog({ kind: 'helpers' }) },
      '-',
      { label: 'Talk it through first', run: () => startVoice('talk') },
      { label: 'Listen and answer', run: () => startVoice('listen') },
      '-',
      {
        label: 'Clear faded',
        run: () => {
          const ed = writer();
          if (ed) {
            clearFadedWithUndo(ed);
          }
        },
      },
      {
        label: 'Copy draft',
        run: () => {
          const ed = writer();
          if (ed) void copyDraft(ed);
        },
      },
      { label: 'Find and replace…', run: openFind },
      '-',
      ...(['quote', 'bullet', 'number'] as const).map(k => ({ label: { quote: 'Block quotation', bullet: 'Bulleted list', number: 'Numbered list' }[k], run: () => void (focused() && setStyle(focused()!, k)) })),
      { label: 'Footnote', run: () => void (focused() && addFootnote(focused()!)) },
      { label: 'Citation…', run: () => openDialog({ kind: 'cite', paneKey: ui.focusKey }) },
      { label: 'Citation style and reference list…', run: () => openDialog({ kind: 'cite', tab: 'refs' }) },
      '-',
      { label: 'Interview excerpt → claim…', run: () => openDialog({ kind: 'excerpt' }) },
      { label: 'Ten-minute review…', run: () => openDialog({ kind: 'quickreview' }) },
      { label: 'Real names and pseudonyms…', run: () => openDialog({ kind: 'realnames' }) },
      '-',
      { label: 'Swap panes', run: () => store.swapPanes(), disabled: ui.panes.length < 2 },
      { label: 'Merge two versions…', run: () => openDialog({ kind: 'merge' }) },
      { label: `${ui.typos !== false ? '✓ ' : ''}Fix typos as I type`, run: () => store.setUI({ typos: ui.typos === false }) },
      '-',
      { label: 'Progress and targets…', run: () => openDialog({ kind: 'progress' }) },
      { label: 'End this session…', run: () => openDialog({ kind: 'session' }) },
      '-',
      { label: 'Export…', run: () => openDialog({ kind: 'export', nodeId: ui.selId }) },
    ];
    if (!onClaudeAi()) items.push({ label: 'Send to Google Drive…', run: () => openDialog({ kind: 'drive', nodeId: ui.selId }) }, { label: 'Synced folder and backups…', run: () => openDialog({ kind: 'sync' }) });
    if (!onClaudeAi()) items.push({ label: 'Claude API key…', run: () => openDialog({ kind: 'apikey' }) });
    items.push({ label: 'Sync between versions…', run: () => openDialog({ kind: 'library', tab: 'move' }) }, { label: 'Guide and FAQ', run: () => openDialog({ kind: 'help' }) });
    openMenu(r.right - 230, r.bottom + 4, items);
  }

  return (
    <div className="bar pbar" role="toolbar" aria-label="Toolbar">
      <button className="ib" onClick={onBinder} title="Binder" aria-label="Binder">
        <svg width="18" height="14" viewBox="0 0 18 14">
          <rect x=".75" y=".75" width="16.5" height="12.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <rect x="2" y="2" width="4.5" height="10" fill="currentColor" opacity=".5" />
        </svg>
      </button>
      <button className="ib proj" onClick={() => openDialog({ kind: 'library' })} title="Projects and reading ledger">
        <span className="pic">{kindIcon(store.project.kind)}</span>
        <span className="ttl">{store.project.name}</span>
      </button>
      <span className="grow" />
      <button className="ib" aria-label="Undo" onMouseDown={e => e.preventDefault()} onClick={() => focused()?.commands.undo()}>
        ↶
      </button>
      <button className="ib" aria-label="Redo" onMouseDown={e => e.preventDefault()} onClick={() => focused()?.commands.redo()}>
        ↷
      </button>
      <TodayRing />
      <DictateButton />
      <button className="ib" aria-label="More" onMouseDown={e => e.preventDefault()} onClick={more}>
        ⋯
      </button>
    </div>
  );
}

/** Source / Writing / Both. */
export function PhoneTabs({ view }: { view: PhoneView }) {
  useStore('ui');
  const set = (v: PhoneView) => {
    if (store.ui.panes.length < 2) store.setPanes(2);
    const ui = store.ui;
    const focus = v === 'source' ? (ui.panes.find(p => p.key !== ui.writeKey)?.key ?? ui.focusKey) : ui.writeKey || ui.focusKey;
    store.setUI({ phoneView: v, focusKey: focus });
  };
  const one = store.ui.panes.length < 2;
  return (
    <div className="ptabs seg" role="tablist" aria-label="What to show">
      {(
        [
          ['source', 'Source'],
          ['writing', 'Writing'],
          ['both', 'Both'],
        ] as [PhoneView, string][]
      ).map(([k, l]) => (
        <button key={k} role="tab" aria-selected={!one && view === k} className={(one ? k === 'writing' : view === k) ? 'on' : ''} onClick={() => set(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

/** The bar between the stacked panes: drag it to give one more room. */
export function SplitHandle() {
  const drag = useRef(false);
  return (
    <div
      className="psplit"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Drag to resize the panes"
      onPointerDown={e => {
        drag.current = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        if (!drag.current) return;
        const box = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
        const f = Math.max(0.15, Math.min(0.85, (e.clientY - box.top) / box.height));
        (e.currentTarget as HTMLElement).parentElement!.style.setProperty('--split', String(f));
      }}
      onPointerUp={e => {
        drag.current = false;
        const v = Number((e.currentTarget as HTMLElement).parentElement!.style.getPropertyValue('--split'));
        if (v) store.setUI({ split: v });
      }}
    >
      <i />
    </div>
  );
}

/** Write-over on a phone: the Tab keys as buttons, above the keyboard. */
export function AcceptBar() {
  useStore('ui', 'text');
  // The buttons follow the caret: which paragraph it is in decides what can be taken.
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick(x => x + 1);
    document.addEventListener('selectionchange', f);
    return () => document.removeEventListener('selectionchange', f);
  }, []);
  const ed = writer();
  const b = ed ? currentBlock(ed.state) : null;
  const faded = !!b?.node.attrs.ghost;
  const versions = Array.isArray(b?.node.attrs.galts) && (b!.node.attrs.galts as unknown[]).length > 1;
  // With only the source showing, buttons that change the hidden writing pane would be a trap.
  const onSource = store.ui.phoneView === 'source' && store.ui.panes.length > 1;
  const sourceKey = store.ui.panes.find(p => p.key !== store.ui.writeKey)?.key ?? '';
  const key = (k: string) => () => ed?.commands.keyboardShortcut(k);
  const btn = (label: string, title: string, run: () => void, off = false) => (
    <button key={label} title={title} disabled={off || !ed} onPointerDown={e => e.preventDefault()} onClick={run}>
      {label}
    </button>
  );
  return (
    <div className="abar" role="toolbar" aria-label="Write-over">
      {store.msg && (
        <div className="ptoast" aria-live="polite">
          {store.msg}
          {store.msgAction && (
            <button
              className="msgact"
              onClick={() => {
                const a = store.msgAction;
                store.msgAction = null;
                a?.run();
              }}
            >
              {store.msgAction.label}
            </button>
          )}
        </div>
      )}
      {onSource ? (
        <button
          className="wide"
          onPointerDown={e => e.preventDefault()}
          onClick={() => {
            const src = editors.get(sourceKey);
            const at = src && currentBlock(src.state);
            const g = at ? fullText(at.node) : '';
            if (!g) return store.say('Tap a paragraph first');
            sendToWriter(sourceKey, [{ g, ...shape(at!.node) }]);
          }}
        >
          Fade this paragraph into my writing →
        </button>
      ) : (
        <>
      {btn('Word', 'Take the next faded word', () => ed && acceptTab(ed, 'w'), !faded)}
      {btn('Sentence', 'Take the faded sentence', () => ed && acceptTab(ed, 's'), !faded)}
      {btn('Paragraph', 'Take the rest of the faded paragraph', () => ed && acceptTab(ed, 'p'), !faded)}
      {btn('Skip', 'Skip the faded sentence: yours has taken its place', () => ed && skipSentence(ed), !faded)}
      <button
        aria-label="More write-over buttons"
        className="more"
        disabled={!faded && !versions}
        onPointerDown={e => e.preventDefault()}
        onClick={e => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          openMenu(r.right - 230, r.top - 110, [
            { label: 'Skip one word', run: key('Alt-ArrowRight'), disabled: !faded },
            { label: 'Next version of this paragraph', run: key('Shift-Tab'), disabled: !versions },
            { label: 'Drop the rest of the faded paragraph', run: key('Escape'), disabled: !faded },
          ]);
        }}
      >
        ⋯
      </button>
        </>
      )}
    </div>
  );
}

/** Two fingers on a pane change its zoom. */
export function usePinchZoom(ref: React.RefObject<HTMLElement | null>, zoom: number, set: (z: number) => void): void {
  const z = useRef(zoom);
  z.current = zoom;
  const setRef = useRef(set);
  setRef.current = set;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let d0 = 0;
    let z0 = 1;
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const start = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        d0 = dist(e);
        z0 = z.current;
      }
    };
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !d0) return;
      e.preventDefault();
      const nz = Math.max(0.6, Math.min(2.4, z0 * (dist(e) / d0)));
      if (Math.abs(nz - z.current) > 0.02) setRef.current(Math.round(nz * 100) / 100);
    };
    const end = () => (d0 = 0);
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [ref]);
}
