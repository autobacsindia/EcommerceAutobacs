/**
 * Google Meet calls in groups and spaces, the same as the website's Call button
 * (Front-end/web/src/components/chat/CallButton.tsx, meet.ts): the call happens
 * in Google Meet, the chat only carries the link. Pure: tests/meet.test.ts.
 */
import type { Channel } from '../api/types';

/** Where Google makes a new meeting for whoever opens it. */
export const NEW_MEET = 'https://meet.google.com/new';

/** The only kind of link the server accepts. */
const MEET_URL = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:\?[\w=&%.-]*)?$/;
export const isMeetLink = (url: string): boolean => MEET_URL.test(url.trim());

/** The message everyone gets, word for word what the website posts. */
export const callMessage = (url: string): string => `📞 Started a call — join here: ${url}`;

/** Groups and spaces use Meet; one-to-one chats call inside the app. */
export const usesMeet = (c: Pick<Channel, 'kind' | 'group'>): boolean => c.kind !== 'dm' || !!c.group;

/** Sharing `url`: does the chat's saved link have to change first? */
export const mustSaveLink = (c: Pick<Channel, 'meetUrl' | 'canSetMeet'>, url: string, keep: boolean): boolean =>
  keep && !!c.canSetMeet && url !== (c.meetUrl ?? null);
