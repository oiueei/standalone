import { describe, test, expect } from 'vitest';
import table from '../test/collectionSlugParity.json';
import { normalizeSlug, slugFormatError, SLUG_MIN_LENGTH, SLUG_MAX_LENGTH } from './collectionSlug';

describe('the web address format, as the server reads it', () => {
  test.each(table.accepted)('%j passes the format once normalized', (typed) => {
    expect(slugFormatError(normalizeSlug(typed))).toBeNull();
  });

  test.each(table.rejected)('%j fails the format once normalized', (typed) => {
    expect(slugFormatError(normalizeSlug(typed))).toBe('format');
  });

  test.each(table.normalized)('%j is saved as %j', (typed, stored) => {
    expect(normalizeSlug(typed)).toBe(stored);
  });

  test('the table still holds both ends of the length range, written out in full', () => {
    expect(table.accepted.some((t) => t.length === SLUG_MAX_LENGTH)).toBe(true);
    expect(table.rejected.some((t) => t.length === SLUG_MAX_LENGTH + 1)).toBe(true);
    expect(SLUG_MIN_LENGTH).toBe(3);
  });

  test('nothing typed at all is normalized to nothing, not to the word "undefined"', () => {
    expect(normalizeSlug(undefined)).toBe('');
    expect(normalizeSlug(null)).toBe('');
  });
});
