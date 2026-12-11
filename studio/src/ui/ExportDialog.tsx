import { useEffect, useState } from 'react';
import { onClaudeAi } from '../ai/claude';
import { desktop, desktopFolder } from '../ai/desktop';
import { buildDocx, buildFolderTree, buildScriv, compileHtml, parasToMarkdown, zipFiles } from '../export';
import type { BinderNode, OutFile } from '../model/types';
import { safeName } from '../sync/adapter';
import { store } from '../store/store';
import { canPickFolder, pickAnyFolder, saveBytes, writeFiles } from './files';
import { closeDialog } from './dialogs';

type Format = 'scriv' | 'rtf-tree' | 'md-tree' | 'docx' | 'md';

const FORMATS: { id: Format; label: string; note: string }[] = [
  {
    id: 'scriv',
    label: 'Scrivener project (.scriv)',
    note: 'Opens directly in Scrivener 3: binder nesting, titles, text with headings and italics, synopses, notes, labels and compile settings.',
  },
  {
    id: 'rtf-tree',
    label: 'Folder of RTF files, for Scrivener’s File › Import › Files',
    note: 'Folders mirror the binder; numbers keep the order. A document with sub-documents becomes a folder whose own text is “00 Title”.',
  },
  { id: 'md-tree', label: 'Folder of Markdown files', note: 'The same folder tree in plain text, for Obsidian, iA Writer or any editor.' },
  { id: 'docx', label: 'One Word file (.docx)', note: 'Everything compiled in binder order, with titles as headings.' },
  { id: 'md', label: 'One Markdown file (.md)', note: 'Everything compiled in binder order, with titles as headings.' },
];

function compileMd(nodes: BinderNode[], depth = 1): string {
  const out: string[] = [];
  for (const n of nodes) {
    if (n.special === 'trash') continue;
    if (n.includeInCompile && !n.special) out.push('#'.repeat(Math.min(6, depth)) + ' ' + n.title);
    const body = parasToMarkdown(n.paras.map(p => (p.level ? { ...p, level: Math.min(3, p.level + depth) as 1 | 2 | 3 } : p)));
    if (n.includeInCompile && body.trim()) out.push(body);
    out.push(compileMd(n.children, n.special ? depth : depth + 1));
  }
  return out.filter(Boolean).join('\n\n');
}

