import { describe, test, expect } from 'vitest';
import { css, declarations } from './cssRules';

/**
 * A thing's photo on its page is one column of the card grid wide, like the
 * collection's logo, and as tall as its own proportion makes it: a single image
 * and a carousel alike. jsdom paints nothing, so this pins what the stylesheet
 * declares and in which order.
 */
describe('the photo on a thing’s page', () => {
  test('a single image is one grid column wide, with no cap of its own', () => {
    expect(declarations('.detail-image', 'width')).toEqual(['var(--grid-column)']);
    expect(declarations('.detail-image', 'max-width')).toEqual([]);
    expect(declarations('.detail-image', 'aspect-ratio')).toEqual([]);
    expect(declarations('.detail-image', 'object-fit')).toEqual([]);
  });

  test('a carousel’s viewport is one grid column wide, with no cap of its own', () => {
    expect(declarations('.image-carousel-viewport', 'width')).toEqual(['var(--grid-column)']);
    expect(declarations('.image-carousel-viewport', 'max-width')).toEqual([]);
  });

  test('a carousel’s image fills the viewport, not a column of the column', () => {
    // The image carries both classes, `detail-image image-carousel-image`: the two
    // rules weigh the same, so the one that comes last wins.
    expect(declarations('.image-carousel-image', 'width')).toEqual(['100%']);
    const single = css.search(/(^|\n)\.detail-image\s*\{/);
    const inCarousel = css.search(/(^|\n)\.image-carousel-image\s*\{/);
    expect(single).toBeGreaterThan(-1);
    expect(inCarousel).toBeGreaterThan(single);
  });

  test('a card’s carousel still fills the card', () => {
    expect(declarations('.image-carousel-viewport--card', 'width')).toEqual(['100%']);
    expect(declarations('.image-carousel-viewport--card', 'max-width')).toEqual(['none']);
  });
});
