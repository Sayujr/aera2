import { fileBytes, putFile } from '../store/blobs';
import type { Store } from '../store/store';
import type { LibraryHost } from './library';

/** The app's own store, as the shared library folder sees it. */
export const storeHost = (store: Store, device: string): LibraryHost => ({
  device,
  list: () => store.library,
  load: id => store.loadProject(id),
  flush: async () => {
    if (!(await store.saveNow())) throw new Error('This project isn’t saved here yet, so the folder waits');
    await store.refreshLibrary(); // projects another device changed on claude.ai, too
  },
  add: p => store.addProject(p),
  merge: (p, base, when) => store.mergeIn(p, base, when),
  remove: id => store.deleteProject(id),
  fileBytes,
  putFile: (d, name) => putFile(new File([d], name, { type: 'application/pdf' })),
});
