/**
 * A parcel line that carries ONE supplier's part of an item bought from several
 * suppliers (backend: Order.shipments[].lines[].partId). Each supplier ships its part
 * in its own parcel, so the same item appears in two parcels — this names which part.
 */
export interface ParcelPartFields {
  partId?: string | null;
  partNo?: number | null;
  partCount?: number | null;
  partWhat?: string | null;
}

/** "Part 1 of 2 · Comfort Shackles", or null for an ordinary (whole-item) line. */
export function parcelPartLabel(line: ParcelPartFields): string | null {
  if (!line.partId) return null;
  const no = line.partNo && line.partCount ? `Part ${line.partNo} of ${line.partCount}` : line.partNo ? `Part ${line.partNo}` : 'Part';
  return line.partWhat ? `${no} · ${line.partWhat}` : no;
}
