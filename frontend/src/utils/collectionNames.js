import { createSlugRegistry } from './namedHistory';

/**
 * The names (`/c/<name>`) the app has met, `code ⇄ name`, in memory only: nothing is
 * stored in the browser. The history (`createNamedHistory`) reads it to show a
 * collection's name in the bar and to link to it by name.
 *
 * It is fed where a collection, or a list of them, already arrives with its `slug`
 * (the resolver, the collection's page, the settings pages, Home and the profile's
 * lists…), one explicit call each: the answers are never parsed a second time to find
 * it. A collection whose name is not known yet is simply linked by its long address,
 * which is what every link was before names.
 */
export const collectionNames = createSlugRegistry();

/**
 * Learn the name of a collection, or of each one of a list. One that carries `slug`
 * empty has no name any more, and is forgotten (the bar goes back to its long address);
 * one that carries no `slug` key at all says nothing about it and is left as it was.
 */
export function learnCollectionNames(collections) {
  for (const c of Array.isArray(collections) ? collections : [collections]) {
    if (!c || !c.code) continue;
    if (c.slug) collectionNames.learn({ code: c.code, kind: c.kind, slug: c.slug });
    else if ('slug' in c) collectionNames.forget(c.code);
  }
}

/** Forget everything (tests). */
export const resetCollectionNames = () => collectionNames.reset();
