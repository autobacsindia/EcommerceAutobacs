/**
 * The Pre-orders FAQ group stays out of the page, the search data and the help bot
 * until the switch is on, and when the switch cannot be read.
 */
import fs from 'fs';
import path from 'path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import FAQPage from '@/app/faq/page';
import HelpBot from '@/components/help/HelpBot';
import { ALL_FAQS } from './faq';
import { answerFor } from './intents';
import { PREORDER_FAQ_GROUP } from './preOrderFaqs';

let mockOn = false;
jest.mock('./preOrderFaqs', () => {
  const real = jest.requireActual('./preOrderFaqs');
  const faqs = [
    { id: 'pre-order-sample-pay', question: 'When do I pay the balance for a pre-order?', answer: 'Sample balance answer.' },
    { id: 'pre-order-sample-cancel', question: 'Can I cancel a pre-order?', answer: 'Sample cancel answer.' },
  ];
  return { ...real, PREORDER_FAQ_GROUP: { ...real.PREORDER_FAQ_GROUP, faqs } };
});
jest.mock('@/lib/features/useFeature', () => ({ useFeature: (_a: string, _k: string, fallback: boolean) => mockOn || fallback }));
jest.mock('next/navigation', () => ({ usePathname: () => '/' }));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn().mockResolvedValue({ suggestions: [] }) } }));
jest.mock('@/lib/analytics', () => ({ capture: jest.fn() }));

const server = (flags: Record<string, boolean> | null) => {
  global.fetch = jest.fn(async () => ({ ok: flags !== null, json: async () => ({ flags }) })) as unknown as typeof fetch;
};
const askBot = async (text: string) => {
  Element.prototype.scrollIntoView = () => {};
  render(<HelpBot />);
  await act(async () => {}); // the group is downloaded only when the switch is on
  fireEvent.click(screen.getByRole('button', { name: 'Open help' }));
  fireEvent.change(screen.getByLabelText('Ask a question'), { target: { value: text } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); });
};

describe('switched off', () => {
  beforeEach(() => { mockOn = false; });

  it.each([['off', { 'advance-booking': false }], ['unreadable', null]])('/faq and its search data have no pre-orders when the switch is %s', async (_n, flags) => {
    server(flags);
    const { container } = render(await FAQPage());
    expect(container.innerHTML).not.toMatch(/pre-?order/i);
  });

  it('the help bot never says a pre-order answer', async () => {
    await askBot('Can I cancel a pre-order?');
    expect(screen.queryByText('Sample cancel answer.')).not.toBeInTheDocument();
  });

  it('the group is not in the shared list, and no client file imports it directly', () => {
    expect(ALL_FAQS.map((f) => f.id).filter((id) => id.startsWith('pre-order'))).toEqual([]);
    const src = path.join(__dirname, '../..');
    const importers = (fs.readdirSync(src, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
      .filter((f) => /from '[^']*preOrderFaqs'/.test(fs.readFileSync(path.join(src, f), 'utf8')) && !f.endsWith('usePreOrderFaqs.ts'));
    for (const f of importers) expect([f, /^'use client'/.test(fs.readFileSync(path.join(src, f), 'utf8'))]).toEqual([f, false]);
  });
});

describe('switched on', () => {
  beforeEach(() => { mockOn = true; server({ 'advance-booking': true }); });

  it('/faq shows the group and tells Google the same questions', async () => {
    const { container } = render(await FAQPage());
    expect(screen.getByRole('heading', { name: 'Pre-orders' })).toBeInTheDocument();
    const ld = JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld.mainEntity.map((q: { name: string }) => q.name)).toEqual([...ALL_FAQS, ...PREORDER_FAQ_GROUP.faqs].map((f) => f.question));
  });

  it('the help bot answers from the group', async () => {
    await askBot('Can I cancel a pre-order?');
    expect(await screen.findByText('Sample cancel answer.')).toBeInTheDocument();
  });

  it('normal refund and cancellation answers are not changed', () => {
    for (const q of ['Can I cancel my order?', 'How long does a refund take?', 'return policy']) {
      expect(answerFor(q, PREORDER_FAQ_GROUP.faqs).text).toBe(answerFor(q).text);
    }
  });
});

it('every real pre-order question has its own "pre-order-" id', () => {
  const { PREORDER_FAQ_GROUP: real } = jest.requireActual('./preOrderFaqs') as { PREORDER_FAQ_GROUP: typeof PREORDER_FAQ_GROUP };
  const ids = real.faqs.map((f) => f.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^pre-order-[a-z-]+$/);
});
