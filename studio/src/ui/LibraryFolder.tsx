import { disableBackground, enableBackground, useBackground } from '../ai/background';
import { useEffect, useState } from 'react';
import { desktop, googleDriveFolders } from '../ai/desktop';
import { chooseLibraryFolder, leaveLibraryFolder, reconnectLibrary, syncLibraryNow, useLibrary } from '../sync/libraryController';
import { openDialog } from './dialogs';

const ago = (t?: number) => {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

/** The shared library folder: set up, status, sync now. */
export function LibraryFolderPanel() {
  const lib = useLibrary();
  const bg = useBackground();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [path, setPath] = useState('');
  const [drives, setDrives] = useState<string[]>([]);
  const [, tick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => tick(x => x + 1), 15000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (lib.where !== 'claude-app' || lib.folder) return;
    void desktop().then(async d => {
      if (!d?.fs) return;
      const g = await googleDriveFolders(d.fs).catch(() => []);
      setDrives(g);
      setPath(p => p || g[0] || '~/Documents/Escritoire Library');
    });
  }, [lib.where, lib.folder]);

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr('');
    try {
      await f();
    } catch (e) {
      setErr((e as Error).message ?? String(e));
    }
    setBusy(false);
  };

  if (lib.where === 'none') {
    return (
      <section className="libfolder">
        <h3>Shared library folder</h3>
        <p className="hint">
          Not available here: a browser tab on claude.ai, a phone, or a browser other than Chrome or Edge can’t reach a folder on your computer. Use the Mac app, Chrome on a computer, or Escritoire on claude.ai installed as a desktop app; or move projects by hand below.
        </p>
      </section>
    );
  }

  return (
    <section className="libfolder">
      <h3>Shared library folder</h3>
      {!lib.folder || lib.state === 'off' ? (
        <>
          <p className="hint">
            Keep every project in one folder that Google Drive keeps the same on all your computers. Each version of Escritoire that uses the folder picks up the others’ work by itself, about every 30 seconds and whenever you come back to it.
          </p>
          {lib.where === 'claude-app' ? (
            <>
              <p className="hint">
                {drives.length ? 'Your Google Drive is suggested. The folder is made if it isn’t there.' : 'No Google Drive for desktop found on this computer: type a folder path, or install Google Drive for desktop and come back.'}
              </p>
              <div className="row2">
                <input type="text" value={path} onChange={e => setPath(e.target.value)} aria-label="Library folder path" style={{ flex: 1 }} list="gdrives" />
                <datalist id="gdrives">
                  {drives.map(d => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
                <button className="btn primary" disabled={busy || !path.trim()} onClick={() => act(() => chooseLibraryFolder(path))}>
                  Use this folder
                </button>
              </div>
              <p className="hint">The first time, the app asks to allow access to your files.</p>
            </>
          ) : (
            <>
              <p className="hint">
                {lib.where === 'mac'
                  ? 'In the window that opens, go to Google Drive › My Drive, make a folder called “Escritoire Library” (New Folder), and choose it.'
                  : 'In the window that opens, go to Google Drive › My Drive, make a folder called “Escritoire Library”, and choose it. Chrome then asks to let the page edit files there: allow it.'}{' '}
                Use the same folder in every version.
              </p>
              <button className="btn primary" disabled={busy} onClick={() => act(() => chooseLibraryFolder())}>
                Choose folder…
              </button>
            </>
          )}
        </>
      ) : (
        <>
          <p>
            <b>{lib.folder}</b>
          </p>
          <p className={`hint ${lib.state === 'error' ? 'bad' : ''}`}>
            {lib.state === 'syncing'
              ? lib.message?.startsWith('Checking') ? lib.message : 'Syncing…'
              : lib.state === 'reconnect'
                ? lib.where === 'chrome'
                  ? 'Chrome needs your OK to use this folder again after a restart.'
                  : 'Allow file access to start syncing.'
                : lib.last
                  ? `Last synced ${ago(lib.last)}: ${lib.message}.`
                  : 'Starting…'}
          </p>
          <div className="row2">
            {lib.state === 'reconnect' ? (
              <button className="btn primary" disabled={busy} onClick={() => act(reconnectLibrary)}>
                {lib.where === 'chrome' ? 'Reconnect folder' : 'Allow and sync'}
              </button>
            ) : (
              <button className="btn" disabled={busy || lib.state === 'syncing'} onClick={() => act(syncLibraryNow)}>
                Sync now
              </button>
            )}
            <button className="btn" disabled={busy} onClick={() => act(leaveLibraryFolder)} title="This version stops syncing. The folder and your projects stay as they are.">
              Stop using this folder
            </button>
            <button className="btn" onClick={() => openDialog({ kind: 'help', topic: 'library' })}>
              How it works
            </button>
          </div>
          {lib.where === 'claude-app' && bg !== 'unavailable' && (
            <p className="hint">
              {bg === 'on' ? (
                <>
                  <b>✓ Staying in the menu bar (✎).</b> You can close this window: Escritoire keeps carrying changes between your phone, Claude Duet and the Mac app. To have it start with the Mac, add it in System Settings → General → Login Items.{' '}
                  <button className="linkbtn" onClick={() => void disableBackground()}>
                    Stop
                  </button>
                </>
              ) : bg === 'denied' ? (
                'The menu bar item was refused, so syncing stops when this window is closed. Allow “Menu bar” in this app’s Permissions to change that.'
              ) : (
                <>
                  <b>Using the Mac app too?</b> Keep this running in the background so the Mac app gets your phone’s and Claude Duet’s changes without you opening this window.{' '}
                  <button className="btn" onClick={() => void enableBackground()}>
                    Keep syncing in the background
                  </button>
                </>
              )}
            </p>
          )}
        </>
      )}
      {err && <p className="hint bad">{err}</p>}
    </section>
  );
}

/** Top-bar chip: library folder state at a glance. */
export function LibraryChip() {
  const lib = useLibrary();
  if (!lib.folder || lib.state === 'off' || lib.state === 'unavailable') return null;
  const label = lib.state === 'syncing' ? '⟳ Library' : lib.state === 'reconnect' ? 'Reconnect library' : lib.state === 'error' ? '⚠ Library' : '✓ Library';
  return (
    <button
      className={`ib libchip ${lib.state}`}
      title={`Shared library folder: ${lib.folder}${lib.message ? `\n${lib.message}` : ''}`}
      onClick={() => (lib.state === 'reconnect' ? void reconnectLibrary() : openDialog({ kind: 'library', tab: 'move' }))}
    >
      {label}
    </button>
  );
}
