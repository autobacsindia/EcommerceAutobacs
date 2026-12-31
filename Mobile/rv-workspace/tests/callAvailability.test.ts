import { availabilityLine } from '../src/lib/callAvailability';

describe('availabilityLine', () => {
  const p = { status: 'available' as const, why: '' as const, until: null, setByName: '' };
  it('says it in plain words', () => {
    expect(availabilityLine(p)).toBe('Available');
    expect(availabilityLine({ ...p, status: 'offline', why: 'leave' })).toBe('On leave');
    expect(availabilityLine({ ...p, status: 'offline', why: 'closed' })).toBe('Office closed');
    expect(availabilityLine({ ...p, status: 'busy', why: 'set', until: '2026-12-17T06:00:00Z', setByName: 'Head' })).toMatch(/^Busy until 11:30.*, set by Head$/);
  });
});
