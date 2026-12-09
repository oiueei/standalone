import { describe, test, expect } from 'vitest';
import { formatMoney } from './formatMoney';
import parity from '../test/moneyParity.json';

// The same cases `core/tests/unit/test_money_parity.py` reads: what the page writes and
// what the server writes in an email are one text.
describe('formatMoney writes an amount the way each language does', () => {
  test.each(parity.cases.map((c) => [c.value, c.lang, c.text]))(
    '%s in %s is %s',
    (value, lang, text) => {
      expect(formatMoney(value, lang)).toBe(text);
    }
  );

  test('a number is written like its text', () => {
    expect(formatMoney(1.5, 'es')).toBe(formatMoney('1.50', 'es'));
  });

  test('a language the app does not have is written in English', () => {
    expect(formatMoney('1.50', 'fr')).toBe('€1.50');
  });

  test.each([[''], ['  '], [null], [undefined], ['abc']])('%j is no amount', (value) => {
    expect(formatMoney(value, 'es')).toBe('');
  });

  test('cents keep both digits and whole amounts have none', () => {
    expect(formatMoney('5.1', 'en')).toBe('€5.10');
    expect(formatMoney('5.00', 'ca')).toBe('5 €');
  });
});
