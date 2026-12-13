/**
 * expo-image that downloads the CDN's right-sized copy for a slot `size`
 * points wide (see imageUrl.ts), falling back to the original on a 404.
 * Everything else passes straight through to expo-image.
 */
import { Image, type ImageProps } from 'expo-image';
import { useSizedImage } from './useSizedImage';

export function SizedImage({ uri, size, ...rest }: Omit<ImageProps, 'source'> & { uri?: string | null; size: number }) {
  const img = useSizedImage(uri, size);
  return <Image cachePolicy="memory-disk" recyclingKey={uri ?? undefined} {...rest} source={img.source} onError={img.onError} />;
}
