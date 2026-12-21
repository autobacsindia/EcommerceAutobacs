/** The server's own words when it refused, else `fallback`. */
export const chatErrorText = (e: unknown, fallback: string): string =>
  (e as { rawData?: { message?: string } })?.rawData?.message || fallback;
