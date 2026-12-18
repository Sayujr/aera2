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
