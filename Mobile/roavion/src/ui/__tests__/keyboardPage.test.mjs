import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
  f.isDirectory() ? files(join(dir, f.name)) : /\.tsx$/.test(f.name) ? [join(dir, f.name)] : []);

test('KeyboardPage places the footer itself, so its real height is measured', () => {
  const page = readFileSync(join(root, 'src/ui/KeyboardPage.tsx'), 'utf8');
  assert.match(page, /<KeyboardStickyView\s+style=\{s\.footer\}/);
  assert.match(page, /footer: \{ position: 'absolute', left: 0, right: 0, bottom: 0 \}/);
});

test('no page floats its own KeyboardPage footer: it would measure 0 and hide the field being typed in', () => {
  let seen = 0;
  for (const f of files(join(root, 'app'))) {
    const src = readFileSync(f, 'utf8');
    const at = src.search(/<KeyboardPage[^]*?\n\s+footer=\{/);
    if (at < 0) continue;
    const footer = src.slice(src.indexOf('footer={', at));
    const name = /style=\{\[?s\.(\w+)/.exec(footer)?.[1];
    assert.ok(name, `${f}: footer style not found`);
    const style = new RegExp(`\\n  ${name}: \\{([^]*?)\\n  \\}`).exec(src)?.[1] ?? '';
    assert.ok(style, `${f}: ${name} style not found`);
    assert.doesNotMatch(style, /position: 'absolute'/, f);
    seen += 1;
  }
  assert.ok(seen >= 3, `expected the checkout, return and reel pages, saw ${seen}`);
});
