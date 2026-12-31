/** Another clock on the device: the calendar keeps India time and says the local time beside it. */
import { elsewhere, hereText } from './zone';

const real = Date.prototype.getTimezoneOffset;
afterEach(() => { Date.prototype.getTimezoneOffset = real; });
it('says nothing on India time, and only then', () => {
  Date.prototype.getTimezoneOffset = () => -330;
  expect([elsewhere('2026-12-28'), hereText('2026-12-28', '11:00')]).toEqual([false, '']);
  Date.prototype.getTimezoneOffset = () => 0;
  expect(elsewhere('2026-12-28')).toBe(true);
  expect(hereText('2026-12-28', '11:00')).toMatch(/where you are$/);
  expect(hereText('2026-12-28', null)).toBe('');
});
