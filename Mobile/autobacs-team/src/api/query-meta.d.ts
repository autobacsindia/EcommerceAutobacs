import '@tanstack/react-query';

/** `meta.haptic` on a mutation: true = tick on server-confirmed success, false = background write (no buzz on failure). */
declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: { haptic?: boolean };
  }
}
