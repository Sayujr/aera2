import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FolderAdapter } from './adapter';
import { createMemoryAdapter } from './memoryAdapter';
import { createSyncScheduler, rebaseProject } from './scheduler';
import { listBackups } from './backup';
import { byTitle, sampleProject, text } from './testFixtures';
import type { Project } from '../model/types';
import { plainPara } from '../model/util';

function harness(p: Project = sampleProject()) {
  let project = p;
  const set = vi.fn((np: Project) => (project = np));
  return { get: () => project, set, edit(fn: (p: Project) => void) { project = structuredClone(project); fn(project); } };
}

/** Wrap an adapter so every call is slow and concurrency is measured. */
function slow(a: FolderAdapter, ms: number) {
  let active = 0, maxActive = 0, syncs = 0;
  const wrap = <T>(f: () => Promise<T>) => async () => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise(r => setTimeout(r, ms));
    try {
      return await f();
    } finally {
      active--;
    }
  };
  const ad: FolderAdapter = {
    label: a.label,
    list: d => (d === '' && syncs++, wrap(() => a.list(d))()),
    read: p => wrap(() => a.read(p))(),
    write: (p, d) => wrap(() => a.write(p, d))(),
    remove: p => wrap(() => a.remove(p))(),
    exists: p => wrap(() => a.exists(p))(),
  };
  return { ad, get maxActive() { return maxActive; }, get syncs() { return syncs; } };
}

afterEach(() => vi.useRealTimers());

