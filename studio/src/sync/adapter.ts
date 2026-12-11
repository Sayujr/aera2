// A folder on disk the app can read and write. Implemented for the browser
// (File System Access API), the Mac app (Tauri fs plugin) and memory (tests).
// Paths are relative to the folder's root and use forward slashes.

export interface FolderEntry {
  name: string;
  kind: 'file' | 'dir';
  modified?: number; // ms since epoch, when known
  size?: number;
}

export interface FolderAdapter {
  /** Human-readable label, e.g. the folder's name. */
  readonly label: string;
  list(dir: string): Promise<FolderEntry[]>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, data: string | Uint8Array): Promise<void>; // creates parent dirs
  remove(path: string): Promise<void>; // file or dir (recursive); missing is not an error
  exists(path: string): Promise<boolean>;
  /**
   * Optional: metadata for one file or dir, or null when missing. When present the mirror uses it
   * to record modified times and to avoid overwriting a file that changed while a sync was running.
   */
  stat?(path: string): Promise<FolderEntry | null>;
}

export const enc = new TextEncoder();
export const dec = new TextDecoder();
export const toBytes = (d: string | Uint8Array) => (typeof d === 'string' ? enc.encode(d) : d);

export const joinPath = (...parts: string[]) =>
  parts.filter(Boolean).join('/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');

/** Make a title safe as a file or folder name on macOS, Windows and Google Drive. */
export function safeName(s: string, max = 80): string {
  const t = s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  return (t || 'Untitled').slice(0, max).trim();
}
