/** Names found while typing must be visible and take the first tap with the keyboard open (seen on the test phone, 2 Jan 2027). */
import { readFileSync } from 'fs';
import { join } from 'path';

const src = (f: string) => readFileSync(join(__dirname, '..', 'src', 'ui', f), 'utf8');

test('a row of choices takes the first tap while the keyboard is open', () => {
  const row = src('premium.tsx').split('export function ChipRow')[1].split('\nexport ')[0];
  expect(row).toContain('keyboardShouldPersistTaps="handled"');
});

test.each(['LocationPicker.tsx', 'CityPicker.tsx'])('%s shows the matches above the box, clear of the keyboard', (file) => {
  const s = src(file);
  expect(s.indexOf('<ChipRow>')).toBeGreaterThan(-1);
  expect(s.indexOf('<ChipRow>')).toBeLessThan(s.indexOf('<Field '));
});
