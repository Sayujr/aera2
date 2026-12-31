import { useEffect, useRef, useState } from 'react';
import { canDictate, prepareDictation, startDictation, type Dictation } from '../ai/voice';
import { draftDocs } from '../progress/progress';
import { ledgerBooks, loadLedger, openReview } from '../store/ledger';
import { store } from '../store/store';
import { closeDialog } from './dialogs';
import { ask } from './ask';
import { ownFaded } from './ExcerptDialog';

const QS = [
  ['What stayed with you?', 'A scene, a sentence, an idea. Say it before you judge it.'],
  ['What is the book trying to do, and does it manage?', 'Where it works, where it lets you down, and why.'],
  ['Who is it for?', 'What to read it beside, what to be ready for, and whether you would read it again.'],
] as const;
const EACH = 200; // seconds; three make ten minutes

/** Three questions about a book, answered aloud or typed. The answers become your own faded draft. */
export function QuickReview({ title: t0, author: a0 }: { title?: string; author?: string }) {
  const book = store.project.book;
  const [title, setTitle] = useState(t0 ?? book?.title ?? '');
  const [author, setAuthor] = useState(a0 ?? book?.author ?? '');
  const [step, setStep] = useState(-1);
  const [ans, setAns] = useState(['', '', '']);
  const [spoken, setSpoken] = useState(false);
  const [left, setLeft] = useState(EACH);
  const [partial, setPartial] = useState('');
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState('');
  const [, tick] = useState(0);
  const mic = useRef<Dictation | null>(null);
  const at = useRef(0);
  useEffect(() => {
    prepareDictation();
    void loadLedger().then(() => tick(x => x + 1));
    return () => void mic.current?.stop();
  }, []);
  useEffect(() => {
    if (step < 0 || step > 2) return;
    setLeft(EACH);
    const t = setInterval(() => setLeft(l => l - 1), 1000);
    return () => clearInterval(t);
  }, [step]);

  function listen() {
    if (on) return void mic.current?.stop();
    at.current = step;
    const d = startDictation({
      onPartial: setPartial,
      onFinal: t => {
        setPartial('');
        setSpoken(true);
        // Words still arriving when you have moved on belong to the question they answered.
        const k = at.current;
        setAns(a => a.map((x, i) => (i === k ? (x.trim() ? x.trimEnd() + ' ' : '') + t.trim() : x)));
      },
      onEnd: r => {
        mic.current = null;
        setOn(false);
        setPartial('');
        if (r === 'not_granted' || r === 'not-allowed') setMsg('The microphone wasn’t allowed. You can type, or use your keyboard’s microphone.');
      },
    });
    mic.current = d;
    setOn(!!d);
  }
  async function next(k: number) {
    await mic.current?.stop();
    setStep(k);
  }
  async function finish() {
    await mic.current?.stop();
    const text = ans.map(a => a.trim()).filter(Boolean);
    const books = ledgerBooks();
    const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
    const b = books.find(x => same(x.title, title) && (!author.trim() || same(x.author, author))) ?? books.find(x => same(x.title, title));
    const here = store.project.kind === 'review' && book && same(book.title, title);
    if (here) {
      /* already in its project */
    } else if (b) await openReview(b);
    else await store.createProject('review', title.trim(), { title: title.trim(), author: author.trim(), edition: '', dateRead: '', rating: 0 });
    const docs = draftDocs(store.project).filter(n => n.kind === 'doc');
    const doc = docs.find(n => /^review$/i.test(n.title.trim())) ?? docs[0] ?? store.addNode('doc', undefined, { title: 'Review' });
    const had = doc.paras.filter(p => p.runs.length || p.ghost);
    store.setParas(doc.id, [...had, ...text.map(t => ownFaded(t, spoken ? 'talk' : 'start', spoken ? 'your talk' : 'your start'))], 'review');
    store.openIn(store.ui.writeKey, doc.id);
    closeDialog();
    store.say('Your answers are in, faded. Write over them: Tab takes a word, Tab Tab a sentence');
  }
  const leave = async () => {
    if (ans.some(a => a.trim()) && !(await ask('Leave without keeping your answers?', 'Leave', true))) return;
    closeDialog();
  };

  if (step < 0)
    return (
      <div className="cdlg">
        <h2>Ten-minute review</h2>
        <p className="sub">Three questions, about three minutes each. Talk or type; your answers become your own faded draft, in the book’s review project.</p>
        <label className="fl">
          Book
          <input
            id="qr-title"
            type="text"
            list="qr-books"
            value={title}
            onChange={e => {
              setTitle(e.target.value);
              const b = ledgerBooks().find(x => x.title === e.target.value);
              if (b) setAuthor(b.author);
            }}
          />
          <datalist id="qr-books">
            {title.length > 1 &&
              ledgerBooks()
                .filter(b => b.title.toLowerCase().includes(title.toLowerCase()))
                .slice(0, 12)
                .map(b => <option key={b.id} value={b.title} />)}
          </datalist>
        </label>
        <label className="fl">
          Author
          <input type="text" value={author} onChange={e => setAuthor(e.target.value)} />
        </label>
        <div className="acts">
          <span className="grow" />
          <button className="btn" onClick={closeDialog}>
            Cancel
          </button>
          <button className="btn pri" disabled={!title.trim()} onClick={() => setStep(0)}>
            Start
          </button>
        </div>
      </div>
    );
  const over = left < 0;
  const clock = `${over ? '+' : ''}${Math.floor(Math.abs(left) / 60)}:${String(Math.abs(left) % 60).padStart(2, '0')}`;
  return (
    <div className="cdlg">
      <p className="note">
        {title} · question {step + 1} of 3 · <span aria-label="time for this question">{clock}</span>
        {over ? ' over; finish the thought' : ''}
      </p>
      <h2>{QS[step][0]}</h2>
      <p className="sub">{QS[step][1]}</p>
      <textarea
        id="qr-answer"
        key={step}
        rows={8}
        autoFocus
        value={ans[step]}
        aria-label={QS[step][0]}
        placeholder={canDictate() ? 'Press 🎤 and talk, or type' : 'Type, or dictate with your device’s own microphone key'}
        onChange={e => setAns(ans.map((x, i) => (i === step ? e.target.value : x)))}
      />
      {partial && <p className="note">{partial}…</p>}
      {msg && <p className="note">{msg}</p>}
      <div className="acts">
        <button className="btn" onClick={() => void leave()}>
          Cancel
        </button>
        {canDictate() && (
          <button className={`btn ${on ? 'on' : ''}`} onClick={listen}>
            {on ? '■ Stop' : '🎤 Talk'}
          </button>
        )}
        <span className="grow" />
        {step > 0 && (
          <button className="btn" onClick={() => void next(step - 1)}>
            Back
          </button>
        )}
        {step < 2 ? (
          <button className="btn pri" onClick={() => void next(step + 1)}>
            Next
          </button>
        ) : (
          <button className="btn pri" disabled={!ans.some(a => a.trim())} onClick={() => void finish()}>
            Make my draft
          </button>
        )}
      </div>
    </div>
  );
}
