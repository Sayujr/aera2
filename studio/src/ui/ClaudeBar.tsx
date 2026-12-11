import { useEffect, useState } from 'react';
import { storageKind } from '../store/kv';

interface Install {
  state(): Promise<string>;
  request(): Promise<unknown>;
  open?(): Promise<unknown>;
}
type Host = { use: (n: string) => Promise<unknown> };

/** On claude.ai: where the writing is kept, and installing Escritoire as a desktop app. */
export function ClaudeBar() {
  const [kind, setKind] = useState<string>('');
  const [inst, setInst] = useState<{ api: Install; state: string } | null>(null);

  useEffect(() => {
    void storageKind().then(setKind);
    const h = (globalThis as { claude?: Host }).claude;
    if (!h) return;
    void h
      .use('desktop')
      .then(async d => {
        const dk = d as { install?: Install; app?: { dock?: { setIcon(u: string): Promise<unknown> } } } | null;
        // The installed app's own icon.
        if (dk?.app?.dock) {
          const img = new Image();
          img.onload = () => {
            const c = document.createElement('canvas');
            c.width = c.height = 256;
            c.getContext('2d')?.drawImage(img, 0, 0, 256, 256);
            void dk.app!.dock!.setIcon(c.toDataURL('image/png')).catch(() => {});
          };
          img.src = './icon-192.png';
        }
        const api = dk?.install;
        if (!api) return;
        const state = await api.state().catch(() => 'unavailable');
        setInst({ api, state });
      })
      .catch(() => {});
  }, []);

  const label =
    kind === 'claude' ? 'Saved on claude.ai' : kind === 'device' ? 'Saved in this browser only' : kind === 'memory' ? 'Not saved: storage is off' : '';
  const tip =
    kind === 'claude'
      ? 'Your writing is kept in your own private space on claude.ai and follows you between visits and devices. Nobody else who opens this page can read it.'
      : 'claude.ai storage isn’t available here, so writing is kept only in this browser.';

  return (
    <>
      {label && (
        <span className={`savedchip ${kind}`} title={tip}>
          {label}
        </span>
      )}
      {inst?.state === 'available' && (
        <button
          className="ib"
          title="Install Escritoire as a desktop app from the Claude desktop app"
          onClick={async () => {
            await inst.api.request().catch(() => {});
            setInst({ ...inst, state: await inst.api.state().catch(() => inst.state) });
          }}
        >
          Install app
        </button>
      )}
      {inst?.state === 'installed' && inst.api.open && (
        <button className="ib" title="Open the installed desktop app" onClick={() => void inst.api.open?.().catch(() => {})}>
          Open app
        </button>
      )}
    </>
  );
}
