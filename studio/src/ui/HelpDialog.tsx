import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import guide from '../../docs/GUIDE.md?raw';
import { closeDialog, openDialog } from './dialogs';

/** The guide (docs/GUIDE.md) as a help window with contents and search. */

interface Section {
  id: string;
  title: string;
  lines: string[];
  text: string;
}

function parse(md: string): Section[] {
  const out: Section[] = [];
  for (const line of md.split('\n')) {
    const h = /^## (.+?)(?: \{#([\w-]+)\})?\s*$/.exec(line);
    if (h) out.push({ id: h[2] ?? h[1].toLowerCase().replace(/\W+/g, '-'), title: h[1], lines: [], text: h[1] });
    else if (out.length) {
      out[out.length - 1].lines.push(line);
      out[out.length - 1].text += '\n' + line;
    }
  }
  return out;
}

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(<b key={i++}>{t.slice(2, -2)}</b>);
    else if (t.startsWith('`')) out.push(<kbd key={i++}>{t.slice(1, -1)}</kbd>);
    else out.push(<em key={i++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

function blocks(lines: string[]): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) {
      i++;
    } else if (l.startsWith('### ')) {
      out.push(<h4 key={k++}>{inline(l.slice(4))}</h4>);
      i++;
    } else if (l.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        if (!/^\|[\s|:-]+\|$/.test(lines[i].trim())) rows.push(lines[i].trim().slice(1, -1).split('|').map(c => c.trim()));
        i++;
      }
      out.push(
        <table key={k++}>
          <thead>
            <tr>
              {rows[0].map((c, j) => (
                <th key={j}>{inline(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(1).map((r, ri) => (
              <tr key={ri}>
                {r.map((c, j) => (
                  <td key={j}>{inline(c)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
    } else if (/^(- |\d+\. )/.test(l)) {
      const ordered = /^\d+\. /.test(l);
      const items: string[] = [];
      while (i < lines.length && /^(- |\d+\. |  \S)/.test(lines[i])) {
        if (/^  \S/.test(lines[i]) && items.length) items[items.length - 1] += ' ' + lines[i].trim();
        else items.push(lines[i].replace(/^(- |\d+\. )/, ''));
        i++;
      }
      const lis = items.map((t, j) => <li key={j}>{inline(t)}</li>);
      out.push(ordered ? <ol key={k++}>{lis}</ol> : <ul key={k++}>{lis}</ul>);
    } else {
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !/^(### |\||- |\d+\. )/.test(lines[i])) para.push(lines[i++]);
      out.push(<p key={k++}>{inline(para.join(' '))}</p>);
    }
  }
  return out;
}

export function HelpDialog({ topic }: { topic?: string }) {
  const sections = useMemo(() => parse(guide), []);
  const [q, setQ] = useState('');
  const [cur, setCur] = useState(topic ?? sections[0]?.id);
  const body = useRef<HTMLDivElement>(null);
  const shown = q.trim() ? sections.filter(s => s.text.toLowerCase().includes(q.trim().toLowerCase())) : sections;

  useEffect(() => {
    if (topic) document.getElementById('help-' + topic)?.scrollIntoView();
  }, [topic]);

  const go = (id: string) => {
    setCur(id);
    document.getElementById('help-' + id)?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="help">
      <nav className="helpnav" aria-label="Guide contents">
        <input type="search" placeholder="Search the guide" value={q} onChange={e => setQ(e.target.value)} aria-label="Search the guide" />
        <button className="helpsetup" onClick={() => openDialog({ kind: 'welcome' })}>
          ⚙ Setup
        </button>
        {shown.map(s => (
          <button key={s.id} className={s.id === cur ? 'on' : ''} onClick={() => go(s.id)}>
            {s.title}
          </button>
        ))}
        {!shown.length && <p className="hint">Nothing found. Try another word, or look in the FAQ.</p>}
      </nav>
      <div className="helpbody" ref={body}>
        <button className="ib helpclose" onClick={closeDialog} aria-label="Close">
          ✕
        </button>
        {shown.map(s => (
          <Fragment key={s.id}>
            <section id={'help-' + s.id}>
              <h3>{s.title}</h3>
              {blocks(s.lines)}
            </section>
          </Fragment>
        ))}
      </div>
    </div>
  );
}
