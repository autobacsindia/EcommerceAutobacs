/**
 * Responsive sizes. Phones use the full width; tablets and landscape get a
 * centred column (a chat list 1000 points wide is hard to read) and bubbles
 * capped in points instead of a percentage of a huge screen.
 */
import { useWindowDimensions } from 'react-native';

export const TABLET_MIN_WIDTH = 700;
const COLUMN_MAX = 760;
const BUBBLE_MAX = 520;

export type Layout = { width: number; tablet: boolean; columnWidth: number; bubbleMax: number; fontScale: number };

export function layoutFor(width: number, fontScale = 1): Layout {
  const tablet = width >= TABLET_MIN_WIDTH;
  const columnWidth = tablet ? Math.min(width, COLUMN_MAX) : width;
  // 82% of the column on phones (WhatsApp's look); larger text gets a little more room.
  const share = fontScale > 1.2 ? 0.88 : 0.82;
  return { width, tablet, columnWidth, bubbleMax: Math.min(Math.round(columnWidth * share), BUBBLE_MAX), fontScale };
}

export function useLayout(): Layout {
  const { width, fontScale } = useWindowDimensions();
  return layoutFor(width, fontScale);
}