export function ExportDialog({ nodeId }: { nodeId?: string }) {
  const sel = nodeId ? store.node(nodeId) : null;
  const [scope, setScope] = useState<'sel' | 'all'>(sel && sel.special !== 'trash' ? 'sel' : 'all');
  const [fmt, setFmt] = useState<Format>('scriv');
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState('');
  const [err, setErr] = useState('');
  const p = store.project;
  const name = safeName(scope === 'sel' && sel ? sel.title : p.name) || 'Escritoire';
  // On claude.ai: files only in the installed desktop app; in a browser, copy instead.
  const claude = onClaudeAi();
  const [dfs, setDfs] = useState<Awaited<ReturnType<typeof desktop>>>(null);
  const [inst, setInst] = useState('');
  const [dest, setDest] = useState(() => localStorage.getItem('escritoire:export-dir') || '~/Documents/Escritoire');
  const [lastPath, setLastPath] = useState('');
  useEffect(() => {
    if (!claude) return;
    void desktop().then(async d => {
      setDfs(d);
      if (!d?.fs) setInst((await d?.install?.state().catch(() => '')) ?? '');
    });
  }, [claude]);
  const nodes = scope === 'sel' && sel ? [sel] : p.root;

  async function build(): Promise<{ files?: OutFile[]; single?: { name: string; data: Uint8Array | string; mime: string } }> {
    if (fmt === 'scriv') return { files: buildScriv(p, { name, nodeIds: scope === 'sel' && sel && !sel.special ? [sel.id] : undefined }) };
    if (fmt === 'rtf-tree') return { files: buildFolderTree(nodes, 'rtf', { root: name }) };
    if (fmt === 'md-tree') return { files: buildFolderTree(nodes, 'md', { root: name }) };
    if (fmt === 'docx') return { single: { name: name + '.docx', data: await buildDocx(nodes, { title: name }), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } };
    const md = scope === 'sel' && sel ? compileMd(nodes, 1) : `# ${name}\n\n` + compileMd(nodes, 2);
    return { single: { name: name + '.md', data: md + '\n', mime: 'text/markdown' } };
  }

  async function copy(kind: 'rich' | 'md') {
    setErr('');
    setDone('');
    const md = scope === 'sel' && sel ? compileMd(nodes, 1) : `# ${name}\n\n` + compileMd(nodes, 2);
    try {
      if (kind === 'rich' && typeof ClipboardItem !== 'undefined') {
        const html = compileHtml(nodes, { title: scope === 'sel' ? undefined : name });
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([md], { type: 'text/plain' }) })]);
        setDone('Copied with headings and italics. Paste it into Word, Google Docs, Pages or Scrivener.');
      } else {
        await navigator.clipboard.writeText(md);
        setDone('Copied as Markdown.');
      }
    } catch {
      setErr('The clipboard was refused. Click the button again.');
    }
  }

  async function run(how: 'folder' | 'download') {
    setErr('');
    setDone('');
    try {
      setBusy('Preparing…');
      const out = await build();
      if (claude && dfs?.fs) {
        // Installed claude.ai app: write straight into the folder named in the box.
        const base = dest.trim() || '~/Documents/Escritoire';
        localStorage.setItem('escritoire:export-dir', base);
        const f = desktopFolder(dfs.fs, base);
        const files = out.single ? [{ path: out.single.name, data: out.single.data }] : out.files!;
        await writeFiles(f, files, (d, t) => setBusy(`Writing ${d} of ${t} files…`));
        const top = files[0]?.path.split('/')[0] ?? name;
        setLastPath(`${base.replace(/\/+$/, '')}/${top}`);
        setDone(`Saved “${top}” in ${base}` + (fmt === 'scriv' ? '. Double-click it to open in Scrivener.' : '.'));
        return;
      }
      if (out.single) {
        if (how === 'folder') {
          const f = await pickAnyFolder('Choose where to save the export');
          if (!f) return setBusy('');
          await f.adapter.write(out.single.name, out.single.data);
          setDone(`Saved ${out.single.name} in ${f.label}`);
        } else {
          const where = await saveBytes(out.single.name, out.single.data, out.single.mime);
          if (where) setDone(`Saved ${where}`);
        }
      } else if (out.files) {
        if (how === 'folder') {
          const f = await pickAnyFolder('Choose where to save the export');
          if (!f) return setBusy('');
          await writeFiles(f.adapter, out.files, (d, t) => setBusy(`Writing ${d} of ${t} files…`));
          const top = out.files[0]?.path.split('/')[0] ?? name;
          setDone(`Saved “${top}” in ${f.label}` + (fmt === 'scriv' ? '. Double-click it to open in Scrivener.' : '.'));
        } else {
          const zipName = fmt === 'scriv' ? `${name}.scriv.zip` : `${name}.zip`;
          const where = await saveBytes(zipName, zipFiles(out.files), 'application/zip');
          if (where) setDone(`Saved ${where}` + (fmt === 'scriv' ? '. Unzip it and double-click the .scriv to open in Scrivener.' : '.'));
        }
      }
    } catch (e) {
      setErr((e as Error).message || String(e));
    } finally {
      setBusy('');
    }
  }

  const tree = fmt === 'scriv' || fmt === 'rtf-tree' || fmt === 'md-tree';
  return (
    <>
      <h2>Export</h2>
      <p className="sub">Faded text is never exported, only what you’ve written.</p>
      <fieldset>
        <legend>What</legend>
        {sel && sel.special !== 'trash' && (
          <label className="opt">
            <input type="radio" name="scope" checked={scope === 'sel'} onChange={() => setScope('sel')} />
            <span>
              “{sel.title}”{sel.children.length ? ' and everything inside it' : ''}
            </span>
          </label>
        )}
        <label className="opt">
          <input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} />
          <span>The whole project “{p.name}”</span>
        </label>
      </fieldset>
      <fieldset>
        <legend>As</legend>
        {FORMATS.map(f => (
          <label key={f.id} className="opt">
            <input type="radio" name="fmt" checked={fmt === f.id} onChange={() => setFmt(f.id)} />
            <span>{f.label}</span>
            <small>{f.note}</small>
          </label>
        ))}
      </fieldset>
      {fmt === 'scriv' && (
        <p className="note">
          Keep live Scrivener projects outside Google Drive and Dropbox-style sync folders: Literature &amp; Latte warns that syncing an open project can damage it. Zipped copies are safe
          anywhere.
        </p>
      )}
      {claude && dfs?.fs && (
        <label className="opt">
          <span>Save into this folder on your computer</span>
          <input type="text" value={dest} onChange={e => setDest(e.target.value)} aria-label="Folder to save into" />
          <small>The first time, the app asks to allow access to your files.</small>
        </label>
      )}
      {claude && !dfs?.fs && (
        <p className="note">
          claude.ai can’t save files from a web page. To save a .scriv, Word or Markdown file, open Escritoire as a desktop app
          {inst === 'available' || inst === 'installed' ? ' (button below)' : ' (Install as app, from the Claude desktop app)'}, or move the project to the Mac app or the browser version (Projects → Move between versions). Copying works here.
        </p>
      )}
      {busy && <p className="note">{busy}</p>}
      {done && <p className="ok">{done}</p>}
      {err && <p className="err">{err}</p>}
      <div className="acts">
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        <button className="btn" disabled={!!busy} onClick={() => copy('md')} title="Plain text with # headings and *italics*">
          Copy as Markdown
        </button>
        <button className="btn" disabled={!!busy} onClick={() => copy('rich')} title="Keeps headings and italics when pasted into Word, Google Docs or Pages">
          Copy formatted
        </button>
        {claude && !dfs?.fs && inst === 'available' && (
          <button className="btn pri" onClick={() => void dfs?.install?.request().then(s => setInst(s === 'installed' ? 'installed' : inst))}>
            Install as app
          </button>
        )}
        {claude && !dfs?.fs && inst === 'installed' && dfs?.install?.open && (
          <button className="btn pri" onClick={() => void dfs?.install?.open?.()}>
            Open the app
          </button>
        )}
        {claude && dfs?.fs && lastPath && dfs.shell && (
          <button className="btn" onClick={() => void dfs.shell!.showItemInFolder(lastPath).catch(() => {})}>
            Show in Finder
          </button>
        )}
        {claude && dfs?.fs && (
          <button className="btn pri" disabled={!!busy} onClick={() => run('folder')}>
            Save
          </button>
        )}
        {!claude && (
          <button className="btn" disabled={!!busy} onClick={() => run('download')}>
            {tree ? 'Save as .zip' : 'Save file'}
          </button>
        )}
        {!claude && canPickFolder() && (
          <button className="btn pri" disabled={!!busy} onClick={() => run('folder')}>
            Save into a folder…
          </button>
        )}
      </div>
    </>
  );
}
