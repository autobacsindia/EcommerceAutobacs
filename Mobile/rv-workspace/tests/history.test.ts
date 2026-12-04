import { historyIcon, historyText } from '../src/lib/history';

const h = (action: string, from = '', to = '') => ({ at: '2026-12-03T10:00:00Z', by: 'Priya', action, from, to });

describe('historyText', () => {
  test('known actions read like RV web', () => {
    expect(historyText(h('status', 'To do', 'Done'))).toBe('moved it from To do to Done');
    expect(historyText(h('due', 'none', '2026-12-04 17:00'))).toBe('changed the due date from none to Fri 4 Dec 17:00');
    expect(historyText(h('checked', '', 'Fit covers'))).toBe('ticked “Fit covers”');
  });
  test('an action the app does not know yet still reads', () => {
    expect(historyText(h('time_logged', '', '2h'))).toBe('time logged: 2h');
    expect(historyIcon('time_logged')).toBe('ellipse');
    expect(historyIcon('check_added')).toBe('checkbox');
  });
});
