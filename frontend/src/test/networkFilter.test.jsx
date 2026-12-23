import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';

window.scrollTo = vi.fn();

vi.mock('../services/api', () => ({
  apiFetch: vi.fn(),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));
vi.mock('../deployment', async (orig) => ({ ...(await orig()), curatorGuidePath: null }));

import { apiFetch } from '../services/api';
import CollectionPage from '../pages/CollectionPage';
import declarePalette from './declarePalette';
import { settle } from './settle';

/**
 * A network's page filters by who lends: a second row of chips next to the tags, one
 * per dinamizador with something to show, named by their pickup point. The choice is in
 * the address (`/library/:code/:curatorCode`), so it can be shared; the tags and the
 * dinamizador narrow the same list together. Anything else in that place is the
 * collection as it is.
 */
const NAMES = { FOUN01: 'Lala', ENTA01: 'Lele', ENTB01: 'Lili', ENTC01: 'Lulu' };
const thing = (code, owner, headline, extra = {}) => ({
  code,
  type: 'LEND_THING',
  owner,
  owner_name: NAMES[owner],
  headline,
  description: '',
  status: 'ACTIVE',
  fee: null,
  availability: '',
  location: '',
  condition: '',
  thumbnail_url: '',
  gallery: [],
  gallery_urls: [],
  available_today: true,
  next_available: null,
  tags: [],
  pending_questions: 0,
  my_pending_booking: null,
  pending_booking: null,
  bookings: [],
  created: '2026-09-01T10:00:00Z',
  network_point: { display_name: NAMES[owner], address: '', hours_note: '', contact: '' },
  ...extra,
});

const NETWORK = {
  code: 'COL001',
  headline: 'Neighbourhood network',
  description: '',
  status: 'ACTIVE',
  visibility: 'PRIVATE',
  kind: 'LIBRARY',
  mode: 'NETWORK',
  owner: 'FOUN01',
  owner_name: 'Lala',
  is_curator: false,
  is_member: true,
  co_owners: [
    { code: 'ENTA01', name: 'Lele' },
    { code: 'ENTB01', name: 'Lili' },
    { code: 'ENTC01', name: 'Lulu' },
  ],
  tags: ['Garden', 'Kitchen'],
  invites: [],
  is_paused: false,
  allowed_thing_types: ['LEND_THING', 'RENT_THING'],
  things: [
    thing('THG001', 'ENTA01', 'Drill', {
      tags: ['Garden'],
      network_point: { display_name: 'Cooperativa La Fusteria', address: '', hours_note: '' },
    }),
    thing('THG002', 'ENTA01', 'Saw', { tags: ['Kitchen'] }),
    thing('THG003', 'ENTB01', 'Rake', { tags: ['Garden'] }),
    thing('THG004', 'FOUN01', 'Ladder'),
    // A dinamizador whose only thing is hidden shows no chip.
    thing('THG005', 'ENTC01', 'Hidden thing', { status: 'INACTIVE' }),
  ],
};

const ONLY_LELE = { ...NETWORK, things: NETWORK.things.filter((t) => t.owner === 'ENTA01') };

function Where() {
  const { pathname } = useLocation();
  return <div data-testid="where">{pathname}</div>;
}

function renderAt(path, collection = NETWORK) {
  apiFetch.mockImplementation((url) =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(url.includes('/inbox/') ? [] : collection),
    })
  );
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes>
        <Route path="/:kind/:code/:curatorCode?" element={<CollectionPage />} />
      </Routes>
    </MemoryRouter>
  );
}

// Renders, waits for the first thing to be painted and then for everything the page asked
// once the collection was there. `InboxNotifications` mounts only with the collection and
// its answer would otherwise land right after `findByText` returns, outside `act`.
async function openAt(path, first, collection = NETWORK) {
  renderAt(path, collection);
  await screen.findByText(first);
  await settle(apiFetch);
}

const grid = () => document.querySelector('.things-grid');
const shown = () =>
  within(grid())
    .getAllByRole('heading', { level: 3 })
    .map((h) => h.textContent);
const lenderRow = () => screen.getByRole('toolbar', { name: 'Who lends' });
const chip = (name) => within(lenderRow()).getByRole('button', { name: new RegExp(`^${name}`) });

// The page asks for more than the collection (the inbox, for one), and a test that ends
// on a synchronous assertion ends before those answers land: the state they set then
// arrives outside `act`, which setup.js turns into a failure. Whatever the page asked,
// the test waits for it.
afterEach(async () => {
  await settle(apiFetch);
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'MEMB01');
  declarePalette({
    color_01: 'bus',
    color_02: 'suomenlinna-light',
    color_03: 'copper',
    color_04: 'black',
    color_05: 'white',
    color_06: 'white',
  });
  vi.clearAllMocks();
});

