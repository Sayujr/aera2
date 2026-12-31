import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type { Alt } from '../model/types';
import { editors } from '../editor/registry';
import { acceptTab, altsOf, currentBlock, skipSentence } from '../editor/writeOver';
import { ghostChunk, ghostFromAlt } from '../editor/ghost';
import { addMemo, newMemo } from '../editor/memos';
import { store } from '../store/store';
import { canDictate, dictationTip, startDictation, type Dictation } from './voice';

/**
 * Voice in Escritoire, three ways:
 *  - dictate: what you say is written at the caret as your (spoken) words; short spoken
 *    commands do what the write-over keys do ("take", "take sentence", "other version"…),
 *    and "note: …" pins a memo to the paragraph instead of writing it;
 *  - talk: talk it through first; what you say becomes the faded layer of the paragraph,
 *    to write over afterwards. Words you keep from it count as yours;
 *  - listen: Escritoire reads the next faded sentence aloud; answer in your own words, or say
 *    "take", "skip" or "again".
 */

export type VoiceMode = 'dictate' | 'talk' | 'listen';
export interface VoiceState {
  on: VoiceMode | null;
  partial: string;
  heard: string;
}

let st: VoiceState = { on: null, partial: '', heard: '' };
const subs = new Set<() => void>();
const set = (p: Partial<VoiceState>) => {
  st = { ...st, ...p };
  subs.forEach(f => f());
};
export const voiceState = () => st;
export const subscribeVoice = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};

let dict: Dictation | null = null;
let speaking = false;
let quietUntil = 0;
let lastRead = { text: '', t: 0 };

/** Is this what we just read aloud, heard back through the microphone? */
export function isEcho(heard: string, read: string): boolean {
  const h = clean(heard).split(' ').filter(Boolean);
  const r = new Set(clean(read).split(' '));
  if (h.length < 3 || !r.size) return false;
  return h.filter(w => r.has(w)).length / h.length >= 0.7;
}

const ed = (): Editor | undefined => editors.get(store.ui.focusKey) ?? editors.get(store.ui.writeKey);

export const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[.,!?;:"“”]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export type Command =
  | { do: 'tab'; kind: 'w' | 's' | 'p' }
  | { do: 'key'; key: string; say: string }
  | { do: 'undo' }
  | { do: 'stop' }
  | { do: 'again' }
  | { do: 'skip-sentence' }
  | { do: 'note'; text: string };

/** A whole phrase that is a command, or null if it is writing. */
export function parseCommand(raw: string, mode: VoiceMode): Command | null {
  // "Note: …" or "Make a note …". A sentence that merely begins "Note that…" or "Memo writing…" is writing.
  const note = raw.trim().match(/^(?:note|memo)\s*(?::|\.|\s[-–—])\s*([\s\S]+)$/i) ?? raw.trim().match(/^(?:make|pin|add|take) (?:a |this )?(?:note|memo)(?: that| to self)?[\s:,.–—-]+([\s\S]+)$/i);
  if (note) return { do: 'note', text: note[1].trim() };
  const s = clean(raw);
  if (/^(stop listening|stop dictating|stop dictation|stop)$/.test(s)) return { do: 'stop' };
  if (/^(undo|undo that|scratch that|drop that)$/.test(s)) return { do: 'undo' };
  if (mode === 'listen') {
    if (/^(take|take it|keep|keep it|take that|keep that|take sentence|take the sentence|yes)$/.test(s)) return { do: 'tab', kind: 's' };
    if (/^(skip|skip it|skip that|next|no)$/.test(s)) return { do: 'skip-sentence' };
    if (/^(again|repeat|read it again|say again|once more)$/.test(s)) return { do: 'again' };
  }
  if (/^(take|keep)( (it|that|word|a word|the word))?$/.test(s)) return { do: 'tab', kind: 'w' };
  if (/^(take|keep) (the )?sentence$/.test(s)) return { do: 'tab', kind: 's' };
  if (/^(take|keep) (the )?(paragraph|whole paragraph|all|everything|rest)$/.test(s)) return { do: 'tab', kind: 'p' };
  if (/^(other|next|another|different) version$/.test(s)) return { do: 'key', key: 'Shift-Tab', say: '' };
  if (/^skip (the |this |that )?sentence$/.test(s)) return { do: 'skip-sentence' };
  if (/^(skip|skip word|skip a word)$/.test(s)) return { do: 'key', key: 'Alt-ArrowRight', say: 'Skipped a faded word' };
  if (/^(drop faded|drop the faded|drop the faded text|clear faded)$/.test(s)) return { do: 'key', key: 'Escape', say: '' };
  if (/^(new paragraph|next paragraph|new line)$/.test(s)) return { do: 'key', key: 'Enter', say: '' };
  return null;
}

/** Your spoken words go in at the caret, marked as spoken. */
export function insertSpoken(e: Editor, text: string): void {
  const t0 = text.trim();
  if (!t0) return;
  const { state } = e;
  const before = state.doc.textBetween(Math.max(0, state.selection.from - 1), state.selection.from);
  const t = (before && !/\s/.test(before) ? ' ' : '') + t0 + ' ';
  e.chain().focus().insertContent({ type: 'text', text: t, marks: [{ type: 'spoken' }] }).run();
}

/** Put talk into the faded layer of the paragraph with the caret, as the "my talk" version. */
export function addTalk(e: Editor, text: string): void {
  const b = currentBlock(e.state);
  if (!b || !text.trim()) return;
  const t = b.node.textContent;
  let alts: Alt[] = altsOf(b.node).map(a => ({ ...a }));
  const g = String(b.node.attrs.ghost || '');
  if (!alts.length && g) alts = [{ src: 'faded', label: 'faded text', text: (t ? t + ' ' : '') + g }];
  let i = alts.findIndex(a => a.src === 'talk');
  if (i < 0) {
    alts.push({ src: 'talk', label: 'my talk', text: t });
    i = alts.length - 1;
  }
  alts[i] = { ...alts[i], text: (alts[i].text ? alts[i].text.replace(/\s+$/, '') + ' ' : '') + text.trim() };
  const tr = e.state.tr
    .setNodeAttribute(b.pos, 'galts', alts)
    .setNodeAttribute(b.pos, 'gi', i)
    .setNodeAttribute(b.pos, 'ghost', ghostFromAlt(t, alts[i].text));
  e.view.dispatch(tr.setMeta('writeOver', 'talk'));
}

function run(c: Command, mode: VoiceMode): void {
  const e = ed();
  if (!e) return;
  switch (c.do) {
    case 'tab':
      acceptTab(e, c.kind);
      store.say({ w: 'Took a word', s: 'Took the sentence', p: 'Took the paragraph' }[c.kind]);
      if (mode === 'listen') readNext();
      return;
    case 'key':
      e.commands.focus();
      e.commands.keyboardShortcut(c.key);
      if (c.say) store.say(c.say);
      return;
    case 'undo':
      e.commands.undo();
      store.say('Undone');
      return;
    case 'stop':
      void stopVoice();
      return;
    case 'again':
      readNext();
      return;
    case 'skip-sentence': {
      if (skipSentence(e) && mode !== 'listen') store.say('Skipped the faded sentence');
      if (mode === 'listen') readNext();
      return;
    }
    case 'note':
      if (addMemo(e, newMemo({ text: c.text, by: 'me', kind: 'note' }))) store.say('Memo pinned to this paragraph');
      return;
  }
}

/** The next faded sentence: in this paragraph, or the next paragraph that has some. */
function nextSentence(e: Editor): string {
  let b = currentBlock(e.state);
  if (b && !b.node.attrs.ghost) {
    // Move to the next paragraph with faded text.
    let found = -1;
    e.state.doc.forEach((n, pos) => {
      if (found < 0 && pos > b!.pos && n.attrs.ghost) found = pos;
    });
    if (found >= 0) {
      const n = e.state.doc.nodeAt(found)!;
      e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, found + 1 + n.content.size)).scrollIntoView());
      b = currentBlock(e.state);
    }
  }
  if (!b) return '';
  return ghostChunk(String(b.node.attrs.ghost || ''), 's').trim();
}

