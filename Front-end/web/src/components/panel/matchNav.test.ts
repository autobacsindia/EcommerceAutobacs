import { Package, Star } from 'lucide-react';
import { matchNav, type PanelNavSection } from './PanelShell';

const sections: PanelNavSection[] = [
  { items: [{ href: '/a', label: 'Dashboard', icon: Package, active: false }] },
  { title: 'Money', items: [{ href: '/m', label: 'Margins', icon: Star, active: false, keywords: 'profit' }], more: [{ href: '/p', label: 'Payments', icon: Star, active: false }] },
];

it('matches label, keywords, group name and "More" links; every word must match', () => {
  expect(matchNav(sections, 'marg').map((h) => h.item.href)).toEqual(['/m']);
  expect(matchNav(sections, 'PROFIT').map((h) => h.item.href)).toEqual(['/m']);
  expect(matchNav(sections, 'money').map((h) => h.item.href)).toEqual(['/m', '/p']);
  expect(matchNav(sections, 'money pay').map((h) => [h.item.href, h.group])).toEqual([['/p', 'Money']]);
  expect(matchNav(sections, '   ')).toEqual([]);
  expect(matchNav(sections, 'nothing')).toEqual([]);
});
