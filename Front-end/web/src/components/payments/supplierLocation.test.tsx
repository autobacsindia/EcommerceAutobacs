/**
 * State → district → town on the supplier form: each found by typing; a missing town is
 * added after a check; and a supplier whose location was not touched is saved without one,
 * so an edit of something else cannot change it.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SupplierForm } from './SupplierDirectory';
import type { Supplier } from './suppliers';
import { searchChoices } from '@/lib/placeSearch';

const get = jest.fn();
const post = jest.fn();
const put = jest.fn();
jest.mock('@/components/ui/RichTextBox', () => require('@/test-utils/richTextBoxMock'));
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a) },
}));

const STATES = [
  { code: '30', name: 'Goa', districts: [{ code: '551', name: 'North Goa', aka: [] }] },
  { code: '32', name: 'Kerala', districts: [
    { code: '555', name: 'Ernakulam', aka: ['Kochi', 'Cochin'] }, { code: '564', name: 'Pathanamthitta', aka: [] }, { code: '567', name: 'Wayanad', aka: ['Wynad'] },
  ] },
];
const TOWNS: Record<string, { name: string; aka: string[]; added?: boolean; customerCity: string }[]> = {
  555: [{ name: 'Aluva', aka: [], customerCity: 'Kochi' }, { name: 'Kochi', aka: ['Cochin'], customerCity: 'Kochi' }],
  564: [{ name: 'Adoor', aka: [], customerCity: 'Pathanamthitta' }, { name: 'Kozhenchery', aka: ['Kozhencherry'], customerCity: 'Pathanamthitta' }],
  567: [{ name: 'Kalpetta', aka: [], customerCity: 'Wayanad' }],
};
const CITY: Record<string, string> = { 555: 'Kochi', 564: 'Pathanamthitta', 567: 'Wayanad' };
const SAVED: Supplier = {
  id: 's1', name: 'Old Parts', contactPerson: '', phone: '', email: '', gstin: '', address: '12 Market Road', shipsFromCity: 'Kochi', location: null, notes: '',
  payment: { method: 'none', upiId: '', accountName: '', accountNumber: '', accountMasked: '', ifsc: '', swift: '', bankName: '' },
  active: true, bankChangedAt: null, bankChangedBy: '', updatedAt: '', can: { edit: true },
};
let canAdd = true;

beforeEach(() => {
  canAdd = true;
  [get, post, put].forEach((f) => f.mockReset());
  get.mockImplementation(async (url: string) => {
    if (url === '/suppliers/locations') return { states: STATES, canAdd };
    const code = url.split('district=')[1];
    return { places: TOWNS[code], customerCity: CITY[code] };
  });
  post.mockResolvedValue({ supplier: SAVED });
  put.mockResolvedValue({ supplier: SAVED });
});

const show = (supplier?: Supplier) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SupplierForm supplier={supplier} onDone={jest.fn()} onCancel={jest.fn()} />
  </QueryClientProvider>,
);
const box = (name: string) => screen.getByRole('combobox', { name }) as HTMLInputElement;
async function pick(name: string, typed: string) {
  await waitFor(() => expect(box(name)).toBeEnabled());
  await waitFor(() => { fireEvent.change(box(name), { target: { value: typed } }); expect(screen.getAllByRole('option').length).toBeGreaterThan(0); });
  fireEvent.keyDown(box(name), { key: 'Enter' });
}
const save = (reason = false) => {
  if (reason) fireEvent.change(screen.getByLabelText('Why the change'), { target: { value: 'checked with them' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save supplier' }));
};
const fillNew = () => {
  fireEvent.change(screen.getByLabelText('Supplier name'), { target: { value: 'Hill Parts' } });
  fireEvent.click(screen.getByRole('radio', { name: 'Add later' }));
};

it('Kerala → Pathanamthitta → Adoor by typing, and says what customers would read', async () => {
  show();
  fillNew();
  expect(box('District')).toBeDisabled();
  await pick('State', 'ker');
  await pick('District', 'pathanam');
  await pick('City or town', 'ado');
  expect([box('State').value, box('District').value, box('City or town').value]).toEqual(['Kerala', 'Pathanamthitta', 'Adoor']);
  expect(screen.getByText(/Customers may see only/)).toHaveTextContent('Customers may see only the city name Pathanamthitta, never the supplier.');
  save();
  await waitFor(() => expect(post).toHaveBeenCalled());
  const body = post.mock.calls[0][1];
  expect(body.location).toEqual({ stateCode: '32', districtCode: '564', place: 'Adoor' });
  expect(body.shipsFromCity).toBeUndefined();
});

it('changing the state or district empties what comes after it; a district alone is enough, a state alone is not', async () => {
  show();
  fillNew();
  await pick('State', 'kerala');
  await pick('District', 'wynad'); // an older spelling
  await pick('City or town', 'kalp');
  await pick('District', 'cochin');
  expect([box('District').value, box('City or town').value]).toEqual(['Ernakulam', '']);
  await pick('State', 'goa');
  expect(box('District').value).toBe('');
  save();
  expect(await screen.findByText('Choose the district too, or clear the location.')).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  await pick('District', 'north');
  save();
  await waitFor(() => expect(post.mock.calls[0][1].location).toEqual({ stateCode: '30', districtCode: '551', place: '' }));
});

describe('a supplier saved before', () => {
  it('editing something else sends the saved city back and no location', async () => {
    show(SAVED);
    expect(screen.getByText(/Saved city:/)).toHaveTextContent('Saved city: Kochi. It stays as it is unless you choose a location below.');
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '9800000001' } });
    save(true);
    await waitFor(() => expect(put).toHaveBeenCalled());
    const body = put.mock.calls[0][1];
    expect(body).toMatchObject({ phone: '9800000001', address: '12 Market Road', shipsFromCity: 'Kochi' });
    expect('location' in body).toBe(false);
  });

  it('still saves when the lists cannot be loaded', async () => {
    get.mockRejectedValue(new Error('down'));
    show(SAVED);
    expect(await screen.findByText(/Could not load the locations/)).toBeInTheDocument();
    save(true);
    await waitFor(() => expect(put.mock.calls[0][1].shipsFromCity).toBe('Kochi'));
  });

  it('a saved location shows at once and is not sent again; Clear empties both', async () => {
    const s = { ...SAVED, shipsFromCity: 'Wayanad', location: { stateCode: '32', state: 'Kerala', districtCode: '567', district: 'Wayanad', place: 'Old Town' } };
    const first = show(s);
    expect([box('State').value, box('District').value, box('City or town').value]).toEqual(['Kerala', 'Wayanad', 'Old Town']);
    save(true);
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect('location' in put.mock.calls[0][1]).toBe(false);
    first.unmount();
    show(s);
    fireEvent.click(screen.getByRole('button', { name: 'Clear location' }));
    save(true);
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1][1]).toMatchObject({ location: null, shipsFromCity: '' });
  });
});

describe('a town that is not in the list', () => {
  const toTown = async (typed: string) => {
    show();
    fillNew();
    await pick('State', 'kerala');
    await pick('District', 'ernakulam');
    await waitFor(() => expect(box('City or town')).toBeEnabled());
    await waitFor(() => expect(get).toHaveBeenCalledWith('/suppliers/locations/places?district=555'));
    fireEvent.change(box('City or town'), { target: { value: typed } });
  };

  it('is added after a check, then picked', async () => {
    await toTown('kakkanad');
    fireEvent.click(await screen.findByRole('option', { name: 'Add “kakkanad”' }));
    const ask = screen.getByRole('group', { name: 'Add a place' });
    expect(ask).toHaveTextContent('Add kakkanad to Ernakulam, Kerala?');
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValueOnce({ place: { name: 'Kakkanad', added: true }, created: true });
    fireEvent.click(within(ask).getByRole('button', { name: 'Add place' }));
    await waitFor(() => expect(box('City or town').value).toBe('Kakkanad'));
    expect(post).toHaveBeenCalledWith('/suppliers/locations/places', { stateCode: '32', districtCode: '555', name: 'kakkanad' });
    expect(screen.queryByRole('group', { name: 'Add a place' })).toBeNull();
  });

  it("shows the server's refusal and adds nothing", async () => {
    await toTown('Sharma Traders');
    fireEvent.click(await screen.findByRole('option', { name: /Add/ }));
    post.mockRejectedValueOnce(Object.assign(new Error('x'), { rawData: { message: '“traders” does not belong in a place name.' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Add place' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('does not belong in a place name');
    expect(box('City or town').value).toBe('');
  });

  it('is not offered when it is there under another spelling, or to someone who may not add', async () => {
    await toTown('cochin');
    await screen.findByRole('option', { name: 'Kochi' });
    expect(screen.queryByRole('option', { name: /Add/ })).toBeNull();
  });

  it('accounts cannot add', async () => {
    canAdd = false;
    await toTown('kakkanad');
    expect(await screen.findByText(/Ask Procurement to add it/)).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Add/ })).toBeNull();
  });
});

it('the box: arrows move, Escape closes the list only, leaving it keeps what was picked', async () => {
  show();
  await waitFor(() => expect(box('State')).toBeEnabled());
  await waitFor(() => { fireEvent.click(box('State')); expect(screen.getAllByRole('option')).toHaveLength(2); });
  fireEvent.keyDown(box('State'), { key: 'ArrowDown' });
  expect(box('State').getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Kerala' }).id);
  fireEvent.keyDown(box('State'), { key: 'Enter' });
  expect(box('State').value).toBe('Kerala');
  fireEvent.change(box('State'), { target: { value: 'zzz' } });
  expect(screen.getByText('Nothing matches.')).toBeInTheDocument();
  fireEvent.keyDown(box('State'), { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(box('State').value).toBe('Kerala');
});

it('search: starts-with first, then contains, then sounds like', () => {
  const list = ['Ranni', 'Kozhenchery', 'Perunad', 'Adoor'].map((l) => ({ value: l, label: l }));
  const names = (t: string) => searchChoices(list, t).map((c) => c.label);
  expect(names('ra')).toEqual(['Ranni']);
  expect(names('n')).toEqual(['Ranni', 'Kozhenchery', 'Perunad']);
  expect(names('kozhencheri')).toEqual(['Kozhenchery']);
  expect(names('kozhencherry')).toEqual(['Kozhenchery']);
  expect(names('adur')).toEqual(['Adoor']);
  expect(names('   ')).toHaveLength(4);
  expect(names('')).toHaveLength(4);
});
