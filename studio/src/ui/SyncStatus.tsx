import { useSync } from '../sync/controller';

/** Small dot on the Sync button: green when folders are in step, orange while working, red on trouble. */
export function SyncStatus() {
  const s = useSync();
  if (!s.mirror.adapter && !s.backup.adapter) return null;
  const cls = s.status.state === 'error' ? 'bad' : s.status.state === 'syncing' ? 'busy' : 'ok';
  return <span className={`dot ${cls}`} aria-label={`Sync ${s.status.state}`} />;
}
