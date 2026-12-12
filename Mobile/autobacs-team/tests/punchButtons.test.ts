import { punchButtons } from '../src/punch/actions';

describe('punchButtons: which Today button is the big one', () => {
  it('not clocked in → Clock in is big, nothing else', () => {
    expect(punchButtons(['in'], { left: 2 })).toEqual({ main: 'in', others: [] });
  });

  it('working with breaks left → Start a break is big, Clock out below', () => {
    expect(punchButtons(['break_start', 'out'], { left: 1 })).toEqual({ main: 'break_start', others: ['out'] });
  });

  it('no break limit set → Start a break is still big', () => {
    expect(punchButtons(['break_start', 'out'], null)).toEqual({ main: 'break_start', others: ['out'] });
  });

  it('on a break → End my break is big, Clock out below', () => {
    expect(punchButtons(['break_end', 'out'], { left: 1 })).toEqual({ main: 'break_end', others: ['out'] });
  });

  it('on the last break → End my break is still big', () => {
    expect(punchButtons(['break_end', 'out'], { left: 0 })).toEqual({ main: 'break_end', others: ['out'] });
  });

  it('every break used → Clock out is big, no break button', () => {
    expect(punchButtons(['break_start', 'out'], { left: 0 })).toEqual({ main: 'out', others: [] });
  });

  it('server allows only Clock out → Clock out is big', () => {
    expect(punchButtons(['out'], { left: 2 })).toEqual({ main: 'out', others: [] });
  });

  it('on a break the server will not let you clock out from → no small button', () => {
    expect(punchButtons(['break_end'], { left: 1 })).toEqual({ main: 'break_end', others: [] });
  });

  it('nothing allowed (day closed) → no buttons', () => {
    expect(punchButtons([], { left: 2 })).toEqual({ main: null, others: [] });
  });
});
