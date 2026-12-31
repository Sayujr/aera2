import { describe, expect, it } from 'vitest';
import type { Para, Project } from '../model/types';
import { makeNode } from '../model/util';
import { addDays, countsOf, dayKey, dayTotals, originOf, pace, record, streak, weekStart, weekSummary, writingDays } from './progress';

const P = (runs: Para['runs']): Para => ({ runs, level: 0, ghost: '' });

function proj(): Project {
  const doc = makeNode('Chapter', 'doc', [P([{ text: 'one two three' }])]);
  const draft = makeNode('Draft', 'folder', [], { special: 'draft', children: [doc] });
  const research = makeNode('Research', 'folder', [], { special: 'research', children: [makeNode('Notes', 'doc')] });
  return { id: 'p', name: 'Diss', labels: [], root: [draft, research], modified: '' };
}
const docId = (p: Project) => p.root[0].children[0].id;

describe('counting words by source', () => {
  it('splits typed, spoken, own talk, Claude and other drafts', () => {
    const c = countsOf([P([{ text: 'I typed this ' }, { text: 'and said this ', v: 1 }, { text: 'from my talk ', k: 'talk' }, { text: 'Claude wrote ', k: 'claude' }, { text: 'old draft', k: 'X1' }])]);
    expect(c).toEqual([3, 3, 3, 2, 2]);
  });
  it('counts a word split across runs once', () => {
    expect(countsOf([P([{ text: 'wri' }, { text: 'ting well', k: 'claude' }])])).toEqual([1, 0, 0, 1, 0]);
  });
});

describe('a day of writing', () => {
  it('counts net own words, revision, minutes and sessions; ignores Research', () => {
    const p = proj();
    const id = docId(p);
    const t0 = new Date(2026, 11, 14, 9, 0).getTime();
    const before = p.root[0].children[0].paras;
    const after = [P([{ text: 'one two three four five' }, { text: ' six seven', k: 'claude' }])];
    record(p, id, before, after, 0, t0);
    record(p, id, after, after, 2, t0 + 5 * 60000);
    record(p, id, after, after, 0, t0 + 50 * 60000);
    record(p, p.root[1].children[0].id, [], [P([{ text: 'ignored words here' }])], 0, t0);
    const t = dayTotals(p, '2026-12-14');
    expect(t.own).toBe(2);
    expect(t.claude).toBe(2);
    expect(t.rev).toBe(2);
    expect(t.min).toBe(3);
    expect(t.sess).toBe(2);
  });
});

describe('a day of revision', () => {
  it('writing 6 words and cutting a paragraph still counts 6 written, and the cut as revised', () => {
    const p = proj();
    const id = docId(p);
    const t0 = new Date(2026, 11, 15, 9, 0).getTime();
    const a = [P([{ text: 'one two three' }]), P([{ text: 'an older paragraph of seven words here' }])];
    const b = [P([{ text: 'one two three four five six seven eight nine' }]), a[1]];
    const c = [b[0]];
    record(p, id, a, b, 0, t0);
    record(p, id, b, c, 7, t0 + 60000);
    const t = dayTotals(p, '2026-12-15');
    expect(t.own).toBe(6);
    expect(t.netOwn).toBe(-1);
    expect(t.rev).toBe(7);
  });
  it('a backspaced slip is taken back', () => {
    const p = proj();
    const id = docId(p);
    const t0 = new Date(2026, 11, 15, 9, 0).getTime();
    record(p, id, [P([{ text: 'one' }])], [P([{ text: 'one two' }])], 0, t0);
    record(p, id, [P([{ text: 'one two' }])], [P([{ text: 'one' }])], 0, t0);
    expect(dayTotals(p, '2026-12-15').own).toBe(0);
  });
});

