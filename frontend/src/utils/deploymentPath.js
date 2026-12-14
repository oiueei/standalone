/**
 * The address of a page a deployment has (`aboutPath`, `faqPath` in
 * `frontend/src/deployment/`), which is one address (`'/faq'`) or one per language
 * (`{ en: '/faq', es: '/es/faq', ca: '/ca/faq' }`). Every place that links to one reads it
 * through here, so none of them reads the object as text.
 */

/**
 * Where to link for a reader in `language`: the address of that language, or the English one
 * where there is none for it. `null` where the deployment has no such page.
 *
 * @param {?(string|Object<string, string>)} value
 * @param {string} [language] the one on screen (`uiLanguage(i18n)`)
 * @returns {?string}
 */
export function deploymentPath(value, language) {
  if (!value || typeof value === 'string') return value || null;
  return value[language] || value.en || null;
}

// As the router matches a route: letter case and a final slash make no other page.
const normalise = (path) => path.toLowerCase().replace(/(.)\/+$/, '$1');

/**
 * Whether `pathname` is that page, in any of its languages: `/es/faq` is the help page for
 * somebody reading the interface in Catalan too.
 *
 * @param {?(string|Object<string, string>)} value
 * @param {string} pathname
 * @returns {boolean}
 */
export function isDeploymentPath(value, pathname) {
  if (!value) return false;
  const paths = typeof value === 'string' ? [value] : Object.values(value);
  return paths.some((path) => normalise(path) === normalise(pathname));
}
