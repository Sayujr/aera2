import type { OutFile } from '../model/types';
import type { FolderAdapter } from '../sync/adapter';
import { isTauri, pickFolderTauri } from '../sync/tauriAdapter';
import { isFileSystemAccessSupported, webFolderAdapter, type FsDirHandle } from '../sync/webAdapter';

/** Can this browser or app write straight into a folder the writer picks? */
export const canPickFolder = (): boolean => isTauri() || isFileSystemAccessSupported();

/** Ask for a folder for a one-off export. Returns null when cancelled. */
export async function pickAnyFolder(title: string): Promise<{ adapter: FolderAdapter; label: string } | null> {
  if (isTauri()) {
    const r = await pickFolderTauri(undefined, title);
    return r ? { adapter: r.adapter, label: r.path } : null;
  }
  const show = (window as unknown as { showDirectoryPicker?: (o: object) => Promise<FsDirHandle> }).showDirectoryPicker;
  if (!show) return null;
  try {
    const h = await show({ mode: 'readwrite', id: 'review-studio-export' });
    return { adapter: webFolderAdapter(h), label: h.name };
  } catch (e) {
    if ((e as { name?: string }).name === 'AbortError') return null;
    throw e;
  }
}

export async function writeFiles(adapter: FolderAdapter, files: OutFile[], onProgress?: (done: number, total: number) => void): Promise<void> {
  let i = 0;
  for (const f of files) {
    await adapter.write(f.path, f.data);
    onProgress?.(++i, files.length);
  }
}

/** Save bytes through the browser's download (works on phones and in every browser). */
export function download(name: string, data: Uint8Array | string, mime = 'application/octet-stream'): void {
  const blob = new Blob([typeof data === 'string' ? data : (data.slice().buffer as ArrayBuffer)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** In the Mac app there is no download bar, so ask for a folder and write the file there. */
export async function saveBytes(name: string, data: Uint8Array | string, mime?: string): Promise<string | null> {
  if (isTauri()) {
    const f = await pickAnyFolder(`Choose where to save ${name}`);
    if (!f) return null;
    await f.adapter.write(name, data);
    return `${f.label}/${name}`;
  }
  download(name, data, mime);
  return name;
}
