/**
 * Rexa's pictures — the website's own files (Front-end/web/public/images/rexa),
 * bundled so she shows instantly and offline. Regular look: 9 drawn faces (the
 * newer moods borrow the closest, as on the website). Christmas: a face per mood
 * plus the website's 3D waving clip for the welcome screen.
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

/** Santa Rexa waving: the website's own 4 s, 12 fps loop with a clear background (192×400). */
export const XMAS_WAVE = require('../../assets/rexa/xmas/intro.webp') as Asset;
/** Its first frame, for people who turn motion off. */
export const XMAS_WAVE_STILL = require('../../assets/rexa/xmas/intro-still.webp') as Asset;

export const MOOD_LABEL: Record<RexaMood, string> = {
  greeting: 'Rexa winking hello', idle: 'Rexa', thinking: 'Rexa thinking', looking: 'Rexa looking it up',
  happy: 'Rexa smiling', sorry: 'Rexa concerned', oh: 'Rexa surprised', cool: 'Rexa in sunglasses',
  laugh: 'Rexa laughing', wow: 'Rexa excited', sass: 'Rexa raising an eyebrow', meh: 'Rexa unimpressed',
  mad: 'Rexa pretending to be cross',
};
