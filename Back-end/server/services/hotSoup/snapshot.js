/**
 * The one-minute shared read behind the hot-soup pages (items.js explains it), on
 * its own so that whatever finishes or moves an item can drop it without loading
 * every source. Per process: another replica shows the change within a minute.
 */
let snapshot = null; // { key, at: ms, promise }

export const currentSnapshot = () => snapshot;
export function setSnapshot(entry) { snapshot = entry; }
/** Forget it: the next view reads fresh. */
export function resetSoupSnapshot() { snapshot = null; }
