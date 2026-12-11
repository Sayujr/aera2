import { describe, expect, it } from 'vitest';
import type { BinderNode, Para } from '../model/types';
import { canonicalContent, parseExternalSyncMap, parseSyncFileName, renderSyncContent, scrivSyncPlan, type ExternalFile, type SyncState } from './scrivSync';
import { GHOST_MARKER, makeFixtureProject } from './fixtures';

const CH1 = '0A1B2C3D-0000-4000-8000-000000000011';
const CH2 = '0A1B2C3D-0000-4000-8000-000000000020';
const SC21 = '0A1B2C3D-0000-4000-8000-000000000021';
const CUT = '0A1B2C3D-0000-4000-8000-000000000030';
const NOTE = '0A1B2C3D-0000-4000-8000-000000000040';

const find = (nodes: BinderNode[], id: string): BinderNode => {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = (() => { try { return find(n.children, id); } catch { return null; } })();
    if (hit) return hit;
  }
  throw new Error(`no ${id}`);
};

/** The sync folder as Scrivener would have written it for the fixture (sync numbers 1-5). */
function scrivenerFolder(nodes: BinderNode[]): ExternalFile[] {
  const r = (id: string) => renderSyncContent(find(nodes, id).paras, 'rtf');
  return [
    { path: 'Draft/001 Chapter One- Arrival [1].rtf', data: r(CH1) },
    { path: 'Draft/002 Chapter Two [2].rtf', data: r(CH2) },
    { path: 'Draft/003 Scene 2.1 [3].rtf', data: r(SC21) },
    { path: 'Draft/004 Cut Scene [4].rtf', data: r(CUT) },
    { path: 'Notes/001 Notes on Colombia [5].rtf', data: r(NOTE) },
    { path: '.DS_Store', data: new Uint8Array([0]) },
  ];
}
const syncMap = new Map<number, string>([[1, CH1], [2, CH2], [3, SC21], [4, CUT], [5, NOTE]]);

function linkedState(): { nodes: BinderNode[]; files: ExternalFile[]; state: SyncState } {
  const nodes = makeFixtureProject().root;
  const files = scrivenerFolder(nodes);
  const plan = scrivSyncPlan({ nodes, files, state: { links: [] }, syncMap });
  return { nodes, files, state: plan.state };
}

const text = (paras: Para[]) => paras.map(p => p.runs.map(r => r.text).join('')).join('\n');

describe('file names', () => {
  it('parses Scrivener sync names', () => {
    expect(parseSyncFileName('001 Chapter One [12].rtf')).toEqual({ order: 1, title: 'Chapter One', syncId: 12, ext: 'rtf' });
    expect(parseSyncFileName('23 - Old Style [5].txt')).toEqual({ order: 23, title: 'Old Style', syncId: 5, ext: 'txt' });
    expect(parseSyncFileName('New Idea.rtf')).toEqual({ order: null, title: 'New Idea', syncId: null, ext: 'rtf' });
    expect(parseSyncFileName('003 1984 Notes [7].md')).toEqual({ order: 3, title: '1984 Notes', syncId: 7, ext: 'md' });
    expect(parseSyncFileName('1984 Notes [7].txt', false)).toEqual({ order: null, title: '1984 Notes', syncId: 7, ext: 'txt' });
    expect(parseSyncFileName('noextension')).toBeNull();
  });

  it('reads the ExternalSyncMap from a .scrivx', () => {
    const x = '<ScrivenerProject><ExternalSyncMap>\n<SyncItem ID="abc-1">4</SyncItem>\n<SyncItem ID="DEF-2">10</SyncItem></ExternalSyncMap></ScrivenerProject>';
    expect([...parseExternalSyncMap(x)]).toEqual([[4, 'ABC-1'], [10, 'DEF-2']]);
    expect(parseExternalSyncMap('<ScrivenerProject/>').size).toBe(0);
  });
});

