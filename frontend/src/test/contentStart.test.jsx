import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi, describe, test, expect, beforeEach } from 'vitest';
import { declarations, rulesFor } from './cssRules';

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import PageLayout from '../components/PageLayout';
import ContentStart from '../components/ContentStart';
import SkipLink from '../components/SkipLink';
import CollectionPage from '../pages/CollectionPage';
import { Route, Routes } from 'react-router';

/**
 * The skip link leads to the start of the content, after the hero, so the next Tab is the
 * first thing that can be done there and not the hero's icons. `#main` keeps its id and its
 * role (route changes and «Back to top» use it): the skip link only prefers the new
 * destination, and falls back to `#main` on a page with none.
 */
const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex="0"]';
const nextStop = (container, from) => {
  const all = [...container.querySelectorAll(FOCUSABLE)];
  const after = all.filter(
    (el) => from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING
  );
  return after[0];
};

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});

describe('ContentStart', () => {
  test('is a focusable-by-script mark that is not a control', () => {
    const { container } = render(<ContentStart />);
    const start = container.querySelector('#content-start');
    expect(start).not.toBeNull();
    expect(start).toHaveAttribute('tabindex', '-1');
    expect(start.tagName).toBe('DIV');
  });

  test('has words in it, so the screen reader cursor has somewhere to stand', () => {
    const { container } = render(<ContentStart />);
    const words = container.querySelector('#content-start .sr-only');
    expect(words).not.toBeNull();
    expect(words).toHaveTextContent('Start of the content');
  });

  // A `div` with no role has no name: after the skip, VoiceOver said «main» and nothing else.
  test('is a group named by its words, so arriving there is said', () => {
    render(<ContentStart />);
    const start = screen.getByRole('group', { name: 'Start of the content' });
    expect(start).toHaveAttribute('id', 'content-start');
  });

  test('draws no ring around anything: it is not a control', () => {
    expect(rulesFor('.content-start:focus').length).toBeGreaterThan(0);
    expect(declarations('.content-start:focus', 'outline')).toEqual(['none']);
    expect(declarations('.content-start:focus', 'box-shadow')).toEqual(['none']);
  });
});

describe('the skip link', () => {
  const frame = (content) =>
    render(
      <MemoryRouter>
        <SkipLink>Skip to content</SkipLink>
        <main id="main" tabIndex={-1}>
          {content}
        </main>
      </MemoryRouter>
    );

  test('takes the focus to the start of the content when the page has one', () => {
    frame(
      <>
        <button type="button">hero icon</button>
        <ContentStart />
        <button type="button">first thing</button>
      </>
    );

    fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }));

    expect(document.getElementById('content-start')).toHaveFocus();
  });

  test('falls back to main on a page with no start of content', () => {
    frame(<button type="button">only</button>);

    fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }));

    expect(screen.getByRole('main')).toHaveFocus();
  });

  test('keeps pointing at #main as an address, for whoever has no script', () => {
    frame(null);
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main');
  });
});

describe('where the start of the content is', () => {
  test('PageLayout: after the hero, and the next stop is the first control of the content', () => {
    const { container } = render(
      <MemoryRouter>
        <PageLayout title="Title" backPath="/" backLabel="Back">
          <button type="button">first in content</button>
        </PageLayout>
      </MemoryRouter>
    );
    const start = container.querySelector('#content-start');
    expect(start).not.toBeNull();
    expect(start.closest('.page-container')).not.toBeNull();
    expect(start.closest('.form-hero')).toBeNull();
    expect(nextStop(container, start)).toHaveTextContent('first in content');
    expect(container.querySelectorAll('#content-start')).toHaveLength(1);
  });

  test('CollectionPage: the next stop is not in the hero', async () => {
    const collection = {
      code: 'COL001',
      headline: 'Toys',
      description: '',
      status: 'ACTIVE',
      visibility: 'PRIVATE',
      mode: 'COMMUNITY',
      owner: 'ABC123',
      owner_name: 'Lala',
      is_curator: true,
      tags: [],
      things: [{ code: 'THG001', headline: 'Cot', type: 'GIFT_THING', status: 'ACTIVE', tags: [] }],
      invites: [],
      co_owners: [],
      is_paused: false,
      allowed_thing_types: [],
    };
    localStorage.setItem('userCode', 'ABC123');
    apiFetch.mockImplementation(() =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(collection) })
    );
    const { container } = render(
      <MemoryRouter initialEntries={['/stall/COL001']}>
        <Routes>
          <Route path="/stall/:code" element={<CollectionPage />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByText('Cot');
    const start = container.querySelector('#content-start');
    expect(start).not.toBeNull();
    expect(start.closest('.form-hero')).toBeNull();
    const next = nextStop(container, start);
    expect(next).toBeTruthy();
    expect(next.closest('.form-hero')).toBeNull();
    expect(next.closest('.hero-corners')).toBeNull();
  });
});
