/**
 * The format of a collection's web address (`/c/<name>`), the browser's half of the
 * server's `normalize_slug` / `slug_format_error`. Both read
 * `src/test/collectionSlugParity.json`, so the page never offers a name the server
 * refuses nor blocks one it takes. What is reserved or taken is the server's: the
 * page learns it from the availability endpoint.
 */
export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 32;

const SLUG_FORMAT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** What a typed name is judged and saved as: stripped and lowercase. */
export function normalizeSlug(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase();
}

/** `'format'` unless `slug` (already normalized) is 3 to 32 letters, digits and single
 *  hyphens, never at either end; otherwise `null`. */
export function slugFormatError(slug) {
  const ok =
    slug.length >= SLUG_MIN_LENGTH && slug.length <= SLUG_MAX_LENGTH && SLUG_FORMAT.test(slug);
  return ok ? null : 'format';
}
