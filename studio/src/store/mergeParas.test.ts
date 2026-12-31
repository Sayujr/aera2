import { describe, expect, it } from 'vitest';
import type { Memo, Para } from '../model/types';
import { paraText } from '../model/util';
import { mergeParas } from './mergeParas';

const P = (t: string, x: Partial<Para> = {}): Para => ({ runs: t ? [{ text: t }] : [], level: 0, ghost: '', ...x });
const fp = (p: Para) => JSON.stringify(p);
const go = (base: Para[], mine: Para[], theirs: Para[]) => mergeParas(mine, theirs, base.map(fp), fp, 'there');
const A = 'The ration office opened at nine and the queue began long before.';
const B = 'Nobody in the family remembers who first said it aloud.';
const C = 'By the third interview the story had settled into a shape.';
const base = [P(A), P(B), P(C)];
const text = (ps: Para[]) => ps.map(paraText);

describe('one document changed on two devices', () => {
  it('different paragraphs changed: both changes are in, nothing twice', () => {
    const r = go(base, [P(A + ' It rained.'), P(B), P(C)], [P(A), P(B), P(C + ' Then it held.')]);
    expect(text(r.paras)).toEqual([A + ' It rained.', B, C + ' Then it held.']);
    expect(r.twice).toBe(0);
  });
  it('neighbouring paragraphs changed', () => {
    const r = go(base, [P(A.replace('nine', 'ten')), P(B), P(C)], [P(A), P(B.replace('aloud', 'out loud')), P(C)]);
    expect(text(r.paras)).toEqual([A.replace('nine', 'ten'), B.replace('aloud', 'out loud'), C]);
    expect(r.twice).toBe(0);
  });
  it('the same paragraph changed in both: mine stays, theirs is in a card', () => {
    const r = go(base, [P(A), P(B.replace('family', 'house')), P(C)], [P(A), P(B.replace('aloud', 'at all')), P(C)]);
    expect(text(r.paras)).toEqual([A, B.replace('family', 'house'), C]);
    expect(r.twice).toBe(1);
    const card = r.paras[1].memos![0];
    expect(card.kind).toBe('other');
    expect(paraText(card.para!)).toBe(B.replace('aloud', 'at all'));
  });
  it('one only wrote on from the other: the longer one, no card', () => {
    const r = go(base, [P(A), P(B), P(C + ' Then it')], [P(A), P(B), P(C + ' Then it held.')]);
    expect(text(r.paras)[2]).toBe(C + ' Then it held.');
    expect(r.twice).toBe(0);
  });
  it('new paragraphs from both are kept', () => {
    const r = go(base, [P(A), P('Written on the phone, about tea.'), P(B), P(C)], [P(A), P('Typed at the desk, concerning ledgers.'), P(B), P(C), P('A closing thought.')]);
    expect(text(r.paras)).toEqual([A, 'Written on the phone, about tea.', 'Typed at the desk, concerning ledgers.', B, C, 'A closing thought.']);
  });
  it('removed there and untouched here: gone; removed there but changed here: kept', () => {
    expect(text(go(base, [P(A + ' More.'), P(B), P(C)], [P(A), P(C)]).paras)).toEqual([A + ' More.', C]);
    expect(text(go(base, [P(A), P(B + ' More.'), P(C)], [P(A), P(C)]).paras)).toContain(B + ' More.');
  });
  it('cards from both are kept, and merging again changes nothing', () => {
    const memo = (id: string): Memo => ({ id, text: id, by: 'me', kind: 'note', t: '' });
    const r = go(base, [P(A, { memos: [memo('x')] }), P(B), P(C)], [P(A, { memos: [memo('y')] }), P(B), P(C)]);
    expect(r.paras[0].memos!.map(m => m.id)).toEqual(['x', 'y']);
    expect(r.twice).toBe(0);
    const c = go(base, [P('mine entirely')], [P('theirs entirely')]);
    const again = mergeParas(c.paras, [P('theirs entirely')], base.map(fp), fp, 'there');
    expect(again.paras.flatMap(p => p.memos ?? []).filter(m => m.kind === 'other').length).toBe(c.paras.flatMap(p => p.memos ?? []).filter(m => m.kind === 'other').length);
  });
  it('no word typed on either side is lost, whatever was done (300 random rounds)', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let k = 0; k < 300; k++) {
      const start = Array.from({ length: 1 + rnd(6) }, (_, i) => P(`para${i} ` + [A, B, C][rnd(3)]));
      const words: string[] = [];
      const edit = (ps: Para[], who: string) => {
        const out = structuredClone(ps);
        for (let e = 0; e < 1 + rnd(4); e++) {
          const i = rnd(out.length + 1);
          const w = `${who}${k}x${e}`;
          const x = rnd(4);
          if (x === 0) out.splice(i, 0, P(w)), words.push(w);
          else if (x === 1 && out[i] && !/(mm|tt)\d/.test(paraText(out[i]))) out.splice(i, 1);
          else if (out[i]) (out[i] = P(paraText(out[i]) + ' ' + w)), words.push(w);
        }
        return out;
      };
      const mine = edit(start, 'mm');
      const theirs = edit(start, 'tt');
      const r = go(start, mine, theirs);
      const all = r.paras.flatMap(p => [paraText(p), ...(p.memos ?? []).map(m => (m.para ? paraText(m.para) : ''))]).join('\n');
      for (const w of words) expect(all, `lost ${w} in round ${k}`).toMatch(new RegExp(`\\b${w}\\b`));
    }
  });
});
