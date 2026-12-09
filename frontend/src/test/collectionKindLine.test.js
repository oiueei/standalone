import { describe, expect, test } from 'vitest';
import { declarations } from './cssRules';

describe('the collection kind line under the General title', () => {
  test('has 8px above it and keeps 16px under it', () => {
    expect(declarations('.collection-kind', 'margin')).toEqual([
      'var(--spacing-2-xs) 0 var(--spacing-s)',
    ]);
  });
});
