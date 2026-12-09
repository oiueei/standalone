import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
}));

import { apiFetch } from '../services/api';
import CollectionPage from '../pages/CollectionPage';

/**
 * The curators' Public/Private tag in a collection's title keeps HDS's grey ground and
 * takes the palette's secondary-button text colour: it never inherits the hero's text
 * colour (white on a dark koros), which left it unreadable.
 */
const COLLECTION = {
  code: 'COL001',
  owner: 'OWNER1',
  owner_name: 'Owner',
  created: '2026-01-01T00:00:00Z',
  headline: 'Kitchen',
  description: '',
  status: 'ACTIVE',
  kind: 'LIBRARY',
  mode: 'PROPRIETARY',
  visibility: 'PUBLIC',
  language: '',
  theeeme_colors: {
    color_01: 'metro',
    color_02: 'gold',
    color_03: 'tram',
    color_04: 'coat-of-arms',
    color_05: 'white',
    color_06: 'black',
  },
  koro: 'wave',
  allowed_thing_types: ['LEND_THING'],
  things: [],
  invites: [],
  pending_invites: [],
  co_owners: [],
  is_member: false,
  is_curator: true,
  pending_proposals: [],
};

const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

// HDS turns a `theme` into a generated class (`custom-theme-N`) and inserts its rule
// into a stylesheet (the CSSOM, not an inline style): read the declared properties back.
async function tagTheme(collection) {
  apiFetch.mockImplementation((url) =>
    String(url).split('?')[0] === '/api/v1/collections/COL001/' ? ok(collection) : ok({})
  );
  render(
    <MemoryRouter initialEntries={['/collections/COL001']}>
      <Routes>
        <Route path="/collections/:code" element={<CollectionPage />} />
      </Routes>
    </MemoryRouter>
  );
  const tag = await waitFor(() => screen.getByText('Public'));
  const generated = [...tag.parentElement.classList].filter((c) => c.startsWith('custom-theme'));
  const found = {};
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (generated.some((name) => rule.selectorText?.includes(`.${name}`))) {
        for (const prop of ['--color', '--background-color'])
          found[prop] ||= rule.style.getPropertyValue(prop).trim();
      }
    }
  }
  return found;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'OWNER1');
  apiFetch.mockReset();
});

describe('the visibility tag in a collection’s title', () => {
  test('is grey with the palette’s secondary-button text colour', async () => {
    const theme = await tagTheme(COLLECTION);
    expect(theme['--color']).toBe('var(--color-coat-of-arms)');
    expect(theme['--background-color']).toBe('var(--color-black-10)');
  });

  test('is themed the same way when the palette has no primary colour', async () => {
    const theme = await tagTheme({
      ...COLLECTION,
      theeeme_colors: { ...COLLECTION.theeeme_colors, color_01: undefined },
    });
    expect(theme['--color']).toBe('var(--color-coat-of-arms)');
    expect(theme['--background-color']).toBe('var(--color-black-10)');
  });
});
