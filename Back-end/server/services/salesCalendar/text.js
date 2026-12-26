/** Reading what a person typed into a calendar form. */
import { fail } from './access.js';

const checked = (raw, max, label, tidy) => {
  if (raw != null && typeof raw !== 'string') throw fail(`${label} must be text.`);
  const s = tidy(String(raw ?? '')).trim();
  if (s.length > max) throw fail(`Keep ${label.toLowerCase()} under ${max} characters.`);
  return s;
};
export const oneLine = (raw, max, label) => checked(raw, max, label, (s) => s.replace(/\s+/g, ' '));
export const longText = (raw, max, label) => checked(raw, max, label, (s) => s.replace(/\r\n/g, '\n'));
export const oneOf = (raw, values, message) => { if (!values.includes(raw)) throw fail(message); return raw; };
