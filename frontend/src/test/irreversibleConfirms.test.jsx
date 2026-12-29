import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

const navigate = vi.fn();
vi.mock('react-router', async () => ({
  ...(await vi.importActual('react-router')),
  useNavigate: () => navigate,
}));

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  getCsrfToken: () => 'tok',
  extractApiError: () => null,
}));

import { apiFetch } from '../services/api';
import DeleteThingPage from '../pages/DeleteThingPage';
import DeleteCollectionPage from '../pages/DeleteCollectionPage';
import RemoveGuestPage from '../pages/RemoveGuestPage';
import LeaveCollectionPage from '../pages/LeaveCollectionPage';
import { arrivalState } from '../hooks/useArrivalNotice';

// The four confirms that end something for good. Until this release they were
// pixel-identical to "Save" — same theeeme primary button, no icon, and in two
// cases a single line of warning that didn't name what actually goes.
//
// The reason these need tests at all is in this very release: `1f2d421` revived
// a transfer confirm that had NEVER rendered. Nothing broke when it went
// missing, nothing went red, and the guard was simply absent for months. A
// confirm is exactly the kind of thing that fails silently, because its failure
// mode is "the destructive action just happens".
//
// So each page is held to three claims: the destructive action does not fire
// until the confirm is pressed; the button names the act with its own icon; and
// Cancel goes back without touching anything.

const COLLECTION = { code: 'COL001', headline: 'Kitchen Collection', owner: 'USR001' };
const THING = { code: 'THG001', headline: 'Blue armchair', owner: 'USR001' };

function mockApi({ ok = true } = {}, body = {}) {
  apiFetch.mockImplementation((url, opts) => {
    if (opts?.method) {
      return Promise.resolve({ ok, status: ok ? 200 : 400, json: async () => ({}) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => body });
  });
}

/** Every call that would change something server-side. */
const mutations = () =>
  apiFetch.mock.calls.filter(([, o]) => o?.method).map(([u, o]) => `${o.method} ${u}`);

/**
 * The icon HDS renders inside a button, identified by the name HDS writes into
 * the `<svg>`'s own `aria-label` ("trash", "signout", "cross-circle").
 *
 * This used to match `svg, [class*="hds-icon"]` — any icon at all — which could
 * not tell a destructive affordance from a Save button that happens to carry
 * one, while the test's name claimed exactly that distinction. It also keyed off
 * `icon_hds-icon__O6EV0`, a build-hashed CSS-module class an HDS upgrade
 * renames at will; the `aria-label` is the semantic handle and survives.
 */
const iconNamed = (buttonName, iconName) =>
  screen.getByRole('button', { name: buttonName }).querySelector(`svg[aria-label="${iconName}"]`);

/** Any icon, used only to assert Cancel has none — the contrast is the point. */
const anyIconIn = (buttonName) =>
  screen.getByRole('button', { name: buttonName }).querySelector('svg');

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'USR001');
  vi.clearAllMocks();
});
afterEach(() => vi.restoreAllMocks());