describe('the network’s filter by who lends', () => {
  test('a card does not say who lends it: the filter above the grid does', async () => {
    await openAt('/library/COL001', 'Drill');

    expect(screen.queryByTestId('network-point-line')).toBeNull();
  });

  test('one chip per dinamizador with something to show, by the name of their point', async () => {
    await openAt('/library/COL001', 'Drill');
    const names = within(lenderRow())
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(names).toEqual(['All (4)', 'Cooperativa La Fusteria (2)', 'Lala (1)', 'Lili (1)']);
    expect(within(lenderRow()).queryByText(/Lulu|Hidden/)).toBeNull();
  });

  test('the filter row and the hero line order the entities the same way, accents in their place', async () => {
    const names = { FOUN01: 'Zeta', ENTA01: 'Àgora', ENTB01: 'Ateneu' };
    const accented = {
      ...NETWORK,
      co_owners: NETWORK.co_owners.slice(0, 2),
      points: Object.entries(names).map(([user, display_name]) => ({ user, display_name })),
      things: [
        thing('THG001', 'FOUN01', 'Ladder', { network_point: { display_name: 'Zeta' } }),
        thing('THG002', 'ENTA01', 'Drill', { network_point: { display_name: 'Àgora' } }),
        thing('THG003', 'ENTB01', 'Rake', { network_point: { display_name: 'Ateneu' } }),
      ],
    };
    await openAt('/library/COL001', 'Drill', accented);

    const chips = within(lenderRow())
      .getAllByRole('button')
      .map((b) => b.textContent.replace(/ \(\d+\)$/, ''));
    expect(chips).toEqual(['All', 'Àgora', 'Ateneu', 'Zeta']);
    const heroLine = document.querySelector('.form-hero').textContent;
    expect(heroLine.indexOf('Àgora')).toBeGreaterThan(-1);
    expect(heroLine.indexOf('Àgora')).toBeLessThan(heroLine.indexOf('Ateneu'));
    expect(heroLine.indexOf('Ateneu')).toBeLessThan(heroLine.indexOf('Zeta'));
  });

  test('pressing one filters the cards and puts the dinamizador in the address', async () => {
    await openAt('/library/COL001', 'Drill');

    fireEvent.click(chip('Cooperativa'));

    expect(screen.getByTestId('where')).toHaveTextContent('/library/COL001/ENTA01');
    expect(shown()).toEqual(expect.arrayContaining(['Drill', 'Saw']));
    expect(shown()).toHaveLength(2);
    expect(chip('Cooperativa')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('All')).toHaveAttribute('aria-pressed', 'false');
  });

  test('"All" goes back to the collection’s own address', async () => {
    await openAt('/library/COL001/ENTA01', 'Drill');

    fireEvent.click(chip('All'));

    expect(screen.getByTestId('where')).toHaveTextContent(/^\/library\/COL001$/);
    expect(shown()).toHaveLength(4);
  });

  test('an address naming a dinamizador opens already filtered', async () => {
    await openAt('/library/COL001/ENTB01', 'Rake');
    expect(shown()).toEqual(['Rake']);
    expect(chip('Lili')).toHaveAttribute('aria-pressed', 'true');
  });

  test('the dinamizador and a tag narrow the list together', async () => {
    await openAt('/library/COL001/ENTA01', 'Drill');

    fireEvent.click(screen.getByRole('button', { name: /^Garden/ }));

    expect(shown()).toEqual(['Drill']);
  });

  test('with a single dinamizador and no filter there is no row: it would be the same button twice', async () => {
    const onlyLele = {
      ...NETWORK,
      things: NETWORK.things.filter((t) => t.owner === 'ENTA01'),
    };
    await openAt('/library/COL001', 'Drill', onlyLele);
    expect(screen.queryByRole('toolbar', { name: 'Who lends' })).toBeNull();
    expect(shown()).toHaveLength(2);
  });

  test('an address filtered by the only one there is shows the row, with their button pressed and "All" not', async () => {
    await openAt('/library/COL001/ENTA01', 'Drill', ONLY_LELE);
    expect(shown()).toHaveLength(2);
    expect(chip('Cooperativa')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('All')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText(/not found|error/i)).toBeNull();
  });

  test('"All" in that one-person row goes back to the collection’s address and the row goes with it', async () => {
    await openAt('/library/COL001/ENTA01', 'Drill', ONLY_LELE);

    fireEvent.click(chip('All'));

    expect(screen.getByTestId('where')).toHaveTextContent(/^\/library\/COL001$/);
    expect(screen.queryByRole('toolbar', { name: 'Who lends' })).toBeNull();
    expect(shown()).toHaveLength(2);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Things' }));
  });

  test('pressing their own pressed button does the same', async () => {
    await openAt('/library/COL001/ENTA01', 'Drill', ONLY_LELE);

    fireEvent.click(chip('Cooperativa'));

    expect(screen.getByTestId('where')).toHaveTextContent(/^\/library\/COL001$/);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Things' }));
  });

  test('with two dinamizadores the pressed button keeps the focus, not the heading', async () => {
    await openAt('/library/COL001/ENTA01', 'Drill');
    const all = chip('All');
    act(() => all.focus());

    fireEvent.click(all);

    expect(document.activeElement).toBe(all);
  });

  test('with two it appears', async () => {
    const two = {
      ...NETWORK,
      things: NETWORK.things.filter((t) => t.owner !== 'ENTB01' && t.owner !== 'FOUN01'),
    };
    await openAt('/library/COL001', 'Drill', {
      ...two,
      things: [...two.things, NETWORK.things.find((t) => t.owner === 'ENTB01')],
    });
    expect(lenderRow()).toBeInTheDocument();
  });

  test('a code that is nobody’s shows the whole collection, with no error', async () => {
    await openAt('/library/COL001/NOBODY', 'Drill');
    expect(shown()).toHaveLength(4);
    expect(chip('All')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/not found|error/i)).toBeNull();
  });

  test('a code of someone outside the team shows the whole collection, with no error', async () => {
    await openAt('/library/COL001/MEMB01', 'Drill');
    expect(shown()).toHaveLength(4);
    expect(screen.queryByText(/not found|error/i)).toBeNull();
    expect(screen.queryByText(/isn't lending/)).toBeNull();
  });

  test('moving between filters does not load the collection again', async () => {
    await openAt('/library/COL001', 'Drill');
    const loads = () => apiFetch.mock.calls.filter(([u]) => u === '/api/v1/collections/COL001/');
    const before = loads().length;

    fireEvent.click(chip('Lili'));
    fireEvent.click(chip('All'));

    expect(loads()).toHaveLength(before);
  });

  test('a collection that is not a network has no such row, and an address naming a code shows it as it is', async () => {
    await openAt('/library/COL001/ENTA01', 'Drill', { ...NETWORK, mode: 'PROPRIETARY' });
    expect(screen.queryByRole('toolbar', { name: 'Who lends' })).toBeNull();
    expect(shown()).toHaveLength(4);
  });
});

describe('a team member who lends nothing yet', () => {
  const noticeFor = (name) => screen.getByText(`${name} isn't lending anything yet.`);

  test('a co-curator with no things gets a notice with their name, no one else’s cards and no button pressed', async () => {
    await openAt(
      '/library/COL001/ENTC01',
      'Lulu isn\u2019t lending anything yet.'.replace('\u2019', "'")
    );

    expect(noticeFor('Lulu')).toBeInTheDocument();
    expect(screen.queryByText('Drill')).toBeNull();
    for (const button of within(lenderRow()).getAllByRole('button')) {
      expect(button).toHaveAttribute('aria-pressed', 'false');
    }
  });

  test('"See everything" goes to the collection’s address with the heading focused', async () => {
    await openAt('/library/COL001/ENTC01', "Lulu isn't lending anything yet.");

    fireEvent.click(screen.getByRole('button', { name: 'See everything' }));

    expect(screen.getByTestId('where')).toHaveTextContent(/^\/library\/COL001$/);
    expect(shown()).toHaveLength(4);
    expect(screen.queryByText(/isn't lending/)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Things' }));
  });

  test('the founder with no things comes out under the name of their account', async () => {
    const noFounderThings = {
      ...NETWORK,
      things: NETWORK.things.filter((t) => t.owner !== 'FOUN01'),
    };
    await openAt('/library/COL001/FOUN01', "Lala isn't lending anything yet.", noFounderThings);
    expect(screen.queryByText('Drill')).toBeNull();
  });

  test('the name is the one of their page in the group, not of their account', async () => {
    await openAt('/library/COL001/ENTC01', "Cooperativa Lulu isn't lending anything yet.", {
      ...NETWORK,
      points: [{ user: 'ENTC01', display_name: 'Cooperativa Lulu' }],
    });
    expect(screen.queryByText('Drill')).toBeNull();
  });

  test('with no name at all it says "a member"', async () => {
    await openAt('/library/COL001/ENTC01', "A member isn't lending anything yet.", {
      ...NETWORK,
      co_owners: NETWORK.co_owners.map((c) => (c.code === 'ENTC01' ? { ...c, name: '' } : c)),
    });
    expect(screen.queryByText('Drill')).toBeNull();
  });

  test('with something but nothing under the chosen tag, it is the tag’s message', async () => {
    await openAt('/library/COL001/ENTB01', 'Rake');

    fireEvent.click(screen.getByRole('button', { name: /^Kitchen/ }));

    expect(screen.queryByText(/isn't lending/)).toBeNull();
    expect(screen.getByText('No things with this tag.')).toBeInTheDocument();
  });

  test('on a collection that is not a network the code of a curator is ignored', async () => {
    await openAt('/library/COL001/ENTC01', 'Drill', { ...NETWORK, mode: 'PROPRIETARY' });
    expect(shown()).toHaveLength(4);
    expect(screen.queryByText(/isn't lending/)).toBeNull();
  });
});
