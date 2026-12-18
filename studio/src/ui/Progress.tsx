import { useEffect, useState } from 'react';
import type { DayStat, Project, Targets } from '../model/types';
import { walk } from '../model/util';
import {
  DEFAULT_TARGETS,
  addDays,
  dayKey,
  dayStat,
  dayTotals,
  draftSize,
  fromKey,
  inUnit,
  isWritingDay,
  pace,
  session,
  sessionWords,
  streak,
  totals,
  weekStart,
  weekSummary,
  writingDays,
  type DayMark,
} from '../progress/progress';
import { store, useStore } from '../store/store';
import { get as kvGet, set as kvSet } from '../store/kv';
import { openMenu } from './Menu';
import { closeDialog, openDialog } from './dialogs';

/* ---------- small helpers ---------- */

const fmt = (n: number) => Math.round(n).toLocaleString();
const shortDate = (k: string) => fromKey(k).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const dow = (k: string) => fromKey(k).toLocaleDateString(undefined, { weekday: 'narrow' });

/** Re-render on text changes, at most every 1.5 s (counting a whole draft isn't free). */
function useSlowText(): void {
  const [, setT] = useState(0);
  useEffect(() => {
    let due = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const un = store.subscribe(() => {
      if (due) return;
      due = true;
      timer = setTimeout(() => {
        due = false;
        setT(x => x + 1);
      }, 1500);
    });
    const tick = setInterval(() => setT(x => x + 1), 60000);
    return () => {
      un();
      clearTimeout(timer);
      clearInterval(tick);
    };
  }, []);
}

/** Today's figure for the ring: done, of what, and how it stands. */
export function todayStatus(p: Project): { done: number; of: number; label: string; state: 'none' | 'met' | 'ahead' | 'behind' | 'off' } {
  const pc = pace(p);
  const today = dayTotals(p, dayKey());
  if (!pc) return { done: today.own, of: 0, label: `${fmt(today.own)} today`, state: 'none' };
  const t = p.targets!;
  if (pc.week && t.per === 'week') {
    const met = pc.week.done >= pc.week.need;
    return { done: pc.week.done, of: pc.week.need, label: `${fmt(pc.week.done)} / ${fmt(pc.week.need)} this week`, state: met ? 'met' : (pc.ahead ?? 0) >= 0 ? 'ahead' : 'behind' };
  }
  if (!pc.writingToday) return { done: pc.today, of: 0, label: `${fmt(pc.today)} today · day off`, state: 'off' };
  const met = pc.need > 0 && pc.today >= pc.need;
  const st = met ? 'met' : pc.ahead === undefined || pc.ahead >= 0 ? 'ahead' : 'behind';
  return { done: pc.today, of: pc.need, label: `${fmt(pc.today)} / ${fmt(pc.need)}`, state: st };
}

/* ---------- the top-bar ring ---------- */

let nudged = 0;

export function TodayRing() {
  useSlowText();
  useStore('ui');
  const p = store.project;
  const s = todayStatus(p);
  const frac = s.of ? Math.min(1, s.done / s.of) : s.done ? 1 : 0;
  const pc = pace(p);
  const tip =
    s.state === 'none'
      ? 'Words you wrote today. Click for progress and targets'
      : `${s.label}${pc?.ahead !== undefined ? ` · ${pc.ahead >= 0 ? 'ahead' : 'behind'} by ${fmt(Math.abs(pc.ahead))} words` : ''}. Click for progress`;

  // After 20 quiet minutes in a session with some writing, offer to wrap it up.
  useEffect(() => {
    const iv = setInterval(() => {
      const nowMin = Math.floor(Date.now() / 60000);
      if (!session.last || nowMin - session.last < 20 || nudged === session.start) return;
      const sw = sessionWords();
      if (sw.words < 30) return;
      nudged = session.start;
      store.say(`Good session: ${sw.words} words. Wrap it up?`, { label: 'Wrap up', run: () => openDialog({ kind: 'session' }) });
    }, 60000);
    return () => clearInterval(iv);
  }, []);

  return (
    <button
      className={`ib ring-chip st-${s.state}`}
      title={tip}
      onClick={e => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        openMenu(r.left, r.bottom + 4, [
          { label: 'Progress and charts…', run: () => openDialog({ kind: 'progress' }) },
          { label: p.targets ? 'Targets…' : 'Set a target…', run: () => openDialog({ kind: 'targets' }) },
          { label: 'End this session…', run: () => openDialog({ kind: 'session' }) },
          { label: 'Today', run: () => openDialog({ kind: 'today' }) },
        ]);
      }}
    >
      <span className="ring" style={{ ['--f' as string]: frac }} aria-hidden />
      <span>{s.label}</span>
    </button>
  );
}

