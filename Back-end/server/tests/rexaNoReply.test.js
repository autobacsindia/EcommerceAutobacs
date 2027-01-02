/** When silence is the right answer, and when it never is (owner 2027-01-02). Pure rules. */
import { describe, it, expect } from '@jest/globals';
import { isAcknowledgement, asksSomething, noReplyNeeded, modelMayStaySilent } from '../services/rexa/noReplyNeeded.js';
import { INBOX_SEND_TEXT, INBOX_AUTO_TEXT } from '../services/rexa/inboxSendService.js';

const c = (text, extra = {}) => ({ dir: 'in', by: 'customer', type: 'text', text, state: 'answered', ...extra });
const ai = (text, extra = {}) => ({ dir: 'out', by: 'assistant', text, state: 'sent', ...extra });
const staff = (text, extra = {}) => ({ dir: 'out', by: 'staff', staffName: 'Arun', text, state: 'sent', ...extra });
const CLOSING = 'Arun has your request and will reply here with the details.';

describe('isAcknowledgement', () => {
  it.each([
    'Ok', 'ok.', 'OKKK', 'okay sir', 'Thanks', 'Thank you so much!', 'ok thanks bro', 'Sweet, thanks bro', 'Thanks for the update', 'sure', 'Noted', 'Hmm', '👍', '👍🏻👍🏻', 'ok 🙏',
    'Ok I will wait', 'Shari', 'sheri chetta', 'nanni', 'ശരി', 'ഓക്കേ ചേട്ടാ', 'theek hai bhai', 'accha ji', 'ठीक है', 'धन्यवाद सर', 'சரி', 'நன்றி அண்ணா',
  ])('%j is one', (t) => expect(isAcknowledgement(t)).toBe(true));

  it.each([
    'ok?', 'Ok, and what is the price?', 'ok and the price', 'ok but when', 'ok update', 'ok details', 'ok send', 'ok call me', 'ok waiting', 'yes', 'no', 'no thanks', 'ok not good',
    'hello', 'bro', '??', '👎', '😡', 'ok 😡', 'ok 2', 'thanks but it is broken', 'ok venda', 'ok kitna', 'ശരി വില എത്ര', '', null, '[x]',
  ])('%j is not', (t) => expect(isAcknowledgement(t)).toBe(false));
});

describe('asksSomething', () => {
  it.each(['Shall I book it?', 'Shall I ask our team to call you.', 'Please share your car model', 'Tell me which colour you like', 'Fitting venam alle?'])(
    '%j waits for an answer', (t) => expect(asksSomething(t)).toBe(true),
  );
  it.each([CLOSING, 'Thank you! Let me know if you need anything.', 'It is ₹19,800.\nhttps://shop.test/p?x=1', 'Our team will call you. Anything else I can help with?'])(
    '%j does not', (t) => expect(asksSomething(t)).toBe(false),
  );
});

describe('noReplyNeeded', () => {
  it('a first, second and third "ok" after our closing line', () => {
    const h = [c('Lift kit for Alturas?'), ai(CLOSING)];
    expect(noReplyNeeded(h, [c('Ok')])).toBe('closed');
    expect(noReplyNeeded([...h, c('Ok', { state: 'skipped' })], [c('Thanks')])).toBe('closed');
    expect(noReplyNeeded([...h, c('Ok'), c('Thanks')], [c('👍'), c('ok')])).toBe('closed');
  });

  it('"ok" is the answer when we asked, even if a second message followed the question', () => {
    expect(noReplyNeeded([c('Fit it in Kochi'), ai('Shall I ask the team to call you?')], [c('Ok')])).toBeNull();
    expect(noReplyNeeded([c('Fit it'), staff('Shall I book Saturday?'), staff('We open at 9.')], [c('ok')])).toBeNull();
  });

  it('a question answered earlier is not open again', () => {
    const h = [c('Fit it'), ai('Shall I ask the team to call you?'), c('Ok'), ai('Done, the team will call you.')];
    expect(noReplyNeeded(h, [c('ok')])).toBe('closed');
  });

  it('an "ok" with anything more is answered', () => {
    expect(noReplyNeeded([c('Rack?'), ai(CLOSING)], [c('Ok'), c('and what is the price')])).toBeNull();
    expect(noReplyNeeded([c('Rack?'), ai(CLOSING)], [c('ok', { type: 'image' })])).toBeNull();
  });

  it('a customer still waiting for a first answer is never met with silence', () => {
    expect(noReplyNeeded([ai(CLOSING), c('What is the price?', { state: 'failed' })], [c('ok')])).toBeNull();
    expect(noReplyNeeded([], [c('ok')])).toBeNull();
    // A reply that never went out, and Waplify's own welcome, are not something we said.
    expect(noReplyNeeded([c('Price?'), ai('₹100', { state: 'failed' })], [c('ok')])).toBeNull();
    expect(noReplyNeeded([c('Price?'), ai(INBOX_AUTO_TEXT, { by: 'system' })], [c('ok')])).toBeNull();
  });

  it('a salesperson wrote where we cannot read it: only they know', () => {
    expect(noReplyNeeded([c('Rack?'), staff(INBOX_SEND_TEXT)], [c('ok')])).toBe('unknown');
  });
});

describe('modelMayStaySilent', () => {
  const h = [c('Rack for Jimny?'), ai(CLOSING)];
  it.each(['Okay I will talk to my wife and come back', 'Noted, will visit on Saturday'])('%j may end the chat', (t) => expect(modelMayStaySilent(h, [c(t)])).toBe(true));
  it.each(['what is the price', 'Ok still waiting', 'ok but the box came damaged', 'send me photos', 'Kab aayega', 'so?'])('%j must be answered', (t) => expect(modelMayStaySilent(h, [c(t)])).toBe(false));
  it('never after a question of ours', () => expect(modelMayStaySilent([c('x'), ai('Which colour?')], [c('black is nice')])).toBe(false));
});
