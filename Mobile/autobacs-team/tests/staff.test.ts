/**
 * HR "All staff": only an HR login sees it, the API calls hit the existing
 * per-employee routes with bounded pages, and PAN/bank never show more than
 * the last 4.
 */
import { createHrApi, staffListQuery, toStaffPayslipPage } from '../src/api/hr';
import type { Http } from '../src/api/http';
import type { AttendanceDay } from '../src/api/types';
import { NO_CAPS } from '../src/lib/approvals';
import { canSeeStaff, dayDetail, masked, payslipStatus, searchTerm, teamLabel, SALARY_FIGURES_ON_PHONE } from '../src/lib/staff';

function make(reply: unknown = {}) {
  const calls: { method: string; path: string }[] = [];
  const get = async (path: string) => {
    calls.push({ method: 'GET', path });
    return reply;
  };
  const pdfCalls: string[] = [];
  const http = { get, authHeader: async () => ({ Authorization: 'Bearer t' }) } as unknown as Http;
  const api = createHrApi({
    http,
    isWeb: false,
    readFile: async () => new Uint8Array(),
    downloadPdf: async (url) => {
      pdfCalls.push(url);
      return 'file:///x.pdf';
    },
    baseUrl: 'https://x/api/v1',
  });
  return { api, calls, pdfCalls };
}

describe('who sees the HR area', () => {
  test('HR (and admin, which the server reports as isHr) yes; everyone else no', () => {
    expect(canSeeStaff({ ...NO_CAPS, isHr: true })).toBe(true);
    expect(canSeeStaff(NO_CAPS)).toBe(false);
    expect(canSeeStaff({ ...NO_CAPS, isHead: true, canSeeToday: true, canApprove: { leave: true, fixDay: true, overtime: true } })).toBe(false);
    expect(canSeeStaff(undefined)).toBe(false);
  });
  test('salary figures stay off the phone until the owner says otherwise', () => {
    expect(SALARY_FIGURES_ON_PHONE).toBe(false);
  });
});

describe('masking', () => {
  test('shows only the last 4, never more, and says when nothing is saved', () => {
    expect(masked('1234')).toBe('•••• 1234');
    expect(masked('ABCDE1234F')).toBe('•••• 234F');
    expect(masked('')).toBe('Not added');
    expect(masked(undefined)).toBe('Not added');
  });
});

describe('staff list query', () => {
  test('search + team + page size + cursor, empties left out', () => {
    expect(staffListQuery({}, null)).toBe('limit=25');
    expect(staffListQuery({ q: '  Ravi S ', team: 'sales' }, 'c/1')).toBe('q=Ravi+S&team=sales&limit=25&cursor=c%2F1');
    expect(staffListQuery({ q: 'x'.repeat(80) }).length).toBeLessThan(80);
  });
  test('searchTerm trims and caps at 60', () => {
    expect(searchTerm('  ab ')).toBe('ab');
    expect(searchTerm('y'.repeat(90))).toHaveLength(60);
  });
  test('team names read as staff know them', () => {
    expect(teamLabel('sales')).toBe('GTM');
    expect(teamLabel('hr')).toBe('HR');
    expect(teamLabel('')).toBe('');
    expect(teamLabel('newteam')).toBe('newteam');
  });
});

describe('API routes (existing /hr/employees/:id/* routes)', () => {
  test('list, person, month, face, leave, salary, payslips', async () => {
    const { api, calls } = make({ items: [], nextCursor: null, employee: { id: 'e' }, face: { status: 'none' } });
    await api.staffList({ q: 'ra', team: 'hr' }, 'n');
    await api.staffMember('a/b');
    await api.staffMonth('e1', '2026-11');
    await api.staffFace('e1');
    await api.staffLeaveBalances('e1', 2026);
    await api.staffLeave('e1', 'k');
    await api.staffSalary('e1');
    await api.staffPayslips('e1');
    expect(calls.map((c) => c.path)).toEqual([
      '/hr/employees?q=ra&team=hr&limit=25&cursor=n',
      '/hr/employees/a%2Fb',
      '/hr/employees/e1/attendance?month=2026-11',
      '/hr/employees/e1/face',
      '/hr/employees/e1/leave/balances?year=2026',
      '/hr/employees/e1/leave?limit=20&cursor=k',
      '/hr/employees/e1/salary?limit=5',
      '/hr/employees/e1/payslips?limit=12',
    ]);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
  test('a reply without items reads as an empty page', async () => {
    const { api } = make({});
    expect(await api.staffList({})).toEqual({ items: [], nextCursor: null });
    expect(await api.staffLeaveBalances('e1', 2026)).toEqual([]);
    expect(await api.staffPayslips('e1')).toEqual({ items: [], nextCursor: null });
  });
  test('payslip PDF goes to that person’s route with the sign-in header', async () => {
    const { api, pdfCalls } = make();
    expect(await api.staffPayslipPdf('e1', 'p 1')).toBe('file:///x.pdf');
    expect(pdfCalls).toEqual(['https://x/api/v1/hr/employees/e1/payslips/p%201/pdf']);
  });
});

describe('payslip rows', () => {
  test('keeps released/draft for HR', () => {
    const page = toStaffPayslipPage({
      items: [
        { id: 'a', number: 'PS-1', month: '2026-10', kind: 'monthly', grossPaise: 1, deductionsPaise: 0, netPaise: 1, released: true },
        { id: 'b', number: 'PS-2', month: '2026-11', kind: 'monthly', grossPaise: 1, deductionsPaise: 0, netPaise: 1, released: false },
        { id: 'c', number: 'PS-3', month: '2026-09', kind: 'final_settlement', grossPaise: 1, deductionsPaise: 0, netPaise: 1, releasedAt: '2026-10-01' },
      ],
      nextCursor: 'x',
    });
    expect(page.items.map((p) => p.released)).toEqual([true, false, true]);
    expect(page.nextCursor).toBe('x');
    expect(payslipStatus(page.items[1])).toEqual({ label: 'Draft', tone: 'warn' });
    expect(payslipStatus(page.items[0]).label).toBe('Released');
  });
});

describe('attendance day line', () => {
  const base: AttendanceDay = {
    date: '2026-11-03', status: 'present', firstIn: 'in', lastOut: 'out', workedMinutes: 492, breakMinutes: 30,
    lateMinutes: 13, isLate: true, earlyMinutes: 5, isEarly: true, overtimeMinutes: 60, overtimeStatus: 'approved',
    autoClosed: false, needsReview: false,
  };
  const t = (iso: string | null) => (iso ? iso.toUpperCase() : '—');
  test('in/out, hours, late, early and overtime', () => {
    const line = dayDetail(base, t);
    expect(line).toContain('IN → OUT');
    expect(line).toContain('Late 13m');
    expect(line).toContain('Early 5m');
    expect(line).toContain('(approved)');
  });
  test('an empty day says nothing; overtime without a status reads as pending', () => {
    expect(dayDetail({ ...base, firstIn: null, lastOut: null, workedMinutes: 0, isLate: false, isEarly: false, overtimeMinutes: 0 }, t)).toBe('');
    expect(dayDetail({ ...base, overtimeStatus: undefined }, t)).toContain('(pending)');
  });
});
