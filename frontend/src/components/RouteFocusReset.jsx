import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';

/** How long a new page is given to paint its title before the focus is left on `<main>`. */
export const HEADING_WAIT_MS = 10000;

/**
 * Not the title of the page being left: a lazy route that suspends outside a transition
 * keeps the old page in the document, hidden by React with `display: none`.
 */
const shown = (element, main) => {
  for (let el = element; el && el !== main; el = el.parentElement) {
    if (el.style.display === 'none') return false;
  }
  return true;
};

/**
 * Hands the focus from `<main>` to the page's `<h1>` as soon as there is one, unless it has
 * been put somewhere else meanwhile (a new card, a notice, a field). Returns how to stop
 * waiting.
 */
function focusHeading(main) {
  let timer;
  let observer;
  const stop = () => {
    observer?.disconnect();
    clearTimeout(timer);
  };
  const attempt = () => {
    const heading = [...main.querySelectorAll('h1')].find((h1) => shown(h1, main));
    if (!heading) return false;
    const active = document.activeElement;
    if (active === main || active === document.body) {
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
    return true;
  };
  if (attempt()) return stop;
  observer = new MutationObserver(() => {
    if (attempt()) stop();
  });
  observer.observe(main, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style'],
  });
  timer = setTimeout(stop, HEADING_WAIT_MS);
  return stop;
}

/**
 * On every route change (but not the initial mount), scroll to the top and move the focus to
 * the new page: to `<main>` at once, so it is not lost, and to the page's `<h1>` when it is
 * there, so a screen reader says which page this is (a page loading its data has no title
 * yet, and `<main>` alone is read as empty).
 *
 * The initial mount is skipped on purpose: stealing focus into `<main>` on load
 * would make the skip link — which precedes `<main>` — unreachable by the first
 * forward Tab, defeating its purpose. On a fresh load focus stays at the top so
 * the skip link is the first tab stop.
 *
 * A navigation carrying `state.keepFocus` (the network filter's) leaves focus and scroll
 * alone, unless it is a return to a history entry (`POP`); the path is still remembered.
 */
export default function RouteFocusReset() {
  const { pathname, state } = useLocation();
  const navigationType = useNavigationType();
  // Seed with the initial path so the first mount is a no-op. Comparing the
  // path (rather than a "first render" boolean) is also robust to StrictMode's
  // double effect-invocation in dev, which re-runs the effect with the same
  // path and would otherwise defeat a boolean guard.
  const prevPath = useRef(pathname);
  // The wait for the title outlives the effect that started it: a page may rewrite its own
  // history entry (same path, new state) before it has anything to show.
  const stopWaiting = useRef(() => {});
  useEffect(() => () => stopWaiting.current(), []);
  useEffect(() => {
    if (prevPath.current === pathname) return;
    prevPath.current = pathname;
    stopWaiting.current();
    // A move that is only the same page showing another slice of itself (a network's
    // filter by dinamizador) asks to keep the reader where they are: the button they
    // pressed keeps the focus and the list does not jump to the top.
    // Not when coming *back* to such an entry (Back, Forward): the state travels with
    // the history entry, and the page being returned to is a different place to arrive at.
    if (state?.keepFocus && navigationType !== 'POP') return;
    const main = document.getElementById('main');
    if (main) main.focus({ preventScroll: true });
    // The page changes with a jump, not a glide: `html` smooths scrolling for the footer's
    // "Back to top" anchor, and a page change must not inherit that.
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    if (main) stopWaiting.current = focusHeading(main);
  }, [pathname, state, navigationType]);
  return null;
}
