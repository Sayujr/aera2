import { useEffect, useRef } from 'react';
import { closeDialog, useDialog } from './dialogs';
import { ExportDialog } from './ExportDialog';
import { DriveDialog } from './DriveDialog';
import { SyncDialog } from './SyncDialog';
import { LibraryDialog } from './LibraryDialog';
import { MergeView } from './MergeView';
import { ClaudeDialog } from './ClaudeDialog';
import { HelpDialog } from './HelpDialog';
import { Welcome } from './Welcome';
import { DocTargetDialog, ProgressDialog, SessionDialog, TargetsDialog, TodayDialog } from './Progress';
import { NamesDialog } from './NamesDialog';
import { ApiKeyDialog } from './ApiKeyDialog';
import { FixesDialog } from './FixesDialog';
import { CiteDialog } from './CiteDialog';
import { RealNamesDialog } from './RealNamesDialog';
import { ExcerptDialog } from './ExcerptDialog';
import { QuickReview } from './QuickReview';
import { WriteWithClaude } from './WriteWithClaude';

export function DialogHost() {
  const d = useDialog();
  const box = useRef<HTMLDivElement>(null);
  const kind = d?.kind;
  useEffect(() => {
    // Move the keyboard into the dialog and name it for screen readers.
    const el = box.current;
    if (!el) return;
    const h = el.querySelector('h2');
    if (h) {
      h.id ||= 'dlg-title';
      el.setAttribute('aria-labelledby', h.id);
    }
    if (!el.contains(document.activeElement)) el.focus();
  }, [kind]);
  useEffect(() => {
    if (!d) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !['excerpt', 'quickreview', 'realnames'].includes(d.kind) && closeDialog();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [d]);
  if (!d) return null;
  return (
    <div
      className="scrim"
      onMouseDown={e => e.target === e.currentTarget && !['excerpt', 'quickreview', 'realnames'].includes(d.kind) && closeDialog()}
    >
      <div className={`dlg ${['library', 'claude', 'welcome', 'helpers', 'names'].includes(d.kind) ? 'wide' : ''} ${d.kind === 'merge' || d.kind === 'help' || d.kind === 'progress' ? 'full' : ''}`} role="dialog" aria-modal="true" tabIndex={-1} ref={box}>
        {d.kind === 'export' && <ExportDialog nodeId={d.nodeId} />}
        {d.kind === 'drive' && <DriveDialog nodeId={d.nodeId} />}
        {d.kind === 'sync' && <SyncDialog />}
        {d.kind === 'library' && <LibraryDialog tab={d.tab} />}
        {d.kind === 'merge' && <MergeView left={d.left} right={d.right} intoId={d.intoId} />}
        {d.kind === 'claude' && <ClaudeDialog nodeId={d.nodeId} start={d.start} />}
        {d.kind === 'help' && <HelpDialog topic={d.topic} />}
        {d.kind === 'welcome' && <Welcome />}
        {d.kind === 'progress' && <ProgressDialog />}
        {d.kind === 'targets' && <TargetsDialog />}
        {d.kind === 'doctarget' && <DocTargetDialog nodeId={d.nodeId} />}
        {d.kind === 'session' && <SessionDialog />}
        {d.kind === 'today' && <TodayDialog />}
        {d.kind === 'names' && <NamesDialog />}
        {d.kind === 'apikey' && <ApiKeyDialog />}
        {d.kind === 'fixes' && <FixesDialog />}
        {d.kind === 'cite' && <CiteDialog paneKey={d.paneKey} citeId={d.citeId} tab={d.tab} />}
        {d.kind === 'realnames' && <RealNamesDialog />}
        {d.kind === 'excerpt' && <ExcerptDialog paneKey={d.paneKey} />}
        {d.kind === 'quickreview' && <QuickReview title={d.title} author={d.author} />}
        {d.kind === 'helpers' && <WriteWithClaude tab={d.tab} />}
      </div>
    </div>
  );
}
