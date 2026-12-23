import { describe, test, expect, afterEach } from 'vitest';
import i18n from '../i18n';
import { missingReason } from './missingFields';

// The sentence a disabled submit button wears, in each language: singular or plural verb and
// the language's own conjunction.
describe('missingReason', () => {
  const say = async (lang, keys) => {
    await i18n.changeLanguage(lang);
    return missingReason(i18n.t, lang, keys);
  };
  afterEach(() => i18n.changeLanguage('en'));

  test('says nothing when nothing is missing', async () => {
    expect(await say('en', [])).toBe('');
  });

  test('one field: the singular verb', async () => {
    expect(await say('en', ['title'])).toBe('Missing: title.');
    expect(await say('es', ['title'])).toBe('Falta: título.');
    expect(await say('ca', ['title'])).toBe('Falta: títol.');
  });

  test('several: the plural verb and the language’s own "and"', async () => {
    expect(await say('en', ['day', 'duration'])).toBe('Missing: day and duration.');
    expect(await say('es', ['day', 'duration'])).toBe('Faltan: día y duración.');
    expect(await say('ca', ['day', 'duration'])).toBe('Falten: dia i durada.');
  });

  test('three or more are listed with commas, in the order given', async () => {
    expect(await say('es', ['fullName', 'address', 'phone'])).toBe(
      'Faltan: nombre completo, dirección y teléfono.'
    );
  });
});
