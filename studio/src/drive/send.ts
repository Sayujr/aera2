// "Send to Google Drive" over the Drive API (web app / home-screen app).
// Layout: My Drive / <rootFolderName> / <export name> / …  A new export folder every time,
// so re-sending never overwrites an earlier send.

import type { Project } from '../model/types';
import { DriveClient, type DriveFile } from './api';
import { getAccessToken } from './auth';
import { DriveError } from './errors';
import { buildFile, planSend, type PlanOptions, type SendMode } from './plan';

export interface SendOptions extends PlanOptions {
  /** Top folder in My Drive. Default "Review Studio". */
  rootFolderName?: string;
  onProgress?: (done: number, total: number, label: string) => void;
  signal?: AbortSignal;
}

export interface SendResult {
  /** The export folder ("Open in Drive"). */
  folderLink?: string;
  files: { name: string; link: string }[];
}

export const DEFAULT_ROOT_FOLDER = 'Review Studio';

const linkOf = (f: DriveFile) => f.webViewLink || `https://drive.google.com/open?id=${encodeURIComponent(f.id)}`;

/**
 * Send documents/folders to Google Drive. Call it straight from the click handler: it may need
 * to open Google's sign-in popup, which browsers only allow during a click.
 * Throws DriveError (see describeDriveError for UI text).
 */
export async function sendToDrive(project: Project, nodeIds: string[], mode: SendMode, opts: SendOptions = {}): Promise<SendResult> {
  const { signal, onProgress } = opts;
  const plan = planSend(project, nodeIds, mode, 'drive', opts);
  const client = new DriveClient({ getToken: force => getAccessToken({ forceRefresh: force }), signal });

  const total = plan.items.length + 2;
  let done = 0;
  const step = (label: string) => onProgress?.(++done, total, label);
  onProgress?.(0, total, 'Connecting to Google Drive…');

  const rootName = (opts.rootFolderName ?? DEFAULT_ROOT_FOLDER).trim() || DEFAULT_ROOT_FOLDER;
  const root = await client.findOrCreateFolder(rootName);
  step(rootName);
  const exp = await client.createFolder(plan.exportName, root.id);
  step(plan.exportName);

  const folderIds = new Map<string, string>([['', exp.id]]);
  const files: SendResult['files'] = [];
  for (const item of plan.items) {
    if (signal?.aborted) throw new DriveError('aborted', 'Cancelled.');
    const parent = folderIds.get((item.kind === 'folder' ? item.dir.slice(0, -1) : item.dir).join('/'));
    if (!parent) throw new Error(`internal: missing parent folder for ${item.dir.join('/')}`);
    if (item.kind === 'folder') {
      const name = item.dir[item.dir.length - 1];
      const f = await client.createFolder(name, parent);
      folderIds.set(item.dir.join('/'), f.id);
      step(name);
    } else {
      const data = await buildFile(item);
      const f = await client.upload({ name: item.name, mimeType: item.mimeType, data, parents: [parent], convertTo: item.convertTo });
      files.push({ name: f.name || item.name, link: linkOf(f) });
      step(item.name);
    }
  }
  return { folderLink: linkOf(exp), files };
}
