import { useEffect, useSyncExternalStore } from 'react';
import { canDictate, prepareDictation } from '../ai/voice';
import { startVoice, stopVoice, subscribeVoice, voiceState, type VoiceMode } from '../ai/voiceControl';
import { store, useStore } from '../store/store';
import { openMenu } from './Menu';
import { openDialog } from './dialogs';

const NAMES: Record<VoiceMode, string> = { dictate: 'Dictating', talk: 'Talking it through', listen: 'Listen and answer' };

/** 🎤 and its menu: dictate with spoken commands, talk it through first, or listen and answer. */
export function DictateButton() {
  useStore('ui');
  const v = useSyncExternalStore(subscribeVoice, voiceState);
  useEffect(() => prepareDictation(), []);
  const ui = store.ui;

  function menu(e: React.MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const no = canDictate() ? '' : ' (not available in this version)';
    openMenu(r.left, r.bottom + 4, [
      { label: '🎤 Dictate (with spoken commands)' + no, run: () => startVoice('dictate') },
      { label: 'Talk it through first: your talk becomes faded text' + no, run: () => startVoice('talk') },
      { label: 'Listen and answer: hear each faded sentence, reply' + no, run: () => startVoice('listen') },
      '-',
      { label: `${ui.voiceCommands !== false ? '✓ ' : ''}Spoken commands (“take”, “make a note …”)`, run: () => store.setUI({ voiceCommands: ui.voiceCommands === false }) },
      { label: `${ui.holdRewrites !== false ? '✓ ' : ''}Hold rewrites of a selection as a card`, run: () => store.setUI({ holdRewrites: ui.holdRewrites === false }) },
      '-',
      { label: 'Names for your dictation dictionary…', run: () => openDialog({ kind: 'names' }) },
      { label: 'How voice works', run: () => openDialog({ kind: 'help', topic: 'voice' }) },
    ]);
  }

  return (
    <span className="voice">
      <button
        className={`ib ${v.on ? 'on rec' : ''}`}
        onMouseDown={e => e.preventDefault()}
        onClick={() => (v.on ? void stopVoice() : startVoice('dictate'))}
        title={v.on ? `Stop (${NAMES[v.on].toLowerCase()})` : 'Dictate: speak instead of typing. Say “take” to accept faded text, “make a note …” for a memo'}
        aria-label="Dictate"
      >
        🎤
      </button>
      <button className="ib car" onMouseDown={e => e.preventDefault()} onClick={menu} title="Voice: talk it through, listen and answer, commands" aria-label="Voice options">
        ▾
      </button>
      {v.on && (
        <span className="partial" aria-live="polite">
          <b>{NAMES[v.on]}</b> {v.partial || (v.on === 'listen' && v.heard ? `“${v.heard}”` : '')}
        </span>
      )}
    </span>
  );
}
