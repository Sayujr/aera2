import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GHOST, makeProject } from './testFixtures';

// The exporters are written concurrently in src/export/; mock them so these tests don't depend on them.
vi.mock('../export/html', () => ({
  parasToHtml: (paras: any[]) => paras.map(p => `<p>${p.runs.map((r: any) => (r.i ? `<em>${r.text}</em>` : r.b ? `<strong>${r.text}</strong>` : r.text)).join('')}${p.ghost}</p>`).join(''),
  compileHtml: (nodes: any[], opts: any) => `<h1>${opts.title}</h1>${JSON.stringify(nodes)}|titlesAsHeadings=${opts.titlesAsHeadings}`,
}));
const docxFail = vi.hoisted(() => ({ once: false }));
vi.mock('../export/docx', () => ({
  buildDocx: async (nodes: any[], opts: any) => {
    if (docxFail.once) { docxFail.once = false; throw new Error('boom'); }
    return new TextEncoder().encode(`DOCX:${opts.title}:${JSON.stringify(nodes)}`);
  },
}));
vi.mock('../export/scriv', () => ({
  buildScriv: (project: any, opts: any) => [{ path: `${opts.name}.scriv/x.json`, data: JSON.stringify({ project, ids: opts.nodeIds }) }],
}));
vi.mock('../export/zip', () => ({
  zipFiles: (files: any[]) => new TextEncoder().encode(`ZIP:${files.map(f => f.path + '=' + f.data).join(';')}`),
}));
vi.mock('./auth', () => ({ getAccessToken: vi.fn(async () => 'tok') }));

import { sendToDrive } from './send';

interface FakeFile { id: string; name: string; mimeType: string; parents: string[]; content?: string; contentType?: string }

/** A tiny in-memory Drive behind a mocked fetch. */
function fakeDrive() {
  const files: FakeFile[] = [];
  const bodies: string[] = [];
  let next = 0;
  const fetch = vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const body = init.body == null ? '' : typeof init.body === 'string' ? init.body : new TextDecoder().decode(init.body);
    bodies.push(body);
    const out = (f: FakeFile) => new Response(JSON.stringify({ id: f.id, name: f.name, mimeType: f.mimeType, webViewLink: `https://drive.test/${f.id}` }), { status: 200 });
    if (url.pathname === '/drive/v3/files' && (init.method ?? 'GET') === 'GET') {
      const q = url.searchParams.get('q')!;
      const name = q.match(/name = '((?:[^'\\]|\\.)*)'/)![1].replace(/\\(.)/g, '$1');
      const parent = q.match(/'([^']+)' in parents/)![1];
      return new Response(JSON.stringify({ files: files.filter(f => f.name === name && f.parents.includes(parent) && f.mimeType.endsWith('folder')) }));
    }
    if (url.pathname === '/drive/v3/files') {
      const meta = JSON.parse(body);
      const f: FakeFile = { id: `id${++next}`, name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? ['root'] };
      files.push(f);
      return out(f);
    }
    if (url.pathname === '/upload/drive/v3/files' && url.searchParams.get('uploadType') === 'multipart') {
      const boundary = new Headers(init.headers).get('Content-Type')!.split('boundary=')[1];
      const parts = body.split(`--${boundary}`);
      const meta = JSON.parse(parts[1].split('\r\n\r\n')[1]);
      const [head, ...rest] = parts[2].split('\r\n\r\n');
      const f: FakeFile = {
        id: `id${++next}`, name: meta.name, mimeType: meta.mimeType ?? head.match(/Content-Type: (.*)/)![1],
        parents: meta.parents, content: rest.join('\r\n\r\n').replace(/\r\n$/, ''), contentType: head.match(/Content-Type: (.*)/)![1],
      };
      files.push(f);
      return out(f);
    }
    return new Response('{}', { status: 404 });
  });
  /** Paths like "Review Studio/x/Part One/Chapter 1 [doc]". */
  const tree = () => {
    const pathOf = (f: FakeFile): string => {
      const p = files.find(x => x.id === f.parents[0]);
      return (p ? pathOf(p) + '/' : '') + f.name;
    };
    return files.map(f => `${pathOf(f)}${f.mimeType.endsWith('folder') ? '/' : f.mimeType === 'application/vnd.google-apps.document' ? ' [gdoc]' : ` [${f.mimeType}]`}`);
  };
  return { fetch, files, bodies, tree };
}

