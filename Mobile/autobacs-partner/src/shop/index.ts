/** Which Carkart API the screens use: the demo one only in a development build (src/api/index.ts). */
import { IS_MOCK } from '../api';
import { realShopApi } from './api';
import { mockShopApi } from './mock';
import type { ShopApi } from './types';

export const shop: ShopApi = IS_MOCK ? mockShopApi : realShopApi;
export * from './types';
