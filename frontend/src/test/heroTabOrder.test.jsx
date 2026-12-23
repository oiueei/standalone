import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';

window.scrollTo = vi.fn();

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import PageLayout from '../components/PageLayout';
import CollectionPage from '../pages/CollectionPage';
import HomePage from '../pages/HomePage';
import LoginPage from '../pages/LoginPage';
import UserPage from '../pages/UserPage';

/**
 * The corner of icons is drawn at the top right, but a keyboard meets things in document
 * order: «← back» (or, where a page has none, the title) comes first, then the icons.
 * `.hero-corners` is absolutely positioned, so where it sits in the markup moves nothing
 * on screen.
 */
const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
const ME = { code: 'ME0001', name: 'Lala', email: 'lala2@your-domain.test', created: '2026-01-01' };
const COLLECTION = {
  code: 'COL001',
  headline: 'Test Collection',
  description: '',
  status: 'ACTIVE',
  mode: 'PROPRIETARY',
  visibility: 'PRIVATE',
  owner: 'ME0001',
  owner_name: 'Lala',
  is_curator: true,
  language: '',
  thumbnail_url: '',
  tags: [],
  things: [],
  invites: [],
  co_owners: [],
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'ME0001');
  vi.clearAllMocks();
  apiFetch.mockImplementation((url) => {
    if (/\/collections\/COL001\//.test(url)) return ok(COLLECTION);
    if (/\/collections\/\?/.test(url) || /\/collections\/$/.test(url)) return ok({ results: [] });
    if (/invited-collections|my-invitations|inbox/.test(url)) return ok([]);
    return ok(ME);
  });
});

/** The first thing of the hero that is in the flow, and the corner row, as they stand in the DOM. */
const heroParts = (container) => {
  const content = container.querySelector('.form-hero-content');
  const corners = content.querySelector(':scope > .hero-corners');
  const first = [...content.children].find((el) => el !== corners);
  return { first, corners };
};
const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('in every hero the way back, or the title, comes before the first icon', () => {
  test('PageLayout with a way back', () => {
    const { container } = render(
      <MemoryRouter>
        <PageLayout title="A page" backTo="/" backLabel="Home" />
      </MemoryRouter>
    );

    const { first, corners } = heroParts(container);
    expect(first).toHaveClass('back-link');
    expect(follows(first, corners.querySelector('button, a'))).toBe(true);
  });

  test('PageLayout with none: the title comes first', () => {
    const { container } = render(
      <MemoryRouter>
        <PageLayout title="A page" />
      </MemoryRouter>
    );

    const { first, corners } = heroParts(container);
    expect(first.tagName).toBe('H1');
    expect(follows(first, corners.querySelector('button, a'))).toBe(true);
  });

  test("a collection's own hero", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/collections/COL001']}>
        <Routes>
          <Route path="/collections/:code" element={<CollectionPage />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: /share collection/i });

    const { first, corners } = heroParts(container);
    expect(first).toHaveClass('back-link');
    expect(follows(first, corners.querySelector('button, a'))).toBe(true);
  });

  test('Home: the greeting comes first', async () => {
    const { container } = render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    );
    await screen.findByRole('heading', { level: 1 });

    const { first, corners } = heroParts(container);
    expect(first.tagName).toBe('H1');
    expect(follows(first, corners.querySelector('button, a'))).toBe(true);
  });

  test('Login: the logo title comes first', () => {
    const { container } = render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    const { first, corners } = heroParts(container);
    expect(first.tagName).toBe('H1');
    expect(follows(first, corners.querySelector('button, a'))).toBe(true);
  });

  test('a profile', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/me']}>
        <Routes>
          <Route path="/me" element={<UserPage />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByRole('heading', { level: 1 });

    const { first, corners } = heroParts(container);
    expect(first).toHaveClass('back-link');
    expect(follows(first, corners.querySelector('button, a'))).toBe(true);
  });
});
