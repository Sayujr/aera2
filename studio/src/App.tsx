import { useEffect, useSyncExternalStore } from 'react';
import { store, useStore } from './store/store';
import { Binder } from './ui/Binder';
import { Pane } from './ui/Pane';
import { MenuHost, openMenu, type MenuItem } from './ui/Menu';
import { FindHost, openFind } from './ui/FindPanel';
import { copyDraft } from './guard/check';
import { DialogHost } from './ui/DialogHost';
import { openDialog } from './ui/dialogs';
import { editors, clearFadedWithUndo } from './editor/registry';
import { SyncStatus } from './ui/SyncStatus';
import { initSync } from './sync/controller';
import { loadDriveSettings } from './ui/DriveDialog';
import { kindIcon } from './model/kinds';
import { DictateButton } from './ui/DictateButton';
import { ESCRITOIRE_ON_CLAUDE } from './ai/links';
import { onClaudeAi } from './ai/claude';
import { ClaudeBar } from './ui/ClaudeBar';
import { LibraryChip } from './ui/LibraryFolder';
import { initLibrary, syncLibraryNow } from './sync/libraryController';
import { initBackground } from './ai/background';
import { initPresence } from './sync/presence';
import { isTauri } from './sync/tauriAdapter';
import { desktop } from './ai/desktop';
import { WELCOMED_KEY } from './ui/Welcome';
import { initUpdates, ready as updateReady, subscribeUpdate } from './update';
import { get as kvGet } from './store/kv';
import { TodayRing, maybeShowToday } from './ui/Progress';
import { loadStyle } from './ai/style';
import { AcceptBar, PhoneBar, PhoneTabs, SplitHandle, usePhone, useVisibleHeight } from './ui/Phone';
import { Fragment, useState } from 'react';
import { AssistantBanner } from './ui/AssistantBanner';
import { initAssistant } from './assist/assistant';

function UpdateButton() {
  const u = useSyncExternalStore(subscribeUpdate, () => updateReady);
  if (!u) return null;
  return (
    <button className="ib updbtn" title={u.title} onClick={() => void u.run()}>
      ↻ {u.label}
    </button>
  );
}

/** Text shared to Escritoire from another app on the phone (Android share sheet). */
function takeShared() {
  const q = new URLSearchParams(location.search);
  const title = q.get('share_title') ?? '';
  const text = q.get('share_text') ?? '';
  const url = q.get('share_url') ?? '';
  if (!title && !text && !url) return;
  history.replaceState(null, '', location.pathname);
  const research = store.project.root.find(n => n.special === 'research');
  const lines = [text, url && !text.includes(url) ? url : ''].filter(Boolean).flatMap(t => t.split(/\n+/));
  const n = store.addNode('doc', research?.id, { title: title || 'Shared ' + new Date().toLocaleDateString(), paras: lines.map(l => plainPara(l)), inside: true });
  // Beside the draft, never in place of it.
  const beside = store.ui.panes.length > 1 ? store.ui.panes.find(p => p.key !== store.ui.writeKey)?.key : undefined;
  const open = () => {
    if (beside) store.openIn(beside, n.id);
    else store.openIn(store.ui.focusKey, n.id);
    store.setUI({ phoneView: 'source' });
  };
  store.say(`Added “${n.title}” to Research`, { label: 'Open', run: open });
}
import { addVocabulary, recentFixes, setVocabulary } from './editor/typos';
import { ledgerBooks, loadLedger } from './store/ledger';
import { paraText, plainPara, walk } from './model/util';

/** While the store is being reached; claude.ai can take a minute. */
function Opening() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 7000);
    return () => clearTimeout(t);
  }, []);
  return <div className="loading">Opening your project…{slow && <small> This is taking longer than usual. Your writing is safe; still trying.</small>}</div>;
}

const inBinder = () => !!document.activeElement?.closest('.binder');

