import { clashLines } from '../src/lib/teamClash';
import { leaveChip } from '../src/lib/labels';

describe('team clash wording (server answer → sentence)', () => {
  test('no clash → no lines', () => {
    expect(clashLines(null)).toEqual([]);
    expect(clashLines({ teamName: 'Procurement', clashes: [] })).toEqual([]);
  });
  test('approved vs pending teammate, team name and day', () => {
    expect(clashLines({ teamName: 'Procurement', clashes: [{ name: 'Ravi', dates: ['2026-12-05'], status: 'approved' }] }))
      .toEqual(['Ravi from Procurement is on leave on Sat 5 Dec.']);
    expect(clashLines({ teamName: 'Procurement', clashes: [{ name: 'Ravi', dates: ['2026-12-05'], status: 'pending_hr' }] })[0])
      .toMatch(/^Ravi from Procurement has asked for leave on Sat 5 Dec\.$/);
  });
  test('many days and many people stay short', () => {
    const lines = clashLines({
      teamName: '',
      clashes: ['A', 'B', 'C', 'D', 'E'].map((name) => ({ name, dates: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], status: 'approved' })),
    });
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe('A is on leave on Tue 1 Dec, Wed 2 Dec, Thu 3 Dec and 1 more.');
    expect(lines[3]).toBe('2 more from your team are also off.');
  });
  test('status chip says management for a flagged HR-step request only', () => {
    expect(leaveChip('pending_hr', true).label).toBe('Waiting for management');
    expect(leaveChip('pending_hr').label).toBe('Waiting for HR');
    expect(leaveChip('approved', true).label).toBe('Approved');
  });
});
