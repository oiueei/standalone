import { readFileSync } from 'node:fs';
import { describe, test, expect } from 'vitest';

import { css } from './cssRules';

/**
 * HDS draws its containers, images and buttons with square corners, and so does the app:
 * no card, box, image or panel is rounded. What is left is drawn round on purpose, and
 * is listed here; a new radius has to join the list to pass.
 *
 * jsdom paints nothing, so this reads what the stylesheets declare.
 */
const ROUND = [
  // Circles.
  '.image-carousel-arrow: 50%',
  '.user-avatar: 50%',
  '.share-timeline-entry::before: 50%',
  '.theeeme-swatch: 20px', // 20 × 20px, so a circle
  // The pill of a tag chip, as the design draws it.
  '.tag-chip: 24px',
  // The weekday toggles: controls, not containers.
  '.weekday-chip: 4px',
];

/** `selector: value` for every rule that rounds a corner (any `*-radius`, any value but 0). */
const rounded = (source) =>
  [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) =>
    [...body.matchAll(/(?:^|[;\s])border(?:-[a-z]+)*-radius\s*:\s*([^;]+)/g)]
      .map(([, value]) => value.trim())
      .filter((value) => value !== '0')
      .map((value) => `${selectors.trim().replace(/\s+/g, ' ')}: ${value}`)
  );

const theme = readFileSync('src/styles/oiueei-theme.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('square corners', () => {
  test('only circles, tag chips and the weekday toggles are rounded', () => {
    expect([...rounded(css), ...rounded(theme)].sort()).toEqual([...ROUND].sort());
  });
});
