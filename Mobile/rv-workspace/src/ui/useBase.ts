import { useState } from 'react';

/**
 * The saved record a form started from, held still while someone is typing.
 * Queries read again in the background (coming back to the app, another card's
 * save); without this the form's old values would count as changes against the
 * newer copy, and the "someone else changed this" check would see nothing.
 */
export function useBase<T>(live: T, editing: boolean): T {
  const [base, setBase] = useState<T>(live);
  if (!editing && base !== live) setBase(live);
  return editing ? base : live;
}
