/**
 * Rexa's pictures — the website's own files (Front-end/web/public/images/rexa),
 * bundled so she shows instantly and offline. Regular look: 9 drawn faces (the
 * newer moods borrow the closest, as on the website). Christmas: a face per mood
 * plus four turn-around views for her spin.
 */
import type { RexaLook, RexaMood } from './rules';

/** A bundled image (Metro's require() gives back an asset number). */
type Asset = number;

const R = {
  cool: require('../../assets/rexa/cool.webp'),
  happy: require('../../assets/rexa/happy.webp'),
  laugh: require('../../assets/rexa/laugh.webp'),
  looking: require('../../assets/rexa/looking.webp'),
  neutral: require('../../assets/rexa/neutral.webp'),
  oh: require('../../assets/rexa/oh.webp'),
  sorry: require('../../assets/rexa/sorry.webp'),
  thinking: require('../../assets/rexa/thinking.webp'),
  wink: require('../../assets/rexa/wink.webp'),
};

const MOOD_IMAGE: Record<RexaMood, Asset> = {
  greeting: R.wink, idle: R.neutral, thinking: R.thinking, looking: R.looking, happy: R.happy,
  sorry: R.sorry, oh: R.oh, cool: R.cool, laugh: R.laugh, wow: R.oh, sass: R.wink, meh: R.neutral, mad: R.thinking,
};

const XMAS_MOOD_IMAGE: Record<RexaMood, Asset> = {
  greeting: require('../../assets/rexa/xmas/wink.webp'),
  idle: require('../../assets/rexa/xmas/neutral.webp'),
  thinking: require('../../assets/rexa/xmas/thinking.webp'),
  looking: require('../../assets/rexa/xmas/looking.webp'),
  happy: require('../../assets/rexa/xmas/happy.webp'),
  sorry: require('../../assets/rexa/xmas/sorry.webp'),
  oh: require('../../assets/rexa/xmas/oh.webp'),
  cool: require('../../assets/rexa/xmas/cool.webp'),
  laugh: require('../../assets/rexa/xmas/laugh.webp'),
  wow: require('../../assets/rexa/xmas/wow.webp'),
  sass: require('../../assets/rexa/xmas/sass.webp'),
  meh: require('../../assets/rexa/xmas/meh.webp'),
  mad: require('../../assets/rexa/xmas/mad.webp'),
};

export function moodImage(mood: RexaMood, look: RexaLook): Asset {
  return (look === 'christmas' ? XMAS_MOOD_IMAGE : MOOD_IMAGE)[mood];
}

export const REXA_FULL = require('../../assets/rexa/full.webp') as Asset;

export type BodyFrame = { src: Asset; key: string; flip: boolean };
const front: BodyFrame = { src: require('../../assets/rexa/xmas/front.webp'), key: 'front', flip: false };
const threeQuarter: BodyFrame = { src: require('../../assets/rexa/xmas/three-quarter.webp'), key: 'tq', flip: false };
const side: BodyFrame = { src: require('../../assets/rexa/xmas/side.webp'), key: 'side', flip: false };
const back: BodyFrame = { src: require('../../assets/rexa/xmas/back.webp'), key: 'back', flip: false };

/** A full 360° turn: front → her left → back → her right → front. */
export const XMAS_SPIN: readonly BodyFrame[] = [
  front, threeQuarter, side, back, { ...side, flip: true }, { ...threeQuarter, flip: true }, front,
];
export const XMAS_VIEWS: readonly BodyFrame[] = [front, threeQuarter, side, back];

export const MOOD_LABEL: Record<RexaMood, string> = {
  greeting: 'Rexa winking hello', idle: 'Rexa', thinking: 'Rexa thinking', looking: 'Rexa looking it up',
  happy: 'Rexa smiling', sorry: 'Rexa concerned', oh: 'Rexa surprised', cool: 'Rexa in sunglasses',
  laugh: 'Rexa laughing', wow: 'Rexa excited', sass: 'Rexa raising an eyebrow', meh: 'Rexa unimpressed',
  mad: 'Rexa pretending to be cross',
};
