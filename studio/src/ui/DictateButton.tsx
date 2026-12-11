import { useEffect, useRef, useState } from 'react';
import { canDictate, dictationTip, prepareDictation, startDictation, type Dictation } from '../ai/voice';
import { editors } from '../editor/registry';
import { store } from '../store/store';

/** 🎤: speak into the pane being written in. Each settled phrase goes in at the caret. */
export function DictateButton() {
  const [on, setOn] = useState(false);
  const [partial, setPartial] = useState('');
  const d = useRef<Dictation | null>(null);
  useEffect(() => prepareDictation(), []);

  function insert(text: string) {
    const ed = editors.get(store.ui.focusKey) ?? editors.get(store.ui.writeKey);
    if (!ed || !text.trim()) return;
    const { state } = ed;
    const before = state.doc.textBetween(Math.max(0, state.selection.from - 1), state.selection.from);
    const t = (before && !/\s/.test(before) ? ' ' : '') + text.trim() + ' ';
    ed.chain().focus().insertContent(t).run();
  }

  function click() {
    if (on) {
      void d.current?.stop();
      return;
    }
    if (!canDictate()) {
      store.say(dictationTip());
      return;
    }
    const s = startDictation({
      onPartial: setPartial,
      onFinal: t => {
        setPartial('');
        insert(t);
      },
      onEnd: reason => {
        setOn(false);
        setPartial('');
        d.current = null;
        if (reason === 'not_granted' || reason === 'not-allowed') store.say('The microphone wasn’t allowed. ' + dictationTip());
      },
    });
    if (s) {
      d.current = s;
      setOn(true);
      store.say('Listening. Speak; your words go in at the caret. Click 🎤 again to stop');
    }
  }

  return (
    <>
      <button className={`ib ${on ? 'on rec' : ''}`} onMouseDown={e => e.preventDefault()} onClick={click} title={on ? 'Stop dictating' : 'Dictate: speak instead of typing'} aria-label="Dictate">
        🎤
      </button>
      {on && partial && <span className="partial">{partial}</span>}
    </>
  );
}
