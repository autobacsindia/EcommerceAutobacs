/**
 * "Customer needs an installer": what each person sees on the order, what each
 * button sends, and the empty, error, conflict and double-tap cases. Then the
 * Operations list. The rules themselves are the server's (orderInstallers.test.js).
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OrderInstallerCard from './OrderInstallerCard';
import InstallerRequestsList from './InstallerRequestsList';
import InstallerMark from './InstallerMark';
import type { OrderInstaller } from './api';

const get = jest.fn();
const post = jest.fn();
const put = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a) },
}));
// The installer journey is off here; installerJourney.test.tsx covers it on.
jest.mock('@/lib/features/useFeature', () => ({ useFeature: (_app: string, _key: string, fallback: boolean) => fallback }));
jest.mock('@/components/ui/EntityLink', () => ({ __esModule: true, default: ({ value }: { value: string }) => <span>{value}</span> }));

const ID = '6a1b2c3d4e5f6a7b8c9d0e1f';
const URL_ = `/staff/order-installers/${ID}`;
const wrap = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })}>{ui}</QueryClientProvider>,
);
const none: OrderInstaller = {
  orderId: ID, rev: 0, request: null, waitingForPayment: false, history: [],
  can: { mark: true, editNote: false, remove: false, record: false },
};
const needed: OrderInstaller = {
  ...none, rev: 1, can: { mark: false, editNote: true, remove: true, record: false },
  request: {
    status: 'needed', statusLabel: 'Installer needed', note: 'Fit it at home', neededAt: '2026-12-29T06:00:00Z', neededBy: 'Asha', neededByTeam: 'sales',
    installer: null, operationsNote: '', updatedAt: '2026-12-29T06:00:00Z',
  },
  history: [{ at: '2026-12-29T06:00:00Z', by: 'Asha', team: 'sales', action: 'Marked: customer needs an installer', note: 'Fit it at home' }],
};
const found: OrderInstaller = {
  ...needed, rev: 2, can: { ...needed.can, remove: false },
  request: { ...needed.request!, status: 'found', operationsNote: 'Two hours', installer: { installerId: null, name: 'Ravi Auto', phone: '+919847012345', place: 'Edappally', date: '2027-01-04' } },
};
const asOps = (o: OrderInstaller): OrderInstaller => ({ ...o, can: { ...o.can, record: true, remove: true } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => { [get, post, put].forEach((f) => f.mockReset()); });

describe('on the order', () => {
  it('nobody asked yet: one quiet button, then a mark with an optional note', async () => {
    get.mockResolvedValue({ installer: none });
    post.mockResolvedValue({ installer: needed });
    wrap(<OrderInstallerCard orderId={ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Customer needs an installer' }));
    fireEvent.change(screen.getByLabelText(/Anything Operations should know/), { target: { value: '  Fit it at home ' } });
    click('Mark: needs an installer');
    expect(await screen.findByText('Installer needed')).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith(URL_, { note: 'Fit it at home' });
    expect(screen.getByText(/Marked by Asha/)).toBeInTheDocument();
    expect(screen.getByText(/Operations is finding an installer/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /installer details/ })).toBeNull();
  });

  it('two quick taps send one request', async () => {
    get.mockResolvedValue({ installer: none });
    let finish: (v: unknown) => void = () => {};
    post.mockReturnValue(new Promise((r) => { finish = r; }));
    wrap(<OrderInstallerCard orderId={ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Customer needs an installer' }));
    const save = screen.getByRole('button', { name: 'Mark: needs an installer' });
    // Both land before the page can redraw, as a real double click does.
    act(() => { save.click(); save.click(); });
    await waitFor(() => expect(save).toBeDisabled());
    fireEvent.click(save);
    fireEvent.submit(save.closest('form')!);
    expect(post).toHaveBeenCalledTimes(1);
    finish({ installer: needed });
    expect(await screen.findByText('Installer needed')).toBeInTheDocument();
  });

  it('everyone reads the installer once found; the phone can be called', async () => {
    get.mockResolvedValue({ installer: found });
    wrap(<OrderInstallerCard orderId={ID} />);
    expect(await screen.findByText('Ravi Auto')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '98470 12345' })).toHaveAttribute('href', 'tel:+919847012345');
    expect(screen.getByText('Edappally')).toBeInTheDocument();
    expect(screen.getByText('Two hours')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Not needed' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change installer details' })).toBeNull();
  });

  it('Operations writes the installer down', async () => {
    get.mockResolvedValue({ installer: asOps(needed) });
    put.mockResolvedValue({ installer: asOps(found) });
    wrap(<OrderInstallerCard orderId={ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add installer details' }));
    fireEvent.change(screen.getByLabelText(/Installer.s name/), { target: { value: 'Ravi Auto' } });
    fireEvent.change(screen.getByLabelText('Phone (optional)'), { target: { value: '98470 12345' } });
    fireEvent.change(screen.getByLabelText('Fitting date (optional)'), { target: { value: '04/01/2027' } });
    click('Save');
    expect(await screen.findByText('Installer found')).toBeInTheDocument();
    expect(put).toHaveBeenCalledWith(`${URL_}/details`, { status: 'found', name: 'Ravi Auto', phone: '98470 12345', place: '', date: '2027-01-04', note: '', installerId: null, rev: 1 });
  });

  it('picks one from our own list; typing over the name unlinks it', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/installers/admin')
      ? { items: [{ _id: 'inst1', name: 'Listed Garage', phone: '+919847000000', city: 'Kochi', state: 'Kerala' }] } : { installer: asOps(needed) }));
    put.mockResolvedValue({ installer: asOps(found) });
    wrap(<OrderInstallerCard orderId={ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add installer details' }));
    fireEvent.change(screen.getByLabelText(/Find in our installer list/), { target: { value: 'kochi' } });
    fireEvent.click(await screen.findByRole('button', { name: /Listed Garage/ }));
    expect(screen.getByLabelText(/Installer.s name/)).toHaveValue('Listed Garage');
    expect(screen.getByLabelText('Place (optional)')).toHaveValue('Kochi, Kerala');
    click('Save');
    await waitFor(() => expect(put.mock.calls[0][1]).toMatchObject({ installerId: 'inst1', name: 'Listed Garage', phone: '98470 00000' }));
  });

  it('someone else changed it first: says so, loads the latest and keeps what was typed', async () => {
    get.mockResolvedValue({ installer: needed });
    put.mockRejectedValue({ status: 409, rawData: { message: 'Someone else just changed this.' }, message: 'Someone else just changed this.' });
    wrap(<OrderInstallerCard orderId={ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit note' }));
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'My words' } });
    click('Save note');
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else just changed this.');
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('Note')).toHaveValue('My words');
  });

  it('takes the mark off with a reason, and the history stays', async () => {
    get.mockResolvedValue({ installer: needed });
    post.mockResolvedValue({ installer: { ...none, rev: 2, history: needed.history } });
    wrap(<OrderInstallerCard orderId={ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Not needed' }));
    click('Take the mark off');
    expect(await screen.findByRole('button', { name: 'Customer needs an installer' })).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith(`${URL_}/remove`, { rev: 1, reason: '' });
    expect(screen.getByText('Installer history (1)')).toBeInTheDocument();
  });

  it('not paid yet: says when Operations will see it', async () => {
    get.mockResolvedValue({ installer: { ...needed, waitingForPayment: true } });
    wrap(<OrderInstallerCard orderId={ID} />);
    expect(await screen.findByText('Operations will see this once the order is paid.')).toBeInTheDocument();
  });

  it('a failed load offers another try and leaves the rest of the order alone', async () => {
    get.mockRejectedValue(new Error('down'));
    wrap(<><p>The order</p><OrderInstallerCard orderId={ID} /></>);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }, { timeout: 4000 }));
    expect(screen.getByText('The order')).toBeInTheDocument();
  });

  it('a cancelled order nobody marked shows nothing', async () => {
    get.mockResolvedValue({ installer: { ...none, can: { ...none.can, mark: false } } });
    const { container } = wrap(<OrderInstallerCard orderId={ID} />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe('the Operations list', () => {
  const row = (id: string, name: string) => ({
    id, orderNumber: 'AB12CD34', createdAt: '2026-12-28T06:00:00Z', orderStatus: 'processing', customer: { name, phone: '9000000001' },
    city: 'Kochi, Kerala', soldBy: 'Website', items: ['Roof rack × 1'], request: needed.request!,
  });

  it('opens on the ones still to find, and an order opens in place', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url === URL_ ? { installer: asOps(needed) } : { requests: [row(ID, 'Made Up Customer')], nextCursor: null }));
    wrap(<InstallerRequestsList />);
    const item = await screen.findByRole('button', { name: /Made Up Customer/ });
    expect(get.mock.calls[0][0]).toBe('/staff/order-installers?status=needed');
    expect(item).toHaveTextContent('Fit it at home');
    fireEvent.click(item);
    expect(await screen.findByRole('button', { name: 'Add installer details' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Call customer/ })).toHaveAttribute('href', 'tel:9000000001');
  });

  it('empty, tabs, and more pages', async () => {
    get.mockImplementation((url: string) => Promise.resolve(
      url.includes('cursor=next') ? { requests: [row('b', 'Second')], nextCursor: null }
        : url.includes('status=found') ? { requests: [row('a', 'First')], nextCursor: 'next' }
          : { requests: [], nextCursor: null }));
    wrap(<InstallerRequestsList />);
    expect(await screen.findByText('No order is waiting for an installer.')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Found' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByRole('button', { name: /Second/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /First/ })).toBeInTheDocument();
  });

  it('says why when it cannot load', async () => {
    get.mockRejectedValue({ rawData: { message: 'Not authorized.' }, message: 'Not authorized.' });
    wrap(<InstallerRequestsList />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not authorized.');
  });
});

it('the marker shows only when an order is marked', () => {
  const { container, rerender } = render(<InstallerMark status={null} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<InstallerMark status="found" />);
  expect(screen.getByText('Installer found')).toBeInTheDocument();
});
