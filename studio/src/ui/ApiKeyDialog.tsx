import { useEffect, useState } from 'react';
import { askWithKey, loadKey, maskKey, saveKey } from '../ai/apiKey';
import { store } from '../store/store';
import { closeDialog } from './dialogs';

/** Claude inside this version, through your own Anthropic API key. */
export function ApiKeyDialog() {
  const [have, setHave] = useState<string | null>(null);
  const [val, setVal] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadKey().then(setHave);
  }, []);

  async function test(k: string): Promise<boolean> {
    setBusy(true);
    setMsg('Checking the key with Anthropic…');
    try {
      await askWithKey('Reply with the single word: ok', {}, k);
      setMsg('The key works.');
      return true;
    } catch (e) {
      setMsg((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cdlg">
      <h2>Claude API key</h2>
      <p className="sub">
        With a key from the Claude Console (platform.claude.com → API keys), Claude answers inside this version of Escritoire instead of by copy and paste. Anthropic bills the key per use, separately from a Claude plan. The key is kept on this computer only: it is never put in a project, the library folder or a backup.
      </p>
      {have ? (
        <p>
          A key is saved: <b>{maskKey(have)}</b>
        </p>
      ) : (
        <p className="mut">No key is saved; Ask Claude copies your text and opens claude.ai.</p>
      )}
      <label className="fl">
        {have ? 'Replace it with' : 'Paste your key'}
        <input type="password" value={val} autoComplete="off" spellCheck={false} onChange={e => setVal(e.target.value)} placeholder="sk-ant-…" id="anthropic-key" />
      </label>
      {msg && <p className="mut">{msg}</p>}
      <div className="acts">
        {have && (
          <button
            className="btn danger"
            disabled={busy}
            onClick={async () => {
              await saveKey('');
              setHave(null);
              setMsg('The key was removed from this computer.');
            }}
          >
            Remove the key
          </button>
        )}
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        {have && !val.trim() && (
          <button className="btn" disabled={busy} onClick={() => void test(have)}>
            Test it
          </button>
        )}
        <button
          className="btn pri"
          disabled={busy || !val.trim()}
          onClick={async () => {
            const k = val.trim();
            if (!(await test(k))) return;
            await saveKey(k);
            setHave(k);
            setVal('');
            store.say('Key saved. Claude now answers inside Escritoire');
          }}
        >
          Check and save
        </button>
      </div>
    </div>
  );
}
