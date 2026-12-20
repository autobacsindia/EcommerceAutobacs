import { FOLLOW_UP_TABS, itemsLine, projectTabOf, rescueStatusLine, subOf, tabOf, type RescueRow } from '../src/lib/followUps';
import { LEAD_SOURCES } from '../src/lib/leads';

describe('follow-up tabs (RV web followUpTabs.ts)', () => {
  test('unknown tab → the first; a tab with parts picks its first part', () => {
    expect(tabOf('nope').key).toBe('waplify');
    expect(subOf(tabOf('waplify'), null)).toBeNull();
    expect(subOf(tabOf('website'), null)?.key).toBe('rescue');
    expect(subOf(tabOf('website'), 'cart')?.source).toBe('cart_abandoned');
    expect(subOf(tabOf('website'), 'bogus')?.key).toBe('rescue');
  });
  test('every lead source a tab asks for is one the Leads tab already knows', () => {
    const known = new Set(LEAD_SOURCES.map((s) => s.value));
    const asked = FOLLOW_UP_TABS.flatMap((t) => (t.subs ?? []).map((s) => s.source).filter(Boolean));
    for (const s of asked) expect(known).toContain(s);
  });
  test('project tab on the Meta sheet', () => {
    expect(projectTabOf([{ name: 'Leads' }, { name: 'Project Enquiries ' }])).toBe('Project Enquiries ');
    expect(projectTabOf([{ name: 'Leads' }])).toBe('');
    expect(projectTabOf(undefined)).toBe('');
  });
});

describe('checkout rescue wording', () => {
  const when = () => 'Today, 4:30 pm';
  test('items line', () => {
    expect(itemsLine([{ name: 'Rack', variant: 'Large', quantity: 1 }, { name: 'Bar', variant: null, quantity: 2 }])).toBe('Rack (Large), Bar × 2');
    expect(itemsLine([])).toBe('');
  });
  test('status of the last link', () => {
    expect(rescueStatusLine(null, when)).toEqual({ text: 'Not messaged yet', tone: 'bad' });
    expect(rescueStatusLine({ state: 'failed', at: 'x', byName: 'Anu', note: 'Out of stock' }, when).text).toBe('Last try by Anu did not make a link: Out of stock');
    expect(rescueStatusLine({ state: 'creating', at: 'x', byName: 'Anu', total: null, sends: 0, nextAt: null, message: null }, when).text).toBe('Anu is sending a link…');
    const ready: RescueRow['rescue'] = { state: 'ready', at: 'x', byName: 'Anu', total: 6400, sends: 1, nextAt: null, message: { status: 'delivered', words: 'Delivered', error: null, at: 'x' } };
    expect(rescueStatusLine(ready, when).text).toBe('Link for ₹6,400 sent by Anu, Today, 4:30 pm · Delivered');
  });
});
