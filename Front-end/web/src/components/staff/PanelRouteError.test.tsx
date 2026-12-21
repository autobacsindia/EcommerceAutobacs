import { render, screen, fireEvent } from '@testing-library/react';

const reportClientError = jest.fn();
jest.mock('@/lib/reportClientError', () => ({ reportClientError: (x: unknown) => reportClientError(x) }));
jest.mock('@/hooks/useChunkErrorReload', () => ({ useChunkErrorReload: () => false }));

import TeamError from '@/app/team/error';
import HrError from '@/app/hr/error';

it('a crashed /team page shows a retry inside the panel and reports the crash', () => {
  const reset = jest.fn();
  render(<TeamError error={new Error('x.map is not a function')} reset={reset} />);
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /try again/i }));
  expect(reset).toHaveBeenCalled();
  expect(screen.getByRole('link', { name: /panel home/i })).toHaveAttribute('href', '/team');
  expect(reportClientError).toHaveBeenCalledWith(expect.objectContaining({ feature: 'page-crash', step: 'team-panel' }));
});

it('/hr has its own error screen pointing home to /hr', () => {
  render(<HrError error={new Error('boom')} reset={jest.fn()} />);
  expect(screen.getByRole('link', { name: /panel home/i })).toHaveAttribute('href', '/hr');
});
