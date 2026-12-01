import { createContext, useContext } from 'react';
import type { LiveState } from './useChatLive';

/** Is the live feed connected? (A small "Connecting…" line shows when it is not.) */
export const LiveContext = createContext<LiveState>('connecting');
export const useLiveState = () => useContext(LiveContext);
