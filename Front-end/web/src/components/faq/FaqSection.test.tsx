import fs from 'fs';
import path from 'path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import FaqSection from './FaqSection';
import { ALL_FAQS, FAQ_PLACES, faqsFor, type FaqPlace } from '@/lib/help/faq';
import { RETURN_WINDOW_DAYS, RETURN_WINDOW_DAYS_OURS, UNBOXING_VIDEO_RULE } from '@/lib/constants';

const PLACES = Object.keys(FAQ_PLACES) as FaqPlace[];
const answer = (id: string) => ALL_FAQS.find((f) => f.id === id)!.answer;

describe('the shared FAQ list', () => {
  it('gives every question its own id', () => {
    const ids = ALL_FAQS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z-]{1,39}$/);
  });

  it.each(PLACES)('"%s" only names questions that exist', (place) => {
    expect(faqsFor(place).map((f) => f.id)).toEqual([...FAQ_PLACES[place]]);
  });

  it('states the return windows from the policy constants, and the full video rule', () => {
    expect(answer('return-our-fault')).toContain(`within ${RETURN_WINDOW_DAYS_OURS} days`);
    expect(answer('return-own-reason')).toContain(`within ${RETURN_WINDOW_DAYS} days`);
    expect(answer('unboxing-video')).toContain(UNBOXING_VIDEO_RULE);
  });

  it('says an order can be cancelled until it ships, not within 2 hours (owner, 2026-12-30)', () => {
    expect(answer('cancel-order')).toMatch(/any time before your order ships/);
    expect(answer('cancel-order')).toMatch(/cannot be cancelled once payment is confirmed/);
    expect(ALL_FAQS.map((f) => f.answer).join(' ')).not.toMatch(/2 hours/i);
  });

  it('keeps refund times and a 2-hour cancellation off every strip', () => {
    const text = PLACES.flatMap((p) => faqsFor(p)).map((f) => f.answer).join(' ');
    expect(text).not.toMatch(/\d\s*(–|-|to)\s*\d+ (business|working) days|2 hours/i);
  });

  it('promises no coupon and no pre-order', () => {
    const text = ALL_FAQS.map((f) => `${f.question} ${f.answer}`).join(' ');
    expect(text).not.toMatch(/coupon|gift card|pre-?order/i);
  });
});

describe('FaqSection', () => {
  it('shows closed questions that open on a tap, and a link to all FAQs', () => {
    render(<FaqSection place="cart" />);
    const q = screen.getByText('How much does shipping cost?');
    const details = q.closest('details')!;
    expect(details.open).toBe(false);
    fireEvent.click(q);
    expect(details.open).toBe(true);
    expect(screen.getByRole('link', { name: 'All FAQs' })).toHaveAttribute('href', '/faq');
  });

  it('opens every link in a new tab inside a dialog, so a half-filled form survives', () => {
    render(<FaqSection place="return-form" inDialog />);
    const links = within(screen.getByTestId('faq-return-form')).getAllByRole('link', { hidden: true });
    expect(links.length).toBeGreaterThan(1);
    for (const a of links) expect(a).toHaveAttribute('target', '_blank');
  });

  it('adds no structured data: only /faq carries FAQPage markup', () => {
    const { container } = render(<FaqSection place="product" />);
    expect(container.querySelector('script')).toBeNull();
  });

  it('has no accessibility problems', async () => {
    const { container } = render(<FaqSection place="returns" />);
    expect((await axe(container)).violations).toEqual([]);
  });
});

it('checkout stays free of FAQs, so nothing distracts from paying', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../app/checkout/page.tsx'), 'utf8');
  expect(src).not.toContain('FaqSection');
});
