/**
 * The admin's screenshot-amount check on the pay screens (owner, 2026-12-15).
 * The server repeats the check on submit; this is what the admin sees first.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import PayProofCheck, { AMOUNT_MISMATCH, payProofAllows, payProofState, proofCheckText } from './PayProofCheck';

type Fields = { amount: number | null } | null;
const slip = (state: 'idle' | 'reading' | 'read' | 'unreadable' | 'failed' | 'off', amount: number | null = null) => ({
  state,
  fields: (state === 'read' ? { amount } : null) as Fields,
}) as unknown as Parameters<typeof payProofState>[0]['slip'];

describe('payProofState', () => {
  it('₹3,500 owed, screenshot ₹3,500 → matched; Pay allowed', () => {
    const s = payProofState({ slip: slip('read', 3500), hasFiles: true, expectedAmount: 3500 });
    expect(s).toEqual({ kind: 'matched', amount: 3500 });
    expect(payProofAllows(s, '')).toBe(true);
  });

  it('₹3,500 owed, screenshot ₹2,500 → mismatch; Pay blocked even with a reason', () => {
    const s = payProofState({ slip: slip('read', 2500), hasFiles: true, expectedAmount: 3500 });
    expect(s.kind).toBe('mismatch');
    expect(payProofAllows(s, 'I am sure it is fine')).toBe(false);
  });

  it('exact to the paisa', () => {
    expect(payProofState({ slip: slip('read', 1000), hasFiles: true, expectedAmount: 1000.5 }).kind).toBe('mismatch');
  });

  it('still reading → blocked', () => {
    const s = payProofState({ slip: slip('reading'), hasFiles: true, expectedAmount: 1000 });
    expect(payProofAllows(s, 'anything at all')).toBe(false);
  });

  it.each([
    ['unreadable', slip('unreadable'), true],
    ['reader failed', slip('failed'), true],
    ['reader off', slip('off'), true],
    ['read but no amount', slip('read', null), true],
    ['no screenshot (cash)', slip('idle'), false],
  ])('%s → needs a typed reason of 5+ letters', (_l, sl, hasFiles) => {
    const s = payProofState({ slip: sl, hasFiles, expectedAmount: 1000 });
    expect(s.kind).toBe('reason');
    expect(payProofAllows(s, 'abc')).toBe(false);
    expect(payProofAllows(s, 'Paid cash at counter')).toBe(true);
  });

  it('a foreign bill is checked by hand even when the screenshot was read', () => {
    expect(payProofState({ slip: slip('read', 500), hasFiles: true, expectedAmount: 41000, foreign: true }).kind).toBe('reason');
  });
});

describe('<PayProofCheck>', () => {
  it('shows the owner’s exact message on a mismatch', () => {
    render(<PayProofCheck state={{ kind: 'mismatch', amount: 2500 }} expectedAmount={3500} reason="" onReason={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent(AMOUNT_MISMATCH);
    expect(AMOUNT_MISMATCH).toBe('Payment amount does not match. Please check the screenshot and payment details.');
  });

  it('asks for a reason when the amount could not be read', () => {
    const onReason = jest.fn();
    render(<PayProofCheck state={{ kind: 'reason', why: 'The amount on the screenshot could not be read.' }} expectedAmount={1000} reason="" onReason={onReason} />);
    fireEvent.change(screen.getByLabelText('Why the amount was checked by hand'), { target: { value: 'Blurry photo' } });
    expect(onReason).toHaveBeenCalledWith('Blurry photo');
  });

  it('tells accounts how a paid one was checked', () => {
    expect(proofCheckText({ status: 'manual', reason: 'Paid cash' })).toMatch(/Checked by hand.*Paid cash/);
    expect(proofCheckText({ status: 'matched', amountRead: 3500 })).toMatch(/matched the screenshot/);
    expect(proofCheckText(null)).toBe('');
  });
});
