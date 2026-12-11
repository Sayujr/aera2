// The Mac-app route: no Google sign-in (Google blocks OAuth inside embedded web views).
// If the user has Google Drive for desktop, they pick their Drive folder (normally
// ~/Library/CloudStorage/GoogleDrive-<account>/My Drive) and we write the files there through
// a FolderAdapter; Drive for desktop uploads them.
//
// Drive for desktop cannot create native Google Docs, so "As Google Docs" writes one .docx per
// document (Google Docs opens .docx directly, and can convert it with File > Save as Google Docs).

import type { Project } from '../model/types';
import { joinPath, safeName, type FolderAdapter } from '../sync/adapter';
import { DriveError } from './errors';
import { buildFile, planSend, type PlanOptions, type SendMode } from './plan';
import { DEFAULT_ROOT_FOLDER } from './send';

export interface FolderSendOptions extends PlanOptions {
  /** Folder inside the chosen Drive folder. Default "Review Studio". */
  rootFolderName?: string;
  onProgress?: (done: number, total: number, label: string) => void;
  signal?: AbortSignal;
}

export interface FolderSendResult {
  /** Export folder, relative to the adapter's root, e.g. "Review Studio/yesteryear — 2026-12-11 14-30". */
  folderPath: string;
  files: { name: string; path: string }[];
}

/** UI strings for the desktop route. */
export const DRIVE_DESKTOP_TEXT = {
  title: 'Save to Google Drive for desktop',
  intro:
    'Google does not allow signing in to Google from inside the Mac app. If you have Google Drive for desktop installed, choose your Google Drive folder and Review Studio will save the files there; Drive uploads them for you.',
  chooseFolder: 'Choose your Google Drive folder',
  modes: {
    docs: {
      label: 'As Word files (.docx), one per document',
      note: 'Google Drive for desktop can’t create Google Docs, so each document is saved as a .docx file in the same folder structure. Google Docs opens .docx files directly; to turn one into a Google Doc, open it and choose File › Save as Google Docs.',
    },
    compiled: {
      label: 'As one compiled Word file (.docx)',
      note: 'The selection is merged into one .docx file. Open it in Google Docs and choose File › Save as Google Docs if you want a Google Doc.',
    },
    files: {
      label: 'As files (.md, .docx or zipped Scrivener project)',
      note: 'Plain files for backup, saved exactly as they are.',
    },
  },
  notDriveFolder:
    'This folder doesn’t look like a Google Drive folder. The files will be saved, but they will only reach Google Drive if this folder is inside Google Drive for desktop.',
} as const;

/** UI strings for the web route. */
export const DRIVE_WEB_TEXT = {
  title: 'Send to Google Drive',
  modes: {
    docs: { label: 'As Google Docs', note: 'Folders become Drive folders and each document becomes a Google Doc. A document with sub-documents becomes a folder holding its own Doc and its children.' },
    compiled: { label: 'As one compiled Google Doc', note: 'Everything selected is merged into one Google Doc, with titles as headings so the outline works.' },
    files: { label: 'As files', note: 'Markdown (.md), Word (.docx) or a zipped Scrivener project (.scriv) for backup.' },
  },
  where: (root = DEFAULT_ROOT_FOLDER) => `Files go to My Drive › ${root}, in a new folder named after what you sent and the time, so earlier sends are never overwritten.`,
  privacy: 'Review Studio can only see the files it creates in your Drive, nothing else.',
} as const;

/** Where Google Drive for desktop usually lives, as a hint under the folder picker. */
export function suggestDriveDesktopPath(platform?: 'mac' | 'windows' | 'other'): string {
  const p =
    platform ??
    (typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent) ? 'mac' : typeof navigator !== 'undefined' && /Win/i.test(navigator.userAgent) ? 'windows' : 'other');
  if (p === 'mac')
    return 'Usually ~/Library/CloudStorage/GoogleDrive-you@gmail.com/My Drive (in Finder it shows as “Google Drive” in the sidebar; press ⌘⇧G and paste ~/Library/CloudStorage to find it).';
  if (p === 'windows') return 'Usually the Google Drive drive letter, e.g. G:\\My Drive.';
  return 'Choose the “My Drive” folder that Google Drive for desktop created on this computer.';
}

/** True when a chosen path looks like a Google Drive for desktop folder. */
export function looksLikeDriveFolder(path: string): boolean {
  return /CloudStorage\/GoogleDrive-|Google Drive|My Drive|GoogleDrive/i.test(path);
}

/**
 * Write the same three outputs into a folder (normally Google Drive for desktop's "My Drive").
 * Layout: <adapter root>/<rootFolderName>/<export name>/… — a new export folder every time.
 */
export async function sendToDriveFolder(
  project: Project,
  nodeIds: string[],
  mode: SendMode,
  adapter: FolderAdapter,
  opts: FolderSendOptions = {},
): Promise<FolderSendResult> {
  const { signal, onProgress } = opts;
  const plan = planSend(project, nodeIds, mode, 'desktop', opts);
  const root = safeName(opts.rootFolderName ?? DEFAULT_ROOT_FOLDER);
  // safeName turns "14:30" into "14-30": colons are not safe in Finder/Windows names.
  const baseName = safeName(plan.exportName);
  let folderPath = joinPath(root, baseName);
  for (let i = 2; await adapter.exists(folderPath); i++) folderPath = joinPath(root, `${baseName} (${i})`);

  const files = plan.items.filter(i => i.kind === 'file');
  const total = files.length;
  let done = 0;
  onProgress?.(0, total, adapter.label);
  const out: FolderSendResult['files'] = [];
  for (const f of files) {
    if (signal?.aborted) throw new DriveError('aborted', 'Cancelled.');
    const data = await buildFile(f);
    const path = joinPath(folderPath, ...f.dir, f.name);
    await adapter.write(path, data); // creates parent folders; empty folders are not written
    out.push({ name: f.name, path });
    onProgress?.(++done, total, f.name);
  }
  return { folderPath, files: out };
}
