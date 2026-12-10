/**
 * The URL parameters the sign-in and sign-up screens understand, as the server
 * page hands them to the client form.
 *
 * They are passed RAW. The form still sanitises each one exactly as before
 * (`safeInternalPath` for `redirect`, `getOffer` for `offer`, a fixed message map
 * for `reason`) — these arrive from a URL anyone can type, so nothing here is
 * trusted or echoed.
 */
export interface AuthPageParams {
  reason?: string;
  redirect?: string;
  offer?: string;
}

type RawSearchParams = Record<string, string | string[] | undefined>;

/** `?a=1&a=2` reaches a page as an array; the forms read the first value, as `URLSearchParams.get` did. */
function first(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && v !== '' ? v : undefined;
}

export function pickAuthPageParams(raw: RawSearchParams | undefined): AuthPageParams {
  return {
    reason: first(raw?.reason),
    redirect: first(raw?.redirect),
    offer: first(raw?.offer),
  };
}
