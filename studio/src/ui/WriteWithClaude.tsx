import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { Memo } from '../model/types';
import { paraText, uuid, walk } from '../model/util';
import { claudeHere, sendToClaudeAi } from '../ai/claude';
import { SAMPLE_TYPES, fileText, htmlText, pdfText } from '../ai/extract';
import { loadStyle, saveStyle, stylePrompt, styleNow, withStyle, type Sample, type StyleNote } from '../ai/style';
import { editors, fadeInto } from '../editor/registry';
import { addMemo, blockWithQuote, clearMemos, newMemo } from '../editor/memos';
import { blockIndexAt, currentBlock } from '../editor/writeOver';
import { fileBytes } from '../store/blobs';
import { store } from '../store/store';
import { closeDialog } from './dialogs';

/**
 * Help that keeps your voice. Claude asks and flags; you write.
 *  - Style note: from samples you choose, so suggestions sound like you.
 *  - Interview: questions in the margin about the paragraph or document.
 *  - Passes: clarity, claims, your habits, a reverse outline; marks, never rewrites.
 *  - From sources: a faded paragraph drawn from the project's PDFs and notes, cited.
 */

export type HelperTab = 'style' | 'interview' | 'passes' | 'sources';

/* ---------- asking Claude, here or by way of claude.ai ---------- */

function useClaude() {
  const [here, setHere] = useState<boolean | null>(null);
  const [busy, setBusy] = useState('');
  const [answer, setAnswer] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    void claudeHere().then(s => setHere(!!s));
    return () => abort.current?.abort();
  }, []);
  async function ask(prompt: string, long = false) {
    const s = await claudeHere();
    if (!s) {
      const r = await sendToClaudeAi(prompt);
      setBusy(r === 'stopped' ? 'Not sent.' : r === 'opened' ? 'Copied, and claude.ai opened. Copy Claude’s reply and paste it below.' : 'Copied. Open claude.ai, paste, and bring the reply back below.');
      return;
    }
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy('Asking Claude…');
    setAnswer('');
    try {
      const r = await s(prompt, { onText: e => setAnswer(e.text), signal: abort.current.signal, modelTier: long ? 'complex' : 'default', cache: false });
      setAnswer(r.text);
      setBusy('');
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setBusy(err.code === 'rate_limited' ? 'Claude is busy for now (a usage limit). Try again later.' : err.code && err.code !== 'unavailable' && err.message ? err.message + '.' : 'Claude didn’t answer: ' + (err.message ?? String(e)));
    }
  }
  async function paste() {
    const t = await navigator.clipboard?.readText().catch(() => '');
    if (t) setAnswer(t);
    else setBusy('The clipboard couldn’t be read here. Paste into the box with ⌘V.');
  }
  return { here, busy, setBusy, answer, setAnswer, ask, paste };
}
type ClaudeIO = ReturnType<typeof useClaude>;

function AskRow({ io, label, disabled, prompt, long }: { io: ClaudeIO; label: string; disabled?: boolean; prompt: () => string; long?: boolean }) {
  return (
    <div className="row2">
      <button className="btn pri" disabled={disabled} onClick={() => void io.ask(prompt(), long)}>
        {io.here ? label : label + ' (copies, opens claude.ai)'}
      </button>
      {!io.here && (
        <button className="btn" onClick={() => void io.paste()}>
          Paste Claude’s reply
        </button>
      )}
      {io.busy && <span>{io.busy}</span>}
    </div>
  );
}

/* ---------- the document in front of you ---------- */

function target(): { ed: Editor | undefined; nodeId: string } {
  const key = store.ui.focusKey;
  return { ed: editors.get(key) ?? editors.get(store.ui.writeKey), nodeId: store.pane(key)?.id ?? store.ui.selId };
}

/** Paragraphs numbered from 1, with text. */
function numbered(ed: Editor): { n: number; index: number; text: string }[] {
  const out: { n: number; index: number; text: string }[] = [];
  let i = 0;
  ed.state.doc.forEach(b => {
    const t = b.textContent.trim();
    if (t) out.push({ n: out.length + 1, index: i, text: t });
    i++;
  });
  return out;
}

