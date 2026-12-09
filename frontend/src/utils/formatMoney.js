import { useTranslation } from 'react-i18next';
import { uiLanguage } from './uiLanguage';

// One locale per interface language: «1,50 €» in Spanish and Catalan, «€1.50» in
// English (Irish English puts the sign first). Whole amounts lose their decimals
// («5 €»), any other keeps exactly two («5,10 €»). The server's `format_money` writes
// the same text; `test/moneyParity.json` holds both to it.
const LOCALES = { es: 'es-ES', ca: 'ca-ES', en: 'en-IE' };

/**
 * An amount from the server ("1.50", "5.00") or a number, written as the language does.
 * Empty, null or anything that is no number gives `''`.
 *
 * @param {string|number|null|undefined} value
 * @param {string} lang the interface language (`es`, `ca`, `en`; anything else is English)
 * @returns {string}
 */
export function formatMoney(value, lang) {
  if (value === null || value === undefined || String(value).trim() === '') return '';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '';
  return new Intl.NumberFormat(LOCALES[lang] || LOCALES.en, {
    style: 'currency',
    currency: 'EUR',
    trailingZeroDisplay: 'stripIfInteger',
  }).format(amount);
}

/** `formatMoney` bound to the language on screen. */
export function useFormatMoney() {
  const { i18n } = useTranslation();
  const lang = uiLanguage(i18n);
  return (value) => formatMoney(value, lang);
}
