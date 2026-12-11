import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import en from '../i18n/locales/en.json';

/**
 * A thing's back arrow goes to its collection, unless the page that sent the reader
 * there said where to come back to (`state.backPath` / `backLabel`): a swap's things
 * link to their pages so the reader can look at them and return to the negotiation.
 */

window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));
vi.mock('../hooks/useCollectionLanguage', () => ({ default: vi.fn() }));

import { apiFetch } from '../services/api';
import ThingPage from '../pages/ThingPage';

const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

const THING = {
  code: 'HELM01',
  headline: 'Helmet',
  description: '',
  type: 'SWAP_THING',
  status: 'ACTIVE',
  owner: 'LILI01',
  owner_name: 'Lili',
  created: '2026-07-01T10:00:00Z',
  thumbnail_url: '',
  gallery_urls: [],
  tags: [],
  collection_code: 'SWAP01',
  collection_kind: 'SWAP',
  collection_headline: 'Swap corner',
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'LELE01');
  vi.clearAllMocks();
  apiFetch.mockImplementation((url) => {
    if (url.includes('/transfers/')) return ok({ total_transfers: 0, transfers: [] });
    if (url.includes('/faq/')) return ok({ results: [] });
    if (url.includes('/things/')) return ok(THING);
    return ok({});
  });
});

const mountAt = (entry) => {
  const router = createMemoryRouter(
    [{ path: '/swap/:code/things/:thingCode', element: <ThingPage /> }],
    { initialEntries: [entry] }
  );
  render(<RouterProvider router={router} />);
};

describe('the back arrow of a thing’s page', () => {
  test('goes where the page that sent the reader said, with its words', async () => {
    mountAt({
      pathname: '/swap/SWAP01/things/HELM01',
      state: { backPath: '/swaps/SWP001', backLabel: en.swap.title },
    });

    const back = await screen.findByRole('link', { name: en.swap.title });
    expect(back).toHaveAttribute('href', '/swaps/SWP001');
    expect(screen.queryByRole('link', { name: 'Swap corner' })).toBeNull();
  });

  test('otherwise goes to the thing’s collection, by its name', async () => {
    mountAt('/swap/SWAP01/things/HELM01');

    const back = await screen.findByRole('link', { name: 'Swap corner' });
    expect(back).toHaveAttribute('href', '/swap/SWAP01');
  });
});
