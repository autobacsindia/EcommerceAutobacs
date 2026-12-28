/** Plain-words labels and colours for listing and account statuses. */
import { View } from 'react-native';
import type { Availability, ListingStatus } from '../api';
import { colors, font, radius, themed } from '../theme';
import { Text } from '../ui/selectable';

export const LISTING_STATUS: Record<ListingStatus, { label: string; fg: string; bg: string; explain: string }> = {
  draft: { label: 'Draft', get fg() { return colors.ink2; }, get bg() { return colors.page; }, explain: 'Only you can see this. Send it for check when it is ready.' },
  submitted: { label: 'Waiting for check', get fg() { return colors.blue; }, get bg() { return colors.blueSoft; }, explain: 'Our procurement team is checking this product. You will see the result here.' },
  changes_requested: { label: 'Needs a fix', get fg() { return colors.gold; }, get bg() { return colors.goldSoft; }, explain: 'Procurement asked for a change. Read the note, edit, and send it again.' },
  live: { label: 'Live', get fg() { return colors.green; }, get bg() { return colors.greenSoft; }, explain: 'Customers can buy this on autobacsindia.com. Keep the stock status right.' },
  rejected: { label: 'Rejected', get fg() { return colors.red; }, get bg() { return colors.redSoft; }, explain: 'We cannot list this product. The note says why.' },
  withdrawn: { label: 'Withdrawn', get fg() { return colors.muted; }, get bg() { return colors.page; }, explain: 'You took this back. Edit it and send it for check again any time.' },
};

export const AVAILABILITY: Record<Availability, { label: string; short: string; fg: string; bg: string }> = {
  in: { label: 'In stock', short: 'In', get fg() { return colors.green; }, get bg() { return colors.greenSoft; } },
  low: { label: 'Low stock', short: 'Low', get fg() { return colors.gold; }, get bg() { return colors.goldSoft; } },
  out: { label: 'Out of stock', short: 'Out', get fg() { return colors.red; }, get bg() { return colors.redSoft; } },
};

export function StatusChip({ status }: { status: ListingStatus }) {
  const s = LISTING_STATUS[status];
  return (
    <View style={[styles.chip, { backgroundColor: s.bg }]}>
      <View style={[styles.dot, { backgroundColor: s.fg }]} />
      <Text style={[styles.text, { color: s.fg }]}>{s.label}</Text>
    </View>
  );
}

const styles = themed(() => ({
  chip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.pill },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: 6 },
  text: { fontFamily: font.bold, fontSize: 12 },
}));
