/**
 * The postbuild check that keeps shipped scripts readable by older phones
 * (scripts/check-browser-syntax.js), and the config that makes today's build pass it.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { findProblems, syntaxProblem, ECMA_VERSION } = require('../../scripts/check-browser-syntax.js');

describe('check-browser-syntax', () => {
  it('holds the floor at ES2020 (Chrome 80 / Safari 13.1)', () => {
    expect(ECMA_VERSION).toBe(2020);
  });

  it('accepts ES2020: optional chaining, ??, async, spread', () => {
    expect(syntaxProblem('var a = b?.c ?? 1; async function f(){ await g(...h); }')).toBeNull();
  });

  // The exact shape that broke Chrome 81/83 (TanStack Query's QueryObserver).
  it('rejects private class members, as shipped by @tanstack/query-core', () => {
    const src = 'var l=class extends o.Q{#t;constructor(t){super(),this.#t=t}#y(t){return t}}';
    expect(syntaxProblem(src)).toEqual(expect.objectContaining({ message: expect.stringMatching(/#/) }));
  });

  it.each([
    ['logical assignment', 'a ??= 1'],
    ['class fields', 'class A { x = 1 }'],
    ['static blocks', 'class A { static { } }'],
  ])('rejects %s', (_name, src) => {
    expect(syntaxProblem(src)).not.toBeNull();
  });

  it('walks nested folders and names each offending file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-syntax-'));
    try {
      fs.mkdirSync(path.join(dir, 'chunks', 'app'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'chunks', 'ok.js'), 'var a = b?.c;');
      fs.writeFileSync(path.join(dir, 'chunks', 'app', 'bad.js'), 'class A { #x }');
      fs.writeFileSync(path.join(dir, 'chunks', 'styles.css'), '#x { color: red }');
      const problems = findProblems(dir);
      expect(problems.map((p: { file: string }) => p.file)).toEqual([path.join('chunks', 'app', 'bad.js')]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('build wiring', () => {
  const root = path.join(__dirname, '..', '..');

  it('runs after every `npm run build`', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(pkg.scripts.postbuild).toBe('node scripts/check-browser-syntax.js');
  });

  it('compiles TanStack Query down to our browser targets', () => {
    const config = fs.readFileSync(path.join(root, 'next.config.ts'), 'utf8');
    expect(config).toMatch(/transpilePackages:\s*\[[^\]]*'@tanstack\/query-core'/);
  });
});
