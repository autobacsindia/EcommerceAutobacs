import { ApiError } from '../api/client';
import { createMockShop } from './mockCore';

export const mockShopApi = createMockShop({
  fail: (message, status, code, extra) => new ApiError(message, status, code, extra),
  wait: () => new Promise((r) => setTimeout(r, 350)),
}).api;
