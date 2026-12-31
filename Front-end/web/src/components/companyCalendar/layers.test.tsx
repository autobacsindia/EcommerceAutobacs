/** Nothing on the calendar covers what is around it: found by hand on 31 Dec 2026. */
import fs from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react';
import Snack from './Snack';

test('the strip around a message lets clicks through; the message itself takes them', () => {
  render(<Snack message={{ text: 'Saved.' }} onDone={() => {}} />);
  const box = screen.getByRole('status').parentElement!;
  expect(box).toHaveClass('pointer-events-auto');
  expect(box.parentElement).toHaveClass('pointer-events-none');
});
test('the sticky days row stays under the menus of the top bar', () => {
  expect(fs.readFileSync(path.join(__dirname, 'TimeView.tsx'), 'utf8')).toMatch(/data-testid="time-grid" className="isolate /);
});
