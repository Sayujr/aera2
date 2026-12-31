import { useEffect, useState } from 'react';
import { onClaudeAi } from '../ai/claude';
import { desktop, desktopFolder } from '../ai/desktop';
import { buildDocx, buildFolderTree, buildScriv, compileHtml, parasToMarkdown, zipFiles } from '../export';
import { guardNodes } from '../guard/check';
import { prepare, worksIn, type Ready } from '../export/prepare';
import { notesOf } from '../export/common';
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

function compileMd(nodes: BinderNode[], depth = 1, seen = { notes: 0 }): string {
  const out: string[] = [];
  for (const n of nodes) {
    if (n.special === 'trash') continue;
    if (n.includeInCompile && !n.special) out.push('#'.repeat(Math.min(6, depth)) + ' ' + n.title);
    const body = parasToMarkdown(n.paras.map(p => (p.level ? { ...p, level: Math.min(3, p.level + depth) as 1 | 2 | 3 } : p)), seen.notes);
    if (n.includeInCompile) seen.notes += notesOf(n.paras).length;
    if (n.includeInCompile && body.trim()) out.push(body);
    out.push(compileMd(n.children, n.special ? depth : depth + 1, seen));
  }
  return out.filter(Boolean).join('\n\n');
}

const hasNotes = (n: BinderNode): boolean => n.special !== 'trash' && (notesOf(n.paras).length > 0 || n.children.some(hasNotes));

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
  const raw = scope === 'sel' && sel ? [sel] : p.root;
  const works = worksIn(raw).length;
  const [refs, setRefs] = useState(true);

  /** Names checked, citations made up, the reference list added. Null: the writer said no. */
  async function ready(where = 'this export'): Promise<Ready | null> {
    const hide = await guardNodes(raw, where);
    return hide && prepare(p, scope === 'sel' && sel ? [sel.id] : null, { refs: refs && works > 0, hide });
  }
  const mdOf = (r: Ready) => (scope === 'sel' && sel ? compileMd(r.nodes, 1) : `# ${name}\n\n` + compileMd(r.nodes, 2));

  async function build(r: Ready): Promise<{ files?: OutFile[]; single?: { name: string; data: Uint8Array | string; mime: string } }> {
    if (fmt === 'scriv') return { files: buildScriv(r.project, { name, nodeIds: scope === 'sel' && sel && !sel.special ? r.ids : undefined }) };
    if (fmt === 'rtf-tree') return { files: buildFolderTree(r.nodes, 'rtf', { root: name }) };
    if (fmt === 'md-tree') return { files: buildFolderTree(r.nodes, 'md', { root: name }) };
    if (fmt === 'docx') return { single: { name: name + '.docx', data: await buildDocx(r.nodes, { title: name }), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } };
    const md = mdOf(r);
    return { single: { name: name + '.md', data: md + '\n', mime: 'text/markdown' } };
  }

  async function copy(kind: 'rich' | 'md') {
    setErr('');
    setDone('');
    try {
      const r = await ready('this copy');
      if (!r) return;
      const md = mdOf(r);
      if (kind === 'rich' && typeof ClipboardItem !== 'undefined') {
        const html = compileHtml(r.nodes, { title: scope === 'sel' ? undefined : name });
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
      const r = await ready();
      if (!r) return;
      const out = await build(r);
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
      {works > 0 && (
        <label className="opt">
          <input type="checkbox" checked={refs} onChange={e => setRefs(e.target.checked)} />
          <span>
            Add the reference list at the end ({works} work{works === 1 ? '' : 's'})
          </span>
        </label>
      )}
      {fmt === 'scriv' && raw.some(hasNotes) && <p className="note">In the .scriv, footnotes are written in the text as [Footnote: …]. Word, RTF and Markdown files have real footnotes.</p>}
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
          {inst === 'available' || inst === 'installed' ? ' (button below)' : ' (Install as app, from the Claude desktop app)'}, or move the project to the Mac app or the browser version (Projects → Sync between versions). Copying works here.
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
