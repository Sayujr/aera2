/**
 * Speaking instead of typing. On claude.ai the page's own dictation is used; in Chrome the
 * browser's speech recognition; on a Mac the system's Dictation (press Fn twice) and on a phone
 * the keyboard's microphone also work, since they type into the page like a keyboard. Each
 * settled phrase is inserted where the caret is, so faded text moves along under it.
 */

export interface Dictation {
  stop: () => Promise<void>;
}
export interface DictationEvents {
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  onEnd: (reason: string) => void;
}

interface ClaudeDictation {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  onPartial: (f: (e: { text: string }) => void) => void;
  onFinal: (f: (e: { text: string }) => void) => void;
  onState: (f: (e: { state: string; reason?: string }) => void) => void;
}

let claudeD: ClaudeDictation | null | undefined;
const host = () => (globalThis as { claude?: { use: (n: string) => Promise<unknown> } }).claude;

/** Look up claude.ai dictation ahead of time so a click can start it without waiting. */
export function prepareDictation(): void {
  const h = host();
  if (!h || claudeD !== undefined) return;
  claudeD = null;
  void h.use('dictation').then(
    d => (claudeD = (d as ClaudeDictation) ?? null),
    () => (claudeD = null),
  );
}

type SR = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void;
  onend: () => void;
  onerror: (e: { error: string }) => void;
};
const SRClass = (): (new () => SR) | null => {
  const g = globalThis as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;
};

export const canDictate = (): boolean => !!claudeD || !!SRClass();

/** Must be called straight from a click. */
export function startDictation(ev: DictationEvents): Dictation | null {
  if (claudeD) {
    const d = claudeD;
    d.onPartial(e => ev.onPartial(e.text));
    d.onFinal(e => ev.onFinal(e.text));
    d.onState(e => e.state === 'idle' && ev.onEnd(e.reason ?? 'stopped'));
    d.start().catch((e: { code?: string }) => ev.onEnd(e?.code === 'not_granted' ? 'not_granted' : 'failed'));
    return { stop: () => d.stop() };
  }
  const C = SRClass();
  if (!C) return null;
  const r = new C();
  r.continuous = true;
  r.interimResults = true;
  r.lang = navigator.language || 'en-US';
  r.onresult = e => {
    let partial = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) ev.onFinal(res[0].transcript);
      else partial += res[0].transcript;
    }
    ev.onPartial(partial);
  };
  r.onerror = e => ev.onEnd(e.error);
  r.onend = () => ev.onEnd('stopped');
  r.start();
  return { stop: async () => r.stop() };
}

/** The Mac app (not a browser): its engine has no speech recognition of its own. */
const inMacApp = (): boolean => '__TAURI_INTERNALS__' in globalThis || '__TAURI__' in globalThis;
export const dictationTip = (): string =>
  inMacApp()
    ? 'Escritoire’s own microphone isn’t available in the Mac app. Use the Mac’s Dictation (press Fn twice) or Claude’s Quick Write: they type where the caret is. Spoken commands, talk-it-through and listen-and-answer work in Escritoire on claude.ai.'
    : /Mac/.test(navigator.platform) ? 'Use the Mac’s Dictation: press Fn (🌐) twice, or Control twice, and speak. It types where the caret is.' : 'Use your keyboard’s microphone key and speak. It types where the caret is.';
