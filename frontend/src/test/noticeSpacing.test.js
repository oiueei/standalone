import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { declarations } from './cssRules';

// jsdom does no layout, so what is pinned is the rule and the class it hangs from.
describe('a page’s notice and what follows it', () => {
  test('are apart by the space between the page’s boxes, only while there is a notice', () => {
    expect(declarations('.notice-slot:not(:empty)', 'margin-bottom')).toEqual(['var(--spacing-m)']);
    expect(declarations('.notice-slot', 'margin-bottom')).toEqual([]);
  });

  test('the slot every layout keeps wears the class', () => {
    expect(readFileSync('src/components/NoticeSlot.jsx', 'utf8')).toContain('notice-slot');
  });
});
