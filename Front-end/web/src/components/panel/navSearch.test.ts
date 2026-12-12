import { keywordsFor, pageKey, searchNav, typoDistance, type SearchableNavSection } from './navSearch';
import { HR_NAV_GROUPS } from '@/components/hr/HrLayoutClient';

type Item = { href: string; label: string; keywords?: string };
const hrefs = (sections: SearchableNavSection<Item>[], q: string) => searchNav(sections, q).map((h) => h.item.href);

const team: SearchableNavSection<Item>[] = [
  { items: [{ href: '/team', label: 'Dashboard' }, { href: '/team/tasks', label: 'Tasks' }] },
  { title: 'To do today', items: [{ href: '/team/approvals', label: 'Waiting for approval' }, { href: '/team/refunds', label: 'Refunds' }] },
  { title: 'Other', items: [{ href: '/team/payments', label: 'Payments' }], more: [{ href: '/team/help', label: 'Help' }, { href: '/team/members', label: 'My team' }] },
];

const hr: SearchableNavSection<Item>[] = HR_NAV_GROUPS.map((g) => ({ title: g.title, items: [...g.items] }));

describe('pageKey', () => {
  it('names a page by its path inside the panel, so admin, team and marketing copies share words', () => {
    expect(pageKey('/admin/refunds')).toBe('refunds');
    expect(pageKey('/team/refunds')).toBe('refunds');
    expect(pageKey('/team/marketing/coupons')).toBe('coupons');
    expect(pageKey('/team/orders/delivered/')).toBe('orders/delivered');
    expect(pageKey('/admin')).toBe('');
    expect(pageKey('/team')).toBe('');
    expect(pageKey('/hr/payroll')).toBe('/hr/payroll');
  });
  it('joins a link\'s own words with the shared ones', () => {
    expect(keywordsFor({ href: '/admin/refunds', label: 'Refunds', keywords: 'old name' })).toMatch(/^old name .*money back/);
    expect(keywordsFor({ href: '/nowhere', label: 'X' })).toBe('');
  });
});

describe('typoDistance', () => {
  it('counts one typo for a wrong, missing, extra or swapped letter', () => {
    expect(typoDistance('refund', 'refund')).toBe(0);
    expect(typoDistance('refnd', 'refund')).toBe(1);
    expect(typoDistance('reffund', 'refund')).toBe(1);
    expect(typoDistance('rfeund', 'refund')).toBe(1);
    expect(typoDistance('refumd', 'refund')).toBe(1);
  });
});

describe('searchNav', () => {
  it('ignores case and finds links folded under "More"', () => {
    expect(hrefs(team, 'REFUNDS')).toEqual(['/team/refunds']);
    expect(hrefs(team, 'help')).toEqual(['/team/help']);
    expect(hrefs(team, 'my team')).toEqual(['/team/members']);
  });

  it('matches plain extra words: "salary" finds Payroll, "money back" finds Refunds', () => {
    expect(hrefs(hr, 'salary')).toEqual(['/hr/payroll']);
    expect(hrefs(team, 'money back')).toEqual(['/team/refunds']);
    expect(hrefs(hr, 'holiday')).toEqual(expect.arrayContaining(['/hr/leave', '/hr/leave-types']));
  });

  it('forgives small typos in longer words, but not in short ones', () => {
    expect(hrefs(team, 'refnd')).toEqual(['/team/refunds']);
    expect(hrefs(team, 'approvl')).toEqual(['/team/approvals']);
    expect(hrefs(hr, 'attendence')[0]).toBe('/hr');
    expect(hrefs(hr, 'payrol')).toEqual(['/hr/payroll']);
    // Three letters must be typed right: "tsk" is not Tasks.
    expect(hrefs(team, 'tsk')).toEqual([]);
    expect(hrefs(team, 'xyzzy')).toEqual([]);
  });

  it('every typed word must match, and a name match ranks above a synonym', () => {
    // "attendance" is in the label of Today's attendance and only in the words of others.
    const hits = hrefs(hr, 'attendance');
    expect(hits[0]).toBe('/hr');
    expect(hits).toEqual(expect.arrayContaining(['/hr/rules', '/hr/late-early']));
    expect(hrefs(hr, 'attendance report')).toEqual(['/hr/late-early']);
  });

  it('says which group a hit is in, and lists a page given twice only once', () => {
    const twice: SearchableNavSection<Item>[] = [
      { title: 'Orders', items: [{ href: '/team/returns', label: 'Returns' }] },
      { title: 'Again', items: [{ href: '/team/returns', label: 'Returns' }] },
    ];
    expect(searchNav(twice, 'return')).toEqual([{ item: { href: '/team/returns', label: 'Returns' }, group: 'Orders' }]);
  });

  it('an empty or blank box finds nothing (the normal menu shows)', () => {
    expect(searchNav(team, '')).toEqual([]);
    expect(searchNav(team, '   ')).toEqual([]);
  });
});
