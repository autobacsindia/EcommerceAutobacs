/** Rexa's faces (public/images/rexa, 192px webp, ~6 KB each) by what she is doing. */
export type RexaMood = 'greeting' | 'idle' | 'thinking' | 'looking' | 'happy' | 'sorry' | 'oh' | 'cool' | 'laugh';

export const MOOD_IMAGE: Record<RexaMood, string> = {
  greeting: '/images/rexa/wink.webp',
  idle: '/images/rexa/neutral.webp',
  thinking: '/images/rexa/thinking.webp',
  looking: '/images/rexa/looking.webp',
  happy: '/images/rexa/happy.webp',
  sorry: '/images/rexa/sorry.webp',
  oh: '/images/rexa/oh.webp',
  cool: '/images/rexa/cool.webp',
  laugh: '/images/rexa/laugh.webp',
};

export const MOOD_LABEL: Record<RexaMood, string> = {
  greeting: 'Rexa winking hello',
  idle: 'Rexa',
  thinking: 'Rexa thinking',
  looking: 'Rexa looking it up',
  happy: 'Rexa smiling',
  sorry: 'Rexa surprised',
  oh: 'Rexa surprised',
  cool: 'Rexa in sunglasses',
  laugh: 'Rexa laughing',
};

export const REXA_FULL_IMAGE = '/images/rexa/full.webp';