describe('scheduler', () => {
  it('syncs once after edits settle, then on the interval', async () => {
    vi.useFakeTimers();
    const fs = createMemoryAdapter();
    const h = harness();
    const reports: unknown[] = [];
    const s = createSyncScheduler({ getProject: h.get, setProject: h.set, mirror: fs, intervalMs: 60_000, backupEveryMs: 0, idleMs: 3000, onReport: r => reports.push(r), hookClose: false });
    s.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(reports).toHaveLength(1); // initial sync
    for (let i = 0; i < 5; i++) {
      h.edit(p => (byTitle(p, 'Chapter 2').paras = [plainPara(`Edit ${i}`)]));
      s.notifyChange();
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(reports).toHaveLength(1);
    expect(s.status.pendingEdits).toBe(true);
    await vi.advanceTimersByTimeAsync(2100);
    expect(reports).toHaveLength(2);
    expect(fs.readText('01 Draft/01 Part One/02 Chapter 2.md')).toContain('Edit 4');
    expect(s.status.state).toBe('idle');
    expect(s.status.pendingEdits).toBe(false);
    // external edit picked up by the interval
    const path = '01 Draft/01 Part One/02 Chapter 2.md';
    fs.writeText(path, fs.readText(path).replace('Edit 4', 'From Obsidian'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(text(byTitle(h.get(), 'Chapter 2'))).toBe('From Obsidian');
    s.stop();
  });

  it('never runs two syncs at once and coalesces requests', async () => {
    const mem = createMemoryAdapter();
    const w = slow(mem, 1);
    const h = harness();
    const s = createSyncScheduler({ getProject: h.get, setProject: h.set, mirror: w.ad, hookClose: false });
    const all = await Promise.all([s.syncNow(), s.syncNow(), s.syncNow(), s.backupNow()]);
    expect(all[0]).toBe(all[1]);
    expect(w.syncs).toBe(1);
    // a request made while a sync runs queues exactly one more
    const a = s.syncNow();
    await new Promise(r => setTimeout(r, 3));
    const b = s.syncNow();
    const c = s.syncNow();
    expect(b).toBe(c);
    await Promise.all([a, b]);
    expect(w.syncs).toBe(3);
  });

  it('keeps edits made while a sync is running (rebase)', async () => {
    const mem = createMemoryAdapter();
    const h = harness();
    const s0 = createSyncScheduler({ getProject: h.get, setProject: h.set, mirror: mem, hookClose: false });
    await s0.syncNow();
    // external edit to Chapter 1, and an app edit to Chapter 2 made mid-sync
    const p1 = '01 Draft/01 Part One/01 Chapter 1.md';
    mem.writeText(p1, mem.readText(p1).replace('It was a dark night.', 'It was a bright day.'));
    const w = slow(mem, 1);
    const s = createSyncScheduler({ getProject: h.get, setProject: h.set, mirror: w.ad, initialState: s0.state, hookClose: false });
    const run = s.syncNow();
    await new Promise(r => setTimeout(r, 5));
    h.edit(p => (byTitle(p, 'Chapter 2').paras = [plainPara('Typed during sync')]));
    await run;
    expect(text(byTitle(h.get(), 'Chapter 1'))).toContain('It was a bright day.');
    expect(text(byTitle(h.get(), 'Chapter 2'))).toBe('Typed during sync');
    await s.syncNow();
    expect(mem.readText('01 Draft/01 Part One/02 Chapter 2.md')).toContain('Typed during sync');
  });

  it('backs up on its own cadence only when something changed, and on flush', async () => {
    vi.useFakeTimers();
    const mirror = createMemoryAdapter();
    const backup = createMemoryAdapter();
    const h = harness();
    const s = createSyncScheduler({ getProject: h.get, setProject: h.set, mirror, backup, intervalMs: 0, backupEveryMs: 600_000, idleMs: 3000, hookClose: false });
    s.start();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(await listBackups(backup)).toHaveLength(0); // nothing changed yet
    h.edit(p => (byTitle(p, 'Chapter 2').title = 'Renamed'));
    s.notifyChange();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(await listBackups(backup)).toHaveLength(1);
    expect(s.status.lastBackupName).toMatch(/^Review Studio backup /);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(await listBackups(backup)).toHaveLength(1);
    h.edit(p => (byTitle(p, 'Renamed').title = 'Renamed again'));
    s.notifyChange();
    await vi.advanceTimersByTimeAsync(61_000); // next minute, so the name differs
    await s.flush();
    expect(await listBackups(backup)).toHaveLength(2);
    expect(mirror.paths()).toContain('01 Draft/01 Part One/02 Renamed again.md');
    s.stop();
  });

  it('reports errors in status and recovers', async () => {
    const mem = createMemoryAdapter();
    let fail = true;
    const broken: FolderAdapter = { ...mem, label: 'x', list: d => (fail ? Promise.reject(new Error('disk gone')) : mem.list(d)) };
    const h = harness();
    const statuses: string[] = [];
    const s = createSyncScheduler({ getProject: h.get, setProject: h.set, mirror: broken, hookClose: false, onStatus: st => statuses.push(st.state) });
    expect(await s.syncNow()).toBeNull();
    expect(s.status.state).toBe('error');
    expect(s.status.error).toBe('disk gone');
    fail = false;
    expect(await s.syncNow()).not.toBeNull();
    expect(s.status.state).toBe('idle');
    expect(statuses).toEqual(['syncing', 'error', 'syncing', 'idle']);
  });
});

describe('rebaseProject', () => {
  it('keeps the folder version as a sibling when the same node was edited on both sides mid-sync', () => {
    const snap = sampleProject();
    const result = structuredClone(snap);
    byTitle(result, 'Chapter 1').paras = [plainPara('from folder')];
    const live = structuredClone(snap);
    byTitle(live, 'Chapter 1').paras = [plainPara('typed')];
    byTitle(live, 'Research').children.push({ ...byTitle(live, 'Notes'), id: 'NEW', title: 'Added during sync' });
    const out = rebaseProject(result, snap, live, [byTitle(snap, 'Chapter 1').id]);
    const part = byTitle(out, 'Part One');
    expect(part.children.map(c => text(c))).toEqual(['typed', 'from folder', 'Morning came.']);
    expect(byTitle(out, 'Added during sync')).toBeTruthy();
  });
});
