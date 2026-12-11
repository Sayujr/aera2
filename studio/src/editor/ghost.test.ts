import { describe, expect, it } from 'vitest';
import { accept, ghostShown, reconcile, skipWord, unfade, ghostFromAlt, reconcileChunk, reconcileAt } from './ghost';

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

describe('write over+', () => {
  it('un-fades a kept letter back under the page, mid-word', () => {
    const g1 = unfade('The Discover', 'y', 'of time');
    expect(g1).toBe('Discovery of time');
    expect(ghostShown('The Discover', g1)).toBe('y of time');
    // a second Backspace inside the same word keeps the whole word faded
    const g2 = unfade('The Discove', 'r', g1);
    expect(g2).toBe(g1);
    expect(ghostShown('The Discove', g2)).toBe('ry of time');
  });
  it('un-fading a space changes nothing under the page', () => expect(unfade('The', ' ', 'Discovery')).toBe('Discovery'));
  it('un-fades into an empty ghost', () => expect(ghostShown('Th', unfade('Th', 'e', ''))).toBe('e'));
  it('shows a ghost that begins with a space once', () => {
    expect(ghostShown('The', ' cat')).toBe(' cat');
    expect(ghostShown('The ', ' cat')).toBe('cat');
  });
  it('⇧Tab picks up the other version after the last two words written', () => {
    expect(ghostFromAlt('Looking at my notes', 'Looking at my notes again, the twist matters.')).toBe('again, the twist matters.');
  });
  it('⇧Tab falls back to counting words', () => {
    expect(ghostFromAlt('One two three', 'Alpha beta gamma delta epsilon')).toBe('delta epsilon');
    expect(ghostFromAlt('', 'Alpha beta')).toBe('Alpha beta');
  });
  it('dictated chunks walk the ghost word by word and say which words were kept', () => {
    const r = reconcileChunk('', 'The Distance a ', 'The Distance a Story Travels');
    expect(r.ghost).toBe('Story Travels');
    expect(r.kept).toEqual([
      [0, 3],
      [4, 12],
      [13, 14],
    ]);
  });
  it('a half-typed last word in a chunk waits', () => {
    expect(reconcileChunk('', 'The Dis', 'The Distance').ghost).toBe('Distance');
    expect(reconcileChunk('', 'The Distance', 'The Distance a', true).ghost).toBe('a');
  });
  it('reconcileAt says when later words were skipped', () => {
    expect(reconcileAt('Story ', 'Distance a Story Travels')).toEqual({ ghost: 'Travels', k: 2 });
  });
});
