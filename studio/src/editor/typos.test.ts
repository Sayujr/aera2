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
  it('never touches abbreviations, names in a sentence, or the words of the field', () => {
    for (const w of ['AERA', 'ABD', 'IR', 'IRB', 'MFA', 'habitus', 'emic', 'etic', 'decolonial', 'minoritized', 'irb', 'mfa', 'differance', 'dalit', 'positionality', 'Dalit', 'Glaser', 'Ahmed', 'Barad', 'Bildung', 'McEwan']) expect(fixWord(w), w).toBeNull();
    for (const w of ['Bars', 'Thiong', 'Kermde', 'Tge', 'Sebld']) expect(fixWord(w, true), w).toBeNull();
    setVocabulary(['zorbification']);
    expect(fixWord('zorbification')).toBeNull();
  });
  it('still fixes everyday slips', () => {
    for (const [a, b] of [['thier', 'their'], ['wich', 'which'], ['recieve', 'receive'], ['tommorow', 'tomorrow'], ['peopel', 'people'], ['studnet', 'student'], ['whihc', 'which'], ['goverment', 'government']]) expect(fixWord(a), a).toBe(b);
  });
  it('learns from Claude’s fixes and from undo', () => {
    learnSwaps([['wnet', 'went']]);
    expect(fixWord('wnet')).toBe('went');
    keepWord('wnet');
    expect(fixWord('wnet')).toBeNull();
  });
});