describe('DeleteThingPage', () => {
  const renderPage = () =>
    render(
      <MemoryRouter initialEntries={['/things/THG001/delete']}>
        <Routes>
          <Route path="/things/:thingCode/delete" element={<DeleteThingPage />} />
        </Routes>
      </MemoryRouter>
    );

  test('names what goes that is not the owner’s, and deletes nothing on arrival', async () => {
    mockApi({}, THING);
    renderPage();
    await screen.findByText(/cannot be undone/);

    // "This action cannot be undone" said none of this: the questions are other
    // people's, the journey is the item's history, and somebody may be waiting
    // on a hold that dies here.
    expect(screen.getByText(/Every question other people asked about it/i)).toBeInTheDocument();
    expect(screen.getByText(/pending request on it/i)).toBeInTheDocument();
    expect(mutations()).toEqual([]);
  });

  test('says how many people will be emailed: one', async () => {
    mockApi({}, { ...THING, live_requesters_count: 1 });
    renderPage();

    expect(
      await screen.findByText(
        'One person has a pending or accepted request for this thing: we will email them.'
      )
    ).toBeInTheDocument();
  });

  test('says how many people will be emailed: several', async () => {
    mockApi({}, { ...THING, live_requesters_count: 3 });
    renderPage();

    expect(
      await screen.findByText(
        '3 people have a pending or accepted request for this thing: we will email them.'
      )
    ).toBeInTheDocument();
  });

  test.each([0, null, undefined])(
    'says nothing about emails when the count is %s',
    async (count) => {
      mockApi({}, { ...THING, live_requesters_count: count });
      renderPage();
      await screen.findByText(/cannot be undone/);

      expect(screen.queryByTestId('live-requesters')).toBeNull();
    }
  );

  test('the confirm is marked destructive by a trash icon, and Cancel by none', async () => {
    mockApi({}, THING);
    renderPage();
    await screen.findByText(/cannot be undone/);

    // These stay theeeme-primary buttons — they are not `variant="danger"` — so
    // the icon is the *whole* of what separates them from Save, and which icon
    // it is carries the meaning. Cancel is the control case: an assertion that
    // any icon exists would have passed on both.
    expect(iconNamed('Delete', 'trash')).toBeTruthy();
    expect(anyIconIn('Cancel')).toBeNull();
  });

  test('deleting fires exactly one DELETE and leaves the page', async () => {
    mockApi({}, THING);
    renderPage();
    await screen.findByText(/cannot be undone/);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mutations()).toEqual(['DELETE /api/v1/things/THG001/']));
    expect(navigate).toHaveBeenCalled();
  });

  test('cancelling destroys nothing', async () => {
    mockApi({}, THING);
    renderPage();
    await screen.findByText(/cannot be undone/);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(mutations()).toEqual([]);
    expect(navigate).toHaveBeenCalled();
  });

  test('a refused delete keeps the page and says so', async () => {
    mockApi({ ok: false }, THING);
    renderPage();
    await screen.findByText(/cannot be undone/);
    navigate.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText(/Error deleting thing/i)).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('DeleteCollectionPage', () => {
  const renderPage = () =>
    render(
      <MemoryRouter initialEntries={['/collections/COL001/delete']}>
        <Routes>
          <Route path="/collections/:code/delete" element={<DeleteCollectionPage />} />
        </Routes>
      </MemoryRouter>
    );

  test('says the members’ things go too, and that there is no way back', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/cannot be undone/);

    // The owner is the only person who can do this and the only one warned, so
    // the warning has to name what leaves that isn't theirs.
    expect(screen.getByText(/your members added/i)).toBeInTheDocument();
    expect(screen.getByText(/save it before you press delete/i)).toBeInTheDocument();
    expect(mutations()).toEqual([]);
  });

  test('the confirm is marked destructive by a trash icon, and Cancel by none', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/cannot be undone/);

    expect(iconNamed('Delete', 'trash')).toBeTruthy();
    expect(anyIconIn('Cancel')).toBeNull();
  });

  test('deleting fires one DELETE and goes home', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/cannot be undone/);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mutations()).toEqual(['DELETE /api/v1/collections/COL001/']));
    expect(navigate).toHaveBeenCalledWith('/', {
      state: arrivalState('deleteCollection.deleted', { collection: 'Kitchen Collection' }),
    });
  });

  test('cancelling destroys nothing', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/cannot be undone/);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(mutations()).toEqual([]);
  });

  test('a collection it cannot load gets no confirm at all', async () => {
    // The failure mode this page must not have: a Delete button rendered beside
    // an empty warning, for a collection nobody could read. It is the one screen
    // where "something went wrong, try again" has to win over showing anything.
    apiFetch.mockImplementation((url, opts) =>
      opts?.method
        ? Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
        : Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
    );

    renderPage();

    expect(await screen.findByText('Error loading collection.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(mutations()).toEqual([]);
  });
});

