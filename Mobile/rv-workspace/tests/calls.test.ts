import { callbackDoneLine, callbackOwnerLine, callListPath, talkTime, urgencyLine, whoLine, type CallRow } from '../src/lib/calls';

const cb = (over: Partial<CallRow['callback']> = {}): Pick<CallRow, 'callback'> => ({
  callback: { needed: false, owner: null, doneAt: null, doneByName: '', how: null, ...over },
});

describe('calls list address', () => {
  test('status only on All calls; person only for those who see everyone', () => {
    expect(callListPath({ view: 'callback', status: 'missed', agent: 'u1' }, false)).toBe('/staff/calls?view=callback');
    expect(callListPath({ view: 'calls', status: 'missed' }, false)).toBe('/staff/calls?view=calls&status=missed');
    expect(callListPath({ view: 'calls', status: '', agent: 'u1', cursor: 'c9' }, true)).toBe('/staff/calls?view=calls&agent=u1&cursor=c9');
  });
});

describe('call wording (same as RV web)', () => {
  test('talk time', () => {
    expect(talkTime(0)).toBe('');
    expect(talkTime(45)).toBe('45 s');
    expect(talkTime(120)).toBe('2 min');
    expect(talkTime(185)).toBe('3 min 5 s');
    expect(talkTime(Number.NaN)).toBe('');
  });
  test('who took it', () => {
    expect(whoLine({ agent: { id: '1', name: 'Anu' }, agentPhone: null, status: 'answered' })).toBe('Answered by Anu');
    expect(whoLine({ agent: { id: '1', name: 'Anu' }, agentPhone: null, status: 'missed' })).toBe('Rang Anu');
    expect(whoLine({ agent: null, agentPhone: '+9198', status: 'missed' })).toMatch(/no panel login/);
    expect(whoLine({ agent: null, agentPhone: null, status: 'missed' })).toBe('Hung up before anyone was rung');
    expect(whoLine({ agent: null, agentPhone: null, rungCount: 4, status: 'missed' })).toBe('Rang 4 people, nobody answered');
    expect(whoLine({ agent: null, agentPhone: null, rungCount: 4, status: 'answered' })).toBe('Answered, but Exotel did not say by whom');
    expect(whoLine({ agent: null, agentPhone: null, status: 'ringing' })).toBe('');
  });
  test('call-back lines', () => {
    expect(callbackOwnerLine(cb({ needed: true }))).toBe('To call back — anyone in sales');
    expect(callbackOwnerLine(cb({ needed: true, owner: { id: '1', name: 'Anu' } }))).toBe('To call back — Anu');
    expect(callbackOwnerLine(cb())).toBe('');
    expect(callbackDoneLine(cb({ how: 'button', doneByName: 'Anu' }))).toBe('Called back by Anu');
    expect(callbackDoneLine(cb({ how: 'answered_later' }))).toBe('They got through later');
    expect(callbackDoneLine(cb({ needed: true, how: 'button' }))).toBe('');
    expect(callbackDoneLine(cb({ how: 'called_again' }))).toMatch(/rang again/);
    expect(urgencyLine(cb({ needed: true, attempts: 3, late: true }))).toBe('They tried 3 times · Call back is late');
    expect(urgencyLine(cb({ needed: true }))).toBe('');
    expect(urgencyLine(cb({ attempts: 3, late: true }))).toBe('');
  });
});
