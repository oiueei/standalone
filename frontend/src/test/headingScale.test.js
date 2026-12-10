import { describe, expect, test } from 'vitest';
import { css, declarations, declarationsInMedia, mediaBlocks, rulesIn } from './cssRules';

/**
 * The heading scale: the "Heading scales" table of the design kit, one step below HDS's
 * own scale on purpose. Small under breakpoint-xl (1248px), Default from it. Line height
 * and tracking go with the size, not the level.
 */
const XL = '(min-width: 1248px)';

const BY_SIZE = {
  'var(--fontsize-heading-xl)': { 'line-height': '1', 'letter-spacing': '-1px' },
  'var(--fontsize-heading-l)': { 'line-height': '1.2', 'letter-spacing': '-0.4px' },
  'var(--fontsize-heading-m)': { 'line-height': '1.2', 'letter-spacing': '-0.2px' },
  'var(--fontsize-heading-s)': { 'line-height': '1.5', 'letter-spacing': '0' },
};

const TABLE = [
  ['h1', 'var(--fontsize-heading-l)', 'var(--fontsize-heading-xl)'],
  ['h2', 'var(--fontsize-heading-m)', 'var(--fontsize-heading-l)'],
  ['h3', 'var(--fontsize-heading-s)', 'var(--fontsize-heading-m)'],
];

// The rules written outside any media query: the stylesheet with its @media blocks cut out.
const outsideMedia = (() => {
  let rest = css;
  for (const query of [
    XL,
    '(min-width: 992px)',
    '(min-width: 768px)',
    '(max-width: 767px)',
    '(prefers-reduced-motion: no-preference)',
  ]) {
    for (const block of mediaBlocks(query)) rest = rest.replace(block, '');
  }
  return rest;
})();

const smallValue = (selector, property) =>
  rulesIn(outsideMedia, selector)
    .map((body) => new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+)`).exec(body)?.[1]?.trim())
    .filter((value) => value !== undefined);

describe('the heading scale', () => {
  test.each(TABLE)('%s is %s under 1248px and %s from it', (level, small, wide) => {
    expect(smallValue(level, 'font-size')).toEqual([small]);
    expect(declarationsInMedia(XL, level, 'font-size')).toEqual([wide]);
  });

  test.each(TABLE)(
    '%s takes the line height and tracking of its size at each width',
    (level, small, wide) => {
      for (const property of ['line-height', 'letter-spacing']) {
        expect(smallValue(level, property)).toEqual([BY_SIZE[small][property]]);
        expect(declarationsInMedia(XL, level, property)).toEqual([BY_SIZE[wide][property]]);
      }
    }
  );

  test('h1 to h3 are bold', () => {
    for (const level of ['h1', 'h2', 'h3']) {
      expect(declarations(level, 'font-weight')).toEqual(['700']);
    }
  });

  test('the swap page legend titles a block: it is an h2', () => {
    for (const property of ['font-size', 'line-height', 'letter-spacing', 'font-weight']) {
      expect(declarations('.swap-page legend', property)).toEqual(declarations('h2', property));
    }
  });

  test('h4, h5 and h6 have no rule of their own: only an owner’s Markdown writes them', () => {
    for (const level of ['h4', 'h5', 'h6']) {
      expect(rulesIn(css, level)).toEqual([]);
    }
  });

  test('the page and section titles no longer size themselves', () => {
    for (const selector of [
      '.page-title',
      '.page-title-xl',
      '.form-hero-title',
      '.form-section-heading',
      '.swap-page h2',
      '.form-hero--request .form-hero-title',
    ]) {
      expect(declarations(selector, 'font-size')).toEqual([]);
    }
  });
});
