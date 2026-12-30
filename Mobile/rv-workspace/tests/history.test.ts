import { historyIcon, historyText } from '../src/lib/history';

const h = (action: string, from = '', to = '') => ({ at: '2026-12-03T10:00:00Z', by: 'Priya', action, from, to });

describe('historyText', () => {
  test('known actions read like RV web', () => {
    expect(historyText(h('status', 'To do', 'Done'))).toBe('moved it from To do to Done');
    expect(historyText(h('due', 'none', '2026-12-04 17:00'))).toBe('changed the due date from none to Fri 4 Dec 17:00');
    expect(historyText(h('checked', '', 'Fit covers'))).toBe('ticked “Fit covers”');
  });
  test('start date, estimate, project and links read like RV web', () => {
    expect(historyText(h('estimate', 'none', '90'))).toBe('changed the time estimate from none to 1h 30m');
    expect(historyText(h('project', '', 'Hilux job'))).toBe('put it in the project Hilux job');
    expect(historyText(h('list', 'A', 'B'))).toBe('moved it from the list A to B');
    expect(historyText(h('link_added', 'waiting_on', 'T-9'))).toBe('linked it: waiting on T-9');
    expect(historyText(h('repeat', 'Every week', 'Never'))).toBe('stopped it repeating (was every week)');
    expect(historyText(h('start', 'none', '2026-12-04'))).toBe('changed the start date from none to Fri 4 Dec');
  });
  test('an action the app does not know yet still reads', () => {
    expect(historyText(h('time_logged', '', '2h'))).toBe('time logged: 2h');
    expect(historyIcon('time_logged')).toBe('ellipse');
    expect(historyIcon('check_added')).toBe('checkbox');
  });
});
