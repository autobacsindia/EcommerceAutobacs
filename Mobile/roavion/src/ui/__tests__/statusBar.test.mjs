import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
  f.isDirectory() ? files(join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []);

test('no page mounts <StatusBar>: it outranks useLightStatusBar and turns the clock black on green', () => {
  const root = join(import.meta.dirname, '../../..');
  const bad = [...files(join(root, 'app')), ...files(join(root, 'src'))].filter((f) =>
    /import \{[^}]*\bStatusBar\b[^}]*\} from '(expo-status-bar|react-native)'/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bad, []);
});

test('on Android the clock colour is a screen option, never set from code', () => {
  const root = join(import.meta.dirname, '../../..');
  const layout = readFileSync(join(root, 'app/_layout.tsx'), 'utf8');
  assert.match(layout, /screenOptions=\{\{[\s\S]*?\.\.\.clock\('light'\)/);
  assert.match(layout, /name="product\/\[slug\]"[^>]*clock\(/);
  const all = [...files(join(root, 'app')), ...files(join(root, 'src'))].flatMap((f) =>
    readFileSync(f, 'utf8').split('\n').filter((line) => /setStatusBarStyle\(/.test(line)));
  assert.ok(all.length > 0);
  for (const line of all) assert.match(line, /Platform\.OS !== 'android'/);
});