describe('RemoveGuestPage', () => {
  const renderPage = () =>
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/collections/COL001/invites/remove',
            state: { guestCode: 'GST001', guestName: 'Lele', backLabel: 'Guests' },
          },
        ]}
      >
        <Routes>
          <Route path="/collections/:code/invites/remove" element={<RemoveGuestPage />} />
        </Routes>
      </MemoryRouter>
    );

  test('names the guest and warns before anything happens', async () => {
    mockApi({}, COLLECTION);
    renderPage();

    expect(await screen.findByText(/lose access immediately/i)).toBeInTheDocument();
    expect(mutations()).toEqual([]);
  });

  test('the confirm is marked destructive by a cross icon, and Cancel by none', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/lose access immediately/i);

    expect(iconNamed('Remove', 'cross-circle')).toBeTruthy();
    expect(anyIconIn('Cancel')).toBeNull();
  });

  test('removing sends the guest code, once', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/lose access immediately/i);

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(mutations()).toEqual(['DELETE /api/v1/collections/COL001/invite/']));
    const [, options] = apiFetch.mock.calls.find(([, o]) => o?.method === 'DELETE');
    expect(JSON.parse(options.body)).toEqual({ user_code: 'GST001' });
  });

  test('cancelling removes nobody', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/lose access immediately/i);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(mutations()).toEqual([]);
  });

  // A removal the server refused, or one that never reached it, keeps the page and
  // the guest's name, says so, and lets the curator press Remove again.
  test.each([
    [
      'refused',
      () => Promise.resolve({ ok: false, status: 400, json: async () => ({}) }),
      'Error removing member.',
    ],
    ['never arrived', () => Promise.reject(new TypeError('offline')), 'Connection error.'],
  ])('a removal that was %s keeps the page and says so', async (_case, deleteResponse, said) => {
    apiFetch.mockImplementation((url, opts) =>
      opts?.method === 'DELETE'
        ? deleteResponse()
        : Promise.resolve({ ok: true, status: 200, json: async () => COLLECTION })
    );
    renderPage();
    await screen.findByText(/lose access immediately/i);
    navigate.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    expect(await screen.findByText(said)).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled());
  });

  // Opened by hand, or after a reload, the page has no guest to remove: it goes
  // back to the members list rather than offering a button that would remove nobody.
  test('with no guest to remove it goes back to the members list', async () => {
    mockApi({}, COLLECTION);
    render(
      <MemoryRouter initialEntries={['/collections/COL001/invites/remove']}>
        <Routes>
          <Route path="/collections/:code/invites/remove" element={<RemoveGuestPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/collections/COL001/invites'));
    expect(mutations()).toEqual([]);
  });

  test('a guest with no name is named as a member, not left blank', async () => {
    mockApi({}, COLLECTION);
    render(
      <MemoryRouter
        initialEntries={[
          { pathname: '/collections/COL001/invites/remove', state: { guestCode: 'GST001' } },
        ]}
      >
        <Routes>
          <Route path="/collections/:code/invites/remove" element={<RemoveGuestPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: 'Remove: A member' })).toBeInTheDocument();
  });
});

describe('LeaveCollectionPage', () => {
  const renderPage = () =>
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/collections/COL001/leave',
            state: { headline: 'Kitchen Collection' },
          },
        ]}
      >
        <Routes>
          <Route path="/collections/:code/leave" element={<LeaveCollectionPage />} />
        </Routes>
      </MemoryRouter>
    );

  test('warns that leaving a private group needs a fresh invitation to undo', async () => {
    mockApi({}, COLLECTION);
    renderPage();

    expect(await screen.findByText(/unless the owner invites you again/i)).toBeInTheDocument();
    expect(mutations()).toEqual([]);
  });

  test('the confirm is marked by a sign-out icon, and Cancel by none', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/unless the owner invites you again/i);

    // Leaving is the one of the four that destroys nothing of anyone else's, so
    // it is signout rather than trash — the icon states which act it is.
    expect(iconNamed('Leave the group', 'signout')).toBeTruthy();
    expect(anyIconIn('Cancel')).toBeNull();
  });

  test('leaving posts once and goes home — the collection may now be unreadable', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/unless the owner invites you again/i);

    fireEvent.click(screen.getByRole('button', { name: 'Leave the group' }));

    await waitFor(() => expect(mutations()).toEqual(['POST /api/v1/collections/COL001/leave/']));
    expect(navigate).toHaveBeenCalledWith('/', {
      state: arrivalState('leaveCollection.left', { collection: 'Kitchen Collection' }),
    });
  });

  test('cancelling keeps the membership', async () => {
    mockApi({}, COLLECTION);
    renderPage();
    await screen.findByText(/unless the owner invites you again/i);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(mutations()).toEqual([]);
  });
  test.each([
    [
      'refused',
      () => Promise.resolve({ ok: false, status: 400, json: async () => ({}) }),
      "Couldn't leave the group. Please try again.",
    ],
    ['never arrived', () => Promise.reject(new TypeError('offline')), 'Connection error.'],
  ])(
    'a leave that was %s keeps the membership page and says so',
    async (_case, postResponse, said) => {
      apiFetch.mockImplementation((url, opts) =>
        opts?.method === 'POST'
          ? postResponse()
          : Promise.resolve({ ok: true, status: 200, json: async () => COLLECTION })
      );
      renderPage();
      await screen.findByText(/unless the owner invites you again/i);
      navigate.mockClear();

      fireEvent.click(screen.getByRole('button', { name: 'Leave the group' }));

      expect(await screen.findByText(said)).toBeInTheDocument();
      expect(navigate).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Leave the group' })).toBeEnabled()
      );
    }
  );

  // Reached with no navigation state (typed, or after a reload) it has no name to
  // give the group, and says "this collection" rather than an empty pair of quotes.
  test('with no name for the group it still asks a whole question', async () => {
    mockApi({}, COLLECTION);
    render(
      <MemoryRouter initialEntries={['/collections/COL001/leave']}>
        <Routes>
          <Route path="/collections/:code/leave" element={<LeaveCollectionPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(
      await screen.findByRole('heading', { name: 'Leave this collection?' })
    ).toBeInTheDocument();
  });
});