/** Lines like `quoted words ::: note` (or `3 ::: note`). */
export function parseMarks(answer: string): { key: string; note: string }[] {
  return answer
    .split('\n')
    .map(l => l.trim().replace(/^[-*•\d.)\s]+(?=["“])/, ''))
    .map(l => l.match(/^["“]?(.+?)["”]?\s*:::\s*(.+)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map(m => ({ key: m[1].trim().replace(/^["“]|["”]$/g, ''), note: m[2].trim() }));
}

/** Pin Claude's marks to the paragraphs they quote; what can't be placed goes to notes. */
function pinMarks(ed: Editor, nodeId: string, marks: { key: string; note: string }[], make: (q: string, note: string) => Memo, byNumber = false): number {
  let placed = 0;
  const lost: string[] = [];
  const nums = byNumber ? numbered(ed) : [];
  for (const m of marks) {
    let index = -1;
    if (byNumber) index = nums.find(x => String(x.n) === m.key.replace(/\D/g, ''))?.index ?? -1;
    else index = blockWithQuote(ed.state, m.key);
    if (index >= 0 && addMemo(ed, make(byNumber ? '' : m.key, m.note), index)) placed++;
    else lost.push(`“${m.key}”: ${m.note}`);
  }
  if (lost.length) {
    const n = store.node(nodeId);
    if (n) store.update(n.id, { notes: (n.notes ? n.notes + '\n\n' : '') + 'Claude (couldn’t be placed):\n' + lost.join('\n') });
  }
  return placed;
}

/* ---------- the dialog ---------- */

export function WriteWithClaude({ tab: start }: { tab?: HelperTab }) {
  const [tab, setTab] = useState<HelperTab>(start ?? 'interview');
  const io = useClaude();
  useEffect(() => {
    io.setAnswer('');
    io.setBusy('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  return (
    <div className="cdlg wwc">
      <h2>Write with Claude, in your own words</h2>
      <p className="sub">Claude asks, marks and suggests; you write. Questions and marks appear as cards under paragraphs; suggestions arrive faded, counted as Claude’s.</p>
      <div className="seg tabs4">
        {(
          [
            ['interview', 'Interview me'],
            ['passes', 'Revision passes'],
            ['sources', 'From my sources'],
            ['style', 'My style note'],
          ] as [HelperTab, string][]
        ).map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'interview' && <Interview io={io} />}
      {tab === 'passes' && <Passes io={io} />}
      {tab === 'sources' && <Sources io={io} />}
      {tab === 'style' && <StyleTab io={io} />}
    </div>
  );
}

function Interview({ io }: { io: ClaudeIO }) {
  const { ed, nodeId } = target();
  const [scope, setScope] = useState<'para' | 'doc'>('para');
  const node = store.node(nodeId);
  if (!ed || !node) return <p>Open a document first.</p>;
  const b = currentBlock(ed.state);
  const text = scope === 'para' ? (b?.node.textContent ?? '') : numbered(ed).map(x => x.text).join('\n\n');
  const prompt = () =>
    `I am writing ${store.project.kind === 'review' ? 'a book review' : 'this'}${store.project.book ? ` of ${store.project.book.title} by ${store.project.book.author}` : ''}. Do not write any of it for me. Ask me 3 to 5 short, specific questions that would help me say more, or say it more truly, in my own words: what I mean, what I noticed, where I disagree, what is missing. One question per line, in the form: exact words from my text ::: question\n\n---\n\n${text}`;
  return (
    <div className="hbody">
      <div className="row2">
        <label>
          <input type="radio" checked={scope === 'para'} onChange={() => setScope('para')} /> This paragraph
        </label>
        <label>
          <input type="radio" checked={scope === 'doc'} onChange={() => setScope('doc')} /> “{node.title}”
        </label>
      </div>
      <AskRow io={io} label="Ask me questions" disabled={!text.trim()} prompt={prompt} />
      <textarea className="cbox ans" rows={7} value={io.answer} onChange={e => io.setAnswer(e.target.value)} placeholder="Claude’s questions appear here." />
      <div className="acts">
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        <button
          className="btn pri"
          disabled={!io.answer.trim()}
          onClick={() => {
            const marks = parseMarks(io.answer);
            const n = marks.length ? pinMarks(ed, nodeId, marks, (q, note) => newMemo({ text: note, by: 'claude', kind: 'q', quote: q })) : 0;
            if (!marks.length && b) addMemo(ed, newMemo({ text: io.answer.trim(), by: 'claude', kind: 'q' }));
            store.say(n || !marks.length ? 'Questions are under the paragraphs. Answer in your own words; “Answered” clears a card' : 'Couldn’t place the questions; they are in the document notes');
            closeDialog();
          }}
        >
          Pin questions to paragraphs
        </button>
      </div>
    </div>
  );
}

const PASSES = [
  {
    id: 'Clarity',
    help: 'Reader expectations (Gopen & Swan): where the subject is far from its verb, where new information isn’t at the end of the sentence, where a sentence doesn’t start from what came before.',
    ask: 'Using Gopen and Swan’s reader-expectation principles, mark the places in my text that are hard to read: subject far from its verb, the important new information not in the stress position at the end of the sentence, a topic position that does not link back to what came before, a long run-up before the point. Say briefly what is wrong; do not rewrite.',
  },
  {
    id: 'Claims',
    help: 'Claims that need support: a citation, a page number, an interview excerpt, or a softer verb.',
    ask: 'Mark the claims in my text that need support a careful reader would ask for: a citation, a page number, an interview excerpt or example, or a more cautious verb. Say briefly what is needed; do not rewrite.',
  },
  {
    id: 'Habits',
    help: 'Words and habits you overuse. Uses your style note when you have one.',
    ask: 'Mark words, phrases and habits I overuse or that weaken this text (filler, hedges, repeated words, throat-clearing). Do not rewrite.',
  },
  {
    id: 'Outline',
    help: 'A reverse outline: one line per paragraph on what it does in the argument, to check the order holds.',
    ask: 'Write a reverse outline of my text: for each numbered paragraph, one short line on what it does in the argument. Then do not add anything else.',
  },
];

function Passes({ io }: { io: ClaudeIO }) {
  const { ed, nodeId } = target();
  const [pass, setPass] = useState('Clarity');
  const node = store.node(nodeId);
  if (!ed || !node) return <p>Open a document first.</p>;
  const ps = PASSES.find(p => p.id === pass)!;
  const paras = numbered(ed);
  const outline = pass === 'Outline';
  const note = styleNow();
  const prompt = () => {
    const body = paras.map(x => (outline ? `[${x.n}] ` : '') + x.text).join('\n\n');
    const habits = pass === 'Habits' && note.note.trim() ? `My style note, for what I mean to do and avoid:\n${note.note.trim()}\n\n` : '';
    const form = outline ? 'Reply one line per paragraph, in the form: paragraph number ::: line' : 'Reply one mark per line, in the form: exact words from my text (a few) ::: what is wrong. At most 12 marks.';
    return `${habits}${ps.ask}\n\n${form}\n\n---\n\n${body}`;
  };
  return (
    <div className="hbody">
      <div className="row2">
        {PASSES.map(p => (
          <label key={p.id} className={`chipr ${pass === p.id ? 'on' : ''}`}>
            <input type="radio" checked={pass === p.id} onChange={() => setPass(p.id)} /> {p.id}
          </label>
        ))}
      </div>
      <p className="mut">{ps.help} On “{node.title}”, {paras.length} paragraphs.</p>
      <AskRow io={io} label={`Run the ${pass.toLowerCase()} pass`} disabled={!paras.length} prompt={prompt} long={paras.length > 40} />
      <textarea className="cbox ans" rows={7} value={io.answer} onChange={e => io.setAnswer(e.target.value)} placeholder="Claude’s marks appear here." />
      <div className="acts">
        <button className="btn" onClick={() => (clearMemos(ed, m => !(m.by === 'claude' && (m.kind === 'flag' || m.kind === 'outline'))), store.say('Pass marks cleared'))}>
          Clear all pass marks
        </button>
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        <button
          className="btn pri"
          disabled={!io.answer.trim()}
          onClick={() => {
            clearMemos(ed, m => !(outline ? m.kind === 'outline' : m.kind === 'flag' && m.pass === pass));
            const n = pinMarks(ed, nodeId, parseMarks(io.answer), (q, t) => newMemo({ text: t, by: 'claude', kind: outline ? 'outline' : 'flag', quote: q || undefined, pass }), outline);
            store.say(`${n} mark${n === 1 ? '' : 's'} pinned under paragraphs`);
            closeDialog();
          }}
        >
          Pin marks to paragraphs
        </button>
      </div>
    </div>
  );
}

interface Src {
  id: string;
  title: string;
  kind: 'pdf' | 'doc';
  cite: string;
}

function Sources({ io }: { io: ClaudeIO }) {
  const { ed } = target();
  const all: Src[] = [];
  const research = store.project.root.find(r => r.special === 'research');
  walk(store.project.root, n => {
    if (n.special === 'trash') return false;
    if (n.file?.type === 'pdf') all.push({ id: n.id, title: n.title, kind: 'pdf', cite: n.file.cite || n.title });
    else if (research && store.isAncestor(research.id, n.id) && n.paras.some(p => paraText(p).trim())) all.push({ id: n.id, title: n.title, kind: 'doc', cite: n.title });
  });
  const [pick, setPick] = useState<Set<string>>(() => new Set(all.slice(0, 3).map(s => s.id)));
  const [ask, setAsk] = useState('');
  const [prep, setPrep] = useState('');
  if (!ed) return <p>Open a document first.</p>;
  const b = currentBlock(ed.state);
  const idx = b ? blockIndexAt(ed.state.doc, b.pos + 1) : 0;
  const before = numbered(ed)
    .filter(x => x.index <= idx)
    .slice(-3)
    .map(x => x.text)
    .join('\n\n');

  async function build(): Promise<string> {
    setPrep('Reading sources…');
    const parts: string[] = [];
    for (const s of all.filter(x => pick.has(x.id))) {
      const n = store.node(s.id)!;
      let text = '';
      if (s.kind === 'pdf' && n.file) {
        const hl = n.file.highlights.map(h => `(p. ${h.page + (n.file!.firstPage ?? 1) - 1}) ${h.text}`).join('\n');
        let body = '';
        const bytes = await fileBytes(n.file.key);
        if (bytes) body = await pdfText(bytes, 25, n.file.firstPage ?? 1).catch(() => '');
        text = (hl ? `Highlights:\n${hl}\n\n` : '') + body.slice(0, 20000);
      } else text = n.paras.map(p => paraText(p)).join('\n\n').slice(0, 12000);
      parts.push(`### Source: ${s.cite}\n${text}`);
    }
    setPrep('');
    return withStyle(
      `Using only the sources below, draft one paragraph that could come next in my text${ask.trim() ? `, about: ${ask.trim()}` : ''}. Cite each claim from a source in brackets with its label and page. Pages are marked in the sources as [p. N]; use only those numbers, and give no page where none is marked, e.g. (${all[0]?.cite ?? 'Author 2020'}, p. 12). Do not invent anything the sources do not say. Reply with the paragraph only.\n\nMy text so far ends:\n${before || '(nothing yet)'}\n\n---\n\n${parts.join('\n\n')}`,
    );
  }

  return (
    <div className="hbody">
      {all.length ? (
        <div className="srcs">
          {all.map(s => (
            <label key={s.id}>
              <input
                type="checkbox"
                checked={pick.has(s.id)}
                onChange={e => {
                  const x = new Set(pick);
                  if (e.target.checked) x.add(s.id);
                  else x.delete(s.id);
                  setPick(x);
                }}
              />{' '}
              {s.kind === 'pdf' ? '📄' : '🗒'} {s.title} <small>({s.cite})</small>
            </label>
          ))}
        </div>
      ) : (
        <p className="empty">No sources yet: add PDFs to the project, or notes in Research.</p>
      )}
      <input className="cbox" type="text" value={ask} onChange={e => setAsk(e.target.value)} placeholder="What the paragraph should be about (optional)" />
      <div className="row2">
        <button className="btn pri" disabled={!pick.size} onClick={async () => void io.ask(await build(), true)}>
          {io.here ? 'Suggest a paragraph' : 'Suggest a paragraph (copies, opens claude.ai)'}
        </button>
        {!io.here && (
          <button className="btn" onClick={() => void io.paste()}>
            Paste Claude’s reply
          </button>
        )}
        {(prep || io.busy) && <span>{prep || io.busy}</span>}
      </div>
      <textarea className="cbox ans" rows={7} value={io.answer} onChange={e => io.setAnswer(e.target.value)} placeholder="Claude’s paragraph appears here, then goes in faded." />
      <div className="acts">
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        <button
          className="btn pri"
          disabled={!io.answer.trim()}
          onClick={() => {
            const g = io.answer.trim().replace(/\s*\n\s*/g, ' ');
            fadeInto(ed, [{ g, l: 0, alts: [{ src: 'claude', label: 'Claude (from sources)', text: g }] }], { index: idx, where: 'after' });
            store.say('In faded, after your paragraph. Write over it, or Tab to take what is right');
            closeDialog();
          }}
        >
          Put it in faded
        </button>
      </div>
    </div>
  );
}

function StyleTab({ io }: { io: ClaudeIO }) {
  const [s, setS] = useState<StyleNote | null>(null);
  const [paste, setPaste] = useState('');
  const [links, setLinks] = useState('');
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void loadStyle().then(x => setS({ ...x, samples: [...x.samples] }));
  }, []);
  useEffect(() => {
    if (io.answer && s) setS({ ...s, note: io.answer.trim() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [io.answer]);
  if (!s) return <p>Loading…</p>;
  const add = (more: Sample[]) => setS({ ...s, samples: [...s.samples, ...more] });
  const chars = s.samples.reduce((a, x) => a + x.text.length, 0);

  async function files(list: FileList | null) {
    if (!list) return;
    const fs = [...list].filter(f => SAMPLE_TYPES.test(f.name)).slice(0, 60);
    setMsg(`Reading ${fs.length} file${fs.length === 1 ? '' : 's'}…`);
    const out: Sample[] = [];
    for (const f of fs) {
      const text = await fileText(f).catch(() => '');
      if (text.trim()) out.push({ id: uuid(), name: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, kind: 'file', text: text.slice(0, 40000) });
    }
    add(out);
    setMsg(`${out.length} added${fs.length > out.length ? `; ${fs.length - out.length} had no readable text` : ''}${list.length > fs.length ? `; ${list.length - fs.length} skipped (not text, Word, RTF, HTML or PDF)` : ''}`);
  }

  async function addLinks() {
    const urls = links
      .split(/\s+/)
      .map(u => u.trim())
      .filter(u => /^https?:\/\//.test(u));
    if (!urls.length) return;
    setMsg('Trying the links…');
    const out: Sample[] = [];
    for (const u of urls) {
      let text = '';
      try {
        const r = await fetch(u);
        if (r.ok) text = htmlText(await r.text()).slice(0, 40000);
      } catch {
        /* most sites can't be read from inside a page */
      }
      out.push({ id: uuid(), name: u, kind: 'link', text, ok: !!text.trim() });
    }
    add(out);
    setLinks('');
    const bad = out.filter(x => !x.ok).length;
    setMsg(bad ? `${bad} link${bad === 1 ? '' : 's'} couldn’t be read from here. They go to Claude as links when you use claude.ai to write the note (Claude reads them there); or paste their text instead.` : 'Links read');
  }

  async function addDocs() {
    const docs: Sample[] = [];
    walk(store.project.root, n => {
      if (n.special === 'trash' || n.special === 'research') return false;
      const t = n.paras.map(p => paraText(p)).join('\n\n');
      if (t.trim().split(/\s+/).length > 60) docs.push({ id: uuid(), name: `${store.project.name}: ${n.title}`, kind: 'doc', text: t.slice(0, 20000) });
    });
    add(docs.slice(0, 40));
    setMsg(`${Math.min(40, docs.length)} documents from “${store.project.name}” added`);
  }

  const unreadLinks = s.samples.some(x => x.kind === 'link' && !x.ok);
  return (
    <div className="hbody">
      <p className="mut">Give Claude samples of your writing: files, a folder, pasted text, links, or this project’s documents. Claude writes a short note on how you write; you edit it. It is kept on this device and sent only with requests for words.</p>
      <div className="row2">
        <button className="btn" onClick={() => fileRef.current?.click()}>
          Add files…
        </button>
        <button className="btn" onClick={() => dirRef.current?.click()}>
          Add a folder…
        </button>
        <button className="btn" onClick={() => void addDocs()}>
          Add this project’s documents
        </button>
        <input ref={fileRef} type="file" multiple hidden accept=".txt,.md,.markdown,.html,.htm,.docx,.rtf,.pdf" onChange={e => void files(e.target.files)} />
        <input ref={dirRef} type="file" multiple hidden {...({ webkitdirectory: '' } as Record<string, string>)} onChange={e => void files(e.target.files)} />
      </div>
      <div className="two">
        <label className="fl">
          Paste text
          <textarea className="cbox" rows={3} value={paste} onChange={e => setPaste(e.target.value)} placeholder="A review, a chapter, an essay…" />
          <button className="btn" disabled={!paste.trim()} onClick={() => (add([{ id: uuid(), name: `Pasted, ${paste.trim().split(/\s+/).slice(0, 5).join(' ')}…`, kind: 'paste', text: paste }]), setPaste(''))}>
            Add pasted text
          </button>
        </label>
        <label className="fl">
          Links (one per line)
          <textarea className="cbox" rows={3} value={links} onChange={e => setLinks(e.target.value)} placeholder="https://www.goodreads.com/review/show/…" />
          <button className="btn" disabled={!links.trim()} onClick={() => void addLinks()}>
            Add links
          </button>
        </label>
      </div>
      {msg && <p className="mut">{msg}</p>}
      {s.samples.length > 0 && (
        <ul className="samples">
          {s.samples.map(x => (
            <li key={x.id}>
              <span>
                {x.kind === 'link' ? '🔗' : x.kind === 'doc' ? '📝' : x.kind === 'paste' ? '✎' : '📄'} {x.name}
              </span>
              <small>{x.kind === 'link' && !x.ok ? 'link only' : `${Math.round(x.text.split(/\s+/).length / 10) * 10} words`}</small>
              <button className="linkbtn" onClick={() => setS({ ...s, samples: s.samples.filter(y => y.id !== x.id) })}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <AskRow
        io={io}
        label={s.note ? 'Write my style note again' : 'Write my style note'}
        disabled={!s.samples.length || (chars === 0 && !unreadLinks)}
        prompt={() => stylePrompt(s.samples)}
        long
      />
      {io.here && unreadLinks && (
        <p className="mut">
          Some links couldn’t be read here. To have Claude read them,{' '}
          <button className="linkbtn" onClick={() => void sendToClaudeAi(stylePrompt(s.samples))}>
            send this to a claude.ai chat instead
          </button>{' '}
          and paste the note back below.
        </p>
      )}
      <label className="fl">
        Your style note (edit freely)
        <textarea className="cbox ans" rows={7} value={s.note} onChange={e => setS({ ...s, note: e.target.value })} placeholder="Claude’s note appears here. You can also write it yourself." />
      </label>
      <div className="acts">
        <label>
          <input type="checkbox" checked={s.on} onChange={e => setS({ ...s, on: e.target.checked })} /> Use it when Claude suggests words
        </label>
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        <button
          className="btn pri"
          onClick={() =>
            void saveStyle({ ...s, updated: new Date().toISOString() }).then(() => {
              store.say('Style note saved');
              closeDialog();
            })
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}
