import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));
vi.mock('./words.txt?raw', () => ({ default: readFileSync(new URL('./words.txt', import.meta.url), 'utf8') }));
import { fixWord, keepWord, learnSwaps, loadTypos, setVocabulary } from './typos';

beforeAll(() => loadTypos());

describe('typo fixer', () => {
  it('uses the writer’s patterns', () => {
    expect(fixWord('abd')).toBe('and');
    expect(fixWord('tgar')).toBe('that');
    expect(fixWord('fir')).toBe('for');
    expect(fixWord('dyxh')).toBe('such');
  });
  it('fixes neighbouring-key slips', () => {
    expect(fixWord('rhe')).toBe('the');
    expect(fixWord('writting')).toBe('writing');
    expect(fixWord('becasue')).toBe('because');
    expect(fixWord('Tge')).toBe('The');
  });
  it('leaves real words, names and project vocabulary alone', () => {
    expect(fixWord('novel')).toBeNull();
    expect(fixWord('Kermode')).toBeNull();
    setVocabulary(['peripeteia and peripeteia']);
    expect(fixWord('peripeteia')).toBeNull();
  });
  it('learns from Claude’s fixes and from undo', () => {
    learnSwaps([['wnet', 'went']]);
    expect(fixWord('wnet')).toBe('went');
    keepWord('wnet');
    expect(fixWord('wnet')).toBeNull();
  });
});
