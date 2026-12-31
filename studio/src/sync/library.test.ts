import { describe, expect, it } from 'vitest';
import { createMemoryAdapter } from './memoryAdapter';
import { emptyState, syncLibrary, type LibraryHost, type LibraryState } from './library';
import { sampleProject } from './testFixtures';
import type { Project } from '../model/types';
import { plainPara } from '../model/util';
import { metaOf } from '../store/store';
import { mergeProjects } from '../store/merge';

let clock = 0;
const tick = () => new Date(1_700_000_000_000 + ++clock * 1000).toISOString();

/** One "computer": its own projects, files and sync state. */
function machine(name: string) {
  const projects = new Map<string, Project>();
  const blobs = new Map<string, Uint8Array>();
  const state: LibraryState = emptyState();
  const host: LibraryHost = {
    device: name,
    list: () => [...projects.values()].map(p => metaOf(p)),
    load: async id => (projects.has(id) ? structuredClone(projects.get(id)!) : null),
    flush: async () => {},
    add: async p => void projects.set(p.id, { ...structuredClone(p), modified: tick() }),
    merge: async (p, base, when) => {
      const m = mergeProjects(projects.get(p.id)!, p, base, when);
      if (m.changed) projects.set(p.id, { ...structuredClone(m.project), modified: tick() });
      return m;
    },
    remove: async id => projects.delete(id),
    fileBytes: async k => (blobs.has(k) ? (blobs.get(k)!.slice().buffer as ArrayBuffer) : null),
    putFile: async d => {
      const k = name + ':blob:' + blobs.size;
      blobs.set(k, d);
      return k;
    },
  };
  const edit = (id: string, text: string) => {
    const p = projects.get(id)!;
    p.root[0].paras = [plainPara(text)];
    p.modified = tick();
  };
  return { projects, blobs, state, host, edit, sync: (a: ReturnType<typeof createMemoryAdapter>) => syncLibrary(a, host, state) };
}

const newProject = (name: string): Project => ({ ...sampleProject(), id: crypto.randomUUID(), name, modified: tick() });

