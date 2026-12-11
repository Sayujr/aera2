import { describe, expect, it } from 'vitest';
import { accept, ghostShown, reconcile, skipWord } from './ghost';

const G = 'The Distance a Story Travels Backwards. There is more. And more still.';

describe('ghostShown', () => {
  it('shows all ghost on an empty paragraph', () => expect(ghostShown('', G)).toBe(G));
  it('completes a half-typed word', () => expect(ghostShown('The Dis', 'Distance a Story')).toBe('tance a Story'));
  it('adds a space when the typed word does not match', () => expect(ghostShown('Hello', 'world')).toBe(' world'));
  it('adds a space after a finished word', () => expect(ghostShown('The', 'Distance')).toBe(' Distance'));
});

describe('reconcile', () => {
  it('drops ghost up to the word just typed', () => expect(reconcile('The ', G)).toBe(G.slice(4)));
  it('finds the word a few words ahead', () => expect(reconcile('Story ', 'Distance a Story Travels')).toBe('Travels'));
  it('leaves ghost alone when the word is not near', () => expect(reconcile('banana ', G)).toBe(G));
  it('ignores punctuation and case', () => expect(reconcile('backwards ', 'Backwards. There')).toBe('There'));
});

describe('accept', () => {
  it('Tab takes one word', () => {
    expect(accept('', G, 'w')).toEqual({ insert: 'The ', ghost: G.slice(4) });
  });
  it('Tab Tab takes the sentence', () => {
    const r = accept('', G, 's');
    expect(r.insert).toBe('The Distance a Story Travels Backwards. ');
    expect(r.ghost).toBe('There is more. And more still.');
  });
  it('Tab Tab Tab takes the paragraph and leaves no trailing space', () => {
    expect(accept('', G, 'p')).toEqual({ insert: G, ghost: '' });
  });
  it('finishes a half-typed word', () => {
    expect(accept('The Dis', 'Distance a Story', 'w')).toEqual({ insert: 'tance ', ghost: 'a Story' });
  });
  it('adds a space before the accepted word after a finished word', () => {
    expect(accept('Hello', 'world again', 'w')).toEqual({ insert: ' world ', ghost: 'again' });
  });
  it('handles closing quotes after a sentence end', () => {
    const r = accept('', '“Yes.” He left.', 's');
    expect(r.insert).toBe('“Yes.” ');
  });
});

it('skipWord drops one word', () => expect(skipWord(' a Story')).toBe('Story'));
