import { closeDialog, useDialog } from './dialogs';

export function DialogHost() {
  const d = useDialog();
  if (!d) return null;
  return (
    <div className="scrim" onMouseDown={e => e.target === e.currentTarget && closeDialog()}>
      <div className="dlg" role="dialog" aria-modal="true">
        <p>Coming up: {d.kind}</p>
        <button className="ib" onClick={closeDialog}>Close</button>
      </div>
    </div>
  );
}
