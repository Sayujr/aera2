import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { createMemoryAdapter } from './memoryAdapter';
import { backupName, listBackups, parseBackupName, planPrune, pruneBackups, restoreBackup, writeBackup, type BackupInfo } from './backup';
import { byTitle, sampleProject } from './testFixtures';

describe('backups', () => {
  it('writes a timestamped zip with project.json (ghosts included), Markdown tree and extras', async () => {
    const fs = createMemoryAdapter();
    const p = sampleProject();
    byTitle(p, 'Chapter 1').paras[0].ghost = 'OLD DRAFT GHOST';
    const now = new Date(2026, 11, 11, 9, 5);
    const name = await writeBackup(p, fs, { now, extra: [{ path: 'Novel.scriv/Novel.scrivx', data: '<xml/>' }] });
    expect(name).toBe('Review Studio backup 2026-12-11 0905.zip');
    const zip = unzipSync(await fs.read(name));
    expect(Object.keys(zip)).toEqual(expect.arrayContaining([
      'project.json', 'Markdown/01 Draft/01 Part One/01 Chapter 1.md', 'Novel.scriv/Novel.scrivx',
    ]));
    expect(strFromU8(zip['project.json'])).toContain('OLD DRAFT GHOST');
    for (const k of Object.keys(zip).filter(k => k.endsWith('.md'))) expect(strFromU8(zip[k])).not.toContain('GHOST');
    // same minute -> distinct name
    expect(await writeBackup(p, fs, { now })).toBe('Review Studio backup 2026-12-11 0905 (2).zip');
    const list = await listBackups(fs);
    expect(list.map(b => b.name)).toEqual(['Review Studio backup 2026-12-11 0905 (2).zip', 'Review Studio backup 2026-12-11 0905.zip']);
    const restored = await restoreBackup(fs, name);
    expect(restored).toEqual(p);
  });

  it('parses names and ignores other files', async () => {
    expect(parseBackupName(backupName(new Date(2025, 0, 2, 3, 4)))?.getTime()).toBe(new Date(2025, 0, 2, 3, 4).getTime());
    expect(parseBackupName('holiday.zip')).toBeNull();
    const fs = createMemoryAdapter();
    fs.writeText('notes.txt', 'x');
    expect(await listBackups(fs)).toEqual([]);
  });

  it('prunes: last 20, one per day for 30 days, one per month forever', () => {
    const now = new Date(2026, 11, 11, 12, 0);
    const backups: BackupInfo[] = [];
    // hourly backups for the last 3 days (72), then 2 per day for 400 days
    for (let h = 0; h < 72; h++) {
      const d = new Date(now.getTime() - h * 3_600_000);
      backups.push({ name: backupName(d), date: d });
    }
    for (let day = 3; day < 400; day++) {
      for (const hour of [9, 17]) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day, hour, 0);
        backups.push({ name: backupName(d), date: d });
      }
    }
    const doomed = new Set(planPrune(backups, { now }));
    const kept = backups.filter(b => !doomed.has(b.name)).sort((a, b) => b.date.getTime() - a.date.getTime());
    // newest 20 kept
    for (const b of [...backups].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 20)) expect(doomed.has(b.name)).toBe(false);
    // one per day in the last 30 days
    for (let day = 0; day < 30; day++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day);
      expect(kept.some(b => b.date.toDateString() === d.toDateString())).toBe(true);
    }
    // older than 30 days: exactly one per month
    const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29).getTime();
    const old = kept.filter(b => b.date.getTime() < cutoff);
    const months = old.map(b => `${b.date.getFullYear()}-${b.date.getMonth()}`);
    expect(new Set(months).size).toBe(months.length);
    expect(months.length).toBeGreaterThanOrEqual(12);
    expect(kept.length).toBeLessThan(80);
  });

  it('pruneBackups deletes only backup files', async () => {
    const fs = createMemoryAdapter();
    const now = new Date(2026, 11, 11, 12, 0);
    for (let i = 0; i < 30; i++) fs.writeText(backupName(new Date(now.getTime() - i * 60_000)), 'zip');
    fs.writeText('keep me.zip', 'x');
    const removed = await pruneBackups(fs, { now });
    expect(removed).toHaveLength(10); // 30 in one day: the newest 20 kept (the newest is also the day's and month's)
    expect(fs.paths()).toContain('keep me.zip');
    expect((await listBackups(fs)).length).toBe(20);
  });
});
