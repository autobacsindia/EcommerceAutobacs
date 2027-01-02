import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
  f.isDirectory() ? files(join(dir, f.name)) : /\.tsx$/.test(f.name) ? [join(dir, f.name)] : []);

test('a box whose keyboard shows "next" moves to the next box instead of closing the keyboard', () => {
  const root = join(import.meta.dirname, '../../..');
  let seen = 0;
  for (const f of [...files(join(root, 'app')), ...files(join(root, 'src'))]) {
    // From each input's opening tag to its closing "/>".
    for (const [tag] of readFileSync(f, 'utf8').matchAll(/<(?:TextInput|Field)\b[\s\S]*?\/>/g)) {
      if (!/returnKeyType=(?:"next"|\{[^}\n]*'next')/.test(tag)) continue;
      seen += 1;
      assert.match(tag, /onSubmitEditing=\{[\s\S]*focus\(\)/, `${f}: "next" does not move to another box`);
      assert.match(tag, /submitBehavior=/, `${f}: "next" closes the keyboard first`);
    }
  }
  assert.ok(seen >= 2, 'the check must find the checkout and profile boxes');
});
