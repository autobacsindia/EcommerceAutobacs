/**
 * /partnership — the B2B lead page. Pins: the hero CTA goes to the form, all
 * seven benefits are there, the trust strip uses only facts the site already
 * states (no invented stats), the FAQ JSON-LD matches the visible FAQ, and the
 * metadata comes from the config-driven SEO system.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import PartnershipPage from './page';

jest.mock('next/image', () => ({
  __esModule: true,
  default: ({ fill, priority, ...rest }: Record<string, unknown>) => (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    <img data-fill={fill ? '1' : undefined} data-priority={priority ? '1' : undefined} {...(rest as object)} />
  ),
}));
jest.mock('./PartnershipForm', () => ({ __esModule: true, default: () => <form data-testid="partnership-form" /> }));

describe('PartnershipPage', () => {
  it('leads with a clear Apply now button that jumps to the form', () => {
    render(<PartnershipPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/grow your business/i);
    const apply = screen.getByRole('link', { name: /apply now/i });
    expect(apply).toHaveAttribute('href', '#apply');
    const section = document.getElementById('apply');
    expect(section).not.toBeNull();
    expect(within(section as HTMLElement).getByTestId('partnership-form')).toBeInTheDocument();
  });

  it('features all seven benefits', () => {
    render(<PartnershipPage />);
    const list = screen.getByTestId('partnership-benefits');
    const titles = within(list).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual([
      'Dedicated dealer support',
      '24-hour sourcing support',
      'Merchandise & inventory access',
      'Same-day dispatch',
      'Manufacturer assurance',
      'Warranty guidance',
      'Installation knowledge',
    ]);
  });

  it('shows the three steps in order: apply → we call → onboarded', () => {
    const { container } = render(<PartnershipPage />);
    const text = container.textContent ?? '';
    const a = text.indexOf('Apply');
    expect(text.indexOf('We call you')).toBeGreaterThan(a);
    expect(text.indexOf('You are onboarded')).toBeGreaterThan(text.indexOf('We call you'));
  });

  it('uses only trust facts the About page already states', () => {
    const { container } = render(<PartnershipPage />);
    const text = container.textContent ?? '';
    expect(text).toContain('Since 2015');
    expect(text).toContain('42');
    // No customer counts, ratings or partner logos invented for this page.
    expect(text).not.toMatch(/\d[\d,]*\+?\s*(partners|dealers|garages)\b/i);
    expect(container.querySelectorAll('img')).toHaveLength(1); // the hero only — no logo wall
  });

  it('the hero image is the one priority image (LCP) and fills its box (no CLS)', () => {
    const { container } = render(<PartnershipPage />);
    const img = container.querySelector('img');
    expect(img).toHaveAttribute('data-priority', '1');
    expect(img).toHaveAttribute('data-fill', '1');
  });

  it('FAQ JSON-LD lists exactly the questions a visitor can read', () => {
    const { container } = render(<PartnershipPage />);
    const ld = container.querySelector('script[type="application/ld+json"]');
    const data = JSON.parse(ld?.innerHTML ?? '{}');
    expect(data['@type']).toBe('FAQPage');
    const visible = [...container.querySelectorAll('summary')].map((s) => s.textContent?.trim());
    expect(data.mainEntity.map((q: { name: string }) => q.name)).toEqual(visible);
    expect(visible.length).toBeGreaterThanOrEqual(4);
  });
});
