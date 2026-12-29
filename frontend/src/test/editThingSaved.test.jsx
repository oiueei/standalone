import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { settle } from './settle';

window.scrollTo = vi.fn();

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import EditThingPage from '../pages/EditThingPage';

// Save waits until something differs: a field these tests do not judge is edited.
const editDescription = () =>
  fireEvent.change(document.querySelector('#edit-thing-description'), {
    target: { value: 'Edited.' },
  });

// Saving a thing goes back where the reader came from, and that page says it was saved.

const ok = (body) =>
  Promise.resolve({ ok: true, status: 200, json: async () => body, clone: () => ok(body) });

const THING = {
  code: 'THG001',
  type: 'LEND_THING',
  collection_kind: 'LIBRARY',
  collection_allowed_thing_types: ['LEND_THING'],
  headline: 'Drill',
  description: '',
};

/** Where the save landed, and with what state. */
function Landed() {
  const { pathname, state } = useLocation();
  return <output data-testid="landed">{`${pathname} ${JSON.stringify(state)}`}</output>;
}

async function save(path) {
  apiFetch.mockImplementation((url) => (url.includes('/things/') ? ok(THING) : ok({})));
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/library/:code/things/:thingCode/edit" element={<EditThingPage />} />
        <Route path="/things/:thingCode/edit" element={<EditThingPage />} />
        <Route path="*" element={<Landed />} />
      </Routes>
    </MemoryRouter>
  );
  await settle(apiFetch);
  await screen.findByDisplayValue('Drill');
  editDescription();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  return screen.findByTestId('landed');
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'USR001');
  vi.clearAllMocks();
});

describe('EditThingPage after saving', () => {
  test('tells the collection it goes back to that the changes were saved', async () => {
    const landed = await save('/library/COL001/things/THG001/edit');

    expect(landed).toHaveTextContent(
      '/library/COL001 {"arrival":{"messageKey":"collectionPage.saved"}}'
    );
  });

  test('tells Home too, where a thing in no collection goes back to', async () => {
    const landed = await save('/things/THG001/edit');

    expect(landed).toHaveTextContent('/ {"arrival":{"messageKey":"collectionPage.saved"}}');
  });
});
