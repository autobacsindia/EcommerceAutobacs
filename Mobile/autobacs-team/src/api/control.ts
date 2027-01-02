/**
 * Logins, putting a day's clock-ins right, alerts, and one setting for several people: the same
 * routes as the Staff Panel. Who may do what is decided by the server on every call; a password
 * goes one way, and is never read back.
 */
import { ApiError, type Http } from './http';
import type { AlertChoices, AttendanceSetup, AttendanceSetupResult, DayChange, DayDetail, Employee, LoginAction, LoginPlace, LoginRow } from './types';

export type NewLoginInput = LoginPlace & { username: string; password: string; phone: string; rev: number };
export type EditLoginInput = { name: string; phone: string; username?: string } & Partial<LoginPlace>;

export interface ControlApi {
  logins(state: 'current' | 'removed'): Promise<LoginRow[]>;
  loginAction(id: string, action: LoginAction, reason: string): Promise<void>;
  /** Give access back, or move an Admin to a team. A company login needs a new password to come back. */
  placeLogin(id: string, action: 'restore' | 'remove-admin', input: LoginPlace & { password?: string; reason: string }): Promise<void>;
  editLogin(id: string, input: EditLoginInput): Promise<void>;
  setPassword(id: string, password: string): Promise<void>;
  /** Make a company login for this person and link it, in one step. */
  createLogin(employeeId: string, input: NewLoginInput): Promise<Employee>;

  /** One save for the whole day; the same clientEditId again saves nothing twice. */
  editDay(employeeId: string, date: string, input: { changes: DayChange[]; reason: string; clientEditId: string }): Promise<void>;
  setupMany(employeeIds: string[], set: AttendanceSetup, reason: string): Promise<AttendanceSetupResult>;
  alerts(employeeId: string): Promise<AlertChoices>;
  setAlerts(employeeId: string, input: Partial<AlertChoices>): Promise<AlertChoices>;
  /** Someone who left is back on the same record. */
  rejoin(employeeId: string, rejoinDate: string, reason: string): Promise<Employee>;
}

const enc = encodeURIComponent;

export function createControlApi(http: Pick<Http, 'get' | 'post' | 'put'>): ControlApi {
  const member = (id: string) => `/staff/members/${enc(id)}`;
  const person = (id: string) => `/hr/employees/${enc(id)}`;
  return {
    logins: async (state) => (await http.get<{ logins?: LoginRow[] }>(`/staff/logins?state=${state}`)).logins ?? [],
    loginAction: async (id, action, reason) => { await http.post(`${member(id)}/${action}`, { reason }); },
    placeLogin: async (id, action, input) => { await http.post(`${member(id)}/${action}`, input); },
    editLogin: async (id, input) => { await http.put(member(id), input); },
    setPassword: async (id, password) => { await http.post(`${member(id)}/password`, { password }); },
    createLogin: async (id, input) => (await http.post<{ employee: Employee }>(`${person(id)}/login`, input)).employee,

    editDay: async (id, date, input) => { await http.put(`${person(id)}/attendance/${enc(date)}`, input); },
    setupMany: (employeeIds, set, reason) => http.post('/hr/employees/attendance-setup', { employeeIds, set, reason }),
    alerts: async (id) => (await http.get<{ alerts: AlertChoices }>(`${person(id)}/alerts`)).alerts,
    setAlerts: async (id, input) => (await http.put<{ alerts: AlertChoices }>(`${person(id)}/alerts`, input)).alerts,
    rejoin: async (id, rejoinDate, reason) => (await http.post<{ employee: Employee }>(`${person(id)}/rejoin`, { rejoinDate, reason })).employee,
  };
}

type MockDeps = {
  person: (id: string, change: Partial<Employee>) => Promise<Employee>;
  day: (id: string, date: string) => Promise<DayDetail>;
};

/** Demo: made-up logins, kept in memory. */
export function createMockControl({ person, day }: MockDeps): ControlApi {
  const wait = () => new Promise((r) => setTimeout(r, 250));
  const row = (x: Partial<LoginRow> & Pick<LoginRow, 'id' | 'name' | 'username'>): LoginRow => ({
    email: '', companyAccount: true, phone: '', isHead: false, subRole: null, roleLabel: 'Member', team: 'operations', teamLabel: 'Operations', role: 'staff', status: 'active',
    lastLoginAt: null, removedAt: null, employee: null, canManage: true, isSelf: false, ...x,
  });
  const rows: LoginRow[] = [
    row({ id: 'u0', name: 'Demo Admin', username: 'demo.admin', role: 'admin', roleLabel: 'Admin', team: null, teamLabel: '', isSelf: true }),
    row({ id: 'u1', name: 'Arjun Demo', username: 'arjun.demo', team: 'sales', teamLabel: 'GTM', subRole: 'lead', roleLabel: 'GTM lead', employee: { id: 'e1', name: 'Arjun Demo', employeeCode: 'AB-0010' } }),
    row({ id: 'u9', name: 'Neha Sample', username: 'neha.demo', team: 'hr', teamLabel: 'HR' }),
  ];
  const find = (id: string) => {
    const l = rows.find((x) => x.id === id);
    if (!l) throw new ApiError('Login not found', 404);
    return l;
  };
  const alerts = new Map<string, AlertChoices>();
  const alertsOf = (id: string) => alerts.get(id) ?? { clock: false, team: false, tasks: true, news: true };
  return {
    async logins(state) { await wait(); return rows.filter((l) => (l.status === 'removed') === (state === 'removed')).map((l) => ({ ...l })); },
    async loginAction(id, action) {
      await wait();
      const l = find(id);
      if (action === 'pause') l.status = 'paused';
      if (action === 'resume') l.status = 'active';
      if (action === 'deactivate') Object.assign(l, { status: 'removed', role: 'removed' });
      if (action === 'make-admin') Object.assign(l, { role: 'admin', team: null, teamLabel: '', roleLabel: 'Admin' });
    },
    async placeLogin(id, _action, input) { await wait(); Object.assign(find(id), { status: 'active', role: 'staff', team: input.team, teamLabel: input.team, isHead: input.isHead, roleLabel: input.isHead ? 'Head' : 'Member' }); },
    async editLogin(id, { team, ...input }) { await wait(); Object.assign(find(id), input, team ? { team, teamLabel: team } : null); },
    async setPassword(id) { await wait(); find(id); },
    async createLogin(id, input) { await wait(); rows.push(row({ id: `u-${id}`, name: input.username, username: input.username, team: input.team, teamLabel: input.team })); return person(id, { user: `u-${id}` }); },
    async editDay(id, date) { await wait(); await day(id, date); },
    async setupMany(ids) { await wait(); return { saved: ids, failed: [] }; },
    async alerts(id) { await wait(); return alertsOf(id); },
    async setAlerts(id, input) { await wait(); alerts.set(id, { ...alertsOf(id), ...input }); return alertsOf(id); },
    async rejoin(id) { await wait(); return person(id, { status: 'active', exitDate: null }); },
  };
}
