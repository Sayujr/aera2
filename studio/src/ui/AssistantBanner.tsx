import { dismissNews, reviewNews, useNews } from '../assist/assistant';
import { store } from '../store/store';

/** "New from Claude Duet": what an outside assistant handed over, with a way to look at it. */
export function AssistantBanner() {
  const news = useNews();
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
