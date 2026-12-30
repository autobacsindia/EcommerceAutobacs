/** Pages joined into one list. A row that moved between two page loads is shown once. */
export function joinPages<T extends { id: string }>(pages: { items?: T[] }[] | undefined): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const p of pages ?? []) {
    for (const row of p.items ?? []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      out.push(row);
    }
  }
  return out;
}
