import { expect, it } from 'vitest';
import { cleanText } from './clean';

it('tidies text taken from a PDF', () => {
  const raw = `THE SENSE OF AN ENDING   43\n\nKermode argues that the novel's re-\nlation to time is one of "concord," a\nfiction we impose  on the chaos of\nsuccession.[12] The plot\n\n44   FRANK KERMODE\n\nWe enjoy peripeteia , the falsification`;
  expect(cleanText(raw)).toBe(
    'Kermode argues that the novel’s relation to time is one of “concord,” a fiction we impose on the chaos of succession.¹² The plot\n\nWe enjoy peripeteia, the falsification',
  );
});
it('leaves real hyphens alone', () => expect(cleanText('well-\nKnown')).toBe('well- Known'));
