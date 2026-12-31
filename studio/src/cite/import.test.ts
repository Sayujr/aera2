import { describe, expect, it } from 'vitest';
import { bibliography, findRefs, labels, locator } from './engine';
import { readRefs } from './import';

describe('references from files', () => {
  it('BibTeX, with accents and nested braces', () => {
    const [a, b] = readRefs(`@book{beauvoir49,\n title = {The {Second} Sex}, author = {Simone de Beauvoir}, year = 1949, publisher = "Gallimard"\n}\n@article{x, author={Garc{\\'\\i}a M{\\'a}rquez, Gabriel and Bourdieu, Pierre}, title={On {\\"U}ber}, journal={J}, pages={1--9}, year={1990}}`);
    expect(a).toMatchObject({ id: 'beauvoir49', type: 'book', title: 'The Second Sex', author: [{ family: 'de Beauvoir', given: 'Simone' }], publisher: 'Gallimard' });
    expect(b).toMatchObject({ title: 'On Über', page: '1-9', 'container-title': 'J' });
    expect((b.author as { family: string }[]).map(n => n.family)).toEqual(['García Márquez', 'Bourdieu']);
  });
  it('RIS and CSL JSON', () => {
    const [r] = readRefs('TY  - JOUR\nAU  - Braun, Virginia\nAU  - Clarke, Victoria\nTI  - Using thematic analysis\nPY  - 2006\nT2  - Qualitative Research in Psychology\nVL  - 3\nIS  - 2\nSP  - 77\nEP  - 101\nER  - \n');
    expect(r).toMatchObject({ type: 'article-journal', page: '77-101', volume: '3' });
    expect(readRefs('[{"id":5,"type":"book","title":"X"}]')[0].id).toBe('5');
    expect(readRefs('nothing here')).toEqual([]);
  });
  it('labels, in brackets or in the sentence, with places and words around', async () => {
    const refs = Object.fromEntries(readRefs('TY  - BOOK\nAU  - Kermode, Frank\nTI  - The sense of an ending\nPY  - 1967\nER  - \n').map(r => ['k', { ...r, id: 'k' }]));
    const m = await labels([{ id: '1', items: [{ key: 'k', loc: 'pp. 4-6', pre: 'see', suf: 'for a review' }], l: '' }, { id: '2', items: [{ key: 'k' }], l: '', inText: true }, { id: '3', items: [{ key: 'gone' }], l: '' }], refs, 'apa');
    expect(m.get('1')).toBe('(see Kermode, 1967, pp. 4–6, for a review)');
    expect(m.get('2')).toBe('Kermode (1967)');
    expect(m.has('3')).toBe(false);
    expect((await bibliography(['k'], refs, 'modern-language-association'))[0].runs.map(r => r.text).join('')).toBe('Kermode, Frank. The Sense of an Ending. 1967.');
    expect(locator('ch. 3')).toEqual({ locator: '3', label: 'chapter' });
    expect(findRefs(Object.values(refs), 'kermode 1967')).toHaveLength(1);
  });
});