/* ---------- charts ---------- */


function Bars({ cols, series, colors, labels, h = 140, line, W = 600 }: { cols: number; series: number[][]; colors: string[]; labels: string[]; h?: number; line?: number; W?: number }) {
  const tot = Array.from({ length: cols }, (_, i) => series.reduce((a, s) => a + Math.max(0, s[i] ?? 0), 0));
  const max = Math.max(1, line ?? 0, ...tot) * 1.08;
  const pad = 18;
  const cw = W / cols;
  const bw = cw * 0.68;
  return (
    <svg viewBox={`0 0 ${W} ${h}`} className="chart" role="img">
      {tot.map((_, i) => {
        let y = h - pad;
        return (
          <g key={i}>
            {series.map((s, j) => {
              const v = Math.max(0, s[i] ?? 0);
              const bh = (v / max) * (h - pad - 6);
              y -= bh;
              return v ? <rect key={j} x={i * cw + (cw - bw) / 2} y={y} width={bw} height={bh} rx={2} fill={colors[j]} /> : null;
            })}
            {labels[i] && (
              <text x={i * cw + cw / 2} y={h - 4} textAnchor="middle" className="ax">
                {labels[i]}
              </text>
            )}
          </g>
        );
      })}
      {line ? <line x1={0} x2={W} y1={h - pad - (line / max) * (h - pad - 6)} y2={h - pad - (line / max) * (h - pad - 6)} className="tline" /> : null}
    </svg>
  );
}

function Lines({ a, b, h = 160, labels, W = 600 }: { a: (number | null)[]; b?: number[]; h?: number; labels?: [string, string]; W?: number }) {
  const vals = [...a.filter((x): x is number => x !== null), ...(b ?? [])];
  const min = Math.min(...vals, 0);
  const max = Math.max(...vals, 1) * 1.05;
  const n = Math.max(a.length, b?.length ?? 0);
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * (W - 12) + 6 : W / 2);
  const y = (v: number) => h - 16 - ((v - min) / (max - min || 1)) * (h - 30);
  const path = (s: (number | null)[]) =>
    s
      .map((v, i) => (v === null ? '' : `${x(i)},${y(v)}`))
      .filter(Boolean)
      .join(' ');
  const last = [...a.keys()].reverse().find(i => a[i] !== null);
  return (
    <svg viewBox={`0 0 ${W} ${h}`} className="chart" role="img">
      {b && <polyline points={path(b)} className="pline" />}
      <polyline points={path(a)} className="aline" />
      {last !== undefined && <circle cx={x(last)} cy={y(a[last]!)} r={4} className="adot" />}
      {last !== undefined && (
        <text x={x(last) < W / 2 ? x(last) + 8 : x(last) - 8} y={y(a[last]!) - 9} textAnchor={x(last) < W / 2 ? 'start' : 'end'} className="ax strong">
          {fmt(a[last]!)}
        </text>
      )}
      {labels && (
        <>
          <text x={4} y={h - 2} className="ax">
            {labels[0]}
          </text>
          <text x={W - 4} y={h - 2} textAnchor="end" className="ax">
            {labels[1]}
          </text>
        </>
      )}
    </svg>
  );
}

function Heat({ values, end }: { values: Map<string, number>; end: string }) {
  const start = addDays(weekStart(end), -7 * 11);
  const max = Math.max(1, ...values.values());
  const cells: { k: string; v: number }[] = [];
  for (let k = start; k <= addDays(weekStart(end), 6); k = addDays(k, 1)) cells.push({ k, v: k > end ? -1 : (values.get(k) ?? 0) });
  return (
    <div className="heat" role="img" aria-label="Words per day over the last twelve weeks">
      {cells.map(c => (
        <i key={c.k} title={c.v >= 0 ? `${shortDate(c.k)}: ${fmt(c.v)} words` : ''} style={{ background: c.v < 0 ? 'transparent' : c.v ? `color-mix(in srgb, var(--acc) ${20 + (c.v / max) * 80}%, var(--line))` : 'var(--line)' }} />
      ))}
    </div>
  );
}