describe('scrivSyncPlan', () => {
  it('first sync links every file to our nodes and changes nothing when contents agree', () => {
    const nodes = makeFixtureProject().root;
    const plan = scrivSyncPlan({ nodes, files: scrivenerFolder(nodes), state: { links: [] }, syncMap });
    expect(plan.writes).toEqual([]);
    expect(plan.updates).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.created).toEqual([]);
    expect(plan.unlinked).toEqual([]);
    expect(plan.state.links.map(l => [l.syncId, l.nodeId])).toEqual([[1, CH1], [2, CH2], [3, SC21], [4, CUT], [5, NOTE]]);
  });

  it('links by title when no sync map is given', () => {
    const nodes = makeFixtureProject().root;
    const plan = scrivSyncPlan({ nodes, files: scrivenerFolder(nodes), state: { links: [] } });
    expect(plan.state.links).toHaveLength(5);
    expect(plan.created).toEqual([]);
  });

  it('reads a file edited in Scrivener into an update', () => {
    const { nodes, files, state } = linkedState();
    files[1] = { path: files[1].path, data: '{\\rtf1\\ansi\\uc0 Rewritten in Scrivener \\u8212  with \\i style\\i0 .\\par}' };
    const plan = scrivSyncPlan({ nodes, files, state });
    expect(plan.writes).toEqual([]);
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0].nodeId).toBe(CH2);
    expect(plan.updates[0].paras).toEqual([{ runs: [{ text: 'Rewritten in Scrivener — with ' }, { text: 'style', i: true }, { text: '.' }], level: 0, ghost: '' }]);
  });

  it('writes our edit back in place, under the exact same name, without ghost text', () => {
    const { nodes, files, state } = linkedState();
    find(nodes, CH2).paras = [{ runs: [{ text: 'Edited in Review Studio.' }], level: 0, ghost: `${GHOST_MARKER} old` }];
    const plan = scrivSyncPlan({ nodes, files, state });
    expect(plan.updates).toEqual([]);
    expect(plan.writes.map(w => w.path)).toEqual(['Draft/002 Chapter Two [2].rtf']);
    expect(String(plan.writes[0].data)).toContain('Edited in Review Studio.');
    expect(String(plan.writes[0].data)).not.toContain(GHOST_MARKER);
  });

  it('reports a conflict when both sides changed, and resolves it on request', () => {
    const { nodes, files, state } = linkedState();
    find(nodes, CH2).paras = [{ runs: [{ text: 'Ours.' }], level: 0, ghost: '' }];
    files[1] = { path: files[1].path, data: '{\\rtf1 Theirs.\\par}' };
    const plan = scrivSyncPlan({ nodes, files, state });
    expect(plan.conflicts).toHaveLength(1);
    expect(text(plan.conflicts[0].theirs)).toBe('Theirs.');
    expect(plan.writes).toEqual([]);
    expect(plan.updates).toEqual([]);
    const ours = scrivSyncPlan({ nodes, files, state, conflict: 'ours-wins' });
    expect(ours.writes).toHaveLength(1);
    const theirs = scrivSyncPlan({ nodes, files, state, conflict: 'theirs-wins' });
    expect(text(theirs.updates[0].paras!)).toBe('Theirs.');
  });

  it('ignores a re-save in a different RTF dialect with the same text', () => {
    const { nodes, files, state } = linkedState();
    files[2] = {
      path: files[2].path,
      data: '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2822\n{\\fonttbl\\f0\\fswiss Helvetica;}\n\\pard\\f0\\fs24 \\cf0 The scene under chapter two.\\\n}',
    };
    const plan = scrivSyncPlan({ nodes, files, state });
    expect(plan.updates).toEqual([]);
    expect(plan.writes).toEqual([]);
  });

  it('reports new Scrivener documents, missing files and files with no number', () => {
    const { nodes, files, state } = linkedState();
    const next = files.filter(f => !f.path.includes('[4]'));
    next.push({ path: 'Draft/005 Brand New [9].rtf', data: '{\\rtf1 New text.\\par}' });
    next.push({ path: 'Draft/Dropped In.txt', data: 'x' });
    next.push({ path: 'Draft/Sub/Nested [11].rtf', data: '{\\rtf1 x}' });
    const plan = scrivSyncPlan({ nodes, files: next, state });
    expect(plan.created).toEqual([{ syncId: 9, folder: 'Draft', title: 'Brand New', order: 5, path: 'Draft/005 Brand New [9].rtf', paras: [{ runs: [{ text: 'New text.' }], level: 0, ghost: '' }] }]);
    expect(plan.missing).toEqual([{ nodeId: CUT, syncId: 4, path: 'Draft/004 Cut Scene [4].rtf' }]);
    expect(plan.ignored.map(i => i.path).sort()).toEqual(['Draft/Dropped In.txt', 'Draft/Sub/Nested [11].rtf']);
    expect(plan.writes).toEqual([]);
  });

  it('picks up a title change made in Scrivener from the file name', () => {
    const { nodes, files, state } = linkedState();
    files[0] = { path: 'Draft/001 Chapter One Renamed [1].rtf', data: files[0].data };
    const plan = scrivSyncPlan({ nodes, files, state });
    expect(plan.updates).toEqual([{ nodeId: CH1, syncId: 1, title: 'Chapter One Renamed' }]);
    expect(plan.state.links[0].path).toBe('Draft/001 Chapter One Renamed [1].rtf');
  });

  it('only creates files for new documents when asked, then links them once Scrivener numbers them', () => {
    const { nodes, files, state } = linkedState();
    const part = find(nodes, '0A1B2C3D-0000-4000-8000-000000000010');
    part.children.push({ ...find(nodes, CUT), id: 'NEW-NODE', title: 'Fresh Scene', paras: [{ runs: [{ text: 'Fresh.' }], level: 0, ghost: 'G' }] });
    const quiet = scrivSyncPlan({ nodes, files, state });
    expect(quiet.unlinked).toEqual(['NEW-NODE']);
    expect(quiet.writes).toEqual([]);

    const plan = scrivSyncPlan({ nodes, files, state, createNew: true });
    expect(plan.writes.map(w => w.path)).toEqual(['Draft/Fresh Scene.rtf']);
    const pending = plan.state.links.find(l => l.nodeId === 'NEW-NODE')!;
    expect(pending.syncId).toBeNull();

    // Before Scrivener syncs, our file is still there: nothing to do.
    const before = scrivSyncPlan({ nodes, files: [...files, { path: 'Draft/Fresh Scene.rtf', data: plan.writes[0].data }], state: plan.state });
    expect(before.writes).toEqual([]);
    expect(before.ignored).toEqual([]);

    // Scrivener imported it and renamed it with a prefix and its sync number.
    const after = scrivSyncPlan({ nodes, files: [...files, { path: 'Draft/006 Fresh Scene [12].rtf', data: plan.writes[0].data }], state: plan.state });
    expect(after.created).toEqual([]);
    expect(after.state.links.find(l => l.nodeId === 'NEW-NODE')).toMatchObject({ syncId: 12, path: 'Draft/006 Fresh Scene [12].rtf' });
  });

  it('supports plain-text sync folders and reads bytes', () => {
    const nodes = makeFixtureProject().root;
    const enc = new TextEncoder();
    const files: ExternalFile[] = [
      { path: 'Draft/001 Chapter Two [2].txt', data: enc.encode('﻿Chapter two has its own opening text.\nSecond line.\n') },
      { path: 'Notes/001 Notes on Colombia [5].txt', data: 'Ciénaga, Aracataca, Barranquilla.\n' },
    ];
    const plan = scrivSyncPlan({ nodes, files, state: { links: [] }, syncMap, format: { draft: 'txt', notes: 'txt' } });
    expect(plan.conflicts).toEqual([]);
    expect(plan.state.links).toHaveLength(2);
    // our side edits: italics are lost in plain text, and we say so
    find(nodes, CH2).paras.push({ runs: [{ text: 'More', i: true }], level: 0, ghost: '' });
    const next = scrivSyncPlan({ nodes, files, state: plan.state, syncMap, format: { draft: 'txt', notes: 'txt' } });
    expect(next.writes).toEqual([{ path: 'Draft/001 Chapter Two [2].txt', data: 'Chapter two has its own opening text.\nSecond line.\nMore\n' }]);
    expect(next.warnings.join(' ')).toMatch(/plain-text sync drops italics/);
  });

  it('canonical content ignores ghost text and trailing empty paragraphs', () => {
    const a: Para[] = [{ runs: [{ text: 'x' }], level: 0, ghost: 'g' }, { runs: [], level: 0, ghost: '' }];
    const b: Para[] = [{ runs: [{ text: 'x' }], level: 0, ghost: '' }];
    expect(canonicalContent(a, 'rtf')).toBe(canonicalContent(b, 'rtf'));
  });
});