let drive: ReturnType<typeof fakeDrive>;
const now = new Date(2026, 11, 11, 14, 30);
beforeEach(() => {
  drive = fakeDrive();
  vi.stubGlobal('fetch', drive.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe('sendToDrive', () => {
  it('mode docs: recreates the tree as folders + Google Docs; a doc with children becomes a folder', async () => {
    const { project, part } = makeProject();
    const progress: [number, number, string][] = [];
    const res = await sendToDrive(project, [part.id], { kind: 'docs' }, { now, onProgress: (d, t, l) => progress.push([d, t, l]) });
    const X = 'Review Studio/Part One — 2026-12-11 14:30';
    expect(drive.tree()).toEqual([
      'Review Studio/',
      `${X}/`,
      `${X}/Part One/`,
      `${X}/Part One/Chapter 1 [gdoc]`,
      `${X}/Part One/Chapter 2/`,
      `${X}/Part One/Chapter 2/Chapter 2 [gdoc]`,
      `${X}/Part One/Chapter 2/Scene- A [gdoc]`,
    ]);
    const ch1 = drive.files.find(f => f.name === 'Chapter 1')!;
    expect(ch1.contentType).toBe('text/html');
    expect(ch1.content).toContain('<meta charset="utf-8">');
    expect(ch1.content).toContain('<em>italic</em><strong> bold</strong>');
    expect(res.folderLink).toBe(`https://drive.test/${drive.files[1].id}`);
    expect(res.files.map(f => f.name)).toEqual(['Chapter 1', 'Chapter 2', 'Scene- A']);
    expect(res.files[0].link).toMatch(/^https:\/\/drive\.test\//);
    expect(progress[0]).toEqual([0, 7, 'Connecting to Google Drive…']);
    expect(progress.at(-1)).toEqual([7, 7, 'Scene- A']);
  });

  it('never sends ghost text in any mode', async () => {
    const { project, part, ch1 } = makeProject();
    const modes = [{ kind: 'docs' }, { kind: 'compiled' }, { kind: 'files', format: 'md' }, { kind: 'files', format: 'docx' }, { kind: 'files', format: 'docx', single: true }, { kind: 'files', format: 'scriv' }] as const;
    for (const m of modes) await sendToDrive(project, [part.id], m, { now });
    expect(drive.bodies.length).toBeGreaterThan(10);
    for (const b of drive.bodies) expect(b).not.toContain(GHOST);
    expect(ch1.paras[0].ghost).toBe(GHOST); // the project itself is untouched
  });

  it('reuses the root folder and makes a new export folder each time', async () => {
    const { project, ch1 } = makeProject();
    await sendToDrive(project, [ch1.id], { kind: 'docs' }, { now });
    await sendToDrive(project, [ch1.id], { kind: 'docs' }, { now });
    const t = drive.tree();
    expect(t.filter(p => p === 'Review Studio/')).toHaveLength(1);
    expect(t.filter(p => p === 'Review Studio/Chapter 1 — 2026-12-11 14:30/')).toHaveLength(2);
  });

  it('honours rootFolderName', async () => {
    const { project, ch1 } = makeProject();
    await sendToDrive(project, [ch1.id], { kind: 'docs' }, { now, rootFolderName: "Writer's Backups" });
    expect(drive.tree()[0]).toBe("Writer's Backups/");
  });

  it('mode compiled: one Google Doc built with titles as headings', async () => {
    const { project, part } = makeProject();
    const res = await sendToDrive(project, [part.id], { kind: 'compiled', title: 'Draft 3' }, { now });
    expect(drive.tree().slice(2)).toEqual(['Review Studio/Part One — 2026-12-11 14:30/Draft 3 [gdoc]']);
    expect(drive.files[2].content).toContain('<h1>Draft 3</h1>');
    expect(drive.files[2].content).toContain('titlesAsHeadings=true');
    expect(res.files).toHaveLength(1);
  });

  it('mode files: md tree, single docx, and zipped scriv as plain files', async () => {
    const { project, part } = makeProject();
    await sendToDrive(project, [part.id], { kind: 'files', format: 'md' }, { now });
    expect(drive.tree().filter(p => p.endsWith(']'))).toEqual([
      'Review Studio/Part One — 2026-12-11 14:30/Part One/Chapter 1.md [text/markdown]',
      'Review Studio/Part One — 2026-12-11 14:30/Part One/Chapter 2/Chapter 2.md [text/markdown]',
      'Review Studio/Part One — 2026-12-11 14:30/Part One/Chapter 2/Scene- A.md [text/markdown]',
    ]);
    expect(drive.files.find(f => f.name === 'Chapter 1.md')!.content).toBe('It was a dark night.\n\n*italic* **bold**\n');

    drive = fakeDrive();
    vi.stubGlobal('fetch', drive.fetch);
    await sendToDrive(project, [part.id], { kind: 'files', format: 'docx', single: true }, { now });
    expect(drive.tree().slice(2)).toEqual(['Review Studio/Part One — 2026-12-11 14:30/Part One.docx [application/vnd.openxmlformats-officedocument.wordprocessingml.document]']);

    drive = fakeDrive();
    vi.stubGlobal('fetch', drive.fetch);
    await sendToDrive(project, [part.id], { kind: 'files', format: 'scriv' }, { now });
    expect(drive.tree().slice(2)).toEqual(['Review Studio/Part One — 2026-12-11 14:30/yesteryear.scriv.zip [application/zip]']);
    expect(drive.files[2].content).toMatch(/^ZIP:yesteryear\.scriv\/x\.json=/);
    expect(drive.files[2].content).toContain(`"ids":["${part.id}"]`);
  });

  it('skips the Trash and anything in it; multiple selections use the project name', async () => {
    const { project, ch1, trash, trashed } = makeProject();
    await expect(sendToDrive(project, [trash.id, trashed.id], { kind: 'docs' }, { now })).rejects.toMatchObject({ code: 'nothing_to_send' });
    expect(drive.fetch).not.toHaveBeenCalled();
    await sendToDrive(project, [ch1.id, trashed.id, 'missing'], { kind: 'docs' }, { now });
    expect(drive.tree()).toEqual(['Review Studio/', 'Review Studio/Chapter 1 — 2026-12-11 14:30/', 'Review Studio/Chapter 1 — 2026-12-11 14:30/Chapter 1 [gdoc]']);
  });

  it('a descendant selected with its ancestor is sent once; several roots go under the project name', async () => {
    const { project, part, ch1, research } = makeProject();
    await sendToDrive(project, [ch1.id, part.id, research.id], { kind: 'docs' }, { now });
    const t = drive.tree();
    expect(t[1]).toBe('Review Studio/yesteryear — 2026-12-11 14:30/');
    expect(t.filter(p => p.endsWith('Chapter 1 [gdoc]'))).toHaveLength(1);
    expect(t).toContain('Review Studio/yesteryear — 2026-12-11 14:30/Research/Notes [gdoc]');
  });

  it('numbered: keeps binder order in Drive\'s alphabetical listing', async () => {
    const { project, part } = makeProject();
    await sendToDrive(project, [part.id], { kind: 'docs' }, { now, numbered: true });
    expect(drive.tree().slice(2).map(p => p.split('14:30/')[1])).toEqual(['01 Part One/', '01 Part One/01 Chapter 1 [gdoc]', '01 Part One/02 Chapter 2/', '01 Part One/02 Chapter 2/00 Chapter 2 [gdoc]', '01 Part One/02 Chapter 2/01 Scene- A [gdoc]']);
  });

  it('stops when aborted', async () => {
    const { project, part } = makeProject();
    const ac = new AbortController();
    const p = sendToDrive(project, [part.id], { kind: 'docs' }, { now, signal: ac.signal, onProgress: d => d === 2 && ac.abort() });
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
    expect(drive.files.length).toBe(2);
  });

  it('wraps exporter failures as export_failed', async () => {
    docxFail.once = true;
    const { project, ch1 } = makeProject();
    await expect(sendToDrive(project, [ch1.id], { kind: 'files', format: 'docx' }, { now })).rejects.toMatchObject({ code: 'export_failed', message: expect.stringContaining('boom') });
  });
});
