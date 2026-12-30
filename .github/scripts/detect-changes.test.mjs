/**
 * The CI "did this app change?" steps decide whether the tests run at all, so a wrong
 * "no" is a green tick with nothing tested. Runs each step's real script, taken from its
 * workflow file, against a throwaway repository.
 *
 *   node --test .github/scripts/detect-changes.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKFLOWS = join(dirname(fileURLToPath(import.meta.url)), '..', 'workflows');
const CASES = [
  { file: 'ci-backend-full.yml', app: 'Back-end/server', other: 'Front-end/web' },
  { file: 'ci.yml', app: 'Back-end/server', other: 'Front-end/web' },
  { file: 'ci-frontend.yml', app: 'Front-end/web', other: 'Back-end/server' },
];

/** The `run: |` block that sets `run=true/false`, with its indentation removed. */
function detectScript(file) {
  const lines = readFileSync(join(WORKFLOWS, file), 'utf8').split('\n');
  const at = lines.findIndex((l, i) => /^ {8}run: \|$/.test(l) && lines.slice(i, i + 9).some((x) => x.includes('github.event.before')));
  assert.notEqual(at, -1, `${file}: detect step not found`);
  const body = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() && !l.startsWith(' '.repeat(10))) break;
    body.push(l.slice(10));
  }
  return body.join('\n');
}

function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'detect-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Hooks and signing from the developer's own git config must not run here, nor git's
  // background tidy-up, which still writes while the folder is being removed.
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...a], { cwd: dir, encoding: 'utf8' }).trim();
  const write = (path) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), `${Math.random()}`); };
  const commit = () => { git('add', '-A'); git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD'); };
  git('init', '-q');
  write('README.md');
  return { dir, git, write, commit, base: commit() };
}

function detect(file, dir, base) {
  const out = join(dir, '.git', 'output');
  writeFileSync(out, '');
  const script = detectScript(file)
    .replaceAll('${{ github.event_name }}', 'pull_request')
    .replaceAll('${{ github.event.pull_request.base.sha }}', base)
    .replaceAll('${{ github.event.before }}', base);
  execFileSync('bash', ['-c', script], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: out } });
  return readFileSync(out, 'utf8').trim();
}

for (const { file, app, other } of CASES) {
  test(`${file}: a very large change still runs the tests`, (t) => {
    const r = repo(t);
    for (let i = 0; i < 1500; i += 1) r.write(`${app}/a-long-enough-folder-name-to-fill-the-pipe/file-${i}.js`);
    r.commit();
    assert.equal(detect(file, r.dir, r.base), 'run=true');
  });

  test(`${file}: one changed file, or a deleted one, runs the tests`, (t) => {
    const r = repo(t);
    r.write(`${app}/a.js`);
    const added = r.commit();
    assert.equal(detect(file, r.dir, r.base), 'run=true');
    r.git('rm', '-q', `${app}/a.js`);
    r.commit();
    assert.equal(detect(file, r.dir, added), 'run=true');
  });

  test(`${file}: editing the workflow itself runs the tests`, (t) => {
    const r = repo(t);
    r.write(`.github/workflows/${file}`);
    r.commit();
    assert.equal(detect(file, r.dir, r.base), 'run=true');
  });

  test(`${file}: an unrelated change does not`, (t) => {
    const r = repo(t);
    r.write(`${other}/a.js`);
    r.commit();
    assert.equal(detect(file, r.dir, r.base), 'run=false');
  });

  test(`${file}: an unknown base runs the tests`, (t) => {
    const r = repo(t);
    assert.equal(detect(file, r.dir, 'f'.repeat(40)), 'run=true');
  });
}