function readNext(): void {
  const e = ed();
  if (!e) return;
  const s = nextSentence(e);
  if (!s) {
    store.say('No faded text left to read');
    return;
  }
  set({ heard: s });
  const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
    store.say('Read: ' + s);
    return;
  }
  synth.cancel();
  const u = new SpeechSynthesisUtterance(s);
  u.lang = navigator.language || 'en-US';
  speaking = true;
  lastRead = { text: s, t: Date.now() };
  u.onend = u.onerror = () => {
    speaking = false;
    quietUntil = Date.now() + 600;
    lastRead.t = Date.now();
  };
  synth.speak(u);
}

function onFinal(text: string, mode: VoiceMode): void {
  set({ partial: '' });
  if (speaking || Date.now() < quietUntil) return; // our own voice, heard back
  if (mode === 'listen' && Date.now() - lastRead.t < 8000 && isEcho(text, lastRead.text)) return;
  const e = ed();
  if (!e || !text.trim()) return;
  const c = store.ui.voiceCommands !== false || mode === 'listen' ? parseCommand(text, mode) : null;
  if (c) return run(c, mode);
  if (mode === 'talk') {
    addTalk(e, text);
    return;
  }
  insertSpoken(e, text);
  if (mode === 'listen') {
    // Your version replaces the sentence that was read.
    skipSentence(e);
    readNext();
  }
}

/** Start a mode (must be called from a click). */
export function startVoice(mode: VoiceMode): void {
  if (st.on) void stopVoice();
  if (!canDictate()) {
    store.say(dictationTip());
    return;
  }
  const e = ed();
  if (!e) {
    store.say('Open a document in a pane first');
    return;
  }
  e.commands.focus();
  let mine: Dictation | null = null;
  const d = startDictation({
    onPartial: p => set({ partial: p }),
    onFinal: t => onFinal(t, mode),
    onEnd: reason => {
      if (mine && dict !== mine) return; // an earlier session winding down
      dict = null;
      set({ on: null, partial: '' });
      speaking = false;
      (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis?.cancel();
      if (reason === 'not_granted' || reason === 'not-allowed') store.say('The microphone wasn’t allowed. ' + dictationTip());
    },
  });
  if (!d) return;
  mine = d;
  dict = d;
  set({ on: mode, partial: '', heard: '' });
  if (mode === 'talk') store.say('Talk it through. What you say becomes faded text to write over. Click again to stop');
  else if (mode === 'listen') {
    store.say('Listening: answer in your own words, or say “take”, “skip” or “again”');
    readNext();
  } else store.say(store.ui.voiceCommands === false ? 'Listening. Your words go in at the caret' : 'Listening. Say “take”, “take sentence”, “skip sentence” or “make a note …”; anything else is written');
}

export async function stopVoice(): Promise<void> {
  (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis?.cancel();
  speaking = false;
  const d = dict;
  dict = null;
  set({ on: null, partial: '' });
  await d?.stop().catch(() => {});
}
