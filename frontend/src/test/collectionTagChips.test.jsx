import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import { declarations } from './cssRules';
import declarePalette from './declarePalette';

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import CollectionPage from '../pages/CollectionPage';

const COLLECTION = {
  code: 'COL001',
  headline: 'Toy library',
  description: 'Shared toys',
  status: 'ACTIVE',
  visibility: 'PRIVATE',
  mode: 'COMMUNITY',
  owner: 'ABC123',
  owner_name: 'Test User',
  thumbnail_url: '',
  tags: ['Books'],
  things: [
    { code: 'THG001', headline: 'Cot', type: 'GIFT_THING', status: 'ACTIVE', tags: ['Books'] },
  ],
  invites: [],
  is_paused: false,
  allowed_thing_types: [],
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'ABC123');
  apiFetch.mockImplementation(() =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(COLLECTION) })
  );
});

/**
 * The filter chips are 48px tall pills with 16px Medium text and 20px at the sides;
 * a margin G stands between the koro and the bar and between the bar and the cards.
 * jsdom paints nothing: the stylesheet is read for the measures, the DOM for what
 * the margin above the bar is made of.
 */
describe('the tag filter chips', () => {
  test('are 48px tall, 16px Medium, 20px at the sides, with a 24px radius', () => {
    expect(declarations('.tag-chip', 'height')).toEqual(['48px']);
    expect(declarations('.tag-chip', 'min-height')).toEqual([]);
    expect(declarations('.tag-chip', 'font-size')).toEqual(['var(--fontsize-body-m)']);
    expect(declarations('.tag-chip', 'font-weight')).toEqual(['500']);
    expect(declarations('.tag-chip', 'padding')).toEqual(['0 20px']);
    expect(declarations('.tag-chip', 'border-radius')).toEqual(['24px']);
  });

  test('keep their 8px gap and a single scrolling line', () => {
    expect(declarations('.tag-filter-bar', 'gap')).toEqual(['var(--spacing-2-xs)']);
    expect(declarations('.tag-filter-bar', 'overflow-x')).toEqual(['auto']);
    expect(declarations('.tag-chip', 'white-space')).toEqual(['nowrap']);
  });

  test('stand G under the bar, the focus-ring room it keeps coming off that margin', () => {
    expect(declarations('.tag-filter-bar', 'margin-bottom')).toEqual([
      'calc(var(--page-margin) - var(--spacing-3-xs))',
    ]);
    expect(declarations('.tag-filter-bar', 'padding-bottom')).toEqual(['var(--spacing-3-xs)']);
  });

  test('have no spacer above them: the page’s own margin is the G under the koro', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/collections/COL001']}>
        <Routes>
          <Route path="/collections/:code" element={<CollectionPage />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: /Books/ });
    const bar = container.querySelector('.tag-filter-bar');

    expect(bar.previousElementSibling.tagName).toBe('H2');
    expect(bar.previousElementSibling).toHaveClass('sr-only');
    expect(declarations('.page-container', 'padding')).toEqual(['var(--page-margin)']);
  });
});

/**
 * The chips follow the collection's palette: pressed, the primary button's pair
 * (`color_01` with `color_06`); unpressed, `color_01`'s light shade with `color_01`
 * text where it reads at 4.5:1 on it, else `color_04`; hover, a `color_01` border.
 * The palette reaches the stylesheet as variables on each bar; without one, the
 * stylesheet's own `bus` pair stands.
 */
const lending = (code, owner, tags) => ({
  code,
  headline: code,
  type: 'LEND_THING',
  status: 'ACTIVE',
  owner,
  owner_name: owner,
  tags,
  network_point: { display_name: owner },
  created: '2026-09-01T10:00:00Z',
});

const NETWORK = {
  ...COLLECTION,
  kind: 'LIBRARY',
  mode: 'NETWORK',
  owner: 'FOUN01',
  co_owners: [{ code: 'ENTA01', name: 'Lele' }],
  is_member: true,
  things: [lending('THG001', 'FOUN01', ['Books']), lending('THG002', 'ENTA01', [])],
};

