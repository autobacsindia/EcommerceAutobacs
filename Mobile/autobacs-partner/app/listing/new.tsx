import { useLocalSearchParams } from 'expo-router';
import { ListingEditor } from '../../src/features/ListingEditor';

export default function NewListing() {
  const { barcode } = useLocalSearchParams<{ barcode?: string }>();
  // Only digits / letters from a scan: never trust a deep link to fill other fields.
  const code = typeof barcode === 'string' ? barcode.replace(/[^0-9A-Za-z-]/g, '').slice(0, 64) : undefined;
  return <ListingEditor barcode={code || undefined} />;
}
