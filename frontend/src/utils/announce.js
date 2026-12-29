/**
 * Says something to a screen reader without painting it. `Announcer` (mounted once in `App`)
 * is who writes it into its live region; with no `Announcer` on screen the message is lost.
 *
 * `message` is a string, or a function returning one that is called when it is written: a
 * page may still be changing language at the moment it asks (`useCollectionLanguage`).
 */

/** The wait before a message is written, so that a focus moved at the same time is read first. */
export const ANNOUNCE_DELAY_MS = 500;

const listeners = new Set();

export function announce(message) {
  listeners.forEach((listener) => listener(message));
}

export function onAnnounce(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
