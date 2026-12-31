import { dismissNews, reviewNews, useNews } from '../assist/assistant';
import { store, useStore } from '../store/store';
import { compareDocs } from './compare';
import { openDialog } from './dialogs';

/** "New from Claude Duet": what an outside assistant handed over, with a way to look at it. */
export function AssistantBanner() {
  const news = useNews();
  useStore('ui', 'tree');
  if (store.saveError)
    return (
      <div className="abanner bad" role="alert">
        <span className="at">
          <b>Not saved yet.</b> Escritoire keeps trying; leave it open until this goes. ({store.saveError})
        </span>
        <button className="btn pri" onClick={() => void store.saveNow()}>
          Try now
        </button>
        <button className="btn" onClick={() => openDialog({ kind: 'export', nodeId: store.ui.selId })}>
          Copy the writing out…
        </button>
      </div>
    );
  const sbs = store.sideBySide.filter(x => store.node(x.here) && store.node(x.other));
  if (sbs.length) {
    const x = sbs[0];
    const done = () => {
      store.sideBySide = store.sideBySide.filter(y => y !== x);
      store.emit('ui');
    };
    return (
      <div className="abanner bad" role="status">
        <span className="at">
          <b>“{x.title}” was changed on two devices at once.</b> Both versions are kept, side by side in the binder.
          {sbs.length > 1 ? ` · and ${sbs.length - 1} more` : ''}
        </span>
        <button
          className="btn pri"
          onClick={() => {
            compareDocs(x.here, x.other);
            done();
          }}
        >
          Compare
        </button>
        <button className="btn" onClick={done}>
          Later
        </button>
      </div>
    );
  }
  if (!news.length) return null;
  const n = news[0];
  const where = n.project && n.project !== store.project.id ? store.library.find(m => m.id === n.project)?.name : '';
  const canOpen = n.ok && (n.kind === 'revision' || n.kind === 'document' || n.kind === 'project');
  return (
    <div className={`abanner ${n.ok ? '' : 'bad'}`} role="status">
      <span className="at">
        <b>{n.ok ? `New from ${n.from}` : `From ${n.from}`}:</b> {n.result}
        {where ? ` (in “${where}”)` : ''}
        {news.length > 1 ? ` · and ${news.length - 1} more` : ''}
      </span>
      {canOpen && (
        <button className="btn pri" onClick={() => void reviewNews(n)}>
          {n.kind === 'project' ? 'Open it' : n.kind === 'revision' ? 'Review' : 'Open'}
        </button>
      )}
      <button className="btn" onClick={() => dismissNews(n.item)}>
        {canOpen ? 'Later' : 'OK'}
      </button>
    </div>
  );
}
