/**
 * Someone leaving: the same /hr routes as "Leaving" on the website; HR and admin only on the
 * server. Every change carries the version on screen (`rev`); nothing is deleted.
 */
import { istDate } from '../lib/dates';
import { ApiError, type Http } from './http';
import type { Employee } from './types';

export type ExitType = 'resignation' | 'termination' | 'contract_end' | 'absconding';
export type ExitAsset = { label: string; returned: boolean };
export type ExitCase = {
  id: string; employee: string; type: ExitType; status: 'requested' | 'accepted' | 'settled' | 'withdrawn' | string; open: boolean;
  resignedOn: string; lastDay: string; noticeDays: number; reason: string; assets: ExitAsset[]; rev: number;
};
export type ExitInput = { type: ExitType; resignedOn: string; lastDay: string; reason: string; assets: ExitAsset[] };
export type ExitChange = { lastDay?: string; assets?: ExitAsset[]; reason?: string };

export interface ExitsApi {
  /** The open one, else the latest, else null. */
  forEmployee(employeeId: string): Promise<ExitCase | null>;
  record(employeeId: string, input: ExitInput): Promise<ExitCase>;
  change(id: string, rev: number, change: ExitChange): Promise<ExitCase>;
  /** They are staying. */
  withdraw(id: string, rev: number, reason: string): Promise<ExitCase>;
  /** On or after the last day only. */
  complete(id: string, rev: number): Promise<ExitCase>;
}

const enc = encodeURIComponent;

export function createExitsApi(http: Pick<Http, 'get' | 'post' | 'patch'>): ExitsApi {
  const of = (r: { exit: ExitCase }) => r.exit;
  return {
    forEmployee: async (id) => (await http.get<{ exit?: ExitCase | null }>(`/hr/employees/${enc(id)}/exit`)).exit ?? null,
    record: async (id, input) => of(await http.post(`/hr/employees/${enc(id)}/exit`, input)),
    change: async (id, rev, change) => of(await http.patch(`/hr/exits/${enc(id)}`, { ...change, rev })),
    withdraw: async (id, rev, reason) => of(await http.post(`/hr/exits/${enc(id)}/withdraw`, { rev, reason })),
    complete: async (id, rev) => of(await http.post(`/hr/exits/${enc(id)}/complete`, { rev })),
  };
}

/** Demo: kept in memory. `person` lets the demo profile show "On notice" and "Left". */
export function createMockExits(person: (id: string, change: Partial<Employee>) => Promise<unknown>): ExitsApi {
  const cases = new Map<string, ExitCase>();
  const wait = () => new Promise((r) => setTimeout(r, 250));
  const next = async (id: string, rev: number, change: Partial<ExitCase>, employee?: Partial<Employee>) => {
    await wait();
    const was = [...cases.values()].find((c) => c.id === id);
    if (!was) throw new ApiError('Exit not found', 404);
    if (was.rev !== rev) throw new ApiError('This exit was changed by someone else. Reload and try again.', 409);
    const now = { ...was, ...change, rev: rev + 1 };
    cases.set(was.employee, now);
    if (employee) await person(was.employee, employee);
    return now;
  };
  const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
  return {
    async forEmployee(id) { await wait(); return cases.get(id) ?? null; },
    async record(employee, input) {
      await wait();
      const c: ExitCase = { ...input, id: `x-${employee}`, employee, status: 'accepted', open: true, noticeDays: days(input.resignedOn, input.lastDay), rev: 0 };
      cases.set(employee, c);
      await person(employee, { status: 'notice', exitDate: input.lastDay });
      return c;
    },
    change: (id, rev, { reason: _why, ...change }) => {
      const was = [...cases.values()].find((c) => c.id === id);
      return next(id, rev, { ...change, ...(change.lastDay && was ? { noticeDays: days(was.resignedOn, change.lastDay) } : null) }, change.lastDay ? { exitDate: change.lastDay } : undefined);
    },
    withdraw: (id, rev) => next(id, rev, { status: 'withdrawn', open: false }, { status: 'active', exitDate: null }),
    async complete(id, rev) {
      const was = [...cases.values()].find((c) => c.id === id);
      if (was && was.lastDay > istDate()) throw new ApiError(`Their last working day is ${was.lastDay}. Mark them as left on or after that day.`, 422);
      return next(id, rev, { status: 'settled', open: false }, { status: 'exited' });
    },
  };
}
