/**
 * The names a list can be filtered by (salesmen, who raised a payment, departments).
 * The server sends only what this person may filter by: a seller gets no salesmen.
 */
import type { FilterChoices } from '../lib/listFilters';
import type { Http } from './http';

export type ChoiceList = 'sales' | 'bankTransfers' | 'payments' | 'allPayments' | 'problems';
const PATHS: Record<ChoiceList, string> = {
  sales: '/staff/sales/filter-options',
  bankTransfers: '/staff/bank-transfers/filter-options',
  payments: '/payment-requests/filter-options',
  allPayments: '/payment-requests/filter-options?scope=all',
  problems: '/staff/problems/meta',
};

type Person = { id: string; name: string; team?: string };
type Answer = { sellers?: Person[]; people?: Person[] } & Pick<FilterChoices, 'categories' | 'statuses' | 'teams'>;
/** The company's teams, as RV web lists them (Front-end/web/src/lib/staffTeams.ts). */
const TEAMS = [
  { value: 'sales', label: 'GTM' }, { value: 'procurement', label: 'Procurement' }, { value: 'accounts', label: 'Accounts' }, { value: 'marketing', label: 'Marketing' },
  { value: 'operations', label: 'Operations' }, { value: 'developer', label: 'Developer' }, { value: 'hr', label: 'HR' },
];
const teamName = (team: string) => TEAMS.find((t) => t.value === team)?.label ?? team;
const named = (list?: Person[]) => (list ?? []).map((p) => ({ value: p.id, label: p.team ? `${p.name} (${teamName(p.team)})` : p.name }));

export const createFilterChoices = (http: Http) => async (list: ChoiceList): Promise<FilterChoices> => {
  const a = await http.get<Answer>(PATHS[list]);
  // The server names people only to those who see every team's payments: they may filter by team too.
  const payments = list === 'payments' || list === 'allPayments';
  const teams = payments && a.people?.length ? TEAMS : a.teams ?? [];
  return { sellers: named(a.sellers), people: named(a.people), categories: a.categories ?? [], statuses: a.statuses ?? [], teams };
};

/** Demo data: made-up names only. */
export const createMockFilterChoices = () => async (list: ChoiceList): Promise<FilterChoices> => {
  const people = [{ value: 'u-me', label: 'Demo Staff' }, { value: 'u-2', label: 'Demo Seller' }];
  if (list === 'problems') return { statuses: [{ value: 'open', label: 'Open' }], teams: [{ value: 'sales', label: 'GTM' }] };
  if (list === 'payments' || list === 'allPayments') return { people, teams: TEAMS, categories: [{ value: 'courier', label: 'Courier' }] };
  return { sellers: people };
};
