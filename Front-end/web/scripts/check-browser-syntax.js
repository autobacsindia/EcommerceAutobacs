#!/usr/bin/env node
/**
 * Fails the build when a script we ship needs newer JavaScript than our oldest
 * supported phone can READ.
 *
 * Why this exists: Chrome 81/83 on Android could not parse the shared chunk that
 * holds TanStack Query (it uses private class methods, `#name() {}`, which need
 * Chrome 84 / Safari 15). The browser reports that as "Loading chunk … failed
 * (missing)", so for weeks it looked like a deploy problem on the Website errors
 * page and the automatic reload could never fix it. A package update can bring the
 * same kind of syntax back at any time; this check makes that a failed build
 * instead of broken pages for customers.
 *
 * The floor is ES2020 (Chrome 80, Safari 13.1, Samsung Internet 13): optional
 * chaining and `??` are fine; class fields, private `#members`, `??=` and
 * top-level await are not.
 *
 * Runs as `postbuild`, so `npm run build` (CI and Vercel) runs it. Plain CommonJS
 * with one dependency (acorn) so it needs no compile step.
 *
 * Usage: node scripts/check-browser-syntax.js [dir]   (default .next/static)
 */
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

/** ES2020 = Chrome 80 / Safari 13.1. Raise only with a decision to drop older phones. */
const ECMA_VERSION = 2020;

/** Every .js file under `dir`. */
function listScripts(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listScripts(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

/**
 * Null when `source` parses at the floor, else where and why it does not.
 * @param {string} source
 * @returns {{ message: string, excerpt: string } | null}
 */
function syntaxProblem(source) {
  try {
    acorn.parse(source, { ecmaVersion: ECMA_VERSION, sourceType: 'script' });
    return null;
  } catch (err) {
    const pos = typeof err.pos === 'number' ? err.pos : 0;
    return { message: err.message, excerpt: source.slice(Math.max(0, pos - 60), pos + 40) };
  }
}

/** All files under `dir` that an ES2020 browser cannot parse. */
function findProblems(dir) {
  return listScripts(dir)
    .map((file) => ({ file: path.relative(dir, file), problem: syntaxProblem(fs.readFileSync(file, 'utf8')) }))
    .filter((r) => r.problem);
}

module.exports = { ECMA_VERSION, findProblems, listScripts, syntaxProblem };

if (require.main === module) {
  const dir = path.resolve(process.argv[2] || path.join(__dirname, '..', '.next', 'static'));
  const files = listScripts(dir);
  if (files.length === 0) {
    console.error(`[browser-syntax] no scripts under ${dir} — run next build first`);
    process.exit(1);
  }
  const problems = findProblems(dir);
  if (problems.length) {
    console.error(`[browser-syntax] ${problems.length} of ${files.length} shipped scripts need newer JavaScript than ES${ECMA_VERSION}:`);
    for (const { file, problem } of problems) {
      console.error(`  ${file}: ${problem.message}\n    …${JSON.stringify(problem.excerpt)}…`);
    }
    console.error('[browser-syntax] Older phones cannot load these files. If the code comes from a package, add it to transpilePackages in next.config.ts.');
    process.exit(1);
  }
  console.log(`[browser-syntax] ${files.length} scripts parse as ES${ECMA_VERSION}.`);
}