const SPARA = {
  color_01: 'tram',
  color_02: 'engel-medium-light',
  color_03: 'summer',
  color_04: 'black',
  color_05: 'black',
  color_06: 'white',
};
const BUSSI = {
  color_01: 'bus',
  color_02: 'suomenlinna-medium-light',
  color_03: 'copper',
  color_04: 'black',
  color_05: 'black',
  color_06: 'white',
};

async function renderBars() {
  apiFetch.mockImplementation(() =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(NETWORK) })
  );
  const { container } = render(
    <MemoryRouter initialEntries={['/library/COL001']}>
      <Routes>
        <Route path="/library/:code/:curatorCode?" element={<CollectionPage />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByRole('group', { name: /./ });
  const bars = [...container.querySelectorAll('.tag-filter-bar')];
  // The tags' row and the row of who lends: both must carry the palette.
  expect(bars).toHaveLength(2);
  return bars;
}

const vars = (bar) =>
  Object.fromEntries(
    ['--chip-pressed-bg', '--chip-pressed-color', '--chip-bg', '--chip-color'].map((name) => [
      name,
      bar.style.getPropertyValue(name),
    ])
  );

describe("the filter chips wear the collection's palette", () => {
  test('Spåra: pressed tram with white, unpressed tram-light with black (tram reads 4.1:1)', async () => {
    declarePalette(SPARA);
    for (const bar of await renderBars()) {
      expect(vars(bar)).toEqual({
        '--chip-pressed-bg': 'var(--color-tram)',
        '--chip-pressed-color': 'var(--color-white)',
        '--chip-bg': 'var(--color-tram-light)',
        '--chip-color': 'var(--color-black)',
      });
    }
  });

  test('Bussi: unpressed bus-light with bus text, as before palettes reached the chips', async () => {
    declarePalette(BUSSI);
    for (const bar of await renderBars()) {
      expect(vars(bar)).toMatchObject({
        '--chip-pressed-bg': 'var(--color-bus)',
        '--chip-bg': 'var(--color-bus-light)',
        '--chip-color': 'var(--color-bus)',
      });
    }
  });

  test.each([
    ['a dark colour_01 keeps it as the text', '#0000bf', 'var(--color-braaanding-01)'],
    ['a light colour_01 hands the text to colour_04', '#ffe977', 'var(--color-braaanding-04)'],
  ])("the app's own palette (no shades, a 10%% mix with white): %s", async (_l, hex, text) => {
    // No collection palette declared: the page answers with the app's, whose hex the
    // server writes on the root.
    document.documentElement.style.setProperty('--color-braaanding-01', hex);
    try {
      for (const bar of await renderBars()) {
        expect(vars(bar)).toEqual({
          '--chip-pressed-bg': 'var(--color-braaanding-01)',
          '--chip-pressed-color': 'var(--color-braaanding-06)',
          '--chip-bg': 'color-mix(in srgb, var(--color-braaanding-01) 10%, white)',
          '--chip-color': text,
        });
      }
    } finally {
      document.documentElement.style.removeProperty('--color-braaanding-01');
    }
  });

  test('the three rules read the variables, with the bus pair and white as fallbacks', () => {
    expect(declarations('.tag-chip', 'background-color')).toEqual([
      'var(--chip-bg, var(--color-bus-light))',
    ]);
    expect(declarations('.tag-chip', 'color')).toEqual(['var(--chip-color, var(--color-bus))']);
    expect(declarations(".tag-chip[aria-pressed='true']", 'background-color')).toEqual([
      'var(--chip-pressed-bg, var(--color-bus))',
    ]);
    expect(declarations(".tag-chip[aria-pressed='true']", 'color')).toEqual([
      'var(--chip-pressed-color, var(--color-white))',
    ]);
    expect(declarations('.tag-chip:hover', 'border-color')).toEqual([
      'var(--chip-pressed-bg, var(--color-bus))',
    ]);
  });
});