describe('shared library folder', () => {
  it('carries projects, edits and PDFs between two computers', async () => {
    const folder = createMemoryAdapter();
    const mac = machine('Mac app');
    const web = machine('Chrome');
    const p = newProject('Middlemarch');
    mac.blobs.set('mac:pdf1', new Uint8Array([37, 80, 68, 70]));
    p.root[1].children.push({ ...p.root[0], id: 'pdfnode', title: 'Source.pdf', children: [], file: { type: 'pdf', key: 'mac:pdf1', name: 'Source.pdf', cite: 'X 2000', highlights: [] } });
    mac.projects.set(p.id, p);

    let r = await mac.sync(folder);
    expect(r.wrote).toEqual(['Middlemarch']);
    expect(folder.paths().some(x => x.startsWith('pdfs/'))).toBe(true);

    r = await web.sync(folder);
    expect(r.added).toEqual(['Middlemarch']);
    const there = web.projects.get(p.id)!;
    const key = there.root[1].children.at(-1)!.file!.key;
    expect([...web.blobs.get(key)!]).toEqual([37, 80, 68, 70]);

    // Nothing to do the second time.
    r = await web.sync(folder);
    expect(r.wrote.length + r.took.length + r.added.length).toBe(0);

    web.edit(p.id, 'written in Chrome');
    expect((await web.sync(folder)).wrote).toEqual(['Middlemarch']);
    expect((await mac.sync(folder)).took).toEqual(['Middlemarch']);
    expect(mac.projects.get(p.id)!.root[0].paras[0].runs[0].text).toBe('written in Chrome');
    // The PDF keeps the Mac's own key.
    expect(mac.projects.get(p.id)!.root[1].children.at(-1)!.file!.key).toBe('mac:pdf1');
  });

  it('combines a project changed in two places: one project, the twice-changed document side by side', async () => {
    const folder = createMemoryAdapter();
    const mac = machine('Mac app');
    const web = machine('Chrome');
    const p = newProject('Essay');
    mac.projects.set(p.id, p);
    await mac.sync(folder);
    await web.sync(folder);
    mac.edit(p.id, 'mac words');
    web.edit(p.id, 'chrome words');
    await mac.sync(folder);
    const r = await web.sync(folder);
    expect(r.conflicts).toEqual(['Essay']);
    expect([...web.projects.values()].map(x => x.name)).toEqual(['Essay']);
    const here = web.projects.get(p.id)!;
    expect(here.root[0].paras[0].runs[0].text).toBe('chrome words');
    const texts: string[] = [];
    const titles: string[] = [];
    const visit = (ns: Project['root']) =>
      ns.forEach(n => {
        if (n.paras[0]?.runs[0]?.text === 'mac words') {
          texts.push('mac words');
          titles.push(n.title);
        }
        visit(n.children);
      });
    visit(here.root);
    expect(texts).toEqual(['mac words']);
    expect(titles[0]).toContain('from another device');
    // The Mac then takes the combined project; no copies of the project anywhere.
    const r2 = await mac.sync(folder);
    expect(r2.took).toEqual(['Essay']);
    expect(mac.projects.size).toBe(1);
    expect((await web.sync(folder)).wrote.length + (await mac.sync(folder)).took.length).toBe(0);
  });

  it('different documents changed in two places are simply combined', async () => {
    const folder = createMemoryAdapter();
    const mac = machine('Mac app');
    const web = machine('Chrome');
    const p = newProject('Thesis');
    mac.projects.set(p.id, p);
    await mac.sync(folder);
    await web.sync(folder);
    mac.edit(p.id, 'mac changed the first');
    const w = web.projects.get(p.id)!;
    w.root[1].paras = [plainPara('chrome changed the second')];
    w.modified = tick();
    await mac.sync(folder);
    const r = await web.sync(folder);
    expect(r.merged).toEqual(['Thesis']);
    expect(r.conflicts).toEqual([]);
    await mac.sync(folder);
    for (const m of [mac, web]) {
      const q = m.projects.get(p.id)!;
      expect(q.root[0].paras[0].runs[0].text).toBe('mac changed the first');
      expect(q.root[1].paras[0].runs[0].text).toBe('chrome changed the second');
    }
  });

  it('a delete travels, but never destroys the file', async () => {
    const folder = createMemoryAdapter();
    const mac = machine('Mac app');
    const web = machine('Chrome');
    const p = newProject('Old draft');
    mac.projects.set(p.id, p);
    await mac.sync(folder);
    await web.sync(folder);
    web.projects.delete(p.id);
    const r = await web.sync(folder);
    expect(r.movedAway).toEqual(['Old draft']);
    expect(folder.paths()).toContain(`removed/${p.id}.escritoire`);
    expect((await mac.sync(folder)).deletedHere).toEqual(['Old draft']);
    expect(mac.projects.has(p.id)).toBe(false);
  });

  it('a project changed here comes back if another version deleted it', async () => {
    const folder = createMemoryAdapter();
    const mac = machine('Mac app');
    const web = machine('Chrome');
    const p = newProject('Keep me');
    mac.projects.set(p.id, p);
    await mac.sync(folder);
    await web.sync(folder);
    web.projects.delete(p.id);
    await web.sync(folder);
    mac.edit(p.id, 'still working on it');
    const r = await mac.sync(folder);
    expect(r.wrote).toEqual(['Keep me']);
    expect((await web.sync(folder)).added).toEqual(['Keep me']);
  });

  it('a project already on both sides and the same is not duplicated', async () => {
    const folder = createMemoryAdapter();
    const mac = machine('Mac app');
    const web = machine('Chrome');
    const p = newProject('Same');
    mac.projects.set(p.id, structuredClone(p));
    web.projects.set(p.id, structuredClone(p));
    await mac.sync(folder);
    const r = await web.sync(folder);
    expect(r.conflicts.length + r.added.length).toBe(0);
    expect(web.projects.size).toBe(1);
  });

  it('a folder that can’t be read, or has gone empty, deletes nothing', async () => {
    const folder = createMemoryAdapter();
    const mac = machine('Mac app');
    for (const n of ['One', 'Two', 'Three']) {
      const p = newProject(n);
      mac.projects.set(p.id, p);
    }
    await mac.sync(folder);
    const broken = { ...folder, list: async () => Promise.reject(new Error('EIO')) };
    await expect(syncLibrary(broken, mac.host, mac.state)).rejects.toThrow(/can’t be read/);
    await expect(syncLibrary(createMemoryAdapter(), mac.host, mac.state)).rejects.toThrow(/looks empty/);
    expect(mac.projects.size).toBe(3);
    // One file missing, with no sign of a delete: kept here, and written again after a while.
    const id = [...mac.projects.keys()][0];
    await folder.remove(`projects/${id}.escritoire`);
    const r = await mac.sync(folder);
    expect(r.deletedHere).toEqual([]);
    expect(r.errors[0]).toMatch(/missing/);
    await syncLibrary(folder, mac.host, mac.state, undefined, Date.now() + 11 * 60000);
    expect(await folder.exists(`projects/${id}.escritoire`)).toBe(true);
    expect(mac.projects.size).toBe(3);
  });

  it('a half-arrived file is left alone until it is whole', async () => {
    const folder = createMemoryAdapter();
    const mac = machine('Mac app');
    const web = machine('claude.ai app');
    const p = newProject('Thesis');
    mac.projects.set(p.id, p);
    await mac.sync(folder);
    await web.sync(folder);
    mac.edit(p.id, 'the mac’s chapter');
    await mac.sync(folder);
    const path = `projects/${p.id}.escritoire`;
    const whole = await folder.read(path);
    await folder.write(path, whole.slice(0, whole.length / 2));
    const w = web.projects.get(p.id)!;
    w.root[1].paras = [plainPara('web words')];
    w.modified = tick();
    await web.sync(folder);
    expect((await folder.read(path)).length).toBe(Math.floor(whole.length / 2));
    await folder.write(path, whole);
    await web.sync(folder);
    await mac.sync(folder);
    for (const m of [mac, web]) {
      expect(m.projects.get(p.id)!.root[0].paras[0].runs[0].text).toBe('the mac’s chapter');
      expect(m.projects.get(p.id)!.root[1].paras[0].runs[0].text).toBe('web words');
    }
  });

  it('a cloud service’s “(1)” copy is put together with its project, never in place of it', async () => {
    const folder = createMemoryAdapter();
    const mac = machine('Mac app');
    const p = newProject('Thesis');
    mac.projects.set(p.id, p);
    await mac.sync(folder);
    const doc = JSON.parse(new TextDecoder().decode(await folder.read(`projects/${p.id}.escritoire`)));
    doc.project.root[1].paras = [plainPara('only in the copy')];
    await folder.write(`projects/${p.id} (1).escritoire`, JSON.stringify(doc));
    mac.edit(p.id, 'mac words');
    await mac.sync(folder);
    expect(mac.projects.size).toBe(1);
    const q = mac.projects.get(p.id)!;
    expect(q.root[0].paras[0].runs[0].text).toBe('mac words');
    expect(q.root[1].paras[0].runs[0].text).toBe('only in the copy');
    expect((await folder.list('projects')).map(e => e.name)).toEqual([`${p.id}.escritoire`]);
  });
});
