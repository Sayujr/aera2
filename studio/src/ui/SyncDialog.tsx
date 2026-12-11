import { useEffect, useState } from 'react';
import { backupNow, backups, chooseFolder, forget, foldersSupported, regrant, restore, scrivenerRoundTrip, syncNow, useSync, type Purpose } from '../sync/controller';
import type { BackupInfo } from '../sync/backup';
import { closeDialog } from './dialogs';

const when = (d?: Date) => (d ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never');

function Slot({ purpose, title, note }: { purpose: Purpose; title: string; note: string }) {
  const s = useSync()[purpose];
  return (
    <div style={{ margin: '4px 0 8px' }}>
      <div className="row2">
        <b style={{ minWidth: 150 }}>{title}</b>
        {s.status === 'granted' ? (
          <span>
            <span className="dot ok" /> {s.name}
          </span>
        ) : s.status === 'prompt' ? (
          <button className="btn" onClick={() => void regrant(purpose)}>
            Allow access to “{s.name}” again
          </button>
        ) : (
          <span style={{ color: 'var(--mut)' }}>No folder chosen</span>
        )}
        <span className="grow" />
        <button className="btn" onClick={() => void chooseFolder(purpose)}>
          {s.status === 'none' || s.status === 'unsupported' ? 'Choose folder…' : 'Change…'}
        </button>
        {s.status !== 'none' && s.status !== 'unsupported' && (
          <button className="btn" onClick={() => void forget(purpose)}>
            Stop
          </button>
        )}
      </div>
      <small style={{ color: 'var(--mut)' }}>{note}</small>
    </div>
  );
}

export function SyncDialog() {
  const s = useSync();
  const [list, setList] = useState<BackupInfo[]>([]);
  const [scrivNew, setScrivNew] = useState(false);
  useEffect(() => {
    void backups().then(setList);
  }, [s.backup.adapter, s.status.lastBackup]);

  if (!foldersSupported())
    return (
      <>
        <h2>Sync and backups</h2>
        <p className="note">
          This browser can’t write to folders on your computer. Folder sync and backups work in the Mac app and in Chrome or Edge on a computer. On a phone, use Export or Drive to save copies.
        </p>
        <div className="acts">
          <button className="btn" onClick={closeDialog}>
            Close
          </button>
        </div>
      </>
    );

  return (
    <>
      <h2>Sync and backups</h2>
      <p className="sub">
        Status: {s.status.state === 'syncing' ? `working (${s.status.activity})…` : s.status.state === 'error' ? 'problem, see below' : 'up to date'} · last sync {when(s.status.lastSync)} · last
        backup {when(s.status.lastBackup)}
      </p>
      <fieldset>
        <legend>Two-way synced folder</legend>
        <Slot
          purpose="mirror"
          title="Markdown folder"
          note="Your binder as folders of .md files. Edit them in any app (Obsidian, iA Writer, TextEdit); changes come back here within a minute. If both sides change a document, nothing is lost: the folder’s version is added next to yours."
        />
        <div className="row2">
          <button className="btn" disabled={!s.mirror.adapter} onClick={() => void syncNow()}>
            Sync now
          </button>
        </div>
      </fieldset>
      <fieldset>
        <legend>Backups</legend>
        <Slot
          purpose="backup"
          title="Backup folder"
          note="A timestamped .zip every 30 minutes while you work and when you close the app: the full project, a Markdown copy and a Scrivener copy. Keeps the last 20, one a day for 30 days and one a month for good."
        />
        <div className="row2">
          <button className="btn" disabled={!s.backup.adapter} onClick={() => void backupNow()}>
            Back up now
          </button>
          {list.length > 0 && (
            <select
              aria-label="Restore a backup"
              value=""
              onChange={e => {
                const n = e.target.value;
                if (n && confirm(`Replace the project with “${n}”? The current state is backed up first.`)) void restore(n);
              }}
            >
              <option value="">Restore a backup…</option>
              {list.map(b => (
                <option key={b.name} value={b.name}>
                  {b.name.replace(/^Review Studio backup /, '').replace(/\.zip$/, '')}
                </option>
              ))}
            </select>
          )}
        </div>
      </fieldset>
      <fieldset>
        <legend>Scrivener: Sync with External Folder</legend>
        <Slot
          purpose="scrivener"
          title="Scrivener’s sync folder"
          note="In Scrivener choose File › Sync › with External Folder, pick a folder and RTF format, then choose the same folder here. Sync in Scrivener, then press Sync with Scrivener; sync again in Scrivener to pull our edits."
        />
        <div className="row2">
          <button className="btn" disabled={!s.scrivener.adapter} onClick={() => void scrivenerRoundTrip({ createNew: scrivNew })}>
            Sync with Scrivener
          </button>
          <label>
            <input type="checkbox" checked={scrivNew} onChange={e => setScrivNew(e.target.checked)} /> also send documents Scrivener doesn’t have yet
          </label>
        </div>
        {s.scrivLast && <p className="note">{s.scrivLast}</p>}
      </fieldset>
      {s.log.length > 0 && <div className="log">{s.log.join('\n')}</div>}
      <div className="acts">
        <button className="btn pri" onClick={closeDialog}>
          Done
        </button>
      </div>
    </>
  );
}
