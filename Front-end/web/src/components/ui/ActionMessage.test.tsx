/** The shared "it is done" message: readable, closable, one per record, never a pile. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import toast, { Toaster } from 'react-hot-toast';
import { MAX_ACTION_MESSAGES, quoted, showActionMessage } from './ActionMessage';

beforeEach(() => { act(() => toast.remove()); render(<Toaster />); });
const say = (id: string, title: string, next?: string) => act(() => showActionMessage({ id, title, detail: 'Facts.', next }));
const visible = () => screen.queryAllByRole('status').filter((n) => !n.className.includes('opacity-0'));

it('says what happened, the facts, and what is next, in a polite live region', () => {
  say('p:1', 'PR-1 approved', 'the admin pays it.');
  const box = screen.getByRole('status');
  expect(box).toHaveAttribute('aria-live', 'polite');
  expect(box).toHaveTextContent('PR-1 approvedFacts.Next: the admin pays it.');
});

it('a repeat, or the next step on the same record, replaces its message', () => {
  say('p:1', 'PR-1 put on hold');
  say('p:1', 'Hold released on PR-1');
  say('p:1', 'Hold released on PR-1');
  expect(visible()).toHaveLength(1);
  expect(visible()[0]).toHaveTextContent('Hold released on PR-1');
});

it('keeps only the newest few, so a phone screen is never covered', async () => {
  for (let i = 1; i <= MAX_ACTION_MESSAGES + 2; i += 1) say(`p:${i}`, `PR-${i} approved`);
  await waitFor(() => expect(visible()).toHaveLength(MAX_ACTION_MESSAGES));
  expect(visible().map((n) => n.textContent).join()).not.toMatch(/PR-1 |PR-2 /);
});

it('something that did not fully work gets the amber triangle, never the green tick', () => {
  const icon = () => screen.getByRole('status').querySelector('svg')?.getAttribute('class');
  act(() => showActionMessage({ id: 'p:1', title: 'Refund approved, but the money has not gone out', tone: 'warning' }));
  expect(icon()).toContain('text-amber-600');
  say('p:1', 'Refund sent');
  expect(icon()).toContain('text-emerald-600');
});

it('can be closed', async () => {
  say('p:1', 'PR-1 approved');
  fireEvent.click(screen.getByRole('button', { name: 'Close message' }));
  await waitFor(() => expect(visible()).toHaveLength(0));
});

it('quotes a typed reason on one line and keeps it short', () => {
  expect(quoted('  wrong\n bill. ')).toBe('“wrong bill”');
  expect(quoted('x'.repeat(400))).toHaveLength(162);
  expect(quoted(' ')).toBe('');
});
