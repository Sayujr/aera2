import { useEffect } from 'react';
import { closeDialog, useDialog } from './dialogs';
import { ExportDialog } from './ExportDialog';
import { DriveDialog } from './DriveDialog';
import { SyncDialog } from './SyncDialog';
import { LibraryDialog } from './LibraryDialog';

export function DialogHost() {
  const d = useDialog();
  useEffect(() => {
    if (!d) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && closeDialog();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [d]);
  if (!d) return null;
  return (
    <div
      className="scrim"
      onMouseDown={e => e.target === e.currentTarget && closeDialog()}
    >
      <div className={`dlg ${d.kind === 'library' ? 'wide' : ''}`} role="dialog" aria-modal="true">
        {d.kind === 'export' && <ExportDialog nodeId={d.nodeId} />}
        {d.kind === 'drive' && <DriveDialog nodeId={d.nodeId} />}
        {d.kind === 'sync' && <SyncDialog />}
        {d.kind === 'library' && <LibraryDialog tab={d.tab} />}
      </div>
    </div>
  );
}