export default function App() {
  useStore('ui', 'tree');
  const phone = usePhone();
  useVisibleHeight(phone);
  // On a phone the binder is a drawer: closed until asked for, and it closes once you pick something.
  const [drawer, setDrawer] = useState(false);
  const paneIds = store.ui.panes.map(p => p.id).join();
  useEffect(() => setDrawer(false), [paneIds]);
  useEffect(() => {
    loadDriveSettings();
    if (!store.ready)
      void store.load().then(async () => {
        initSync();
        void initLibrary();
        takeShared();
        initUpdates();
        void loadStyle();
        void initAssistant();
        void initBackground({ syncNow: () => void syncLibraryNow() });
        void (async () => {
          const claude = onClaudeAi();
          const phoneLike = matchMedia('(max-width: 700px)').matches || /Mobi|Android|iPhone/.test(navigator.userAgent);
          const device = isTauri() ? 'the Mac app' : !claude ? 'Escritoire in a browser' : phoneLike ? 'your phone' : (await desktop())?.fs ? 'the claude.ai app on your Mac' : 'claude.ai in a browser';
          await initPresence(device, claude ? 'db' : 'folder');
        })();
        if (!store.loadFailed && !(await kvGet(WELCOMED_KEY))) openDialog({ kind: 'welcome' });
        else if (!store.loadFailed) void maybeShowToday();
      });
    const flush = () => void store.saveNow();
    // Leaving the app (a phone may never come back to it): save now, not in a moment.
    const look = () => (document.visibilityState === 'visible' ? void store.pullOutside() : void store.saveNow());
    addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    const lookT = setInterval(look, 30000);
    const keys = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'F1' || (mod && e.key === '/')) {
        e.preventDefault();
        openDialog({ kind: 'help' });
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && !document.querySelector('.scrim')) {
        e.preventDefault();
        openFind();
        return;
      }
      if (mod && e.altKey && e.code === 'KeyC' && !document.querySelector('.scrim')) {
        e.preventDefault();
        openDialog({ kind: 'cite', paneKey: store.ui.focusKey });
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        openDialog({ kind: 'library' });
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        openDialog({ kind: 'claude', start: 'typos' });
      }
    };
    addEventListener('beforeunload', flush);
    addEventListener('keydown', keys);
    return () => {
      removeEventListener('beforeunload', flush);
      removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
      clearInterval(lookT);
      removeEventListener('keydown', keys);
    };
  }, []);
  const pid = store.ready ? store.project.id : '';
  useEffect(() => {
    if (!pid) return;
    // Names and terms the project uses are not typos.
    const texts: string[] = [];
    walk(store.project.root, n => {
      texts.push(n.title);
      for (const p of n.paras) texts.push(paraText(p), p.ghost);
    });
    setVocabulary(texts);
    // Authors and titles of the books you read are not typos either.
    void loadLedger().then(() => addVocabulary(ledgerBooks().flatMap(b => [b.author, b.title])));
  }, [pid]);
  if (!store.ready) return <Opening />;
  if (store.loadFailed)
    return (
      <div className="loading cant" role="alert">
        <h2>Your writing couldn’t be reached just now</h2>
        <p>It is safe where it is stored; Escritoire just can’t get to it. Nothing is shown here, so that nothing can be written over it.</p>
        <p className="mut">{store.loadError}</p>
        <button className="btn pri" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    );
  const ui = store.ui;
  const view = ui.phoneView ?? 'writing';
  const focused = () => editors.get(ui.focusKey);
  const writer = () => editors.get(ui.writeKey) ?? focused();

  return (
    <div className={`app ${phone ? 'phone' : ''} ${ui.fainter ? 'fainter' : ''}`}>
      {phone ? (
        <PhoneBar onBinder={() => setDrawer(d => !d)} />
      ) : (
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
        <TodayRing />
        <UpdateButton />
        <LibraryChip />
        <DictateButton />
        <button
          className="ib"
          onMouseDown={e => e.preventDefault()}
          onClick={e => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            openMenu(r.left, r.bottom + 4, [
              { label: 'Revise or check: typos, tighten, tidy what I said… (⇧⌘T)', run: () => openDialog({ kind: 'claude' }) },
              '-',
              { label: 'Interview me: questions under my paragraphs', run: () => openDialog({ kind: 'helpers', tab: 'interview' }) },
              { label: 'Revision passes: clarity, claims, habits, outline', run: () => openDialog({ kind: 'helpers', tab: 'passes' }) },
              { label: 'A paragraph from my sources, faded', run: () => openDialog({ kind: 'helpers', tab: 'sources' }) },
              { label: 'My style note…', run: () => openDialog({ kind: 'helpers', tab: 'style' }) },
              ...(onClaudeAi() ? [] : (['-', { label: 'Claude API key: Claude inside this version…', run: () => openDialog({ kind: 'apikey' }) }] as MenuItem[])),
            ]);
          }}
          title="Claude: revise or check, interview me, revision passes, suggestions from sources, style note"
        >
          ✦ Claude ▾
        </button>
        <button
          className="ib"
          onMouseDown={e => e.preventDefault()}
          title="More tools: find and replace, citations, excerpt to claim, ten-minute review, pseudonyms, merge two versions, typo fixing, Escritoire on claude.ai"
          onClick={e => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const items: MenuItem[] = [
              { label: 'Find and replace… (⌘F)', run: openFind },
              { label: 'Citations and reference list…', run: () => openDialog({ kind: 'cite', tab: 'refs' }) },
              { label: 'Interview excerpt → claim…', run: () => openDialog({ kind: 'excerpt' }) },
              { label: 'Ten-minute review…', run: () => openDialog({ kind: 'quickreview' }) },
              { label: 'Real names and pseudonyms…', run: () => openDialog({ kind: 'realnames' }) },
              '-',
              { label: 'Merge two versions…', run: () => openDialog({ kind: 'merge' }) },
              { label: `${ui.typos !== false ? '✓ ' : ''}Fix typos as I type`, run: () => store.setUI({ typos: ui.typos === false }) },
              { label: `Look over what was fixed (${recentFixes().length})…`, run: () => openDialog({ kind: 'fixes' }), disabled: !recentFixes().length },
              { label: `${ui.fainter ? '✓ ' : ''}Fainter faded text`, run: () => store.setUI({ fainter: !ui.fainter }) },
            ];
            if (ESCRITOIRE_ON_CLAUDE && !onClaudeAi()) items.push('-', { label: '↗ Open Escritoire on claude.ai', run: () => void window.open(ESCRITOIRE_ON_CLAUDE, '_blank', 'noopener') });
            openMenu(r.left, r.bottom + 4, items);
          }}
        >
          Tools ▾
        </button>
        <span className="sep" />
        <button
          className="ib"
          title="Remove all faded text left in the pane that receives fades"
          onClick={() => {
            const ed = writer();
            if (ed) {
              clearFadedWithUndo(ed);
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
            await copyDraft(ed);
          }}
        >
          Copy draft
        </button>
        <span className="sep" />
        {onClaudeAi() ? (
          <>
            <button className="ib" onClick={() => openDialog({ kind: 'export', nodeId: ui.selId })} title="Copy the writing out, or save Scrivener, Word or Markdown files from the desktop app">
              Export
            </button>
            <ClaudeBar />
          </>
        ) : (
          <button
            className="ib"
            onMouseDown={e => e.preventDefault()}
            title="Export to Scrivener, Word or Markdown; send to Google Drive; synced folder and backups"
            onClick={e => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              openMenu(r.left, r.bottom + 4, [
                { label: 'Export: Scrivener, Word, Markdown…', run: () => openDialog({ kind: 'export', nodeId: ui.selId }) },
                { label: 'Send to Google Drive…', run: () => openDialog({ kind: 'drive', nodeId: ui.selId }) },
                { label: 'Synced folder and backups…', run: () => openDialog({ kind: 'sync' }) },
              ]);
            }}
          >
            Files ▾ <SyncStatus />
          </button>
        )}
        <button className="ib" onClick={() => openDialog({ kind: 'help' })} title="Guide and FAQ (F1)" aria-label="Help">
          ?
        </button>
      </div>
      )}
      <div className="topx">
        <AssistantBanner />
        {phone && <PhoneTabs view={view} />}
      </div>
      <div className={`body ${(phone ? drawer : ui.binderOpen) ? 'showbinder' : 'nobinder'}`}>
        <Binder />
        {phone && drawer && <div className="pscrim" onClick={() => setDrawer(false)} />}
        <div className={`panes ${phone && ui.panes.length > 1 ? 'pv-' + view : ''}`} style={phone ? { ['--split' as string]: ui.split ?? 0.4 } : undefined}>
          {ui.panes.map((pn, i) => (
            <Fragment key={pn.key}>
              <Pane pane={pn} index={i} />
              {phone && view === 'both' && i === 0 && ui.panes.length > 1 && <SplitHandle />}
            </Fragment>
          ))}
        </div>
      </div>
      {phone ? (
        <AcceptBar />
      ) : (
      <div className="status">
        <span className="keys">
          <kbd>Tab</kbd> word · <kbd>Tab</kbd>
          <kbd>Tab</kbd> sentence · <kbd>Tab</kbd>
          <kbd>Tab</kbd>
          <kbd>Tab</kbd> paragraph · <kbd>Esc</kbd> drop faded · <kbd>⌥</kbd>-click a paragraph to fade it over · <kbd>⌘Z</kbd> undo · <kbd>⌘F</kbd> find · <kbd>#</kbd> heading · <kbd>F1</kbd> guide · <kbd>⌥</kbd><kbd>⇧</kbd><kbd>→</kbd> skip sentence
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
      )}
      <MenuHost />
      <FindHost />
      <DialogHost />
    </div>
  );
}
