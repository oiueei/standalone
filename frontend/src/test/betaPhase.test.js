import { describe, test, expect } from 'vitest';

import ca from '../i18n/locales/ca.json';
import en from '../i18n/locales/en.json';
import es from '../i18n/locales/es.json';

/**
 * OIUEEI is in beta: it runs, groups use it, and it is still being polished. No text a
 * reader sees calls the phase "alpha" / "alfa" any more. The one other use of the word,
 * the generation born since 2013, is a name and stays.
 */
const GENERATION = /(Generation|Generación|Generació) (Alpha|Alfa)/g;

/** Every string in the tree, with the dotted key that leads to it. */
const strings = (node, path = []) =>
  typeof node === 'string'
    ? [[path.join('.'), node]]
    : Object.entries(node).flatMap(([key, child]) => strings(child, [...path, key]));

describe('the phase is beta', () => {
  test.each([
    ['en', en],
    ['es', es],
    ['ca', ca],
  ])('no %s string calls it alpha', (_, locale) => {
    const offenders = strings(locale)
      .filter(([, text]) => /\b(alpha|alfa)\b/i.test(text.replace(GENERATION, '')))
      .map(([key]) => key);

    expect(offenders).toEqual([]);
  });

  test('the notice says beta, in the three languages', () => {
    expect([en, es, ca].map((locale) => locale.common.betaNotice)).toEqual([
      'OIUEEI is in beta: it works and groups use it, but we are still polishing it and you will find rough edges.',
      'OIUEEI está en beta: ya funciona y hay grupos que lo usan, pero aún lo estamos puliendo y encontrarás detalles por arreglar.',
      "OIUEEI és en beta: ja funciona i hi ha grups que l'utilitzen, però encara l'estem polint i trobaràs detalls per arreglar.",
    ]);
  });
});
