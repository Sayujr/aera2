import { useEffect, useRef, useState } from 'react';
import {
  DRIVE_DESKTOP_TEXT,
  DRIVE_WEB_TEXT,
  configureDriveAuth,
  describeDriveError,
  driveSignInAvailability,
  isSignedIn,
  looksLikeDriveFolder,
  preloadGoogleSignIn,
  sendToDrive,
  sendToDriveFolder,
  signOut,
  suggestDriveDesktopPath,
  type SendMode,
} from '../drive';
import { store } from '../store/store';
import { guardNodes } from '../guard/check';
import { prepare } from '../export/prepare';
import { closeDialog } from './dialogs';
import { canPickFolder, pickAnyFolder } from './files';

const CLIENT_KEY = 'review-studio:google-client-id';
export function loadDriveSettings() {
  configureDriveAuth({ clientId: localStorage.getItem(CLIENT_KEY) });
}

type ModeId = 'docs' | 'compiled' | 'files';

export function DriveDialog({ nodeId }: { nodeId?: string }) {
  const sel = nodeId ? store.node(nodeId) : null;
  const [scope, setScope] = useState<'sel' | 'all'>(sel && !sel.special ? 'sel' : 'all');
  const [mode, setMode] = useState<ModeId>('docs');
  const [fmt, setFmt] = useState<'md' | 'docx' | 'scriv'>('docx');
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState<{ text: string; link?: string } | null>(null);
  const [err, setErr] = useState<{ title: string; message: string; action: string } | null>(null);
  const [clientId, setClientId] = useState(localStorage.getItem(CLIENT_KEY) ?? '');
  const [avail, setAvail] = useState(driveSignInAvailability());
  const abort = useRef<AbortController | null>(null);
  const desktop = avail === 'embedded_webview';
  const T = desktop ? DRIVE_DESKTOP_TEXT : DRIVE_WEB_TEXT;

  useEffect(() => {
    if (avail === 'ok') preloadGoogleSignIn();
  }, [avail]);

  const ids = scope === 'sel' && sel ? [sel.id] : store.project.root.filter(n => n.special !== 'trash').map(n => n.id);
  const sendMode = (): SendMode => (mode === 'docs' ? { kind: 'docs' } : mode === 'compiled' ? { kind: 'compiled' } : { kind: 'files', format: fmt });

  /** Names checked, citations made up, the reference list added. Null: the writer said no. */
  async function ready() {
    const hide = await guardNodes(ids.map(id => store.node(id)).filter(n => n !== null), 'what goes to Google Drive');
    return hide && prepare(store.project, ids, { refs: true, hide });
  }

  async function send() {
    setErr(null);
    setRes(null);
    abort.current = new AbortController();
    const r0 = await ready();
    if (!r0) return;
    const progress = (d: number, t: number, label: string) => setBusy(`${d} of ${t}: ${label}`);
    try {
      setBusy('Starting…');
      if (desktop) {
        const f = await pickAnyFolder('Choose your Google Drive folder');
        if (!f) return setBusy('');
        const r = await sendToDriveFolder(r0.project, r0.ids, sendMode(), f.adapter, { onProgress: progress, signal: abort.current.signal });
        setRes({ text: `Saved ${r.files.length} file${r.files.length === 1 ? '' : 's'} in ${r.folderPath}.${looksLikeDriveFolder(f.label) ? ' Google Drive will upload them.' : ''}` });
        if (!looksLikeDriveFolder(f.label)) setErr({ title: 'Is that your Google Drive folder?', message: DRIVE_DESKTOP_TEXT.notDriveFolder, action: 'none' });
      } else {
        const r = await sendToDrive(r0.project, r0.ids, sendMode(), { onProgress: progress, signal: abort.current.signal });
        setRes({ text: `Sent ${r.files.length} item${r.files.length === 1 ? '' : 's'} to Google Drive.`, link: r.folderLink ?? r.files[0]?.link });
      }
    } catch (e) {
      setErr(describeDriveError(e));
    } finally {
      setBusy('');
      abort.current = null;
    }
  }

  return (
    <>
      <h2>{T.title}</h2>
      <p className="sub">{desktop ? DRIVE_DESKTOP_TEXT.intro : DRIVE_WEB_TEXT.privacy}</p>
      {avail === 'not_configured' && (
        <fieldset>
          <legend>One-time setup</legend>
          <p className="note">
            Google needs an OAuth client ID for this app before it can sign you in. Create one in Google Cloud Console (steps in docs/google-drive-setup.md), then paste it here. If Google Drive for desktop is
            installed, you can instead choose your Google Drive folder below.
          </p>
          <div className="row2">
            <input type="text" style={{ flex: 1 }} placeholder="1234…apps.googleusercontent.com" value={clientId} onChange={e => setClientId(e.target.value)} aria-label="Google OAuth client ID" />
            <button
              className="btn"
              onClick={() => {
                localStorage.setItem(CLIENT_KEY, clientId.trim());
                loadDriveSettings();
                setAvail(driveSignInAvailability());
              }}
            >
              Save
            </button>
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend>What</legend>
        {sel && !sel.special && (
          <label className="opt">
            <input type="radio" name="dscope" checked={scope === 'sel'} onChange={() => setScope('sel')} />
            <span>
              “{sel.title}”{sel.children.length ? ' and everything inside it' : ''}
            </span>
          </label>
        )}
        <label className="opt">
          <input type="radio" name="dscope" checked={scope === 'all'} onChange={() => setScope('all')} />
          <span>The whole project</span>
        </label>
      </fieldset>
      <fieldset>
        <legend>How</legend>
        {(['docs', 'compiled', 'files'] as ModeId[]).map(m => (
          <label key={m} className="opt">
            <input type="radio" name="dmode" checked={mode === m} onChange={() => setMode(m)} />
            <span>{T.modes[m].label}</span>
            <small>{T.modes[m].note}</small>
          </label>
        ))}
        {mode === 'files' && (
          <div className="row2" style={{ paddingLeft: 26 }}>
            {(['docx', 'md', 'scriv'] as const).map(f => (
              <label key={f}>
                <input type="radio" name="dfmt" checked={fmt === f} onChange={() => setFmt(f)} /> {f === 'docx' ? 'Word (.docx)' : f === 'md' ? 'Markdown (.md)' : 'Scrivener (.scriv, zipped)'}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <p className="note">{desktop ? suggestDriveDesktopPath() : DRIVE_WEB_TEXT.where()}</p>
      {busy && <p className="note">{busy}</p>}
      {res && (
        <p className="ok">
          {res.text}{' '}
          {res.link && (
            <a href={res.link} target="_blank" rel="noreferrer">
              Open in Drive
            </a>
          )}
        </p>
      )}
      {err && (
        <p className="err">
          {err.title}: <span style={{ fontWeight: 400 }}>{err.message}</span>
        </p>
      )}
      <div className="acts">
        {!desktop && isSignedIn() && (
          <button className="btn" onClick={() => void signOut().then(() => setAvail(driveSignInAvailability()))}>
            Sign out of Google
          </button>
        )}
        <button className="btn" onClick={() => (busy ? abort.current?.abort() : closeDialog())}>
          {busy ? 'Stop' : 'Close'}
        </button>
        {avail === 'ok' && (
          <button className="btn pri" disabled={!!busy} onClick={() => void send()}>
            Send to Google Drive
          </button>
        )}
        {(desktop || avail === 'not_configured') && canPickFolder() && (
          <button
            className={`btn ${desktop ? 'pri' : ''}`}
            disabled={!!busy}
            onClick={async () => {
              if (!desktop) {
                // Same files, written to a Google Drive for desktop folder instead of uploaded.
                const f = await pickAnyFolder('Choose your Google Drive folder');
                if (!f) return;
                const r0 = await ready();
                if (!r0) return;
                try {
                  setBusy('Saving…');
                  const r = await sendToDriveFolder(r0.project, r0.ids, sendMode(), f.adapter, { onProgress: (d, t, l) => setBusy(`${d} of ${t}: ${l}`) });
                  setRes({ text: `Saved ${r.files.length} file(s) in ${f.label}/${r.folderPath}.` });
                } catch (e) {
                  setErr(describeDriveError(e));
                } finally {
                  setBusy('');
                }
              } else void send();
            }}
          >
            {DRIVE_DESKTOP_TEXT.chooseFolder}…
          </button>
        )}
      </div>
    </>
  );
}
