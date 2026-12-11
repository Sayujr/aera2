import { createRoot } from 'react-dom/client';

/** An in-page yes/no question (claude.ai refuses the browser's own confirm()). */
export function ask(message: string, yes = 'OK', danger = false): Promise<boolean> {
  return new Promise(resolve => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const end = (v: boolean) => {
      root.unmount();
      host.remove();
      resolve(v);
    };
    root.render(
      <div className="askback" onMouseDown={e => e.target === e.currentTarget && end(false)} onKeyDown={e => e.key === 'Escape' && end(false)}>
        <div className="askbox" role="alertdialog" aria-label={message}>
          <p>{message}</p>
          <div className="row2">
            <span className="grow" />
            <button className="btn" onClick={() => end(false)}>
              Cancel
            </button>
            <button autoFocus className={`btn ${danger ? 'danger' : 'primary'}`} onClick={() => end(true)}>
              {yes}
            </button>
          </div>
        </div>
      </div>,
    );
  });
}
