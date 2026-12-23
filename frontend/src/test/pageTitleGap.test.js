import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { declarations } from './cssRules';

/**
 * The title of a page and the first block after it: the hero's own rhythm, G
 * (`--page-margin`) under each block. jsdom does no layout, so what is pinned is the
 * rule and that it hangs from the class every one of those titles wears.
 */
describe('the title that opens a page of forms', () => {
  test('keeps a page margin under it, as a margin of its own, not one on each box that follows', () => {
    expect(declarations('.page-title-xl', 'margin-bottom')).toEqual(['var(--page-margin)']);
  });

  test('is still given room above it', () => {
    expect(declarations('.page-title-xl', 'padding-top')).toEqual(['var(--spacing-l)']);
  });

  test('the notice that follows it carries no margin of its own to make up for it', () => {
    const source = readFileSync('src/components/DemoNotice.jsx', 'utf8');
    expect(source).toMatch(/marginBottom/); // below the notice, towards the form: that stays
    expect(source).not.toMatch(/marginTop/);
  });

  test('is worn by the pages that already had it, and by no other element than a title', () => {
    const wearers = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(path);
        else if (/\.jsx$/.test(entry.name) && !/\.test\./.test(entry.name)) {
          const text = readFileSync(path, 'utf8');
          for (const [, tag] of text.matchAll(/<(\w+)[^>]*className="page-title-xl"/g)) {
            wearers.push([path, tag]);
          }
        }
      }
    };
    walk('src');
    expect(wearers).toHaveLength(13);
    expect(wearers.every(([, tag]) => tag === 'h1')).toBe(true);
  });
});
