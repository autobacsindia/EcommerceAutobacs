#!/usr/bin/env node
/** Groups an audit's findings by cause: same element style + colours + state = one row. */
import fs from 'fs';
import { pathToFileURL } from 'url';

export function summarise(file, top = 40, filter = () => true) {
  const { measured, pages, findings } = JSON.parse(fs.readFileSync(file, 'utf8'));
  // An icon beside a written label is decoration under WCAG 1.4.11.
  const f = findings.filter((x) => (x.kind !== 'icon' || x.alone) && filter(x));
  const count = (k) => Object.entries(f.reduce((m, x) => ((m[k(x)] = (m[k(x)] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]).map(([a, b]) => `${a} ${b}`).join(', ');
  const rows = new Map();
  for (const x of f) {
    const key = [x.theme, x.kind, x.fg, x.sig.split(' < ')[0].slice(0, 110)].join('|');
    const r = rows.get(key) ?? { n: 0, c: 99, routes: new Set(), states: new Set(), x };
    r.n++; r.routes.add(x.route); r.states.add(x.state[0]); if (x.c < r.c) { r.c = x.c; r.x = x; } rows.set(key, r);
  }
  const list = [...rows.values()].sort((a, b) => b.routes.size - a.routes.size || b.n - a.n).slice(0, top)
    .map((r) => `${r.x.theme[0]} ${[...r.states].join('')} ${String(r.c).padStart(5)}/${r.x.need} ${r.x.fg}${r.x.a < 1 ? `@${r.x.a}` : ''} on ${r.x.bg} ${r.x.kind}${r.x.disabled ? '(off)' : ''} ×${r.n} [${r.routes.size}: ${[...r.routes].slice(0, 3)}] "${r.x.text}" ${r.x.sig.slice(0, 190)}`);
  return [`measured ${measured} · below target ${f.length} · groups ${rows.size} · visits ${pages.length} (${pages.filter((p) => p.error).length} failed)`,
    `theme: ${count((x) => x.theme)} | state: ${count((x) => `${x.theme}-${x.state}`)} | kind: ${count((x) => `${x.theme}-${x.kind}`)}`, ...list].join('\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const re = process.argv[4] ? new RegExp(process.argv[4]) : null;
  console.log(summarise(process.argv[2], +(process.argv[3] || 40), re ? (x) => re.test(`${x.theme} ${x.state} ${x.kind} ${x.route} ${x.sig}`) : undefined));
}
