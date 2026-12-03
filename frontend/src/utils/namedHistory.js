import { UNSAFE_createBrowserHistory, parsePath, createPath } from 'react-router';
import { COLLECTION_PREFIXES, collectionPath } from './collectionPath';

/**
 * A history that shows the bar one address and the router another.
 *
 * The router always sees `/{kind}/{code}/…` (so no route, hook or test changes); the bar
 * shows `/c/<name>/…` whenever the registry knows the collection's name. Only what is
 * *visible* is translated: reading the location (name → route), and `push`, `replace`,
 * `createHref` and `createURL` (route → name). `encodeLocation` is not translated: the
 * router measures its matches and `NavLink`s with it against its own location (see the
 * comment on the method).
 */

const CANONICAL = new RegExp(`^/(?:${COLLECTION_PREFIXES.join('|')})/([A-Za-z0-9]{6})(/.*)?$`);
const NAMED = /^\/c\/([A-Za-z0-9-]+)(\/.*)?$/;

/** `code ⇄ name`, in memory. Names are lower case (the server normalizes them). */
export function createSlugRegistry() {
  const byCode = new Map(); // code -> { kind, slug }
  const bySlug = new Map(); // slug (current or alias) -> { code, kind }
  const listeners = new Set();
  return {
    slugOf: (code) => byCode.get(code)?.slug,
    collectionOf: (slug) => bySlug.get(String(slug).toLowerCase()),
    /** Learn a collection's current name (and, optionally, an older one that still resolves). */
    learn({ code, kind, slug, alias }) {
      if (!slug) return;
      const current = String(slug).toLowerCase();
      const known = byCode.get(code);
      if (known && known.slug === current && known.kind === kind && !alias) return;
      byCode.set(code, { kind, slug: current });
      bySlug.set(current, { code, kind });
      if (alias) bySlug.set(String(alias).toLowerCase(), { code, kind });
      listeners.forEach((fn) => fn());
    },
    /**
     * Forget a collection's current name: it has none any more. Only `code → name` goes,
     * so the bar and the links go back to the long address; the names it answered to stay
     * known as aliases, since the server keeps serving them.
     */
    forget(code) {
      if (!byCode.delete(code)) return;
      listeners.forEach((fn) => fn());
    },
    reset() {
      byCode.clear();
      bySlug.clear();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export function createNamedHistory(registry, options = {}) {
  const inner = UNSAFE_createBrowserHistory({ v5Compat: true, ...options });

  // canonical -> what the bar shows
  const toVisible = (pathname) => {
    const m = CANONICAL.exec(pathname);
    const slug = m && registry.slugOf(m[1]);
    return slug ? `/c/${slug}${m[2] || ''}` : pathname;
  };
  // what the bar shows -> canonical
  const toCanonical = (pathname) => {
    const m = NAMED.exec(pathname);
    const found = m && registry.collectionOf(m[1]);
    return found ? collectionPath(found.code, found.kind, m[2] || '') : pathname;
  };
  const mapTo = (to, fn) => {
    if (typeof to === 'string') {
      const { pathname, search = '', hash = '' } = parsePath(to);
      return createPath({ pathname: fn(pathname ?? ''), search, hash });
    }
    return { ...to, pathname: fn(to.pathname ?? '') };
  };
  const canonicalLocation = () => {
    const location = inner.location;
    return { ...location, pathname: toCanonical(location.pathname) };
  };

  let listener = null;
  // The pathname the router was last given. The router is told again only when what it
  // should be reading is not what it was given (a name it could not read, until now).
  let told = null;

  const history = {
    get action() {
      return inner.action;
    },
    get location() {
      return canonicalLocation();
    },
    listen(fn) {
      listener = fn;
      told = canonicalLocation().pathname;
      const stop = inner.listen((update) => {
        // Back or Forward onto an entry made before the name was known: its bar still holds
        // the long address. Rewrite it in place (no new entry, nothing to tell the router).
        const { pathname, search, hash } = inner.location;
        const shown = toVisible(toCanonical(pathname));
        if (update.action === 'POP' && shown !== pathname) {
          window.history.replaceState(window.history.state, '', `${shown}${search}${hash}`);
        }
        const location = canonicalLocation();
        told = location.pathname;
        fn({ ...update, location });
      });
      return () => {
        listener = null;
        stop();
      };
    },
    createHref: (to) => inner.createHref(mapTo(to, toVisible)),
    createURL: (to) => inner.createURL(mapTo(to, toVisible)),
    // Not translated: the router measures every match and every `NavLink` with it against
    // its own (canonical) location, and a name here would never be equal to it.
    encodeLocation: (to) => inner.encodeLocation(to),
    push: (to, state) => inner.push(mapTo(to, toVisible), state),
    replace: (to, state) => inner.replace(mapTo(to, toVisible), state),
    go: (n) => inner.go(n),
  };

  // The registry learned something; nothing is added to the history.
  //  - The bar holds the long address (or an old name) and now has a name to show: the
  //    router keeps reading exactly the route it had, so only the bar is rewritten, in
  //    place, with the same state and key (`inner.replace` would give a new key and run
  //    again every effect that depends on the location's state).
  //  - The bar holds a name the router had not been able to read: it is told the route.
  const stopWatching = registry.subscribe(() => {
    const { pathname, search, hash } = inner.location;
    const shown = toVisible(toCanonical(pathname));
    if (shown !== pathname) {
      window.history.replaceState(window.history.state, '', `${shown}${search}${hash}`);
    }
    const location = canonicalLocation();
    if (listener && told !== null && location.pathname !== told) {
      told = location.pathname;
      listener({ action: 'REPLACE', location, delta: 0 });
    }
  });
  history.destroy = stopWatching;
  return history;
}
