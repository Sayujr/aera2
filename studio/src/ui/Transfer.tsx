import { useState } from 'react';
import { onClaudeAi } from '../ai/claude';
import { projectWords, store, useStore } from '../store/store';
import { bundleFile, bundleProject, bundleText, existing, FILE_EXT, importBundle, readBundle } from '../store/transfer';
import { walk } from '../model/util';
import { saveBytes } from './files';
import { closeDialog } from './dialogs';
import { LibraryFolderPanel } from './LibraryFolder';
import { scrivFiles, scrivFilesFromZip, scrivToProject } from '../export/scrivIn';
import { putFile } from '../store/blobs';
import { findNode } from '../model/util';

type Bundle = Awaited<ReturnType<typeof readBundle>>;
const CLIP_MAX = 15 * 1024 * 1024; // PDFs on the clipboard, in bytes
const FILE_MAX = 200 * 1024 * 1024;
const mb = (n: number) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB');

/** Copy a project out of this version of Escritoire, or bring one in from another. */
export function Transfer() {
  useStore('lib');
  const [id, setId] = useState(store.project.id);
  const [pdfs, setPdfs] = useState(true);
  const [out, setOut] = useState('');
  const [fallback, setFallback] = useState('');
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState('');
  const [inc, setInc] = useState<Bundle | null>(null);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<{ id: string; msg: string } | null>(null);
  const claude = onClaudeAi();

  const copyOut = async () => {
    setBusy(true);
    setOut('Preparing…');
    setFallback('');
    let text = '';
    const made = (async () => {
      const b = await bundleProject(id, pdfs ? CLIP_MAX : 0);
      text = await bundleText(b);
      const left = b.skipped.length ? ` ${b.skipped.length} PDF${b.skipped.length > 1 ? 's were' : ' was'} left out${pdfs ? ' (too big for the clipboard: save a project file instead)' : ''}.` : '';
      setOut(`Copied “${b.project.name}” (${mb(text.length)}).${left} Now open the other version, choose Projects → Sync between versions, and paste it under “Bring a project in”.`);
      return new Blob([text], { type: 'text/plain' });
    })();
    try {
      // Writing a promise keeps the click's permission while the bundle is made.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': made })]);
      else await navigator.clipboard.writeText(await (await made).text());
    } catch {
      await made.catch(e => setOut(String((e as Error).message ?? e)));
      if (text) {
        setOut('The clipboard was refused here. Select all the text below, copy it, and paste it into the other version.');
        setFallback(text);
      }
    }
    setBusy(false);
  };

  const saveOut = async () => {
    setBusy(true);
    try {
      const b = await bundleProject(id, pdfs ? FILE_MAX : 0);
      const name = b.project.name.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) + FILE_EXT;
      const where = await saveBytes(name, await bundleFile(b).text(), 'application/json');
      if (where) setOut(`Saved ${where}. Open the other version, choose Projects → Sync between versions, and choose this file.`);
    } catch (e) {
      setOut((e as Error).message);
    }
    setBusy(false);
  };

  const read = async (text: string) => {
    setErr('');
    setInc(null);
    setDone(null);
    if (!text.trim()) return;
    try {
      setInc(await readBundle(text));
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const bringIn = async (how: 'replace' | 'copy') => {
    if (!inc) return;
    setBusy(true);
    try {
      const r = await importBundle(inc, how);
      setDone({ id: r.id, msg: `${how === 'copy' ? `Added a copy, “${inc.project.name} (copy)”,` : here ? `Replaced “${inc.project.name}”` : `Added “${inc.project.name}”`}${r.files ? ` with ${r.files} PDF${r.files > 1 ? 's' : ''}` : ''}.` });
      setInc(null);
      setPaste('');
    } catch (e) {
      setErr('Could not bring it in: ' + (e as Error).message);
    }
    setBusy(false);
  };

  /** A Scrivener project (its files, by path) becomes a new project here. */
  const bringScriv = async (files: Map<string, Uint8Array>, fallbackName: string) => {
    setErr('');
    setInc(null);
    setDone(null);
    setBusy(true);
    try {
      const r = scrivToProject(files, fallbackName);
      if (store.library.some(m => m.name === r.project.name)) r.project.name += ' (from Scrivener)';
      for (const f of r.pdfs) {
        const n = findNode(r.project, f.nodeId)?.node;
        if (!n) continue;
        const key = await putFile(new File([f.bytes as BlobPart], f.name, { type: 'application/pdf' }));
        n.file = { type: 'pdf', key, name: f.name, cite: n.title, highlights: [] };
      }
      await store.addProject(r.project);
      const left = r.skipped.length ? ` Not brought in (images, web pages or other files): ${r.skipped.slice(0, 6).join(', ')}${r.skipped.length > 6 ? ` and ${r.skipped.length - 6} more` : ''}.` : '';
      setDone({ id: r.project.id, msg: `Added “${r.project.name}” from Scrivener: ${r.docs} document${r.docs === 1 ? '' : 's'}, ${projectWords(r.project).toLocaleString()} words${r.pdfs.length ? `, ${r.pdfs.length} PDF${r.pdfs.length > 1 ? 's' : ''}` : ''}.${left} Your Scrivener project is unchanged.` });
    } catch (e) {
      setErr('Could not bring it in: ' + (e as Error).message);
    }
    setBusy(false);
  };
  const pickFile = async (f: File) => {
    if (/\.zip$/i.test(f.name)) {
      try {
        await bringScriv(scrivFilesFromZip(new Uint8Array(await f.arrayBuffer())), f.name.replace(/(\.scriv)?\.zip$/i, ''));
      } catch (e) {
        setErr((e as Error).message);
      }
    } else await read(await f.text());
  };
  const pickFolder = async (list: FileList) => {
    try {
      const entries: [string, Uint8Array][] = [];
      for (const f of [...list]) entries.push([(f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, new Uint8Array(await f.arrayBuffer())]);
      await bringScriv(scrivFiles(entries), 'Scrivener project');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const here = inc ? existing(inc) : null;
  let docs = 0;
  if (inc) walk(inc.project.root, n => void (n.kind === 'doc' && docs++));

  return (
    <div className="transfer">
      <p className="hint">
        Each version of Escritoire (the Mac app, Chrome, the phone and claude.ai) keeps its own copy of your writing. A shared library folder keeps them in step by itself; where a version can’t reach the folder, move a project by hand.
      </p>
      <LibraryFolderPanel />
      <section>
        <h3>Or move a project by hand: take it to another version</h3>
        <div className="row2">
          <select value={id} onChange={e => setId(e.target.value)} aria-label="Project to copy" style={{ flex: 1 }}>
            {store.library.map(m => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.id === store.project.id ? ' (open now)' : ''}
              </option>
            ))}
          </select>
          <label className="chk">
            <input type="checkbox" checked={pdfs} onChange={e => setPdfs(e.target.checked)} /> Include PDFs
          </label>
        </div>
        <div className="row2">
          <button className="btn primary" disabled={busy} onClick={copyOut}>
            Copy project
          </button>
          {!claude && (
            <button className="btn" disabled={busy} onClick={saveOut}>
              Save project file…
            </button>
          )}
        </div>
        {out && <p className="msg">{out}</p>}
        {fallback && <textarea className="bundle" readOnly value={fallback} onFocus={e => e.currentTarget.select()} aria-label="Project text to copy" />}
      </section>
      <section>
        <h3>Bring a project in</h3>
        <textarea
          className="bundle"
          placeholder="Paste a copied project here"
          value={paste}
          onChange={e => {
            setPaste(e.target.value);
            void read(e.target.value);
          }}
          aria-label="Paste a copied project"
        />
        <p className="hint">
          A file can be a project saved from Escritoire (.escritoire), or a <b>Scrivener project zipped</b> (.scriv.zip or .zip): on a phone, or from Escritoire’s own Scrivener export, that is how a .scriv travels. It comes in as a new project; nothing here is replaced.
        </p>
        <div className="row2">
          <label className="btn">
            Or choose a file…
            <input
              type="file"
              accept={FILE_EXT + ',.json,application/json,.zip,application/zip'}
              hidden
              onChange={async e => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) await pickFile(f);
              }}
            />
          </label>
          <label className="btn" title="On a computer: choose the .scriv folder itself">
            Choose a Scrivener folder (.scriv)…
            <input
              type="file"
              hidden
              multiple
              {...({ webkitdirectory: '' } as Record<string, string>)}
              onChange={async e => {
                const l = e.target.files;
                if (l?.length) await pickFolder(l);
                e.target.value = '';
              }}
            />
          </label>
        </div>
        {err && <p className="msg bad">{err}</p>}
        {inc && (
          <div className="incoming">
            <p>
              <b>{inc.project.name}</b> · {projectWords(inc.project).toLocaleString()} words · {docs} documents
              {Object.keys(inc.files).length ? ` · ${Object.keys(inc.files).length} PDF${Object.keys(inc.files).length > 1 ? 's' : ''}` : ''} · copied {new Date(inc.exported).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
            </p>
            {inc.skipped.length > 0 && <p className="hint">Not included: {inc.skipped.join(', ')}. Add those PDFs again here if you need them.</p>}
            {here ? (
              <>
                <p className="hint">
                  This project is already here, last changed {new Date(here.modified).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                  {new Date(here.modified) > new Date(inc.exported) ? ', which is later than this copy. Replacing it would lose those changes.' : '.'}
                </p>
                <div className="row2">
                  <button className="btn primary" disabled={busy} onClick={() => bringIn('replace')}>
                    Replace it with this copy
                  </button>
                  <button className="btn" disabled={busy} onClick={() => bringIn('copy')}>
                    Keep both
                  </button>
                </div>
              </>
            ) : (
              <button className="btn primary" disabled={busy} onClick={() => bringIn('replace')}>
                Add project
              </button>
            )}
          </div>
        )}
        {done && (
          <p className="msg">
            {done.msg}{' '}
            <button
              className="btn"
              onClick={async () => {
                await store.switchProject(done.id);
                closeDialog();
              }}
            >
              Open it
            </button>
          </p>
        )}
      </section>
    </div>
  );
}
