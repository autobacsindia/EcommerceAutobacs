/** Each guide icon (lib/workflows/types.ts) as the app's own icon set. */
import type { WorkflowIcon } from '../lib/workflows/types';
import type { IconName } from '../ui';

export const WORKFLOW_ICONS: Record<WorkflowIcon, IconName> = {
  approve: 'shield-checkmark-outline', bank: 'business-outline', bell: 'notifications-outline', book: 'book-outline', box: 'cube-outline', bug: 'bug-outline',
  calculator: 'calculator-outline', calendar: 'calendar-outline', car: 'car-outline', cart: 'cart-outline', chart: 'bar-chart-outline', chat: 'chatbubble-outline',
  check: 'checkmark-circle-outline', clock: 'time-outline', coins: 'cash-outline', coupon: 'pricetags-outline', decide: 'git-branch-outline', edit: 'create-outline',
  eye: 'eye-outline', factory: 'business-outline', file: 'document-text-outline', flame: 'flame-outline', flag: 'flag-outline', gift: 'gift-outline', globe: 'globe-outline',
  hand: 'hand-left-outline', handshake: 'people-circle-outline', home: 'home-outline', image: 'image-outline', inbox: 'file-tray-outline', lock: 'lock-closed-outline',
  list: 'list-outline', mail: 'mail-outline', map: 'map-outline', megaphone: 'megaphone-outline', money: 'cash-outline', move: 'swap-horizontal-outline', pause: 'pause-outline',
  phone: 'call-outline', plus: 'add-circle-outline', qr: 'qr-code-outline', receipt: 'receipt-outline', refund: 'arrow-undo-circle-outline', repeat: 'repeat-outline',
  return: 'return-down-back-outline', rocket: 'rocket-outline', search: 'search-outline', send: 'send-outline', settings: 'settings-outline', shield: 'shield-outline',
  star: 'star-outline', switch: 'toggle-outline', tag: 'pricetag-outline', target: 'locate-outline', trophy: 'trophy-outline', truck: 'bus-outline', upload: 'cloud-upload-outline',
  user: 'person-outline', users: 'people-outline', video: 'videocam-outline', wallet: 'wallet-outline', warn: 'warning-outline',
};
