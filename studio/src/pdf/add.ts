import { store } from '../store/store';
import { putFile } from '../store/blobs';

/** "Kermode - The Sense of an Ending (1967).pdf" → "Kermode 1967". */
export function citeFromName(name: string): string {
  const base = name.replace(/\.pdf$/i, '');
  const year = base.match(/\b(1[5-9]\d\d|20\d\d)\b/)?.[1];
  const author = base.split(/[\s_,–-]+/).find(w => /^\p{Lu}\p{L}+$/u.test(w));
  return [author, year].filter(Boolean).join(' ') || base.slice(0, 40);
}

/** Keep a PDF in the project: in the Sources folder if there is one, else Research. */
export async function addPdf(file: File, refId?: string): Promise<void> {
  if (file.size > 32 * 1024 * 1024) {
    store.say('That PDF is over 32 MB, too large to keep here');
    return;
  }
  store.say(`Adding “${file.name}”…`);
  try {
    const key = await putFile(file);
    let parent = refId ? store.node(refId) : null;
    if (!parent) {
      let sources = null as null | ReturnType<typeof store.node>;
      const research = store.project.root.find(n => n.special === 'research');
      sources = research?.children.find(n => n.kind === 'folder' && n.title === 'Sources') ?? research ?? null;
      parent = sources;
    }
    const n = store.addNode('doc', parent?.id, { title: file.name.replace(/\.pdf$/i, ''), inside: parent?.kind === 'folder', paras: [] });
    store.update(n.id, { file: { type: 'pdf', key, name: file.name, cite: citeFromName(file.name), highlights: [] } });
    store.openIn(store.ui.panes.find(p => p.key !== store.ui.writeKey)?.key ?? store.ui.focusKey, n.id);
    store.say('PDF added. Select a passage to fade it into your draft, quote it, or keep its language');
  } catch (e) {
    store.say('Could not add the PDF: ' + ((e as Error).message || e));
  }
}
