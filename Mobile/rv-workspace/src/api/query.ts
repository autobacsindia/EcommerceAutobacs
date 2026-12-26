/** `base?a=1&b=2`, leaving out empty values. */
export function withQuery(base: string, params: Record<string, string | null | undefined>): string {
  const q = Object.entries(params).filter((e): e is [string, string] => !!e[1]).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return q ? `${base}?${q}` : base;
}
