/**
 * Every script that connects to MongoDB must pass `{ autoIndex: false }`
 * (CLAUDE.md, audit 2026-12-21).
 *
 * Mongoose defaults autoIndex to true, so a script that imports models and calls
 * a bare `mongoose.connect(uri)` builds every declared index on whatever cluster
 * it points at — `railway run npm run <script>` is production. 76 scripts did,
 * including the repo's own reference script (purge-test-account-data.js).
 *
 * `scripts/legacy/` (old one-off WooCommerce migration code, not wired to npm)
 * is out of scope; the server's own connection (config/db.js) sets autoIndex
 * deliberately per environment.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['scripts', 'product-mapping-results', 'utils'];
const SKIP_DIR = new Set(['legacy', 'node_modules', '__tests__']);

function jsFiles(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIR.has(e.name) ? [] : jsFiles(path.join(dir, e.name));
    return /\.(m?js)$/.test(e.name) && !/\.test\.m?js$/.test(e.name) ? [path.join(dir, e.name)] : [];
  });
}

/** Each `mongoose.connect(...)` call's argument text (up to its closing paren). */
function connectCalls(src) {
  const calls = [];
  const re = /mongoose\.connect\(/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < src.length && depth > 0; i += 1) {
      if (src[i] === '(') depth += 1;
      else if (src[i] === ')') depth -= 1;
    }
    const args = src.slice(re.lastIndex, i - 1);
    if (args.trim()) calls.push({ args, line: src.slice(0, m.index).split('\n').length });
  }
  return calls;
}

test('no script connects to MongoDB with autoIndex left on', () => {
  const offenders = [];
  for (const file of DIRS.flatMap(jsFiles)) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const { args, line } of connectCalls(src)) {
      if (!/autoIndex\s*:\s*false/.test(args)) offenders.push(`${file}:${line}`);
    }
  }
  expect(offenders).toEqual([]);
});

test('the guard actually reads call arguments', () => {
  expect(connectCalls('await mongoose.connect(process.env.MONGO_URI);')).toHaveLength(1);
  expect(connectCalls('mongoose.connect(uri, { autoIndex: false })')[0].args).toMatch(/autoIndex/);
  expect(connectCalls('// there is no `mongoose.connect()` here')).toHaveLength(0);
});
