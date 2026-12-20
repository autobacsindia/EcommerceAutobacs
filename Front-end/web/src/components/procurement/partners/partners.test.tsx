/**
 * Autobacs Partner — procurement screens.
 *
 *   - the price box shows cost, GST, margin and the suggested price (₹1,800 + 18% at 30% → ₹3,035)
 *   - below cost: an error, and the price can never be sent
 *   - below the floor: only with "sell below the floor" ticked and a reason
 *   - the review screen approves as a new product with the rev it showed, the
 *     edited form and the price; a supplier edit since (409) offers a reload
 *   - linking sends the picked product; approving a supplier links the picked one
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import PriceBox, { priceSendable, priceState, type PriceBoxValue } from './PriceBox';
import Listings from './Listings';
import Stock from './Stock';
import { AddLogin, ApproveBox, CredentialsCard, RolesBox } from './Accounts';
import { inventorySpecs, mailtoLink, marginOf, ruleFor, shareText, suggestPrice, whatsappLink, type AccountDetail, type ListingDetail, type LoginCredentials } from './api';

const get = jest.fn();
const post = jest.fn();
const patch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: (...a: unknown[]) => patch(...a), put: jest.fn(), delete: jest.fn() },
}));
jest.mock('@/hooks/queries/useCategories', () => ({
  useCategories: () => ({ data: [{ _id: 'cat1', name: 'Wipers' }, { _id: 'cat2', name: 'Lights' }] }),
}));

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const RULE = { targetBp: 3000, floorBp: 1000 };

function Box({ initial = '' }: { initial?: string }) {
  const [v, setV] = useState<PriceBoxValue>({ price: initial, override: false, reason: '' });
  const s = priceState(180000, 18, RULE, v.price);
  return (
    <>
      <PriceBox costPaise={180000} gstPct={18} rule={RULE} value={v} onChange={setV} />
      <span data-testid="sendable">{String(priceSendable(s, v))}</span>
    </>
  );
}

describe('price maths (mirrors the server)', () => {
  test('₹1,800 + 18% GST at 30% → ₹3,035; margins round down', () => {
    expect(suggestPrice(180000, 18, 3000)).toBe(3035);
    expect(marginOf(180000, 18, 3035)).toBeGreaterThanOrEqual(3000);
    expect(marginOf(180000, 18, 2000)).toBeLessThan(0);
  });
  test('the rule follows category → default → built-in', () => {
    const rules = {
      builtIn: { targetBp: 3000, floorBp: 1000 },
      default: { key: 'default', categoryId: null, categoryName: '', targetBp: 2500, floorBp: 800, updatedByName: '', updatedAt: null },
      categories: [{ key: 'category:cat2', categoryId: 'cat2', categoryName: 'Lights', targetBp: 4000, floorBp: 1500, updatedByName: '', updatedAt: null }],
    };
    expect(ruleFor(rules, ['cat2'])).toMatchObject({ targetBp: 4000 });
    expect(ruleFor(rules, ['cat1'])).toMatchObject({ targetBp: 2500 });
    expect(ruleFor({ ...rules, default: null }, [])).toMatchObject({ targetBp: 3000, source: 'built-in' });
  });
});

describe('PriceBox', () => {
  test('shows the cost, GST and suggestion; "use suggested" fills it in with the margin', () => {
    render(<Box />);
    expect(screen.getByTestId('cost')).toHaveTextContent('₹1,800');
    expect(screen.getByText('18%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /use suggested ₹3,035/i }));
    expect(screen.getByRole('textbox')).toHaveValue('3035');
    expect(screen.getByTestId('margin')).toHaveTextContent('30%');
    expect(screen.getByTestId('sendable')).toHaveTextContent('true');
  });

  test('below cost: error, never sendable — not even with an override', () => {
    render(<Box initial="2000" />);
    expect(screen.getByRole('alert')).toHaveTextContent(/below what the supplier charges/i);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByTestId('sendable')).toHaveTextContent('false');
  });

  test('below the floor: needs the tick AND a reason', () => {
    render(<Box initial="2200" />);
    expect(screen.getByRole('alert')).toHaveTextContent(/lowest allowed margin/i);
    expect(screen.getByTestId('sendable')).toHaveTextContent('false');
    fireEvent.click(screen.getByRole('checkbox', { name: /sell below the floor/i }));
    expect(screen.getByTestId('sendable')).toHaveTextContent('false');
    fireEvent.change(screen.getByPlaceholderText(/match amazon/i), { target: { value: 'Match competitor' } });
    expect(screen.getByTestId('sendable')).toHaveTextContent('true');
  });
});

const LISTING: ListingDetail = {
  id: 'l1', companyName: 'Acme Parts', status: 'submitted', rev: 4, title: 'Bosch wiper 24', brand: 'Bosch', partNumber: 'AP24U',
  costPaise: 180000, gstPct: 18, availability: 'low', imageCount: 2, submittedAt: '2026-11-20T06:00:00.000Z', productId: null, editedSinceLive: false,
  supplier: { id: 'a1', companyName: 'Acme Parts', status: 'approved', city: 'Kochi', phone: '98' },
  description: 'Flat blade that fits most hooks.', fits: 'Creta', categoryHint: 'Wipers', specs: [{ label: 'Length', value: '24 in' }],
  images: [{ index: 0, contentType: 'image/jpeg' }, { index: 1, contentType: 'image/jpeg' }], dispatchDays: 2, availabilityAt: null,
  reviewNote: '', reviewedByName: '', drivesStock: false, product: null,
  duplicates: [], pricing: { costPaise: 180000, gstPct: 18, rule: { targetBp: 3000, floorBp: 1000, source: 'built-in' }, suggestedPrice: 3035 },
  inventory: {
    sku: 'ACM-24', barcode: '890100', hsnCode: '8512', mrpPaise: 450000, warrantyMonths: 12, warrantyNote: '', weightGrams: 300,
    lengthMm: 600, widthMm: 30, heightMm: 20, fitment: [{ make: 'Hyundai', model: 'Creta', yearFrom: 2020, yearTo: null }],
    variants: [{ id: 'v1', name: '24 in', sku: 'ACM-24A', barcode: '', costPaise: 175000, qty: 3 }],
  },
  stock: { tracked: true, qty: 3, lowAt: 5, state: 'low' },
  recentMoves: [{ id: 'm1', listingId: 'l1', variantId: 'v1', title: 'Bosch wiper 24', variantName: '24 in', reason: 'sold', delta: -2, qtyAfter: 3, note: '', at: '2026-11-21T06:00:00.000Z' }],
};
const RULES = { builtIn: { targetBp: 3000, floorBp: 1000 }, default: null, categories: [] };

describe('listing review', () => {
  beforeEach(() => {
    get.mockImplementation((url: string) => {
      if (url.includes('/margin-rules')) return Promise.resolve({ rules: RULES });
      if (url.includes('/listings/l1')) return Promise.resolve({ listing: LISTING });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
  });

  test('approve as new: sends the rev it showed, the edited form and the price', async () => {
    post.mockResolvedValue({ listing: { ...LISTING, status: 'live' }, product: { id: 'p1', name: 'Bosch Aerotwin 24', price: 3035 }, created: true });
    wrap(<Listings openId="l1" onOpen={() => {}} />);
    const approve = await screen.findByRole('button', { name: /approve as new product/i });
    expect(approve).toBeDisabled(); // no category, no price yet
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Bosch Aerotwin 24' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'cat1' } });
    fireEvent.click(screen.getByRole('button', { name: /use suggested/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /photo 1/i })); // untick the first photo
    expect(approve).toBeEnabled();
    fireEvent.click(approve);
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [url, body] = post.mock.calls[0];
    expect(url).toBe('/procurement/partners/listings/l1/approve-new');
    expect(body).toMatchObject({
      rev: 4, price: 3035, keepHidden: false, drivesStock: true, imageIndexes: [1],
      product: { name: 'Bosch Aerotwin 24', categories: ['cat1'], brand: 'Bosch', sku: 'AP24U' },
    });
    // The supplier's own spec, then their inventory facts prefilled (never MRP / HSN / their price).
    expect(body.product.specifications).toEqual([
      { key: 'Length', value: '24 in' }, { key: 'Warranty', value: '12 months' }, { key: 'Weight', value: '300 g' },
      { key: 'Size', value: '600 × 30 × 20 mm' }, { key: 'Fits', value: 'Hyundai Creta 2020 on' },
    ]);
    expect(body).not.toHaveProperty('override');
    expect(await screen.findByRole('status')).toHaveTextContent(/live on the website at ₹3,035/i);
  });

  test('a supplier edit since loading (409) says so and offers their latest version', async () => {
    post.mockRejectedValue({ rawData: { message: 'The supplier changed this listing while you were reviewing it.', code: 'LISTING_CHANGED' } });
    wrap(<Listings openId="l1" onOpen={() => {}} />);
    await screen.findByRole('button', { name: /approve as new product/i });
    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'cat1' } });
    fireEvent.click(screen.getByRole('button', { name: /use suggested/i }));
    fireEvent.click(screen.getByRole('button', { name: /approve as new product/i }));
    expect(await screen.findByText(/supplier changed this listing/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /load their latest version/i })).toBeInTheDocument();
  });

  test('link to a likely duplicate without changing the price', async () => {
    const dup = { id: 'p9', name: 'Wiper 24 existing', slug: 'wiper-24', sku: 'AP24U', price: 3200, stock: 'in', isActive: true, productType: 'simple', image: '' };
    get.mockImplementation((url: string) => (url.includes('/margin-rules')
      ? Promise.resolve({ rules: RULES })
      : Promise.resolve({ listing: { ...LISTING, duplicates: [dup] } })));
    post.mockResolvedValue({ listing: LISTING, product: dup, created: false });
    wrap(<Listings openId="l1" onOpen={() => {}} />);
    const approve = await screen.findByRole('button', { name: /approve and link/i });
    expect(screen.getByRole('radio', { name: /wiper 24 existing/i })).toBeChecked();
    fireEvent.click(approve);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/partners/listings/l1/approve-link', { rev: 4, productId: 'p9', setPrice: false }));
  });
});

const ACCOUNT: AccountDetail = {
  id: 'a1', companyName: 'Acme Parts', contactName: 'Ravi', email: 'a@x.in', phone: '98', city: 'Kochi', status: 'in_review',
  submittedAt: null, reviewedAt: null, reviewedByName: '', supplierId: null, address: '', gstin: '32ABCDE1234F1Z5', pan: '', reviewNote: '', createdAt: null,
  documents: { gstCertificate: null, cancelledCheque: null },
  bank: { accountName: 'Acme', accountNumber: '123456789012', accountLast4: '9012', ifsc: 'HDFC0001234', upiId: '' },
  possibleSuppliers: [{ id: 's1', name: 'Acme Old', gstin: '32ABCDE1234F1Z5', phone: '', accountMasked: 'XXXX7777', ifsc: 'SBIN0000001', upiId: '' }],
};

describe('approve a supplier', () => {
  test('links the suggested supplier; different bank → copy only when ticked', async () => {
    post.mockResolvedValue({ account: { ...ACCOUNT, status: 'approved' }, bankChanged: true, created: false });
    const done = jest.fn();
    wrap(<ApproveBox account={ACCOUNT} onDone={done} />);
    expect(screen.getByText(/bank details in the app are different/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /use the app's bank details/i }));
    fireEvent.click(screen.getByRole('button', { name: /approve supplier/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/partners/accounts/a1/approve', { mode: 'link', supplierId: 's1', copyBank: true }));
    await waitFor(() => expect(done).toHaveBeenCalledWith(expect.stringMatching(/bank details changed/i)));
  });

  test('add as new', async () => {
    post.mockResolvedValue({ account: { ...ACCOUNT, status: 'approved' }, bankChanged: false, created: true });
    wrap(<ApproveBox account={ACCOUNT} onDone={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: /add as a new supplier/i }));
    fireEvent.click(screen.getByRole('button', { name: /approve supplier/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/partners/accounts/a1/approve', { mode: 'new' }));
  });
});

describe('partner roles', () => {
  test('an old account reads as warehouse only; switching on Carkart saves both roles', async () => {
    patch.mockResolvedValue({ account: { ...ACCOUNT, status: 'approved', roles: { warehouse: true, buyer: true } } });
    wrap(<RolesBox account={{ ...ACCOUNT, status: 'approved', roles: undefined }} />);
    const wh = screen.getByRole('checkbox', { name: /warehouse partner/i });
    const buyer = screen.getByRole('checkbox', { name: /carkart buyer/i });
    expect(wh).toBeChecked();
    expect(buyer).not.toBeChecked();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull(); // nothing changed yet
    fireEvent.click(buyer);
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/procurement/partners/accounts/a1/roles', { warehouse: true, buyer: true }));
  });

  test('both off cannot be saved', () => {
    wrap(<RolesBox account={{ ...ACCOUNT, status: 'approved', roles: { warehouse: true, buyer: false } }} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /warehouse partner/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at least one/i);
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
  });
});

describe('supplier logins made by procurement', () => {
  const made: LoginCredentials = {
    account: { id: 'a1', companyName: 'Sharma Auto', contactName: 'Ravi', email: 'ravi@sharma.test', phone: '9876543210', status: 'approved', supplierId: 's1', mustChangePassword: true },
    credentials: { email: 'ravi@sharma.test', temporaryPassword: 'Ab3k9QwZ7m' },
  };

  test('share links carry the message; wa.me gets 91 + the 10 digits', () => {
    const text = shareText(made.credentials, 'Sharma Auto');
    expect(text).toContain('Ab3k9QwZ7m');
    expect(whatsappLink('98765 43210', text)).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
    expect(whatsappLink('919876543210', 'x')).toBe('https://wa.me/919876543210?text=x');
    expect(decodeURIComponent(mailtoLink('ravi@sharma.test', text))).toContain('Temporary password: Ab3k9QwZ7m');
  });

  test('credentials card shows the password once with copy / WhatsApp / email', () => {
    const onClose = jest.fn();
    render(<CredentialsCard result={made} heading="Login made" onClose={onClose} />);
    expect(screen.getByText('Ab3k9QwZ7m')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /whatsapp/i })).toHaveAttribute('href', expect.stringContaining('wa.me/919876543210'));
    expect(screen.getByRole('link', { name: /email/i })).toHaveAttribute('href', expect.stringContaining('mailto:'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });

  test('new supplier: the form sends mode new and the fields; nothing sent until it is complete', async () => {
    post.mockResolvedValueOnce(made);
    const onDone = jest.fn();
    wrap(<AddLogin onCancel={() => {}} onDone={onDone} />);
    fireEvent.click(screen.getByLabelText(/a new supplier/i));
    const make = screen.getByRole('button', { name: 'Make login' });
    expect(make).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/company name/i), { target: { value: 'Sharma Auto' } });
    fireEvent.change(screen.getByLabelText(/contact person/i), { target: { value: 'Ravi Sharma' } });
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'ravi@sharma.test' } });
    fireEvent.change(screen.getByLabelText(/mobile/i), { target: { value: '98765 43210' } });
    expect(make).toBeEnabled();
    fireEvent.click(make);
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(made));
    expect(post).toHaveBeenCalledWith('/procurement/partners/accounts', expect.objectContaining({
      mode: 'new', companyName: 'Sharma Auto', contactName: 'Ravi Sharma', email: 'ravi@sharma.test', phone: '98765 43210',
    }));
    expect(post.mock.calls.at(-1)[1]).not.toHaveProperty('supplierId');
  });

  test('link: picking a supplier fills its details and sends its id', async () => {
    get.mockResolvedValue({ suppliers: [{ id: 's9', name: 'Kerala Tyres', contactPerson: 'Anil', phone: '9123456780', email: 'anil@kt.test', gstin: '', payment: {} }], nextCursor: null });
    post.mockResolvedValueOnce(made);
    wrap(<AddLogin onCancel={() => {}} onDone={() => {}} />);
    expect(screen.getByRole('button', { name: 'Make login' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/search suppliers/i), { target: { value: 'Ker' } });
    fireEvent.click(await screen.findByRole('button', { name: /kerala tyres/i }));
    expect(screen.getByLabelText(/company name/i)).toHaveValue('Kerala Tyres');
    expect(screen.getByLabelText(/email/i)).toHaveValue('anil@kt.test');
    fireEvent.click(screen.getByRole('button', { name: 'Make login' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/procurement/partners/accounts', expect.objectContaining({ mode: 'link', supplierId: 's9' })));
  });
});

describe('supplier stock (read-only)', () => {
  test('the review screen shows their inventory record, variant cost and stock, and says it is not the website stock', async () => {
    get.mockImplementation((url: string) => {
      if (url.includes('/margin-rules')) return Promise.resolve({ rules: RULES });
      if (url.includes('/listings/l1')) return Promise.resolve({ listing: LISTING });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    wrap(<Listings openId="l1" onOpen={() => {}} />);
    expect(await screen.findByText('Their inventory record')).toBeInTheDocument();
    expect(screen.getByText('ACM-24')).toBeInTheDocument();
    expect(screen.getByText('Hyundai Creta 2020 on')).toBeInTheDocument();
    expect(screen.getByText('₹1,750')).toBeInTheDocument(); // the variant's own cost
    expect(screen.getByText(/3 · Running low \(alert at 5\)/)).toBeInTheDocument();
    expect(screen.getByText(/does not change our website/i)).toBeInTheDocument();
    expect(screen.getByText(/Sold -2 \(24 in\) → 3/)).toBeInTheDocument();
  });

  test('a spec label the supplier already wrote is not added twice', () => {
    expect(inventorySpecs({ ...LISTING.inventory, fitment: [] }).map((x) => x.key)).toEqual(['Warranty', 'Weight', 'Size']);
  });

  test('the stock list asks the server for the picked level and opens the product', async () => {
    get.mockResolvedValue({ items: [{
      id: 'l1', companyName: 'Acme Parts', supplierAccountId: 'a1', status: 'live', title: 'Bosch wiper 24', brand: 'Bosch', sku: 'ACM-24', partNumber: '',
      costPaise: 180000, variants: [], stock: { tracked: true, qty: 0, lowAt: 0, state: 'out' }, productId: 'p1', updatedAt: '2026-11-21T06:00:00.000Z',
    }], nextCursor: null });
    const onOpen = jest.fn();
    wrap(<Stock onOpen={onOpen} />);
    expect(await screen.findByText('0 · Out of stock')).toBeInTheDocument();
    expect(get).toHaveBeenLastCalledWith('/procurement/partners/stock?');
    fireEvent.click(screen.getByRole('tab', { name: 'Running low' }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/procurement/partners/stock?stock=low'));
    fireEvent.click(await screen.findByRole('button', { name: /bosch wiper 24/i }));
    expect(onOpen).toHaveBeenCalledWith('l1');
  });
});
