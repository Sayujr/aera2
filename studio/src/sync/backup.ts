// Timestamped zip snapshots in a user-chosen backup folder.
//
//   Review Studio backup 2026-12-11 1430.zip
//     project.json          the full Project (ghost text, notes, labels, everything)
//     Markdown/...          the same tree the mirror writes (no ghosts)
//     <extra files>         e.g. "Novel.scriv/..." from the Scrivener exporter
//
// A second backup in the same minute gets " (2)", " (3)" ... before ".zip".

import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { OutFile, Project } from '../model/types';
import { dec, joinPath, toBytes, type FolderAdapter } from './adapter';
import { renderMirrorFiles } from './mirror';

export const BACKUP_PREFIX = 'Review Studio backup ';
const NAME_RE = /^Review Studio backup (\d{4})-(\d{2})-(\d{2}) (\d{2})(\d{2})(?: \((\d+)\))?\.zip$/;

export interface BackupInfo {
  name: string;
  /** Local time encoded in the name. */
  date: Date;
  size?: number;
}

export interface BackupOptions {
  /** Extra files to include, e.g. a .scriv package from the exporter (paths relative to the zip root). */
  extra?: OutFile[];
  now?: Date;
  /** Folder inside the backup folder. Default: the root of the backup folder. */
  dir?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
export function backupName(d: Date, n = 1): string {
  const base = `${BACKUP_PREFIX}${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
  return n > 1 ? `${base} (${n}).zip` : `${base}.zip`;
}

export function parseBackupName(name: string): Date | null {
  const m = name.match(NAME_RE);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, m[6] ? +m[6] : 0);
}

/** Build the zip bytes for a project (no IO). */
export function buildBackupZip(project: Project, extra: OutFile[] = []): Uint8Array {
  const files: Zippable = {};
  files['project.json'] = strToU8(JSON.stringify(project, null, 1));
  for (const f of renderMirrorFiles(project)) files[joinPath('Markdown', f.path)] = strToU8(f.data);
  for (const f of extra) files[joinPath(f.path)] = toBytes(f.data);
  return zipSync(files, { level: 6, mtime: new Date() });
}

/** Write a new backup and return its name. Does not prune; call pruneBackups afterwards. */
export async function writeBackup(project: Project, adapter: FolderAdapter, opts: BackupOptions = {}): Promise<string> {
  const now = opts.now ?? new Date();
  const dir = opts.dir ?? '';
  let n = 1;
  while (await adapter.exists(joinPath(dir, backupName(now, n)))) n++;
  const name = backupName(now, n);
  await adapter.write(joinPath(dir, name), buildBackupZip(project, opts.extra));
  return name;
}

/** Backups in the folder, newest first. Other files are ignored. */
export async function listBackups(adapter: FolderAdapter, dir = ''): Promise<BackupInfo[]> {
  const entries = await adapter.list(dir).catch(() => []);
  const out: BackupInfo[] = [];
  for (const e of entries) {
    if (e.kind !== 'file') continue;
    const date = parseBackupName(e.name);
    if (date) out.push({ name: e.name, date, size: e.size });
  }
  return out.sort((a, b) => b.date.getTime() - a.date.getTime() || (a.name < b.name ? 1 : -1));
}

export interface PrunePolicy {
  /** Always keep this many newest backups. Default 20. */
  keepLast?: number;
  /** Keep the newest backup of each day for this many days. Default 30. */
  dailyDays?: number;
  /** Keep the newest backup of each calendar month forever. Default true. */
  monthly?: boolean;
  now?: Date;
  dir?: string;
}

/** Decide which backups to keep (pure). Returns the names to delete. */
export function planPrune(backups: BackupInfo[], policy: PrunePolicy = {}): string[] {
  const keepLast = policy.keepLast ?? 20;
  const dailyDays = policy.dailyDays ?? 30;
  const monthly = policy.monthly ?? true;
  const now = policy.now ?? new Date();
  const sorted = [...backups].sort((a, b) => b.date.getTime() - a.date.getTime());
  const keep = new Set<string>(sorted.slice(0, keepLast).map(b => b.name));
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dailyCutoff = startOfToday - (dailyDays - 1) * 86_400_000;
  const seenDay = new Set<string>(), seenMonth = new Set<string>();
  for (const b of sorted) {
    const d = b.date;
    const day = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const month = `${d.getFullYear()}-${d.getMonth()}`;
    if (d.getTime() >= dailyCutoff && !seenDay.has(day)) {
      seenDay.add(day);
      keep.add(b.name);
    }
    if (monthly && !seenMonth.has(month)) {
      seenMonth.add(month);
      keep.add(b.name);
    }
  }
  return sorted.filter(b => !keep.has(b.name)).map(b => b.name);
}

/** Delete old backups: keeps the last 20, one per day for 30 days, one per month forever. */
export async function pruneBackups(adapter: FolderAdapter, policy: PrunePolicy = {}): Promise<string[]> {
  const dir = policy.dir ?? '';
  const doomed = planPrune(await listBackups(adapter, dir), policy);
  for (const name of doomed) await adapter.remove(joinPath(dir, name));
  return doomed;
}

/** Read a backup's project.json. */
export async function restoreBackup(adapter: FolderAdapter, name: string, dir = ''): Promise<Project> {
  const files = unzipSync(await adapter.read(joinPath(dir, name)), { filter: f => f.name === 'project.json' });
  const raw = files['project.json'];
  if (!raw) throw new Error(`${name} has no project.json`);
  const p = JSON.parse(dec.decode(raw)) as Project;
  if (!p || typeof p.id !== 'string' || !Array.isArray(p.root)) throw new Error(`${name} does not contain a Review Studio project`);
  return p;
}