describe('undo and moving text', () => {
  const W = (n: number) => [P([{ text: Array(n).fill('w').join(' ') }])];
  const t0 = new Date(2026, 11, 16, 9, 0).getTime();
  it('undoing a cut writes nothing; undoing writing takes it back and redo returns it', () => {
    const p = proj();
    const id = docId(p);
    record(p, id, W(500), W(0), 500, t0);
    record(p, id, W(0), W(500), 0, t0, 'undo');
    record(p, id, W(500), W(501), 0, t0);
    expect(dayTotals(p, '2026-12-16').own).toBe(1);
    record(p, id, W(501), W(521), 0, t0);
    record(p, id, W(521), W(501), 0, t0, 'undo');
    expect(dayTotals(p, '2026-12-16').own).toBe(1);
    record(p, id, W(501), W(521), 0, t0, 'undo');
    expect(dayTotals(p, '2026-12-16').own).toBe(21);
  });
  it('cut and paste is a move; text from another device is not written here', () => {
    const p = proj();
    const id = docId(p);
    record(p, id, W(300), W(100), 200, t0, 'cut');
    record(p, id, W(100), W(300), 0, t0, 'paste');
    expect(dayTotals(p, '2026-12-16').own).toBe(0);
    record(p, id, W(900), W(901), 0, t0); // 600 words arrived between the two edits
    expect(dayTotals(p, '2026-12-16').own).toBe(1);
  });
  it('words from a document you say is yours count; from an AI’s they are Claude’s', () => {
    const p = proj();
    const src = makeNode('Old draft', 'doc', []);
    p.root[0].children.push(src);
    const kept = [P([{ text: 'five words kept from it', k: src.id }])];
    record(p, docId(p), [], kept, 0, t0);
    expect(dayTotals(p, '2026-12-16').own).toBe(0);
    src.origin = 'mine';
    expect(countsOf(kept, originOf(p))).toEqual([0, 0, 5, 0, 0]);
    src.origin = 'ai';
    expect(countsOf(kept, originOf(p))).toEqual([0, 0, 0, 5, 0]);
  });
});

describe('targets', () => {
  it('counts writing days and spreads what is left over them', () => {
    const p = proj();
    p.targets = { mode: 'deadline', total: 1003, amount: 0, unit: 'words', wpp: 250, deadline: '2026-12-25', days: [1, 2, 3, 4, 5], off: ['2026-12-24'], per: 'day', count: 'own', since: '2026-12-14', sinceWords: 3 };
    expect(writingDays(p.targets, '2026-12-14', '2026-12-25')).toBe(9);
    const pc = pace(p, '2026-12-14')!;
    expect(pc.need).toBe(Math.ceil(1000 / 9));
    expect(pc.ahead).toBe(0);
    expect(pace(p, '2026-12-19')!.need).toBe(0); // Saturday
    // Three writing days later with nothing written: behind by three days.
    const later = pace(p, '2026-12-17')!;
    expect(later.aheadDays).toBeCloseTo(-3, 1);
  });
  it('weekly steady targets split the rest of the week', () => {
    const p = proj();
    p.targets = { mode: 'steady', total: 0, amount: 1000, unit: 'words', wpp: 250, deadline: '', days: [1, 2, 3, 4, 5], off: [], per: 'week', count: 'own', since: '2026-12-14', sinceWords: 3 };
    const pc = pace(p, '2026-12-16')!;
    expect(pc.week).toEqual({ done: 0, need: 1000 });
    expect(pc.need).toBe(Math.ceil(1000 / 3));
  });
});

describe('streaks', () => {
  function wrote(p: Project, k: string, words: number) {
    const id = docId(p);
    const [y, m, d] = k.split('-').map(Number);
    record(p, id, [P([])], [P([{ text: Array(words).fill('w').join(' ') }])], 0, new Date(y, m - 1, d, 10).getTime());
    // Each day starts from an empty document in this test.
    p.stats!.days[k].docs[id].b = [0, 0, 0, 0, 0];
  }
  it('runs over writing days, skips days off, and is repaired once a week by extra words', () => {
    const p = proj();
    p.targets = { mode: 'steady', total: 0, amount: 200, unit: 'words', wpp: 250, deadline: '', days: [1, 2, 3, 4, 5], off: [], per: 'day', count: 'own', since: '2026-12-01', sinceWords: 0 };
    for (const k of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']) wrote(p, k, 100);
    wrote(p, '2026-12-17', 400); // Wednesday the 16th missed, repaired by Thursday
    const s = streak(p, '2026-12-18');
    expect(s.run).toBe(8);
    expect(s.marks.find(m => m.k === '2026-12-16')!.m).toBe('repaired');
    expect(s.marks.find(m => m.k === '2026-12-13')!.m).toBe('off');
    expect(s.marks.at(-1)!.m).toBe('today');
  });
  it('a miss without repair ends the run', () => {
    const p = proj();
    wrote(p, '2026-12-15', 100);
    wrote(p, '2026-12-17', 100);
    expect(streak(p, '2026-12-17').run).toBe(1);
  });
});

describe('dates and the weekly summary', () => {
  it('finds Monday and writes a summary that fits X', () => {
    expect(weekStart('2026-12-18')).toBe('2026-12-14');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(dayKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    const p = proj();
    const s = weekSummary(p, '2026-12-18');
    expect(s.text).toContain('Diss, week of');
    expect(s.short.length).toBeLessThanOrEqual(280);
  });
});
