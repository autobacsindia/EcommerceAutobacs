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

type Person = { id: string; name: string };
type Answer = { sellers?: Person[]; people?: Person[] } & Pick<FilterChoices, 'categories' | 'statuses' | 'teams'>;
const named = (list?: Person[]) => (list ?? []).map((p) => ({ value: p.id, label: p.name }));

export const createFilterChoices = (http: Http) => async (list: ChoiceList): Promise<FilterChoices> => {
  const a = await http.get<Answer>(PATHS[list]);
  return { sellers: named(a.sellers), people: named(a.people), categories: a.categories ?? [], statuses: a.statuses ?? [], teams: a.teams ?? [] };
};

/** Demo data: made-up names only. */
export const createMockFilterChoices = () => async (list: ChoiceList): Promise<FilterChoices> => {
  const people = [{ value: 'u-me', label: 'Demo Staff' }, { value: 'u-2', label: 'Demo Seller' }];
  if (list === 'problems') return { statuses: [{ value: 'open', label: 'Open' }], teams: [{ value: 'sales', label: 'GTM' }] };
  if (list === 'payments' || list === 'allPayments') return { people, categories: [{ value: 'courier', label: 'Courier' }] };
  return { sellers: people };
};
