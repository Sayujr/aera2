import { describe, expect, it } from 'vitest';
import { parseCommand } from './voiceControl';
import { parseMarks } from '../ui/WriteWithClaude';

describe('spoken commands', () => {
  it('knows the write-over commands, and leaves writing alone', () => {
    expect(parseCommand('Take.', 'dictate')).toEqual({ do: 'tab', kind: 'w' });
    expect(parseCommand('take sentence', 'dictate')).toEqual({ do: 'tab', kind: 's' });
    expect(parseCommand('Take the paragraph', 'dictate')).toEqual({ do: 'tab', kind: 'p' });
    expect(parseCommand('other version', 'dictate')?.do).toBe('key');
    expect(parseCommand('Scratch that.', 'dictate')).toEqual({ do: 'undo' });
    expect(parseCommand('Note: check the page number', 'dictate')).toEqual({ do: 'note', text: 'check the page number' });
    expect(parseCommand('I take the point that the novel is slow', 'dictate')).toBeNull();
    expect(parseCommand('Make a note, check the page number', 'dictate')).toEqual({ do: 'note', text: 'check the page number' });
    expect(parseCommand('skip sentence', 'dictate')).toEqual({ do: 'skip-sentence' });
    for (const s of ['Note that Kermode argues otherwise', 'Memo writing is central to grounded theory.', 'Note, however, that the ending changes', 'Note how the narrator hesitates']) expect(parseCommand(s, 'dictate'), s).toBeNull();
    expect(parseCommand('notes on the ending are thin', 'dictate')).toBeNull();
  });
  it('in listen mode, "take" takes the sentence and "skip" moves on', () => {
    expect(parseCommand('take', 'listen')).toEqual({ do: 'tab', kind: 's' });
    expect(parseCommand('skip', 'listen')).toEqual({ do: 'skip-sentence' });
    expect(parseCommand('again', 'listen')).toEqual({ do: 'again' });
  });
});

describe("Claude's marks", () => {
  it('reads quote ::: note lines, with or without quotes and bullets', () => {
    expect(parseMarks('- “obviously a form of power” ::: needs an interview excerpt\n2 ::: sets up the comparison\nrandom line')).toEqual([
      { key: 'obviously a form of power', note: 'needs an interview excerpt' },
      { key: '2', note: 'sets up the comparison' },
    ]);
  });
});

import { isEcho } from './voiceControl';
describe('listen and answer', () => {
  it('drops the read-aloud sentence heard back, keeps a real answer', () => {
    const read = 'The reader is left to assemble it from what the butler refuses to say.';
    expect(isEcho('the reader is left to assemble it from what the butler refuses to say', read)).toBe(true);
    expect(isEcho('reader is left to assemble it from what', read)).toBe(true);
    expect(isEcho('We piece it together from his silences', read)).toBe(false);
    expect(isEcho('take', read)).toBe(false);
  });
});
