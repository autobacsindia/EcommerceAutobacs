import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import PreOrderNote from './PreOrderNote';
import { buildJourney } from '@/components/orders/journeySteps';

const p = { bookingId: 'PB-1', vehicle: 'Toyota Hilux High, 2025', modifications: 'None', doNotBuyUntil: '2026-12-30T10:00:00Z', balancePaid: false, dispatchBy: null };

it('says not to buy yet, then only that the balance is due, then neither', () => {
  const { rerender, container } = render(<PreOrderNote preOrder={p} />);
  expect(screen.getByText(/Do not buy before/)).toBeInTheDocument();
  rerender(<PreOrderNote preOrder={{ ...p, doNotBuyUntil: null }} />);
  expect(screen.queryByText(/Do not buy before/)).not.toBeInTheDocument();
  expect(screen.getByText(/cannot be dispatched until the balance/)).toBeInTheDocument();
  rerender(<PreOrderNote preOrder={{ ...p, doNotBuyUntil: null, balancePaid: true }} />);
  expect(screen.queryByText(/token is paid/)).not.toBeInTheDocument();
  rerender(<PreOrderNote preOrder={null} />);
  expect(container).toBeEmptyDOMElement();
});

it('the order journey shows the wait first and never calls the order paid', () => {
  const [line] = buildJourney({
    inWorkflow: true, paymentStatus: 'pending', paidAt: null,
    history: [{ at: '2026-12-30T08:00:00Z', by: 'System', team: '', action: '', code: 'entered', itemId: null, item: '', note: 'Pre-order PB-1: 50% token paid, balance due before dispatch' }],
    lines: [{ itemId: 'i1', stage: 'preorder_wait', stock: 'pending' }],
  } as unknown as Parameters<typeof buildJourney>[0]);
  expect(line.steps[0]).toMatchObject({ label: 'Not paid yet', note: 'Only the pre-order token is paid' });
  expect(line.steps[1]).toMatchObject({ key: 'preorder_wait', state: 'current' });
});
