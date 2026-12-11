import { useEffect } from 'react';
import { store, useStore } from './store/store';
import { Binder } from './ui/Binder';
import { Pane } from './ui/Pane';
import { MenuHost } from './ui/Menu';
import { DialogHost } from './ui/DialogHost';
import { openDialog } from './ui/dialogs';
import { editors, clearFaded, writtenText } from './editor/registry';
import { SyncStatus } from './ui/SyncStatus';
import { initSync } from './sync/controller';
import { loadDriveSettings } from './ui/DriveDialog';
import { kindIcon } from './model/kinds';

const inBinder = () => !!document.activeElement?.closest('.binder');

export default function App() {
  useStore('ui', 'tree');
  useEffect(() => {
    loadDriveSettings();
    if (!store.ready) void store.load().then(() => initSync());
    const flush = () => void store.saveNow();
    const keys = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        openDialog({ kind: 'library' });
      }
    };
    addEventListener('beforeunload', flush);
    addEventListener('keydown', keys);
    return () => {
      removeEventListener('beforeunload', flush);
      removeEventListener('keydown', keys);
    };
  }, []);
  if (!store.ready) return <div className="loading">Opening your project…</div>;
  const ui = store.ui;
  const focused = () => editors.get(ui.focusKey);
  const writer = () => editors.get(ui.writeKey) ?? focused();

  return (
    <div className="app">
      <div className="bar" role="toolbar" aria-label="Toolbar">
        <button className="ib" onClick={() => store.setUI({ binderOpen: !ui.binderOpen })} title="Show or hide the binder" aria-label="Binder">
          <svg width="18" height="14" viewBox="0 0 18 14">
            <rect x=".75" y=".75" width="16.5" height="12.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <rect x="2" y="2" width="4.5" height="10" fill="currentColor" opacity=".5" />
          </svg>
        </button>
        <button className="ib proj" onClick={() => openDialog({ kind: 'library' })} title="Projects and reading ledger (⇧⌘O)">
          <span className="pic">{kindIcon(store.project.kind)}</span>
          <span className="ttl">{store.project.name}</span>
          <span className="car">▾</span>
        </button>
        <button className="ib" title="Undo (⌘Z)" aria-label="Undo" onMouseDown={e => e.preventDefault()} onClick={() => (inBinder() ? store.undoTree() : focused()?.commands.undo())}>
          <svg width="16" height="14" viewBox="0 0 16 14">
            <path d="M5 2 1.5 5.5 5 9M2 5.5h7.5a4 4 0 0 1 0 8H7" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </button>
        <button className="ib" title="Redo (⇧⌘Z)" aria-label="Redo" onMouseDown={e => e.preventDefault()} onClick={() => (inBinder() ? store.redoTree() : focused()?.commands.redo())}>
          <svg width="16" height="14" viewBox="0 0 16 14">
            <path d="M11 2l3.5 3.5L11 9M14 5.5H6.5a4 4 0 0 0 0 8H9" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </button>
        <span className="grow" />
        {[1, 2, 3].map(n => (
          <button key={n} className={`ib ${ui.panes.length === n ? 'on' : ''}`} onClick={() => store.setPanes(n)} title={`${['One', 'Two', 'Three'][n - 1]} pane${n > 1 ? 's' : ''}`} aria-label={`${n} panes`}>
            <svg width="20" height="14" viewBox="0 0 20 14">
              <rect x=".75" y=".75" width="18.5" height="12.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
              {n === 2 && <path d="M10 1v12" stroke="currentColor" strokeWidth="1.5" />}
              {n === 3 && <path d="M7 1v12M13 1v12" stroke="currentColor" strokeWidth="1.5" />}
            </svg>
          </button>
        ))}
        <button className="ib" onClick={() => store.swapPanes()} disabled={ui.panes.length < 2} title="Swap the documents in the outer panes">
          Swap panes
        </button>
        <span className="grow" />
        <button
          className="ib"
          title="Remove all faded text left in the pane that receives fades"
          onClick={() => {
            const ed = writer();
            if (ed) {
              clearFaded(ed);
              store.say('Faded text cleared');
            }
          }}
        >
          Clear faded
        </button>
        <button
          className="ib"
          title="Copy what you have written in the pane that receives fades"
          onClick={async () => {
            const ed = writer();
            if (!ed) return;
            await navigator.clipboard.writeText(writtenText(ed)).catch(() => {});
            store.say('Draft copied');
          }}
        >
          Copy draft
        </button>
        <span className="sep" />
        <button className="ib" onClick={() => openDialog({ kind: 'export', nodeId: ui.selId })} title="Export a folder or the whole project to Scrivener, Word or Markdown">
          Export
        </button>
        <button className="ib" onClick={() => openDialog({ kind: 'drive', nodeId: ui.selId })} title="Send a document or folder to Google Drive">
          Drive
        </button>
        <button className="ib" onClick={() => openDialog({ kind: 'sync' })} title="Two-way synced folder and backups">
          Sync <SyncStatus />
        </button>
      </div>
      <div className={`body ${ui.binderOpen ? 'showbinder' : 'nobinder'}`}>
        <Binder />
        <div className="panes">
          {ui.panes.map((pn, i) => (
            <Pane key={pn.key} pane={pn} index={i} />
          ))}
        </div>
      </div>
      <div className="status">
        <span className="keys">
          <kbd>Tab</kbd> word · <kbd>Tab</kbd>
          <kbd>Tab</kbd> sentence · <kbd>Tab</kbd>
          <kbd>Tab</kbd>
          <kbd>Tab</kbd> paragraph · <kbd>Esc</kbd> drop faded · <kbd>⌥</kbd>-click a paragraph to fade it over · <kbd>⌘Z</kbd> undo · <kbd>#</kbd> heading
        </span>
        <span className="msg" aria-live="polite">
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
        </span>
      </div>
      <MenuHost />
      <DialogHost />
    </div>
  );
}
