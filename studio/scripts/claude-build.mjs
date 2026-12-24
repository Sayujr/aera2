// Prepares dist-claude/ (built with VITE_TARGET=claude, base ./) to be published on claude.ai.
import fs from 'node:fs';
import path from 'node:path';

const dir = 'dist-claude';
const A = path.join(dir, 'assets');
for (const f of ['sw.js', 'manifest.webmanifest', 'icons.svg', 'icon.svg', 'icon-512.png']) fs.rmSync(path.join(dir, f), { force: true });

// .mjs may not be served as JavaScript there: rename and point the loaders at the new names.
const renames = fs.readdirSync(A).filter(f => f.endsWith('.mjs'));
for (const f of renames) fs.renameSync(path.join(A, f), path.join(A, f.replace(/\.mjs$/, '.js')));
for (const f of fs.readdirSync(A).filter(f => f.endsWith('.js'))) {
  const p = path.join(A, f);
  let s = fs.readFileSync(p, 'utf8');
  let changed = false;
  for (const r of renames) if (s.includes(r)) { s = s.split(r).join(r.replace(/\.mjs$/, '.js')); changed = true; }
  if (changed) fs.writeFileSync(p, s);
}

const ip = path.join(dir, 'index.html');
let html = fs.readFileSync(ip, 'utf8');
html = html
  .replace(/\s*<link rel="manifest"[^>]*>/, '')
  .replace(/\s*<link rel="apple-touch-icon"[^>]*>/, '')
  .replace(/\s*<meta name="apple-mobile-web-app-capable"[^>]*>/, '')
  .replace('href="/favicon.svg"', 'href="./favicon.svg"')
  .replace('</head>', '    <script type="application/json" id="claude-artifacts-manifest">{"permissions": ["full-access", "menu-bar"]}</script>\n  </head>')
  .replace(
    '<title>Escritoire</title>',
    '<title>Escritoire</title>\n    <meta name="claude:search" content="A two-pane writing studio: a source on one side, faded text arriving in the draft on the other, accepted a word, sentence or paragraph at a time with Tab. It has a binder of documents, per-pane zoom, a merge view for comparing versions, a PDF reader with highlights and quotes, dictation and a typo fixer. Like Scrivener with a write-over mode for drafting and reviews." />',
  );
fs.writeFileSync(ip, html);
console.log('dist-claude ready:', fs.readdirSync(dir).join(', '));