export function StreakRow({ marks }: { marks: { k: string; m: DayMark }[] }) {
  const tip: Record<DayMark, string> = { done: 'written', off: 'not a writing day', miss: 'missed', repaired: 'missed, repaired by extra words the next writing day', today: 'today', future: '' };
  return (
    <div className="streak">
      {marks.map(({ k, m }) => (
        <span key={k} className={`sd s-${m}`} title={`${shortDate(k)}: ${tip[m]}`}>
          <small>{dow(k)}</small>
        </span>
      ))}
    </div>
  );
}

/* ---------- the Progress dialog ---------- */

const COLORS = ['var(--acc)', 'color-mix(in srgb, var(--acc) 55%, var(--paper))', 'hsl(28 55% 58%)', 'var(--mut)'];

export function ProgressDialog() {
  useStore('text', 'lib');
  const [tab, setTab] = useState<'project' | 'all'>('project');
  const [msg, setMsg] = useState('');
  const p = store.project;
  const today = dayKey();
  const t = p.targets;
  const pc = pace(p, today);
  const sk = streak(p, today);
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const dt = days.map(k => dayTotals(p, k));
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(weekStart(today), -7 * (7 - i)));
  const weekOwn = weeks.map(ws => Array.from({ length: 7 }, (_, d) => dayTotals(p, addDays(ws, d)).own).reduce((a, b) => a + Math.max(0, b), 0));
  const heat = new Map<string, number>();
  for (const [k, d] of Object.entries(p.stats?.days ?? {})) heat.set(k, Math.max(0, totals(d).own));
  const share = weeks.map(ws => {
    let s: number | null = null;
    for (let d = 0; d < 7; d++) {
      const v = dayStat(p, addDays(ws, d))?.share;
      if (v !== undefined) s = v;
    }
    return s === null ? null : Math.round(s * 100);
  });
  const moved: { k: string; t: string }[] = [];
  for (const k of Object.keys(p.stats?.days ?? {}).sort().reverse()) for (const m of (p.stats!.days[k] as DayStat).moved ?? []) if (moved.length < 8) moved.push({ k, t: m });
  const sum = weekSummary(p, today);

  // Pace chart: the draft's size each day since the target was set, against a steady line.
  let paceChart: React.ReactNode = null;
  if (t?.mode === 'deadline' && t.deadline >= t.since) {
    const span: string[] = [];
    for (let k = t.since; k <= t.deadline && span.length < 400; k = addDays(k, 1)) span.push(k);
    const total = writingDays(t, t.since, t.deadline) || 1;
    let done = 0;
    let carry = t.sinceWords;
    const actual = span.map(k => {
      if (k > today) return null;
      const v = k === today ? draftSize(p) : dayStat(p, k)?.total;
      if (v !== undefined) carry = v;
      return carry;
    });
    const line = span.map(k => {
      if (isWritingDay(t, k)) done++;
      return t.sinceWords + ((t.total - t.sinceWords) * done) / total;
    });
    paceChart = (
      <div className="pcard wide">
        <h4>Am I on pace?</h4>
        <p className="mut">The draft so far (solid) against a steady pace to {fmt(t.total)} words by {shortDate(t.deadline)} (dotted).</p>
        <Lines a={actual} b={line} labels={[shortDate(t.since), shortDate(t.deadline)]} W={1400} h={220} />
      </div>
    );
  }

  async function copy(text: string, what: string) {
    await navigator.clipboard?.writeText(text).then(
      () => setMsg(`${what} copied`),
      () => setMsg('Couldn’t copy here'),
    );
  }

  return (
    <div className="prog">
      <div className="ptop">
        <h2>Progress</h2>
        <span className="seg">
          <button className={tab === 'project' ? 'on' : ''} onClick={() => setTab('project')}>
            This project
          </button>
          <button className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>
            All writing
          </button>
        </span>
        <span className="grow" />
        <button className="btn" onClick={() => openDialog({ kind: 'targets' })}>
          {t ? 'Targets…' : 'Set a target…'}
        </button>
        <button className="btn" onClick={() => openDialog({ kind: 'session' })}>
          End this session…
        </button>
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
      </div>
      {tab === 'all' ? (
        <AllWriting />
      ) : (
        <>
          <div className="kpis">
            <div>
              <b>{inUnit(t, pc?.current ?? draftSize(p))}</b>
              <span>{t?.mode === 'deadline' ? `of ${inUnit(t, t.total)} · ${p.name}` : `in the draft · ${p.name}`}</span>
            </div>
            {pc?.ahead !== undefined ? (
              <div>
                <b className={pc.ahead >= 0 ? 'ok' : 'warn'}>
                  {pc.ahead >= 0 ? '+' : '−'}
                  {fmt(Math.abs(pc.ahead))}
                </b>
                <span>
                  {pc.ahead >= 0 ? 'ahead of' : 'behind'} a steady pace{pc.aheadDays ? `, about ${Math.abs(pc.aheadDays).toFixed(1)} writing days` : ''}
                </span>
              </div>
            ) : (
              <div>
                <b>{fmt(dt[13].own)}</b>
                <span>own words today</span>
              </div>
            )}
            {pc ? (
              <div>
                <b>{pc.week && t?.per === 'week' ? fmt(pc.week.need) : fmt(pc.need)}</b>
                <span>{pc.week && t?.per === 'week' ? `this week (${fmt(pc.week.done)} so far)` : pc.writingToday ? `today (${fmt(pc.today)} so far)` : 'today is a day off'}</span>
              </div>
            ) : (
              <div>
                <b>—</b>
                <span>
                  no target yet ·{' '}
                  <button className="linkbtn" onClick={() => openDialog({ kind: 'targets' })}>
                    set one
                  </button>
                </span>
              </div>
            )}
            <div>
              <b>{sk.run}</b>
              <span>writing day{sk.run === 1 ? '' : 's'} in a row</span>
            </div>
          </div>
          <div className="pgrid">
            {paceChart}
            <div className="pcard wide">
              <h4>Words per day</h4>
              <div className="lgd">
                <span>
                  <i style={{ background: COLORS[0] }} />
                  typed
                </span>
                <span>
                  <i style={{ background: COLORS[1] }} />
                  spoken or from your talk
                </span>
                <span>
                  <i style={{ background: COLORS[2] }} />
                  taken from Claude
                </span>
                <span>
                  <i style={{ background: COLORS[3] }} />
                  revised (cut or replaced)
                </span>
                {pc?.need ? <span>— today’s target</span> : null}
              </div>
              <Bars cols={14} series={[dt.map(d => d.typed), dt.map(d => d.spoken + d.talk), dt.map(d => d.claude), dt.map(d => d.rev)]} colors={COLORS} labels={days.map(dow)} line={t?.per === 'day' && pc?.need ? pc.need : undefined} W={1400} h={200} />
            </div>
            <div className="pcard">
              <h4>Words per week</h4>
              <p className="mut">Your own words, last 8 weeks.</p>
              <Bars cols={8} series={[weekOwn]} colors={[COLORS[0]]} labels={weeks.map((w, i) => (i % 2 === 0 ? shortDate(w) : ''))} h={130} />
            </div>
            <div className="pcard">
              <h4>When I write</h4>
              <p className="mut">Last 12 weeks, Monday at the top. Darker is more.</p>
              <Heat values={heat} end={today} />
            </div>
            <div className="pcard">
              <h4>Is it more my own?</h4>
              <p className="mut">Your own words’ share of the draft, by week.</p>
              {share.some(v => v !== null) ? <Lines a={share} h={130} labels={[shortDate(weeks[0]), 'this week']} /> : <p className="empty">Shows once you have written on a few days.</p>}
            </div>
            <div className="pcard">
              <h4>Writing days</h4>
              <StreakRow marks={sk.marks} />
              <p className="mut">A missed writing day is repaired by writing extra the next writing day, once a week. A break is shown, never reset to zero.</p>
            </div>
            <div className="pcard">
              <h4>What moved</h4>
              {moved.length ? (
                <ul className="moved">
                  {moved.map((m, i) => (
                    <li key={i}>
                      <small>{shortDate(m.k)}</small> {m.t}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty">Lines you write at the end of a session appear here.</p>
              )}
            </div>
            <div className="pcard">
              <h4>This week, to share</h4>
              <p className="summ">{sum.text}</p>
              <div className="row2">
                <button className="btn pri" onClick={() => void copy(sum.text, 'Summary')}>
                  Copy
                </button>
                <button className="btn" onClick={() => void copy(sum.short, 'Short version')} title="280 characters or fewer">
                  Copy for X
                </button>
                {msg && <span>{msg}</span>}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function AllWriting() {
  const today = dayKey();
  const per = new Map<string, Record<string, number>>();
  for (const m of store.library) if (m.daily) per.set(m.id, m.daily);
  per.set(store.project.id, Object.fromEntries(Object.entries(store.project.stats?.days ?? {}).map(([k, d]) => [k, Math.max(0, totals(d).own)])));
  const byDay = new Map<string, number>();
  for (const d of per.values()) for (const [k, v] of Object.entries(d)) byDay.set(k, (byDay.get(k) ?? 0) + v);
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(weekStart(today), -7 * (7 - i)));
  const wk = (d: Record<string, number> | Map<string, number>, ws: string) => Array.from({ length: 7 }, (_, i) => (d instanceof Map ? d.get(addDays(ws, i)) : d[addDays(ws, i)]) ?? 0).reduce((a, b) => a + b, 0);
  const rows = store.library
    .map(m => {
      const d = per.get(m.id) ?? {};
      let month = 0;
      for (let i = 0; i < 30; i++) month += d[addDays(today, -i)] ?? 0;
      return { m, week: wk(d, weekStart(today)), month };
    })
    .filter(r => r.month > 0)
    .sort((a, b) => b.month - a.month);
  return (
    <div className="pgrid">
      <div className="pcard wide">
        <h4>Words per day, every project</h4>
        <Bars cols={14} series={[days.map(k => byDay.get(k) ?? 0)]} colors={[COLORS[0]]} labels={days.map(dow)} W={1400} h={200} />
      </div>
      <div className="pcard">
        <h4>Words per week</h4>
        <Bars cols={8} series={[weeks.map(w => wk(byDay, w))]} colors={[COLORS[0]]} labels={weeks.map((w, i) => (i % 2 === 0 ? shortDate(w) : ''))} h={130} />
      </div>
      <div className="pcard">
        <h4>When I write</h4>
        <Heat values={byDay} end={today} />
      </div>
      <div className="pcard wide">
        <h4>By project, last 30 days</h4>
        {rows.length ? (
          <table className="ptable">
            <thead>
              <tr>
                <th>Project</th>
                <th>This week</th>
                <th>30 days</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.m.id}>
                  <td>{r.m.name}</td>
                  <td>{fmt(r.week)}</td>
                  <td>{fmt(r.month)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="empty">No writing counted yet. Each project’s days appear here once you write in it.</p>
        )}
      </div>
    </div>
  );
}

/* ---------- targets ---------- */

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function TargetsDialog() {
  const p = store.project;
  const [t, setT] = useState<Targets>(() => (p.targets ? { ...p.targets, days: [...p.targets.days], off: [...p.targets.off] } : DEFAULT_TARGETS(p)));
  const [offDay, setOffDay] = useState('');
  const patch = (x: Partial<Targets>) => setT(o => ({ ...o, ...x }));
  const toWords = (v: number) => (t.unit === 'pages' ? Math.round(v * (t.wpp || 250)) : Math.round(v));
  const fromWords = (v: number) => (t.unit === 'pages' ? +(v / (t.wpp || 250)).toFixed(1) : v);
  const preview = pace({ ...p, targets: t });
  const today = dayKey();
  const left = t.mode === 'deadline' ? Math.max(0, t.total - draftSize({ ...p, targets: t })) : 0;
  const wdays = t.mode === 'deadline' && t.deadline >= today ? writingDays(t, today, t.deadline) : 0;

  function save() {
    const fresh: Targets = { ...t, since: p.targets && p.targets.mode === t.mode && p.targets.total === t.total && p.targets.deadline === t.deadline ? p.targets.since : today, sinceWords: draftSize({ ...p, targets: t }) };
    if (p.targets && fresh.since === p.targets.since) fresh.sinceWords = p.targets.sinceWords;
    store.patchProject({ targets: fresh });
    store.say('Target saved. The ring in the toolbar shows today');
    closeDialog();
  }

  return (
    <div className="cdlg tdlg">
      <h2>Targets · {p.name}</h2>
      <p className="sub">Counted from the draft (everything outside Research and the Trash).</p>
      <div className="f">
        <span>Kind</span>
        <span className="seg">
          <button className={t.mode === 'deadline' ? 'on' : ''} onClick={() => patch({ mode: 'deadline' })}>
            A total by a date
          </button>
          <button className={t.mode === 'steady' ? 'on' : ''} onClick={() => patch({ mode: 'steady' })}>
            A steady amount
          </button>
        </span>
      </div>
      <div className="f">
        <span>Measure in</span>
        <span className="row2">
          <span className="seg">
            <button className={t.unit === 'words' ? 'on' : ''} onClick={() => patch({ unit: 'words' })}>
              words
            </button>
            <button className={t.unit === 'pages' ? 'on' : ''} onClick={() => patch({ unit: 'pages' })}>
              pages
            </button>
          </span>
          {t.unit === 'pages' && (
            <label>
              <input type="number" min={100} max={900} step={10} value={t.wpp} onChange={e => patch({ wpp: Number(e.target.value) || 250 })} /> words a page
            </label>
          )}
        </span>
      </div>
      {t.mode === 'deadline' ? (
        <>
          <div className="f">
            <label htmlFor="tg-total">Aim for</label>
            <span>
              <input id="tg-total" type="number" min={1} value={fromWords(t.total)} onChange={e => patch({ total: toWords(Number(e.target.value) || 0) })} /> {t.unit} in all
            </span>
          </div>
          <div className="f">
            <label htmlFor="tg-dl">By</label>
            <input id="tg-dl" type="date" value={t.deadline} min={today} onChange={e => patch({ deadline: e.target.value })} />
          </div>
        </>
      ) : (
        <div className="f">
          <label htmlFor="tg-amt">Write</label>
          <span>
            <input id="tg-amt" type="number" min={1} value={fromWords(t.amount)} onChange={e => patch({ amount: toWords(Number(e.target.value) || 0) })} /> {t.unit} a {t.per}
          </span>
        </div>
      )}
      <div className="f">
        <span>Target per</span>
        <span className="seg">
          <button className={t.per === 'day' ? 'on' : ''} onClick={() => patch({ per: 'day' })}>
            day
          </button>
          <button className={t.per === 'week' ? 'on' : ''} onClick={() => patch({ per: 'week' })}>
            week
          </button>
        </span>
      </div>
      <div className="f">
        <span>Writing days</span>
        <span className="seg">
          {[1, 2, 3, 4, 5, 6, 0].map(d => (
            <button key={d} className={t.days.includes(d) ? 'on' : ''} onClick={() => patch({ days: t.days.includes(d) ? t.days.filter(x => x !== d) : [...t.days, d] })}>
              {DOW[d]}
            </button>
          ))}
        </span>
      </div>
      <div className="f">
        <label htmlFor="tg-off">Days off</label>
        <span className="row2">
          {t.off.map(d => (
            <button key={d} className="chipx" onClick={() => patch({ off: t.off.filter(x => x !== d) })} title="Remove">
              {shortDate(d)} ×
            </button>
          ))}
          <input id="tg-off" type="date" value={offDay} onChange={e => setOffDay(e.target.value)} />
          <button className="btn" disabled={!offDay} onClick={() => (patch({ off: [...new Set([...t.off, offDay])].sort() }), setOffDay(''))}>
            Add
          </button>
        </span>
      </div>
      <div className="f">
        <span>Counts toward it</span>
        <span className="seg">
          <button className={t.count === 'own' ? 'on' : ''} onClick={() => patch({ count: 'own' })} title="Typed or spoken by you, and words kept from your own talk">
            My words
          </button>
          <button className={t.count === 'all' ? 'on' : ''} onClick={() => patch({ count: 'all' })} title="Also words taken from Claude and from other drafts">
            All words
          </button>
        </span>
      </div>
      <div className="calc">
        {t.mode === 'deadline' ? (
          wdays ? (
            <>
              {inUnit(t, left)} left over {wdays} writing day{wdays === 1 ? '' : 's'}: <b>about {inUnit(t, Math.ceil(left / wdays))} a day</b>
              {t.per === 'week' ? `, ${inUnit(t, Math.ceil((left / wdays) * t.days.length))} a week` : ''}. Recalculated each morning.
            </>
          ) : (
            'Choose a date ahead, and at least one writing day.'
          )
        ) : (
          <>
            <b>{inUnit(t, t.amount)}</b> a {t.per}
            {preview?.writingToday === false ? '. Today is not a writing day.' : '.'}
          </>
        )}
      </div>
      <div className="acts">
        {p.targets && (
          <button
            className="btn danger"
            onClick={() => {
              store.patchProject({ targets: undefined });
              closeDialog();
            }}
          >
            Remove target
          </button>
        )}
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Cancel
        </button>
        <button className="btn pri" onClick={save} disabled={!t.days.length || (t.mode === 'deadline' ? !t.total || !t.deadline : !t.amount)}>
          Save
        </button>
      </div>
    </div>
  );
}

export function DocTargetDialog({ nodeId }: { nodeId: string }) {
  const n = store.node(nodeId);
  const [v, setV] = useState(String(n?.target ?? ''));
  if (!n) return null;
  const save = (x: number | undefined) => {
    store.update(n.id, { target: x });
    closeDialog();
  };
  return (
    <div className="cdlg">
      <h2>Target length · {n.title}</h2>
      <p className="sub">Shown as a thin bar on the document in the binder.</p>
      <div className="row2">
        <input type="number" min={1} value={v} autoFocus onChange={e => setV(e.target.value)} onKeyDown={e => e.key === 'Enter' && Number(v) > 0 && save(Number(v))} aria-label="Words" /> words
      </div>
      <div className="acts">
        {n.target && (
          <button className="btn danger" onClick={() => save(undefined)}>
            Remove
          </button>
        )}
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Cancel
        </button>
        <button className="btn pri" disabled={!(Number(v) > 0)} onClick={() => save(Number(v))}>
          Save
        </button>
      </div>
    </div>
  );
}

/* ---------- end of a session ---------- */

function docOptions(): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  walk(store.project.root, (n, _p, d) => {
    if (n.special === 'trash') return false;
    if (!n.file) out.push({ id: n.id, label: '  '.repeat(d) + n.title });
  });
  return out;
}

const nextMorning = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${dayKey(d)}T09:00`;
};

export function SessionDialog() {
  const p = store.project;
  const cur = store.pane(store.ui.focusKey)?.id ?? store.ui.selId;
  const sw = sessionWords();
  const [moved, setMoved] = useState('');
  const [when, setWhen] = useState(p.plan?.when && p.plan.when > dayKey() ? p.plan.when : nextMorning());
  const [what, setWhat] = useState('');
  const [docId, setDocId] = useState(cur);
  const [start, setStart] = useState('');

  function save() {
    const k = dayKey();
    p.stats ??= { days: {} };
    const d = (p.stats.days[k] ??= { docs: {}, rev: 0, min: 0, sess: 0 });
    if (moved.trim()) d.moved = [...(d.moved ?? []), moved.trim()];
    store.patchProject({ plan: { when, what: what.trim(), docId, start: start.trim(), made: new Date().toISOString() } });
    const n = store.node(docId);
    if (n && start.trim()) {
      const s = start.trim();
      store.setParas(n.id, [...n.paras, { runs: [], level: 0, ghost: s, alts: [{ src: 'start', label: 'your start', text: s }], ai: 0 }], 'plan');
    }
    store.say(start.trim() ? `Saved. Your start is waiting, faded, at the end of “${n?.title ?? ''}”` : 'Saved. See you next time');
    closeDialog();
  }

  return (
    <div className="cdlg sdlg">
      <h2>Ending this session</h2>
      <p className="sub">
        {sw.words ? `${sw.words} words of your own in ${sw.min} minute${sw.min === 1 ? '' : 's'}. ` : ''}A line about what moved, and a plan for next time: people who decide when and what they will do next are likelier to do it.
      </p>
      <label className="fl">
        What moved today?
        <input type="text" value={moved} onChange={e => setMoved(e.target.value)} placeholder="Drafted the ration-office paragraph" />
      </label>
      <div className="two">
        <label className="fl">
          Next time: when
          <input type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} />
        </label>
        <label className="fl">
          In
          <select value={docId} onChange={e => setDocId(e.target.value)}>
            {docOptions().map(o => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="fl">
        And what
        <input type="text" value={what} onChange={e => setWhat(e.target.value)} placeholder="The bank comparison" />
      </label>
      <label className="fl">
        Leave yourself a start (optional): a half-sentence, waiting faded at the end of that document
        <input type="text" value={start} onChange={e => setStart(e.target.value)} placeholder="The bank works the same way: the file sits, and" />
      </label>
      <div className="acts">
        <button className="btn" onClick={closeDialog}>
          Not now
        </button>
        <button className="btn pri" onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}

/* ---------- today, when the app opens ---------- */

export const TODAY_KEY = 'escritoire:today-shown';

/** Show the Today card once a day, for projects with a target or a plan. */
export async function maybeShowToday(): Promise<void> {
  const p = store.project;
  if (!p.targets && !p.plan) return;
  const k = dayKey();
  if ((await kvGet(TODAY_KEY).catch(() => '')) === k) return;
  await kvSet(TODAY_KEY, k).catch(() => {});
  openDialog({ kind: 'today' });
}

export function TodayDialog() {
  const p = store.project;
  const k = dayKey();
  const s = todayStatus(p);
  const pc = pace(p, k);
  const sk = streak(p, k);
  const d = fromKey(k);
  const fresh = d.getDay() === 1 ? 'A new week' : d.getDate() === 1 ? 'A new month' : '';
  const plan = p.plan;
  const planDoc = plan ? store.node(plan.docId) : null;
  const planDue = plan?.when ? new Date(plan.when) : null;

  function start() {
    const id = planDoc?.id ?? store.pane(store.ui.focusKey)?.id;
    if (id) store.openIn(store.ui.writeKey || store.ui.focusKey, id);
    closeDialog();
  }

  return (
    <div className="cdlg today">
      <h2>{d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
      {p.targets ? (
        <p className="big">
          {s.state === 'off' ? (
            'A day off from the target. Write if you like; it all counts.'
          ) : pc?.week && p.targets.per === 'week' ? (
            <>
              <b>{inUnit(p.targets, Math.max(0, pc.week.need - pc.week.done))}</b> to go this week{pc.need ? `, about ${inUnit(p.targets, pc.need)} today` : ''}.
            </>
          ) : (
            <>
              Today: <b>{inUnit(p.targets, pc?.need ?? 0)}</b>
              {pc?.today ? ` (${fmt(pc.today)} so far)` : ''}.
            </>
          )}
          {pc?.ahead !== undefined && (
            <span className={pc.ahead >= 0 ? 'ok' : 'warn'}>
              {' '}
              {pc.ahead >= 0 ? `Ahead of pace by ${fmt(pc.ahead)} words.` : `Behind pace by ${fmt(-pc.ahead)} words; the daily number already spreads it out.`}
            </span>
          )}
        </p>
      ) : (
        <p className="big">No target for this project. You can set one any time.</p>
      )}
      {plan?.what && (
        <p>
          <b>You planned:</b> {planDue ? planDue.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' · ' : ''}
          {plan.what}
          {planDoc ? ` in “${planDoc.title}”` : ''}.{plan.start ? ' Your start is waiting, faded, at the end of it.' : ''}
        </p>
      )}
      <StreakRow marks={sk.marks} />
      <p className="mut">{sk.run ? `${sk.run} writing day${sk.run === 1 ? '' : 's'} in a row.` : 'Every run starts with one day.'}</p>
      {fresh && (
        <div className="fresh">
          <b>{fresh}: a clean page.</b> A good moment to reset the target, if the old one no longer fits.
          <button className="btn" onClick={() => openDialog({ kind: 'targets' })}>
            Targets…
          </button>
        </div>
      )}
      <div className="acts">
        <button className="btn" onClick={() => openDialog({ kind: 'progress' })}>
          Progress
        </button>
        <span className="grow" />
        <button className="btn" onClick={closeDialog}>
          Close
        </button>
        <button className="btn pri" onClick={start}>
          Start writing
        </button>
      </div>
    </div>
  );
}

/** Pane footer: this session's words in the document, and minutes. */
export function SessionCount({ nodeId }: { nodeId: string }) {
  useStore('text');
  const s = sessionWords(nodeId);
  if (!s.words) return null;
  return (
    <span className="wc sess" title="Your own words in this document since the session began (a 30-minute break starts a new one)">
      {s.words >= 0 ? '+' : ''}
      {s.words} this session · {s.min} min
    </span>
  );
}
