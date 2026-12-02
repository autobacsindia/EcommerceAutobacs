/**
 * The root layout's title template already appends " | Autobacs India"
 * (`template: "%s | Autobacs India"`). A page or layout that writes the suffix
 * itself in a plain string title shows it twice in the browser tab and in
 * Google — e.g. "Activate your team access | Autobacs India | Autobacs India"
 * on the live staff-invite page.
 *
 * A title that really must be verbatim uses `title: { absolute: '…' }`, which
 * skips the template and so is allowed here.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const APP_DIR = join(__dirname, '..');

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : routeFiles(full);
    return /^(page|layout)\.tsx?$/.test(name) ? [full] : [];
  });
}

// `title: '… | Autobacs India'` (any quote style), as a plain string — not inside `absolute:`.
const DOUBLED_SUFFIX = /(?<!absolute:\s*)\btitle:\s*(['"`])[^'"`\n]*\|\s*Autobacs India\1/g;

describe('page titles', () => {
  it('reads the root layout template that adds the brand suffix', () => {
    const root = readFileSync(join(APP_DIR, 'layout.tsx'), 'utf8');
    expect(root).toMatch(/template:\s*["']%s \| Autobacs India["']/);
  });

  it('no page or layout repeats " | Autobacs India" in a plain string title', () => {
    const offenders = routeFiles(APP_DIR)
      .filter((file) => relative(APP_DIR, file) !== 'layout.tsx')
      .flatMap((file) => {
        const src = readFileSync(file, 'utf8');
        return [...src.matchAll(DOUBLED_SUFFIX)].map((m) => `${relative(APP_DIR, file)}: ${m[0]}`);
      });
    expect(offenders).toEqual([]);
  });
});
