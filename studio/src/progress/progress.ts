import type { BinderNode, Counts, DayStat, Para, Project, Run, Targets } from '../model/types';
import { paraText, walk, wordCount } from '../model/util';

/**
 * Writing done, counted by where the words came from, and the target arithmetic.
 *
 * Two figures per day. Words written (what targets and charts use): every own word added
 * counts, and cutting does not take it back; words cut or replaced show as revision. And the
 * draft's net change by source (typed, spoken, your talk, Claude, other drafts), from each
 * document's counts when the day's first edit began and now. Tab-taken words from Claude are
 * kept apart; words kept from your own talk or your own end-of-session start count as yours.
 */

export const OWN_SRC = new Set(['talk', 'start']);
export const ZERO: Counts = [0, 0, 0, 0, 0];

/** Local date as YYYY-MM-DD. */
export function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** YYYY-MM-DD → local Date at noon (safe across daylight saving). */
export const fromKey = (k: string): Date => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
export const addDays = (k: string, n: number): string => {
  const d = fromKey(k);
  d.setDate(d.getDate() + n);
  return dayKey(d);
};
/** Monday of the week holding k. */
export const weekStart = (k: string): string => addDays(k, -((fromKey(k).getDay() + 6) % 7));

/** Whose words a kept run is, by the document it came from: 2 yours, 3 an AI's, 4 not said or someone else's. */
export type Who = (src: string) => number;
const UNKNOWN: Who = () => 4;
/** As you have said, document by document (binder ⋯ → Whose words are these?). */
export function originOf(p: Project): Who {
  const by = new Map<string, number>();
  walk(p.root, n => void (n.origin && by.set(n.id, n.origin === 'mine' ? 2 : n.origin === 'ai' ? 3 : 4)));
  return src => by.get(src) ?? 4;
}
export function runClass(r: Run, who: Who = UNKNOWN): number {
  if (r.cite) return 4;
  if (r.k) return OWN_SRC.has(r.k) ? 2 : r.k === 'claude' ? 3 : who(r.k);
  return r.v ? 1 : 0;
}

/** Words in paragraphs by where they came from. */
export function countsOf(paras: Para[], who: Who = UNKNOWN): Counts {
  const out: Counts = [0, 0, 0, 0, 0];
  for (const p of paras) {
    // Someone else's words, quoted: in the total, never yours.
    if (p.kind === 'quote' || p.kind === 'ref') {
      out[4] += wordCount(paraText(p));
      continue;
    }
    let cls = -1;
    let buf = '';
    const flush = () => {
      if (cls >= 0) out[cls] += wordCount(buf);
      buf = '';
    };
    for (const r of p.runs) {
      if (r.fn) continue;
      const c = runClass(r, who);
      if (c !== cls) {
        // A word split between two kinds of run counts once, with the run it started in.
        if (cls >= 0 && buf && !/\s$/.test(buf) && !/^\s/.test(r.text)) {
          const m = r.text.match(/^\S+/);
          if (m) {
            buf += m[0];
            flush();
            cls = c;
            buf = r.text.slice(m[0].length);
            continue;
          }
        }
        flush();
        cls = c;
      }
      buf += r.text;
    }
    flush();
  }
  return out;
}

export const own = (c: Counts): number => c[0] + c[1] + c[2];
export const all = (c: Counts): number => c[0] + c[1] + c[2] + c[3] + c[4];
const sub = (a: Counts, b: Counts): Counts => a.map((v, i) => v - b[i]) as Counts;
const add = (a: Counts, b: Counts): Counts => a.map((v, i) => v + b[i]) as Counts;

/** Documents that count: everything outside Research and the Trash. */
export function draftDocs(p: Project): BinderNode[] {
  const out: BinderNode[] = [];
  walk(p.root, n => {
    if (n.special === 'research' || n.special === 'trash') return false;
    if (!n.file) out.push(n);
  });
  return out;
}
export function inDraft(p: Project, id: string): boolean {
  return draftDocs(p).some(n => n.id === id);
}
export function draftCounts(p: Project): Counts {
  const who = originOf(p);
  return draftDocs(p).reduce((a, n) => add(a, countsOf(n.paras, who)), [...ZERO] as Counts);
}

function day(p: Project, k: string): DayStat {
  p.stats ??= { days: {} };
  return (p.stats.days[k] ??= { docs: {}, rev: 0, min: 0, sess: 0 });
}

/** Words removed by an edit (cut, or written over). */
export const removedWords = (texts: string[]): number => texts.reduce((a, t) => a + wordCount(t), 0);

