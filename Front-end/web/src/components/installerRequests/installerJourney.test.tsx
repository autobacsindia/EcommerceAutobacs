/**
 * The installer journey on an order: the ten stages, who it waits for, and what each
 * step's form asks and sends. The server owns the rules (installerJourney.test.js).
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { showActionMessage } from '@/components/ui/ActionMessage';
import OrderInstallerCard from './OrderInstallerCard';
import InstallerRequestsList from './InstallerRequestsList';
import CustomerMessageEditor from './CustomerMessageEditor';
import type { Journey, OrderInstaller, StepName } from './api';

const get = jest.fn();
const post = jest.fn();
const put = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a) },
}));
jest.mock('@/lib/http/tokenManager', () => ({ tokenManager: { ensureCsrfToken: jest.fn(), getHeaders: () => ({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 't' }) } }));
jest.mock('@/components/ui/EntityLink', () => ({ __esModule: true, default: ({ value }: { value: string }) => <span>{value}</span> }));
jest.mock('@/components/ui/ActionMessage', () => ({ showActionMessage: jest.fn() }));
let mockOn = true;
jest.mock('@/lib/features/useFeature', () => ({ useFeature: (_a: string, _k: string, fallback = true) => mockOn ?? fallback }));

const ID = '6a1b2c3d4e5f6a7b8c9d0e1f';
const URL_ = `/staff/order-installers/${ID}/journey`;
const AT = '2026-12-30T06:00:00Z';
const LABELS = ['Installer required', 'Finding installer', 'Installer found', 'Customer availability pending', 'Customer availability confirmed', 'Product delivered to installer', 'Product verification', 'Installation scheduled', 'Installation completed', 'Vehicle delivered to customer'];
const steps: StepName[] = ['customer', 'ask', 'agree', 'before', 'release', 'arrived', 'after', 'problem', 'resolve', 'fitted', 'handover', 'undo'];
const cans = (...on: StepName[]) => Object.fromEntries(steps.map((s) => [s, on.includes(s)])) as Record<StepName, boolean>;
const signed = (extra = {}) => ({ at: AT, by: 'Asha', note: '', ...extra });
const LIST = [{ key: 'noDamage', label: 'No damage' }, { key: 'packing', label: 'Packing is good' }];

const journey = (extra: Partial<Journey> = {}): Journey => ({
  stages: LABELS.map((label, i) => ({ key: `s${i}`, label, state: i === 0 ? 'done' : (i === 1 || i === 3 ? 'now' : 'later'), at: i === 0 ? AT : null })),
  stopped: false, checklist: LIST, rounds: [], undo: null, can: cans(),
  waiting: [{ key: 'find', team: 'operations', text: 'Find an installer' }, { key: 'customer', team: 'sales', text: 'Ask the customer when they can come', mine: true }],
  customer: null, ask: null, agreed: null, before: null, arrived: null, after: null, problem: null, fitted: null, handover: null,
  ...extra,
});
const card = (j: Journey | null, record = false): OrderInstaller => ({
  orderId: ID, rev: 4, waitingForPayment: false, history: [], journey: j, can: { mark: false, editNote: false, remove: false, record },
  request: { status: 'needed', statusLabel: '', note: '', neededAt: AT, neededBy: 'Asha', neededByTeam: 'sales', installer: null, operationsNote: '', updatedAt: AT },
});
const wrap = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })}>{ui}</QueryClientProvider>,
);
const show = (j: Journey | null, record = false) => { get.mockResolvedValue({ installer: card(j, record) }); wrap(<OrderInstallerCard orderId={ID} />); };
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const answer = (line: string, value: 'Good' | 'Problem') => fireEvent.click(within(screen.getByRole('group', { name: line })).getByLabelText(value));
const photo = (name = 'scratch.jpg', kind = 'image/jpeg') => new File(['x'], name, { type: kind });

beforeEach(() => { mockOn = true; [get, post, put, showActionMessage as jest.Mock].forEach((f) => f.mockReset()); });

it('shows the ten stages with a word for each colour, and who it is waiting for', async () => {
  show(journey());
  const list = await screen.findByRole('list', { name: 'Installer journey' });
  const items = within(list).getAllByRole('listitem');
  expect(items).toHaveLength(10);
  expect(items[0]).toHaveTextContent(/Installer required.*Done/);
  expect(items[1]).toHaveTextContent('Finding installerWaiting');
  expect(items[9]).toHaveTextContent('Vehicle delivered to customerNot yet');
  expect(screen.getByText('Operations:')).toBeInTheDocument();
  expect(screen.getByText('Your team:')).toBeInTheDocument();
});

it('switched off: the card is as before, with no stages', async () => {
  show(null, true);
  expect(await screen.findByRole('button', { name: 'Add installer details' })).toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Installer journey' })).toBeNull();
});

it('someone who only looks gets no buttons', async () => {
  show(journey());
  await screen.findByRole('list', { name: 'Installer journey' });
  expect(screen.queryAllByRole('button')).toEqual([]);
});

it('GTM saves the customer’s date, and is told who acts next', async () => {
  const after = journey({ customer: signed({ date: '2027-01-04' }), waiting: [{ key: 'agree', team: 'operations', text: 'Confirm the date with the installer' }] });
  post.mockResolvedValue({ installer: card(after) });
  show(journey({ can: cans('customer') }));
  await press('Add the customer’s date');
  await press('Save the date');
  expect(screen.getByRole('alert')).toHaveTextContent('Choose a date.');
  type('Date the customer agreed to', '04/01/2027');
  type('Note (optional)', ' Mornings ');
  await press('Save the date');
  await waitFor(() => expect(post).toHaveBeenCalledWith(`${URL_}/customer`, { date: '2027-01-04', note: 'Mornings', rev: 4, requestId: expect.stringMatching(/^[\w-]{8,64}$/) }));
  await waitFor(() => expect(showActionMessage).toHaveBeenCalledWith(expect.objectContaining({ title: 'The customer’s date is saved', next: 'Operations: Confirm the date with the installer.' })));
  expect(await screen.findByText('Customer can come')).toBeInTheDocument();
});

it('Operations agrees to the customer’s date without typing it again', async () => {
  post.mockResolvedValue({ installer: card(journey()) });
  show(journey({ customer: signed({ date: '2027-01-04' }), can: cans('agree') }));
  await press('Confirm date with installer');
  await press('The installer agreed');
  await waitFor(() => expect(post.mock.calls[0]).toEqual([`${URL_}/agree`, expect.objectContaining({ date: '2027-01-04' })]));
});

it('the same form sent again after a failure is the same save; a changed one is new', async () => {
  post.mockRejectedValue(new Error('The internet dropped'));
  show(journey({ can: cans('ask') }));
  await press('Ask GTM for another date');
  type(/Why, and which days/, 'Away');
  await press('Ask GTM');
  expect(await screen.findByText('That did not save. Please try again.')).toBeInTheDocument();
  expect(screen.getByLabelText(/Why, and which days/)).toHaveValue('Away');
  await press('Ask GTM');
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  type(/Why, and which days/, 'Away till Monday');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ask GTM' })).toBeEnabled());
  await press('Ask GTM');
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
  const ids = post.mock.calls.map(([, b]) => b.requestId);
  expect(ids[0]).toBe(ids[1]);
  expect(ids[2]).not.toBe(ids[0]);
  expect(showActionMessage).not.toHaveBeenCalled();
});

describe('the product check', () => {
  const fetchMock = jest.fn();
  beforeEach(() => { fetchMock.mockReset(); global.fetch = fetchMock as unknown as typeof fetch; });

  it('asks for every line, words and a photo of a problem, then sends them together', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ installer: card(journey()) }) });
    show(journey({ can: cans('after') }));
    await press('Check with the installer');
    answer('No damage', 'Problem');
    await press('Save the check');
    expect(screen.getByRole('alert')).toHaveTextContent('Answer every line');
    answer('Packing is good', 'Good');
    await press('Save the check');
    expect(screen.getByRole('alert')).toHaveTextContent('what is wrong');
    type('What is wrong', 'Long scratch');
    await press('Save the check');
    expect(screen.getByRole('alert')).toHaveTextContent('at least one photo');
    fireEvent.change(screen.getByLabelText(/^Photos/), { target: { files: [photo('bill.pdf', 'application/pdf')] } });
    expect(screen.getByRole('alert')).toHaveTextContent('not a photo');
    fireEvent.change(screen.getByLabelText(/^Photos/), { target: { files: [photo()] } });
    await press('Save the check');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/v1${URL_}/after`);
    expect(init.headers).toEqual({ 'X-XSRF-TOKEN': 't' });
    const form = init.body as FormData;
    expect(JSON.parse(form.get('answers') as string)).toEqual({ noDamage: 'problem', packing: 'ok' });
    expect([form.get('note'), form.get('rev'), form.getAll('photo').length]).toEqual(['Long scratch', '4', 1]);
  });

  it('a refused upload says the server’s reason and keeps the form', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ message: 'Someone else just changed this.' }) });
    show(journey({ can: cans('problem') }));
    await press('Report a product problem');
    type('What is wrong', 'Crack');
    fireEvent.change(screen.getByLabelText(/^Photos/), { target: { files: [photo()] } });
    await press('Report the problem');
    expect(await screen.findByText('Someone else just changed this.')).toBeInTheDocument();
    expect(screen.getByLabelText('What is wrong')).toHaveValue('Crack');
    expect(screen.getByText('scratch.jpg')).toBeInTheDocument();
  });

  it('too late to look before dispatch: only the reason is asked', async () => {
    post.mockResolvedValue({ installer: card(journey()) });
    show(journey({ arrived: signed({ date: '2026-12-30' }), can: cans('before') }));
    await press('Check before dispatch');
    expect(screen.queryByRole('group', { name: 'No damage' })).toBeNull();
    type('Why was it not checked before dispatch?', 'It went straight from the supplier');
    await press('Save the check');
    await waitFor(() => expect(post.mock.calls[0][1]).toMatchObject({ skipped: 'true', note: 'It went straight from the supplier' }));
  });
});

it('an open problem stands out with its photos, where the evidence points, and no blame', async () => {
  const photos = [{ id: 'p1', contentType: 'image/jpeg', name: 'x.jpg' }];
  show(journey({ problem: { ...signed({ note: 'Long scratch' }), source: 'after', points: 'The evidence points to the journey to the installer.', photos, closed: null } }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/on hold.*Long scratch.*journey to the installer/);
  expect(screen.getByRole('img', { name: 'Photo 1 of the product' })).toHaveAttribute('src', `/api/v1${URL_}/photos/p1`);
});

it('with the journey on, the installer form has the workshop but no date and no "Fitting done"', async () => {
  put.mockResolvedValue({ installer: card(journey(), true) });
  show(journey(), true);
  await press('Add installer details');
  expect(screen.queryByLabelText(/Fitting date/)).toBeNull();
  expect(screen.queryByRole('radio', { name: 'Fitting done' })).toBeNull();
  type(/Installer.s name/, 'Ravi');
  type('Workshop name (optional)', 'Ravi Auto Works');
  type(/^Workshop address/, '4 Made Up Lane');
  await press('Save');
  await waitFor(() => expect(put.mock.calls[0][1]).toMatchObject({ workshop: 'Ravi Auto Works', address: '4 Made Up Lane', date: '' }));
});

it('the list opens on my team’s work and says what each order waits for', async () => {
  get.mockResolvedValue({ nextCursor: null, journey: true, requests: [{
    id: ID, orderNumber: 'AB12CD34', createdAt: AT, orderStatus: 'processing', customer: { name: 'Made Up Customer', phone: '' }, city: 'Kochi', soldBy: 'Website', items: ['Roof rack × 1'],
    request: card(null).request!, journey: { customerDate: '', stage: { key: 'verification', label: 'Product verification', state: 'problem' }, waiting: [{ key: 'resolve', team: 'procurement', text: 'Settle the product problem' }] },
  }] });
  wrap(<InstallerRequestsList />);
  const row = await screen.findByRole('button', { name: /Made Up Customer/ });
  expect(get.mock.calls[0][0]).toBe('/staff/order-installers?tab=mine');
  expect(row).toHaveTextContent('Product verification: problem');
  expect(row).toHaveTextContent('Procurement: Settle the product problem');
});

it.each([
  [{ auto: false, at: null, upToDate: false }, /not emailed automatically. GTM tells them/],
  [{ auto: true, at: null, upToDate: false }, /emailed in a few minutes/],
  [{ auto: true, at: AT, upToDate: true }, /Customer emailed 30 Dec 2026/],
  [{ auto: true, at: AT, upToDate: false }, /older email/],
])('says whether the customer has been told: %j', async (message, words) => {
  show(journey({ agreed: signed({ date: '2027-01-04' }), message }));
  expect(await screen.findByText(words)).toBeInTheDocument();
});

it('the admin reads the email with an example beside it, changes it and saves', async () => {
  const wording = { first: { subject: 'See you on {date}', body: 'Come to {place}' }, changed: { subject: 'New date', body: '{date} {place}' } };
  const message = { on: false, rev: 2, updatedByName: '', updatedAt: null, wording, standard: wording, words: [
    { key: 'date', label: 'Installation date', sample: '4 Jan 2027', must: true }, { key: 'place', label: 'Where', sample: 'Made Up Works', must: true }] };
  get.mockResolvedValue({ message });
  put.mockRejectedValueOnce({ message: 'x', rawData: { message: 'The message must include {place}.' } }).mockResolvedValue({ message: { ...message, rev: 3 } });
  wrap(<CustomerMessageEditor />);
  expect(get).not.toHaveBeenCalled();
  await press(/read or change the wording/);
  expect(await screen.findByText(/Off: nothing is sent to customers/)).toBeInTheDocument();
  const example = screen.getByRole('group', { name: 'Example: When the date is confirmed' });
  expect(example).toHaveTextContent('See you on 4 Jan 2027');
  fireEvent.change(screen.getAllByLabelText('Message')[0], { target: { value: 'Drive to {place}' } });
  expect(example).toHaveTextContent('Drive to Made Up Works');
  await press('Save the wording');
  expect(await screen.findByRole('alert')).toHaveTextContent('must include {place}');
  await press('Save the wording');
  await waitFor(() => expect(put).toHaveBeenLastCalledWith('/staff/order-installers/message', { rev: 2, wording: { ...wording, first: { ...wording.first, body: 'Drive to {place}' } } }));
  await waitFor(() => expect(showActionMessage).toHaveBeenCalled());
});

it('says what is wrong in plain words, and stops talking about the email once the job is done', async () => {
  const bad = { ...signed(), skipped: false, late: false, photos: [], answers: [{ key: 'noDamage', label: 'No damage', wrong: 'Damaged', ok: false }, { key: 'packing', label: 'Packing is good', wrong: 'Packing open or damaged', ok: true }] };
  show(journey({ before: bad, agreed: signed({ date: '2027-01-04' }), fitted: signed({ date: '2027-01-04' }), message: { auto: false, at: null, upToDate: false } }));
  expect(await screen.findByText('Problem: Damaged')).toBeInTheDocument();
  expect(screen.queryByText(/not emailed automatically/)).not.toBeInTheDocument();
});

it('life cycle: the check is for when the product reaches us, and cannot be skipped from the form', async () => {
  show(journey({ lifeCycle: true, can: cans('before') }));
  await press('Check the product');
  expect(screen.getByRole('form', { name: 'Check the product now that it has reached us' })).toBeInTheDocument();
  expect(screen.queryByText('It could not be checked before dispatch')).toBeNull();
});

it('life cycle: a head lets it go to the garage with a reason, and everyone reads it', async () => {
  show(journey({ lifeCycle: true, can: cans('release') }));
  post.mockResolvedValue({ installer: card(journey({ lifeCycle: true, release: signed({ note: 'It went straight there' }) })) });
  await press('Allow sending to the garage now');
  await press('Allow it');
  expect(screen.getByRole('alert')).toHaveTextContent('Write the reason.');
  type(/Why it may go without the usual steps/, 'It went straight there');
  await press('Allow it');
  expect(await screen.findByText('Allowed without the usual steps')).toBeInTheDocument();
  expect(screen.getByText('It went straight there')).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith(`${URL_}/release`, expect.objectContaining({ note: 'It went straight there', rev: 4 }));
});
