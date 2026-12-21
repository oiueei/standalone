import { render, screen } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { resetModules } from './resetModules';

/**
 * `/c/<name>` is a public route of the app: a visitor with no session reaches the
 * resolver, which asks the server and moves to the collection. Only the whole App can
 * say it is in the route table, outside `RequireAuth`.
 */
const COLLECTION = { code: 'COL001', headline: 'The lending library', kind: 'LIBRARY', things: [] };

globalThis.fetch = vi.fn((url) => {
  const path = String(url);
  if (path.includes('/by-slug/casa-del-mig/')) {
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ code: 'COL001', kind: 'LIBRARY', slug: 'casa-del-mig' }),
    });
  }
  if (path.includes('/by-slug/')) {
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
  }
  if (path.includes('/api/v1/things/AbC123/faq/')) {
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) });
  }
  if (path.includes('/api/v1/things/AbC123/')) {
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          code: 'AbC123',
          headline: 'A kettle',
          description: '',
          type: 'LEND_THING',
          status: 'ACTIVE',
          collection_code: 'COL001',
          collection_kind: 'LIBRARY',
        }),
    });
  }
  if (path.includes('/api/v1/collections/COL001/')) {
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(COLLECTION) });
  }
  return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
});
window.scrollTo = vi.fn();

async function openApp(path) {
  window.history.pushState({}, '', path);
  const { default: App } = await import('../App');
  render(<App />);
}

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  await resetModules();
});

afterEach(() => {
  window.history.pushState({}, '', '/');
});

describe('a collection by its web address', () => {
  test('a visitor with no session lands on the collection and the bar keeps its name', async () => {
    await openApp('/c/casa-del-mig');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'The lending library' })
    ).toBeVisible();
    expect(window.location.pathname).toBe('/c/casa-del-mig');
  });

  test('a thing under the name is painted with the bar, query and hash as they came and no new entry', async () => {
    const before = window.history.length;
    await openApp('/c/casa-del-mig/things/AbC123?x=1#h');
    const length = window.history.length; // `openApp` pushed the entry itself

    expect(await screen.findByRole('heading', { name: 'A kettle' })).toBeVisible();
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
      '/c/casa-del-mig/things/AbC123?x=1#h'
    );
    expect(window.history.length).toBe(length);
    expect(length).toBe(before + 1);
  });

  test('a name nobody has is the not-found page, not the login', async () => {
    await openApp('/c/never-heard-of-it');

    expect(await screen.findByText('Page not found')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/c/never-heard-of-it');
  });
});