/** Session (since the app opened, or since a 30-minute break): per document starting counts and minutes. */
export const session = { start: 0, last: 0, min: 0, add: new Map<string, number>() };

/**
 * Words written by one edit: growth counts in full; a slip corrected (a word or two backspaced)
 * takes it back; a real cut does not, since that is revision, not un-writing.
 */
const grow = (sum: number, delta: number): number => (delta > 0 ? sum + delta : delta >= -2 ? Math.max(0, sum + delta) : sum);

/** Words cut and not yet pasted: moving a paragraph is not writing it again. */
let cutPool = { own: 0, all: 0, t: 0 };
/** Words taken back by undo, per document, so that redo can count them again. */
const undone = new Map<string, { own: number; all: number }>();

/** Record one edit of a document. */
export function record(p: Project, nodeId: string, before: Para[], after: Para[], removed: number, now = Date.now(), how: 'type' | 'cut' | 'paste' | 'undo' | 'style' = 'type'): void {
  const who = originOf(p);
  const cur = countsOf(after, who);
  const was = countsOf(before, who);
  let dOwn = own(cur) - own(was);
  let dAll = all(cur) - all(was);
  if (how === 'cut') cutPool = { own: Math.max(0, -dOwn), all: Math.max(0, -dAll), t: now };
  if (!inDraft(p, nodeId)) return;
  const d = day(p, dayKey(new Date(now)));
  const e = d.docs[nodeId];
  if (e) {
    // Text that came in from elsewhere since the last edit is part of where this one starts.
    const shift = sub(was, e.c);
    e.b = add(e.b, shift);
    e.c = cur;
  } else d.docs[nodeId] = { b: was, c: cur };
  if (how === 'paste' && now - cutPool.t < 10 * 60000) {
    const o = Math.min(Math.max(0, dOwn), cutPool.own);
    const a = Math.min(Math.max(0, dAll), cutPool.all);
    cutPool = { ...cutPool, own: cutPool.own - o, all: cutPool.all - a };
    dOwn -= o;
    dAll -= a;
  }
  if (how === 'style') {
    // Made a quotation, or a quotation made text: the words were there already.
    d.add = Math.max(0, (d.add ?? 0) + dOwn);
    d.addAll = Math.max(0, (d.addAll ?? 0) + dAll);
    session.add.set(nodeId, Math.max(0, (session.add.get(nodeId) ?? 0) + dOwn));
    return;
  }
  if (how === 'undo') {
    // Undoing writing takes it back, and redoing it counts it again; undoing a cut writes nothing.
    const u = undone.get(nodeId) ?? { own: 0, all: 0 };
    const step = (delta: number, debt: number): [number, number] => (delta < 0 ? [delta, debt - delta] : [Math.min(delta, debt), debt - Math.min(delta, debt)]);
    const [o, od] = step(dOwn, u.own);
    const [a, ad] = step(dAll, u.all);
    undone.set(nodeId, { own: od, all: ad });
    d.add = Math.max(0, (d.add ?? 0) + o);
    d.addAll = Math.max(0, (d.addAll ?? 0) + a);
    session.add.set(nodeId, Math.max(0, (session.add.get(nodeId) ?? 0) + o));
    return;
  }
  undone.delete(nodeId);
  d.add = grow(d.add ?? 0, dOwn);
  d.addAll = grow(d.addAll ?? 0, dAll);
  d.rev += removed;
  const m = Math.floor(now / 60000);
  if (d.last !== m) {
    if (d.last === undefined || m - d.last >= 30) d.sess++;
    d.min++;
    d.last = m;
  }
  // The session, for the pane footer.
  if (!session.last || m - session.last >= 30) {
    session.start = m;
    session.min = 0;
    session.add.clear();
  }
  if (session.last !== m) session.min++;
  session.last = m;
  session.add.set(nodeId, grow(session.add.get(nodeId) ?? 0, dOwn));
}

/** This session's own words in one document (or all), and its minutes. */
export function sessionWords(nodeId?: string): { words: number; min: number } {
  if (!session.last || Math.floor(Date.now() / 60000) - session.last >= 30) return { words: 0, min: 0 };
  let w = 0;
  for (const [id, n] of session.add) if (!nodeId || id === nodeId) w += n;
  return { words: w, min: session.min };
}

