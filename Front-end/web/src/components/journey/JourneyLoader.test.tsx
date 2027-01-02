import { act, fireEvent, render, screen } from '@testing-library/react';
import JourneyLoader from './JourneyLoader';
import VisitChoiceBar from './VisitChoiceBar';
import { CHOICE_KEY, mayRemember, resetChoice } from '@/lib/journey/choice';
import { resetNotes } from '@/lib/journey/notes';
import { setBuyBarHeight, resetFloatingClearance } from '@/lib/floatingClearance';

let flags: Record<string, boolean> | undefined;
let path = '/';
let user: { _id: string; role: string } | null = null;
const startRecorder = jest.fn((_user: string | null) => ({ setUser: jest.fn(), stop: jest.fn() }));

jest.mock('@/lib/features/useFeature', () => ({ useFeatureFlags: () => flags }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user, isLoading: false }) }));
jest.mock('next/navigation', () => ({ usePathname: () => path }));
jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => <div data-testid="bar" /> }));
jest.mock('@/lib/whenIdleOrInteract', () => ({ whenIdleOrInteract: (fn: () => void) => { fn(); return () => {}; } }));
jest.mock('@/lib/journey/recorder', () => ({ startRecorder: (u: string | null) => startRecorder(u) }));

const show = async () => { render(<JourneyLoader />); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

beforeEach(() => {
  flags = { 'customer-behaviour': true };
  path = '/'; user = null;
  localStorage.clear(); resetChoice(); resetNotes(); resetFloatingClearance(); startRecorder.mockClear();
});

it('on: records and asks', async () => {
  await show();
  expect(startRecorder).toHaveBeenCalledWith(null);
  expect(screen.getByTestId('bar')).toBeInTheDocument();
});

it.each([
  ['off', () => { flags = { 'customer-behaviour': false }; }],
  ['not known yet', () => { flags = undefined; }],
  ['one of our staff', () => { user = { _id: 's1', role: 'staff' }; }],
  ['admin', () => { user = { _id: 'a1', role: 'admin' }; }],
  ['a staff screen', () => { path = '/team/leads'; }],
])('%s: records nothing and asks nobody', async (_name, set) => {
  set();
  await show();
  expect(startRecorder).not.toHaveBeenCalled();
  expect(screen.queryByTestId('bar')).toBeNull();
});

it('off lets PostHog run as before; not known yet makes it wait', async () => {
  flags = undefined;
  await show();
  expect(mayRemember()).toBeNull();
  flags = { 'customer-behaviour': false };
  await show();
  expect(mayRemember()).toBe(true);
});

it('answered: records, does not ask again', async () => {
  localStorage.setItem(CHOICE_KEY, 'no');
  await show();
  expect(startRecorder).toHaveBeenCalled();
  expect(screen.queryByTestId('bar')).toBeNull();
});

describe('the question', () => {
  it.each([['Accept', 'yes'], ['No thanks', 'no']])('%s is saved', (label, saved) => {
    render(<VisitChoiceBar pathname="/" />);
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(localStorage.getItem(CHOICE_KEY)).toBe(saved);
  });

  it.each(['/cart', '/checkout', '/login', '/register', '/orders/1'])('stays away from %s', (p) => {
    render(<VisitChoiceBar pathname={p} />);
    expect(screen.queryByTestId('visit-choice')).toBeNull();
  });

  it('sits above the buy bar', () => {
    setBuyBarHeight(80);
    render(<VisitChoiceBar pathname="/products/wheel" />);
    expect(screen.getByTestId('visit-choice')).toHaveStyle({ transform: 'translateY(-80px)' });
  });
});
