// Zip a list of OutFiles with fflate. Folders are implied by the paths, so zipping the files of
// buildScriv (all under "Name.scriv/") unzips to the Name.scriv package folder.

import { zipSync, type Zippable } from 'fflate';
import type { OutFile } from '../model/types';

const enc = new TextEncoder();

export interface ZipFilesOptions {
  /** Modification time stored for every entry (default 2020-01-01, so output is deterministic). */
  mtime?: Date;
  /** Deflate level 0-9 (default 6). */
  level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
}

/** Zip files. Strings are stored as UTF-8. A later file with the same path replaces an earlier one. */
export function zipFiles(files: OutFile[], opts: ZipFilesOptions = {}): Uint8Array {
  const mtime = opts.mtime ?? new Date(2020, 0, 1, 0, 0, 0);
  const level = opts.level ?? 6;
  const entries: Zippable = {};
  for (const f of files) {
    const path = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!path || path.split('/').some(seg => seg === '..')) throw new Error(`Unsafe path in zip: ${f.path}`);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    entries[path] = [data, { mtime, level }];
  }
  return zipSync(entries, { mtime, level });
}
