import type { BinderNode, Project } from '../model/types';
import { uuid, walk } from '../model/util';
import { fileBytes, putFile } from './blobs';
import { store } from './store';

/**
 * Moving a project between the versions of Escritoire (the Mac app, the browser, the phone,
 * claude.ai). Each keeps its own copy of your writing, so a project travels as one bundle:
 * a file (where downloads work) or a block of text on the clipboard (everywhere, claude.ai too).
 * The bundle holds the whole binder, notes, faded text, versions and, if asked, the PDFs.
 */

const MAGIC = 'ESCRITOIRE-PROJECT-1:';
export const FILE_EXT = '.escritoire';

interface Bundle {
  escritoire: 1;
  exported: string;
  project: Project;
  /** PDF bytes, base64, by their key in the project. */
  files: Record<string, { name: string; b64: string }>;
  /** PDFs left out (too big, or not asked for). */
  skipped: string[];
}

const fileNodes = (p: Project): BinderNode[] => {
  const out: BinderNode[] = [];
  walk(p.root, n => void (n.file && out.push(n)));
  return out;
};

function toB64(buf: ArrayBuffer): string {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}

/** Build the bundle. PDFs are added until `maxFileBytes` is reached. */
export async function bundleProject(id: string, maxFileBytes: number): Promise<Bundle> {
  if (id === store.project.id) await store.saveNow();
  const p = await store.loadProject(id);
  if (!p) throw new Error('That project could not be read');
  const files: Bundle['files'] = {};
  const skipped: string[] = [];
  let total = 0;
  for (const n of fileNodes(p)) {
    const f = n.file!;
    if (files[f.key]) continue;
    const bytes = maxFileBytes > 0 ? await fileBytes(f.key) : null;
    if (bytes && total + bytes.byteLength <= maxFileBytes) {
      files[f.key] = { name: f.name, b64: toB64(bytes) };
      total += bytes.byteLength;
    } else skipped.push(f.name);
  }
  return { escritoire: 1, exported: new Date().toISOString(), project: p, files, skipped };
}

async function gzip(s: string): Promise<string> {
  if (typeof CompressionStream === 'undefined') return 'J' + s;
  const st = new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'));
  return 'Z' + toB64(await new Response(st).arrayBuffer());
}
async function gunzip(s: string): Promise<string> {
  if (s[0] === 'J') return s.slice(1);
  const st = new Blob([fromB64(s.slice(1))]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(st).text();
}

/** The bundle as text for the clipboard: compressed, one line. */
export async function bundleText(b: Bundle): Promise<string> {
  return MAGIC + (await gzip(JSON.stringify(b)));
}
/** The bundle as a file to save. */
export function bundleFile(b: Bundle): Blob {
  return new Blob([JSON.stringify(b)], { type: 'application/json' });
}

/** Read pasted text or a file's text. Throws with a plain message when it isn't a project. */
export async function readBundle(text: string): Promise<Bundle> {
  const t = text.trim();
  let json = t;
  if (t.startsWith(MAGIC)) {
    try {
      const body = t.slice(MAGIC.length);
      // Compressed text may have been wrapped by whatever carried it; plain JSON must keep its spaces.
      json = await gunzip(body[0] === 'J' ? body : body.replace(/\s+/g, ''));
    } catch {
      throw new Error('The copied project is cut short or damaged. Copy it again and paste the whole of it');
    }
  }
  let b: Bundle;
  try {
    b = JSON.parse(json) as Bundle;
  } catch {
    throw new Error('That isn’t an Escritoire project. Copy it with “Copy project” in the other version');
  }
  if (b?.escritoire !== 1 || !b.project || !Array.isArray(b.project.root)) throw new Error('That isn’t an Escritoire project');
  b.files ??= {};
  b.skipped ??= [];
  return b;
}

export const existing = (b: Bundle) => store.library.find(m => m.id === b.project.id) ?? null;

/**
 * Bring a bundle in. 'replace' overwrites the project with the same id here (the usual
 * round trip); 'copy' adds it alongside under a new id.
 */
export async function importBundle(b: Bundle, how: 'replace' | 'copy'): Promise<{ id: string; files: number }> {
  const p: Project = structuredClone(b.project);
  // Store the PDFs here and point the binder at them.
  const keys = new Map<string, string>();
  for (const [oldKey, f] of Object.entries(b.files)) {
    const blob = new Blob([fromB64(f.b64)], { type: 'application/pdf' });
    keys.set(oldKey, await putFile(new File([blob], f.name, { type: 'application/pdf' })));
  }
  if (how === 'copy') {
    p.id = uuid();
    p.name = p.name + ' (copy)';
  }
  walk(p.root, n => {
    if (n.file && keys.has(n.file.key)) n.file = { ...n.file, key: keys.get(n.file.key)! };
  });
  if (how === 'replace' && existing(b)) await store.updateProject(p);
  else await store.addProject(p);
  return { id: p.id, files: keys.size };
}
