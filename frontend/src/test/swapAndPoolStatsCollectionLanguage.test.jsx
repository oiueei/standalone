import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';

/**
 * A swap's negotiation page and a pool's stats page fetch neither the collection nor a
 * thing: they learn the group's language from their own answers (`collection_language`
 * beside `collection_headline`), and hand it to `useCollectionLanguage` like the group's
 * other pages. Their back arrow says the group's name, "Collection" only without one.
 */

window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));
vi.mock('../hooks/useCollectionLanguage', () => ({ default: vi.fn() }));

import { apiFetch } from '../services/api';
import useCollectionLanguage from '../hooks/useCollectionLanguage';
import SwapPage from '../pages/SwapPage';
import AssetStatsPage from '../pages/AssetStatsPage';
import en from '../i18n/locales/en.json';

const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

const HEADLINE = '{"ca": "Racó d\'intercanvi", "es": "Rincón de trueque"}';
const LOOK = {
  collection_headline: HEADLINE,
  collection_language: 'ca',
  collection_theeeme_colors: null,
  collection_koro: '',
};
const SWAP = {
  code: 'SWP001',
  status: 'OPEN',
  turn: 'OWNER',
  my_side: 'REQUESTER',
  my_turn: false,
  thing: { code: 'BIKE01', headline: 'Bike', thumbnail_url: '', status: 'ACTIVE' },
  owner: { code: 'LELE01', name: 'Lele' },
  requester: { code: 'LILI01', name: 'Lili' },
  offered: [],
  collection_code: 'SWAP01',
  collection_kind: 'SWAP',
  history: [],
  requester_things: [],
  ...LOOK,
};

let answers;
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'LILI01');
  vi.clearAllMocks();
  answers = {
    '/api/v1/swaps/SWP001/': SWAP,
    '/api/v1/collections/POOL01/asset-stats/': { months: [], ...LOOK },
  };
  apiFetch.mockImplementation((url) => ok(answers[url] ?? {}));
});

const renderAt = (path, routePath, page) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={routePath} element={page} />
      </Routes>
    </MemoryRouter>
  );

describe("the swap and pool-stats pages speak their group's language", () => {
  test('SwapPage', async () => {
    renderAt('/swaps/SWP001', '/swaps/:code', <SwapPage />);

    await waitFor(() => expect(useCollectionLanguage).toHaveBeenLastCalledWith('ca', [HEADLINE]));
  });

  test('AssetStatsPage', async () => {
    renderAt('/pool/POOL01/stats', '/pool/:code/stats', <AssetStatsPage />);

    await waitFor(() => expect(useCollectionLanguage).toHaveBeenLastCalledWith('ca', [HEADLINE]));
  });
});

describe('their back arrow names the group', () => {
  test('SwapPage: the swap’s name, in the reader’s language when the owner wrote it', async () => {
    renderAt('/swaps/SWP001', '/swaps/:code', <SwapPage />);

    // An English reader gets the owner's Spanish (en → es → first written).
    const back = await screen.findByRole('link', { name: 'Rincón de trueque' });
    expect(back).toHaveAttribute('href', '/swap/SWAP01');
  });

  test('AssetStatsPage: the pool’s name', async () => {
    renderAt('/pool/POOL01/stats', '/pool/:code/stats', <AssetStatsPage />);

    const back = await screen.findByRole('link', { name: 'Rincón de trueque' });
    expect(back).toHaveAttribute('href', '/pool/POOL01');
  });

  test('without a name it says "Collection"', async () => {
    answers['/api/v1/swaps/SWP001/'] = { ...SWAP, collection_headline: null };
    renderAt('/swaps/SWP001', '/swaps/:code', <SwapPage />);

    const back = await screen.findByRole('link', { name: en.common.collection });
    expect(back).toHaveAttribute('href', '/swap/SWAP01');
  });
});
