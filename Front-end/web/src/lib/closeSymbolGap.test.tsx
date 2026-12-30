import { render, screen } from '@testing-library/react';
import { CurrencyProvider, useCurrency } from '@/context/CurrencyContext';
import { formatRupees } from './formatRupees';
import { formatCurrency } from './utils';
import { formatPriceINR, formatPriceUSD } from '@/utils/priceFormatter';
import { closeSymbolGap } from './closeSymbolGap';

// iOS 17 formats "₹\u00a099,999" where the server formats "₹99,999". The mismatch threw
// React #418 on /products, /offers and home for those customers.
describe('prices read the same on older iPhones as on the server', () => {
  const real = Object.getOwnPropertyDescriptor(Intl.NumberFormat.prototype, 'format')!;

  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(Intl.NumberFormat.prototype, 'format', {
      configurable: true,
      get(this: Intl.NumberFormat) {
        const format = real.get!.call(this) as (n: number) => string;
        return (n: number) => format(n).replace(/([₹$])(?=\d)/, '$1\u00a0');
      },
    });
  });
  afterEach(() => Object.defineProperty(Intl.NumberFormat.prototype, 'format', real));

  it('the simulated iPhone really adds the hidden space', () => {
    expect(new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(99999)).toBe('₹\u00a099,999');
  });

  it('every storefront formatter removes it', () => {
    expect(formatRupees(99999)).toBe('₹99,999');
    expect(formatRupees(-250.75, { exact: true })).toBe('-₹250.75');
    expect(formatPriceINR(99999)).toBe('₹99,999');
    expect(formatPriceUSD(12.5)).toBe('$12.50');
    expect(formatCurrency(1250)).toBe('₹1,250.00');
  });

  it.each([['INR', '₹8,300'], ['USD', '$100.00']])('the price shown to a shopper in %s has none', async (currency, expected) => {
    localStorage.setItem('preferred_currency', currency);
    const Price = () => <p>{useCurrency().formatPrice(8300)}</p>;
    render(<CurrencyProvider><Price /></CurrencyProvider>);
    expect((await screen.findByText(/8,300|100\.00/)).textContent).toBe(expected);
  });

  it('leaves other spaces alone', () => {
    expect(closeSymbolGap('₹1.40 Cr')).toBe('₹1.40 Cr');
    expect(closeSymbolGap('AED\u00a0100')).toBe('AED\u00a0100');
  });
});
