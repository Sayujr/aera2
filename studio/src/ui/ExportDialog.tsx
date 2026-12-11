import { useState } from 'react';
import { buildDocx, buildFolderTree, buildScriv, parasToMarkdown, zipFiles } from '../export';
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
  const name = safeName(scope === 'sel' && sel ? sel.title : p.name) || 'Review Studio';
  const nodes = scope === 'sel' && sel ? [sel] : p.root;

  async function build(): Promise<{ files?: OutFile[]; single?: { name: string; data: Uint8Array | string; mime: string } }> {
    if (fmt === 'scriv') return { files: buildScriv(p, { name, nodeIds: scope === 'sel' && sel && !sel.special ? [sel.id] : undefined }) };
    if (fmt === 'rtf-tree') return { files: buildFolderTree(nodes, 'rtf', { root: name }) };
    if (fmt === 'md-tree') return { files: buildFolderTree(nodes, 'md', { root: name }) };
    if (fmt === 'docx') return { single: { name: name + '.docx', data: await buildDocx(nodes, { title: name }), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } };
    const md = scope === 'sel' && sel ? compileMd(nodes, 1) : `# ${name}\n\n` + compileMd(nodes, 2);
    return { single: { name: name + '.md', data: md + '\n', mime: 'text/markdown' } };
  }

  async function run(how: 'folder' | 'download') {
    setErr('');
    setDone('');
    try {
      setBusy('Preparing…');
      const out = await build();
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
      {busy && <p className="note">{busy}</p>}
      {done && <p className="ok">{done}</p>}
      {err && <p className="err">{err}</p>}
      <div className="acts">
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        <button className="btn" disabled={!!busy} onClick={() => run('download')}>
          {tree ? 'Save as .zip' : 'Save file'}
        </button>
        {canPickFolder() && (
          <button className="btn pri" disabled={!!busy} onClick={() => run('folder')}>
            Save into a folder…
          </button>
        )}
      </div>
    </>
  );
}
