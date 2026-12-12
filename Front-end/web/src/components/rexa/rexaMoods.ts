/**
 * Rexa's faces and body, by what she is doing and which outfit she is in.
 *
 * Two looks: her regular jacket, and the Santa hat she wears while the store's
 * Christmas theme is live (admin festival switch, inside its dates). The look
 * is chosen by useRexaLook(); nothing here decides it. Faces are small webp
 * squares (~6 KB); the Christmas body is four turn-around views (front,
 * three-quarter, side, back) that RexaDancer flips through to spin her in 3D.
 */
export type RexaMood =
  | 'greeting' | 'idle' | 'thinking' | 'looking' | 'happy' | 'sorry' | 'oh' | 'cool' | 'laugh'
  | 'wow' | 'sass' | 'meh' | 'mad';

export type RexaLook = 'regular' | 'christmas';

/** Regular look. It has 9 drawn faces; the newer moods borrow the closest one. */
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
  wow: '/images/rexa/oh.webp',
  sass: '/images/rexa/wink.webp',
  meh: '/images/rexa/neutral.webp',
  mad: '/images/rexa/thinking.webp',
};

const XMAS = '/images/rexa/xmas';

/** Santa-hat look: a drawn face for every mood. */
export const XMAS_MOOD_IMAGE: Record<RexaMood, string> = {
  greeting: `${XMAS}/wink.webp`,
  idle: `${XMAS}/neutral.webp`,
  thinking: `${XMAS}/thinking.webp`,
  looking: `${XMAS}/looking.webp`,
  happy: `${XMAS}/happy.webp`,
  sorry: `${XMAS}/sorry.webp`,
  oh: `${XMAS}/oh.webp`,
  cool: `${XMAS}/cool.webp`,
  laugh: `${XMAS}/laugh.webp`,
  wow: `${XMAS}/wow.webp`,
  sass: `${XMAS}/sass.webp`,
  meh: `${XMAS}/meh.webp`,
  mad: `${XMAS}/mad.webp`,
};

export const MOOD_LABEL: Record<RexaMood, string> = {
  greeting: 'Rexa winking hello',
  idle: 'Rexa',
  thinking: 'Rexa thinking',
  looking: 'Rexa looking it up',
  happy: 'Rexa smiling',
  sorry: 'Rexa concerned',
  oh: 'Rexa surprised',
  cool: 'Rexa in sunglasses',
  laugh: 'Rexa laughing',
  wow: 'Rexa excited',
  sass: 'Rexa raising an eyebrow',
  meh: 'Rexa unimpressed',
  mad: 'Rexa pretending to be cross',
};

export function moodImage(mood: RexaMood, look: RexaLook = 'regular'): string {
  return (look === 'christmas' ? XMAS_MOOD_IMAGE : MOOD_IMAGE)[mood];
}

export const REXA_FULL_IMAGE = '/images/rexa/full.webp';

/** One view of the Christmas turn-around. `flip` mirrors it for the other side. */
export type BodyFrame = { src: string; flip: boolean };

const front: BodyFrame = { src: `${XMAS}/front.webp`, flip: false };
const threeQuarter: BodyFrame = { src: `${XMAS}/three-quarter.webp`, flip: false };
const side: BodyFrame = { src: `${XMAS}/side.webp`, flip: false };
const back: BodyFrame = { src: `${XMAS}/back.webp`, flip: false };

/** A full 360° turn: front → her left → back → her right → front. */
export const XMAS_SPIN: readonly BodyFrame[] = [
  front,
  threeQuarter,
  side,
  back,
  { ...side, flip: true },
  { ...threeQuarter, flip: true },
  front,
];

/** Full-body picture at rest, by look. */
export function bodyImage(look: RexaLook): BodyFrame {
  return look === 'christmas' ? front : { src: REXA_FULL_IMAGE, flip: false };
}
