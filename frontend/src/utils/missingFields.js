import { formatList } from './team';

/**
 * The sentence a disabled submit button wears while something is missing: "Missing:
 * day and duration." / "Faltan: día y duración.". `keys` are the short names of the
 * fields (`formWait.fields.*`), in the order the form shows them; the list is joined
 * with the language's own conjunction. Empty when nothing is missing.
 */
export function missingReason(t, language, keys) {
  if (!keys.length) return '';
  const fields = formatList(
    keys.map((key) => t(`formWait.fields.${key}`)),
    language
  );
  return t('formWait.missing', { count: keys.length, fields });
}