export interface DayTotals {
  typed: number;
  spoken: number;
  talk: number;
  claude: number;
  drafts: number;
  /** Words written (own, and all): never negative. */
  own: number;
  all: number;
  /** Net change of the draft over the day. */
  netOwn: number;
  netAll: number;
  rev: number;
  min: number;
  sess: number;
}
export function totals(d: DayStat | undefined): DayTotals {
  let c: Counts = [...ZERO] as Counts;
  if (d) for (const e of Object.values(d.docs)) c = add(c, sub(e.c, e.b));
  const netOwn = own(c);
  const netAll = all(c);
  return { typed: c[0], spoken: c[1], talk: c[2], claude: c[3], drafts: c[4], own: d?.add ?? Math.max(0, netOwn), all: d?.addAll ?? Math.max(0, netAll), netOwn, netAll, rev: d?.rev ?? 0, min: d?.min ?? 0, sess: d?.sess ?? 0 };
}
export const dayStat = (p: Project, k: string): DayStat | undefined => p.stats?.days[k];
export const dayTotals = (p: Project, k: string): DayTotals => totals(dayStat(p, k));

/** Counted toward the target: own words, or all. */
export const counted = (p: Project, t: DayTotals): number => (p.targets?.count === 'all' ? t.all : t.own);
export const draftSize = (p: Project): number => {
  const c = draftCounts(p);
  return p.targets?.count === 'all' ? all(c) : own(c);
};

/** At each save: today's draft size and own share, and the per-day own words the library keeps. */
export function stamp(p: Project, k = dayKey()): Record<string, number> {
  const d = p.stats?.days[k];
  if (d && Object.keys(d.docs).length) {
    const c = draftCounts(p);
    const a = all(c);
    d.share = a ? own(c) / a : undefined;
    d.total = p.targets?.count === 'all' ? a : own(c);
  }
  const daily: Record<string, number> = {};
  const from = addDays(k, -120);
  for (const [dk, ds] of Object.entries(p.stats?.days ?? {})) if (dk >= from) daily[dk] = Math.max(0, totals(ds).own);
  return daily;
}

/* ---------------- targets ---------------- */

export const DEFAULT_TARGETS = (p: Project): Targets => ({
  mode: 'deadline',
  total: 20000,
  amount: 500,
  unit: 'words',
  wpp: 250,
  deadline: addDays(dayKey(), 42),
  days: [1, 2, 3, 4, 5],
  off: [],
  per: 'day',
  count: 'own',
  since: dayKey(),
  sinceWords: own(draftCounts(p)),
});

export function isWritingDay(t: Targets | undefined, k: string): boolean {
  if (!t) return true;
  return t.days.includes(fromKey(k).getDay()) && !t.off.includes(k);
}
/** Writing days from a to b, both included. */
export function writingDays(t: Targets | undefined, a: string, b: string): number {
  let n = 0;
  for (let k = a; k <= b; k = addDays(k, 1)) if (isWritingDay(t, k)) n++;
  return n;
}

export interface Pace {
  /** Words counted toward the target in the draft now. */
  current: number;
  /** Counted words written today (net). */
  today: number;
  /** Today's target (0 on a day off). */
  need: number;
  /** For a weekly target: this week's words and target. */
  week?: { done: number; need: number };
  /** Words ahead (+) or behind (−) a steady pace, and that in writing days. */
  ahead?: number;
  aheadDays?: number;
  /** Words still to write, and writing days left including today. */
  left?: number;
  daysLeft?: number;
  writingToday: boolean;
}

export function pace(p: Project, k = dayKey()): Pace | null {
  const t = p.targets;
  if (!t) return null;
  const current = draftSize(p);
  const today = counted(p, dayTotals(p, k));
  const writingToday = isWritingDay(t, k);
  if (t.mode === 'steady') {
    if (t.per === 'week') {
      const ws = weekStart(k);
      let done = 0;
      for (let d = ws; d <= k; d = addDays(d, 1)) done += counted(p, dayTotals(p, d));
      const left = Math.max(0, t.amount - (done - today));
      const days = writingDays(t, k, addDays(ws, 6)) || 1;
      return { current, today, need: writingToday ? Math.ceil(left / days) : 0, week: { done, need: t.amount }, writingToday };
    }
    return { current, today, need: writingToday ? t.amount : 0, writingToday };
  }
  const tt = dayTotals(p, k);
  const morning = current - (t.count === 'all' ? tt.netAll : tt.netOwn);
  const left = Math.max(0, t.total - morning);
  const daysLeft = k <= t.deadline ? writingDays(t, k, t.deadline) : 0;
  const need = writingToday ? (daysLeft ? Math.ceil(left / daysLeft) : left) : 0;
  const span = writingDays(t, t.since, t.deadline) || 1;
  const linear = (t.total - t.sinceWords) / span;
  const doneDays = k > t.since ? writingDays(t, t.since, addDays(k, -1)) : 0;
  const expected = t.sinceWords + linear * doneDays;
  const ahead = Math.round(current - expected);
  let week: Pace['week'];
  if (t.per === 'week') {
    const ws = weekStart(k);
    let done = 0;
    for (let d = ws; d <= k; d = addDays(d, 1)) done += counted(p, dayTotals(p, d));
    const wd = writingDays(t, ws, addDays(ws, 6));
    week = { done, need: Math.ceil(linear * wd) };
  }
  return { current, today, need, week, ahead, aheadDays: linear > 0 ? ahead / linear : 0, left: Math.max(0, t.total - current), daysLeft, writingToday };
}

