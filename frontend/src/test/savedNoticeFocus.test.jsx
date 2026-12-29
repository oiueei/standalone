import { StrictMode } from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { pageArrives, settle } from './settle';
import { resetModules } from './resetModules';

// Save waits until something differs: a field these tests do not judge is edited.
const editDescription = () =>
  fireEvent.change(document.querySelector('#edit-thing-description'), {
    target: { value: 'Edited.' },
  });

/**
 * Saving goes back to the collection, and what was just done is answered by its green
 * notice: it takes the focus, so a screen reader reads it, and keeps it while the page
 * finishes arriving (the data, the title, the group's language). Run on the whole app, as
 * the route's focus reset, the lazy pages and the notice's slot all have a say in it.
 */
const THING = {
  code: 'THG001',
  type: 'LEND_THING',
  collection_code: 'COL001',
  collection_kind: 'LIBRARY',
  collection_allowed_thing_types: ['LEND_THING'],
  headline: 'Drill',
  description: '',
};

const LIBRARY = {
  code: 'COL001',
  headline: 'Neighbourhood library',
  kind: 'LIBRARY',
  mode: 'PROPRIETARY',
  status: 'ACTIVE',
  visibility: 'PRIVATE',
  language: 'es',
  owner: 'FOUN01',
  owner_name: 'Lala',
  is_curator: true,
  co_owners: [],
  tags: [],
  invites: [],
  allowed_thing_types: ['LEND_THING'],
  things: [],
};

const answer = (body) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve(body),
  clone() {
    return answer(body);
  },
});

globalThis.fetch = vi.fn((url, options) => {
  const path = String(url);
  if (options?.method === 'PATCH') return Promise.resolve(answer({}));
  if (path.includes('/things/THG001/')) return Promise.resolve(answer(THING));
  if (path.includes('/inbox/')) return Promise.resolve(answer([]));
  // The collection takes a moment, as it does: the page arrives with a spinner first.
  if (path.includes('/collections/COL001/'))
    return new Promise((resolve) => setTimeout(() => resolve(answer(LIBRARY)), 30));
  return Promise.resolve(answer({}));
});
window.scrollTo = vi.fn();

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem('userCode', 'FOUN01');
  vi.clearAllMocks();
  await resetModules();
  window.history.pushState({}, '', '/library/COL001/things/THG001/edit');
});
afterEach(async () => {
  await settle(globalThis.fetch);
  window.history.pushState({}, '', '/');
});

describe('saving a thing', () => {
  test('leaves the focus on «Changes saved.» while the page finishes arriving', async () => {
    const { default: App } = await import('../App');
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );
    await pageArrives(globalThis.fetch);
    await screen.findByDisplayValue('Drill');

    editDescription();
    fireEvent.click(screen.getByRole('button', { name: /^(Save|Guardar)$/ }));

    await pageArrives(globalThis.fetch);
    // The group speaks Spanish: the page changes language once it has arrived.
    const notice = await screen.findByRole('group', { name: 'Hecho Cambios guardados.' });
    await settle(globalThis.fetch);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Neighbourhood library');
    expect(notice).toHaveFocus();
    expect(notice.closest('.notice-slot')).not.toBeNull();

    fireEvent.keyDown(notice, { key: 'Escape' });

    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
  });
});
