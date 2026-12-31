import { useEffect, useRef, useState } from 'react';
import type { Alt, Para } from '../model/types';
import { paraText, wordCount } from '../model/util';
import { ASKS, buildPrompt, claudeHere, claudeVia, parasToPlain, plainToParas, sendToClaudeAi, spellingOnly, type Ask } from '../ai/claude';
import { ESCRITOIRE_ON_CLAUDE } from '../ai/links';
import { alignParas, wordSwaps } from '../editor/diff';
import { cleanGhost } from '../editor/ghost';
import { editors, piecesFromSelection } from '../editor/registry';
import { learnSwaps } from '../editor/typos';
import { store } from '../store/store';
import { closeDialog, openDialog } from './dialogs';

/**
 * Send to Claude and bring it back. On claude.ai one button asks Claude; elsewhere the text
 * is copied, claude.ai opens, and the answer is pasted back here. What comes back opens in
 * the merge view, joins faded paragraphs as ⇧Tab versions, or (for questions) goes to notes.
 */
export function ClaudeDialog({ nodeId, start }: { nodeId?: string; start?: Ask['id'] }) {
  const node = store.node(nodeId ?? store.ui.panes.find(p => p.key === store.ui.focusKey)?.id ?? store.ui.selId);
  const ed = editors.get(store.ui.focusKey);
  const sel = ed && !ed.state.selection.empty ? piecesFromSelection(ed) : [];
  const [scope, setScope] = useState<'sel' | 'doc'>(sel.length ? 'sel' : 'doc');
  const [askId, setAskId] = useState<Ask['id']>(start ?? 'typos');
  const [custom, setCustom] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState('');
  const [here, setHere] = useState<boolean | null>(null);
  // Faded text is not your writing: it goes along only if you say so (or if there is nothing else).
  const [withFaded, setWithFaded] = useState(!node?.paras.some(p => p.runs.length));
  const abort = useRef<AbortController | null>(null);
  const ask = ASKS.find(a => a.id === askId)!;
  useEffect(() => {
    void claudeHere().then(s => setHere(!!s));
  }, []);
  if (!node) return <p>Open a document first.</p>;

  const fadedWords = scope === 'doc' ? node.paras.reduce((a, p) => a + wordCount(p.ghost), 0) : 0;
  const mineParas: Para[] = scope === 'doc' && !withFaded ? node.paras.filter(p => p.runs.length).map(p => ({ ...p, ghost: '' })) : scope === 'sel' ? sel.map(p => ({ runs: [{ text: p.g }], level: p.l as Para['level'], ghost: '' })) : node.paras;
  const text = parasToPlain(mineParas);
  const prompt = buildPrompt(ask, custom, text);
  const words = text.split(/\s+/).filter(Boolean).length;

  async function run() {
    const s = await claudeHere();
    if (!s) return;
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy('Asking Claude…');
    setAnswer('');
    try {
      const r = await s(prompt, { onText: e => setAnswer(e.text), signal: abort.current.signal, modelTier: words > 3000 ? 'complex' : 'default', cache: false });
      setAnswer(r.text);
      setBusy(r.truncated ? 'Claude’s answer was cut short; only part of the text came back.' : '');
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setBusy(err.code === 'not_granted' ? 'Claude wasn’t allowed for this page.' : err.code === 'rate_limited' ? 'Claude is busy for now (a usage limit). Try again later.' : err.code && err.code !== 'unavailable' && err.message ? err.message + '.' : 'Claude didn’t answer: ' + (err.message ?? String(e)));
    }
  }

  /** Claude's paragraphs, with "Fix typos only" held to spelling changes. */
  function theirs(): Para[] {
    const back = plainToParas(answer);
    if (ask.id !== 'typos') return back;
    const mine = mineParas.map(p => cleanGhost(paraText(p) + ' ' + p.ghost)).filter(Boolean);
    const rows = alignParas(
      mine,
      back.map(p => paraText(p)),
      0.3,
    );
    return rows.filter(r => r.l !== null).map(r => ({ ...mineParas.filter(p => cleanGhost(paraText(p) + ' ' + p.ghost))[r.l!], runs: [{ text: r.r !== null ? spellingOnly(mine[r.l!], paraText(back[r.r])) : mine[r.l!] }], ghost: '' }));
  }

  function toMerge() {
    const label = `Claude: ${ask.label}`;
    openDialog({
      kind: 'merge',
      left: { label: node!.title, src: node!.id, paras: mineParas },
      right: { label, src: 'claude', paras: theirs() },
      // In place only when everything in the document went along; otherwise beside it.
      intoId: scope === 'doc' && (withFaded || !fadedWords) ? node!.id : undefined,
    });
  }

  function toAlts() {
    const back = theirs();
    const docTexts = node!.paras.map(p => cleanGhost(paraText(p) + ' ' + p.ghost));
    const rows = alignParas(
      docTexts,
      back.map(p => paraText(p)),
      0.3,
    );
    let n = 0;
    const paras = node!.paras.map(p => ({ ...p }));
    for (const r of rows) {
      if (r.l === null || r.r === null) continue;
      const p = paras[r.l];
      const ct = paraText(back[r.r]);
      if (!p.ghost || ct === docTexts[r.l]) continue;
      const alts: Alt[] = p.alts?.length ? [...p.alts] : [{ src: 'faded', label: 'faded text', text: docTexts[r.l] }];
      alts.push({ src: 'claude', label: `Claude (${ask.label.toLowerCase()})`, text: ct });
      p.alts = alts;
      n++;
    }
    store.setParas(node!.id, paras, 'claude');
    learn();
    store.say(n ? `Claude’s version is under ${n} faded paragraph${n > 1 ? 's' : ''}: ⇧Tab to see it` : 'No faded paragraphs matched. Use the merge view instead');
    closeDialog();
  }

  function toNotes() {
    store.update(node!.id, { notes: (node!.notes ? node!.notes + '\n\n' : '') + `Claude: ${ask.label}\n${answer.trim()}` });
    store.say('Claude’s points were added to the document’s notes');
    closeDialog();
  }

  function learn() {
    if (ask.id !== 'typos') return;
    const mine = mineParas.map(p => paraText(p));
    const back = theirs().map(p => paraText(p));
    learnSwaps(mine.flatMap((m, i) => (back[i] ? wordSwaps(m, back[i]) : [])));
  }

  async function paste() {
    const t = await navigator.clipboard?.readText().catch(() => '');
    if (t) setAnswer(t);
    else setBusy('The clipboard couldn’t be read here. Paste into the box with ⌘V.');
  }

  return (
    <div className="cdlg">
      <h2>Ask Claude</h2>
      <p className="sub">
        {here ? (claudeVia === 'key' ? 'Claude answers here, through your API key (Anthropic bills it per use). ' : 'Claude answers here, on your Claude plan. ') : 'Your text is copied and claude.ai opens; paste Claude’s answer back below. '}
        Claude’s words arrive faded, for you to write over, or as notes. Nothing is sent until you press the button.
      </p>
      <div className="row2">
        <b>Text:</b>
        <label>
          <input type="radio" checked={scope === 'doc'} onChange={() => setScope('doc')} /> “{node.title}”
        </label>
        <label>
          <input type="radio" checked={scope === 'sel'} disabled={!sel.length} onChange={() => setScope('sel')} /> the selection{sel.length ? '' : ' (select text first)'}
        </label>
        <span style={{ color: 'var(--mut)' }}>· {words} words</span>
        {fadedWords > 0 && (
          <label>
            <input type="checkbox" checked={withFaded} onChange={e => setWithFaded(e.target.checked)} /> also the {fadedWords} faded words (not yours yet)
          </label>
        )}
      </div>
      <div className="row2">
        {ASKS.map(a => (
          <label key={a.id} className={`chipr ${askId === a.id ? 'on' : ''}`}>
            <input type="radio" checked={askId === a.id} onChange={() => setAskId(a.id)} /> {a.label}
          </label>
        ))}
      </div>
      {askId === 'custom' && <textarea className="cbox" rows={2} value={custom} onChange={e => setCustom(e.target.value)} placeholder="What should Claude do with this text?" />}
      <div className="row2">
        {here ? (
          <button className="btn pri" onClick={() => void run()} disabled={!words || (askId === 'custom' && !custom.trim())}>
            Ask Claude
          </button>
        ) : (
          <>
            <button
              className="btn pri"
              disabled={!words || (askId === 'custom' && !custom.trim())}
              onClick={async () => {
                const r = await sendToClaudeAi(prompt);
                setBusy(r === 'stopped' ? 'Not sent.' : r === 'opened' ? 'Copied, and claude.ai opened. When Claude answers, copy its reply and come back.' : 'Copied. Open claude.ai, paste, and copy the reply back.');
              }}
            >
              Copy and open claude.ai
            </button>
            <button className="btn" onClick={() => void paste()}>
              Paste Claude’s answer
            </button>
            {ESCRITOIRE_ON_CLAUDE && (
              <a className="btn" href={ESCRITOIRE_ON_CLAUDE} target="_blank" rel="noopener">
                Open Escritoire on claude.ai (Claude built in)
              </a>
            )}
          </>
        )}
        {busy && <span>{busy}</span>}
      </div>
      <textarea className="cbox ans" rows={9} value={answer} onChange={e => setAnswer(e.target.value)} placeholder={here ? 'Claude’s answer appears here.' : 'Paste Claude’s answer here.'} />
      <div className="acts">
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        {ask.kind === 'notes' ? (
          <button className="btn pri" disabled={!answer.trim()} onClick={toNotes}>
            Add to notes
          </button>
        ) : (
          <>
            <button className="btn" disabled={!answer.trim()} onClick={toAlts} title="Claude’s version of each faded paragraph goes under ⇧Tab">
              Add as ⇧Tab versions
            </button>
            <button className="btn pri" disabled={!answer.trim()} onClick={toMerge}>
              Open in merge view
            </button>
          </>
        )}
      </div>
    </div>
  );
}