/** Words ↔ pages for display. */
export const inUnit = (t: Targets | undefined, words: number): string =>
  t?.unit === 'pages' ? `${(words / (t.wpp || 250)).toFixed(words / (t.wpp || 250) < 10 ? 1 : 0)} pages` : `${Math.round(words).toLocaleString()} words`;

/* ---------------- streak ---------------- */

export type DayMark = 'done' | 'off' | 'miss' | 'repaired' | 'today' | 'future';
const doneDay = (t: DayTotals) => t.own >= 50 || t.min >= 15;

/**
 * The run of writing days. A missed writing day is repaired when the next writing day has
 * enough extra (the day's target plus 150 words, or 300 without one), at most once a week.
 * Today, still in progress, never breaks the run.
 */
export function streak(p: Project, k = dayKey(), look = 14): { run: number; marks: { k: string; m: DayMark }[] } {
  const t = p.targets;
  const marks = new Map<string, DayMark>();
  let run = 0;
  let broken = false;
  let nextDone: { k: string; words: number } | null = null;
  const repairedWeeks = new Set<string>();
  const extra = (t?.mode === 'steady' && t.per === 'day' ? t.amount : 150) + 150;
  for (let i = 0; i < 400; i++) {
    const d = addDays(k, -i);
    const tot = dayTotals(p, d);
    if (!isWritingDay(t, d)) {
      marks.set(d, 'off');
      continue;
    }
    if (doneDay(tot)) {
      marks.set(d, i === 0 ? 'today' : 'done');
      if (!broken) run++;
      nextDone = { k: d, words: tot.own };
      continue;
    }
    if (i === 0) {
      marks.set(d, 'today');
      continue;
    }
    if (!broken && nextDone && nextDone.words >= extra && !repairedWeeks.has(weekStart(nextDone.k))) {
      repairedWeeks.add(weekStart(nextDone.k));
      marks.set(d, 'repaired');
      nextDone = null;
      continue;
    }
    marks.set(d, 'miss');
    broken = true;
    if (i >= look) break;
  }
  const out: { k: string; m: DayMark }[] = [];
  for (let i = look - 1; i >= 0; i--) {
    const d = addDays(k, -i);
    out.push({ k: d, m: marks.get(d) ?? 'miss' });
  }
  return { run, marks: out };
}

/* ---------------- the week, in words ---------------- */

export function weekSummary(p: Project, k = dayKey()): { text: string; short: string } {
  const ws = weekStart(k);
  let w = 0;
  let min = 0;
  let sess = 0;
  const moved: string[] = [];
  for (let d = ws; d <= k; d = addDays(d, 1)) {
    const ds = dayStat(p, d);
    const tt = totals(ds);
    w += tt.own;
    min += tt.min;
    sess += tt.sess;
    if (ds?.moved) moved.push(...ds.moved);
  }
  const pc = pace(p, k);
  const h = Math.floor(min / 60);
  const time = h ? `${h} h ${min % 60} min` : `${min} min`;
  const status =
    pc?.ahead !== undefined
      ? pc.ahead >= 0
        ? ` Ahead of pace by ${Math.round(pc.ahead).toLocaleString()} words.`
        : ` Behind pace by ${Math.round(-pc.ahead).toLocaleString()} words.`
      : '';
  const next = p.plan?.what ? ` Next: ${p.plan.what}.` : '';
  const date = fromKey(ws).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const text = `${p.name}, week of ${date}: ${w.toLocaleString()} words of my own over ${sess} session${sess === 1 ? '' : 's'} (${time}).${status}${moved.length ? ' Moved: ' + moved.join('; ') + '.' : ''}${next}`;
  let short = `${p.name}: ${w.toLocaleString()} words this week in ${sess} session${sess === 1 ? '' : 's'}.${status}`;
  if (moved[0] && short.length + moved[0].length < 268) short += ` Moved: ${moved[0]}.`;
  return { text, short: short.slice(0, 280) };
}
