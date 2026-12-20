import { onDutyWhen, validateOnDuty, type OnDutyDraft } from '../src/lib/onDutyForm';

const draft = (over: Partial<OnDutyDraft> = {}): OnDutyDraft => ({
  from: '2026-12-04', to: '2026-12-04', session: 'full', place: '', reason: 'Installation for a customer', ...over,
});

describe('on-duty form validation', () => {
  test('a good full day becomes the API body (no empty place sent)', () => {
    expect(validateOnDuty(draft())).toEqual({
      ok: true, input: { from: '2026-12-04', to: '2026-12-04', session: 'full', reason: 'Installation for a customer' },
    });
    const withPlace = validateOnDuty(draft({ place: '  Kakkanad ' }));
    expect(withPlace.ok && withPlace.input.place).toBe('Kakkanad');
  });

  test('a half day is for one date only', () => {
    const r = validateOnDuty(draft({ to: '2026-12-05', session: 'first_half' }));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors.session).toMatch(/one date/);
    expect(validateOnDuty(draft({ session: 'second_half' })).ok).toBe(true);
  });

  test('needs a reason and sane dates', () => {
    expect(!validateOnDuty(draft({ reason: ' a ' })).ok).toBe(true);
    const back = validateOnDuty(draft({ to: '2026-12-01' }));
    expect(!back.ok && back.errors.to).toBeTruthy();
    expect(!validateOnDuty(draft({ from: '2026-02-30' })).ok).toBe(true);
  });

  test('when-text', () => {
    const f = (d: string) => d.slice(8);
    expect(onDutyWhen({ from: '2026-12-04', to: '2026-12-04', session: 'full' }, f)).toBe('04');
    expect(onDutyWhen({ from: '2026-12-04', to: '2026-12-06', session: 'full' }, f)).toBe('04 – 06');
    expect(onDutyWhen({ from: '2026-12-04', to: '2026-12-04', session: 'first_half' }, f)).toBe('04 (first half)');
  });
});
