import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';

window.scrollTo = vi.fn();

// The real `extractApiError`: the refused-save tests feed it response bodies shaped
// as the server sends them and check what it makes of them reaches the toast.
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(() =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })
  ),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import AddThingPage from '../pages/AddThingPage';
import EditThingPage from '../pages/EditThingPage';
import i18n from 'i18next';
import en from '../i18n/locales/en.json';
import es from '../i18n/locales/es.json';
import { settle } from './settle';
import declarePalette from './declarePalette';

// Save waits until something differs: a field these tests do not judge is edited.
const editDescription = () =>
  fireEvent.change(document.querySelector('#edit-thing-description'), {
    target: { value: 'Edited.' },
  });

function mockResponse(data, ok = true) {
  return { ok, status: ok ? 200 : 400, json: () => Promise.resolve(data) };
}

// `collection` feeds AddThingPage's collection fetch (drives type/field gating);
// `thing` feeds EditThingPage's load fetch and PATCH save.
// `patch` stands in for the server's answer to a save: a response object, or an Error
// the request rejects with.
function setApi({ collection = {}, thing = {}, patch } = {}) {
  apiFetch.mockImplementation((url, opts = {}) => {
    const method = opts.method || 'GET';
    if (patch && method === 'PATCH')
      return patch instanceof Error ? Promise.reject(patch) : Promise.resolve(patch);
    if (url === '/api/v1/things/' && method === 'POST')
      return Promise.resolve(mockResponse({ code: 'NEW001' }));
    if (/\/collections\/[^/]+\//.test(url)) return Promise.resolve(mockResponse(collection));
    if (/\/things\/[^/]+\//.test(url)) return Promise.resolve(mockResponse(thing));
    return Promise.resolve(mockResponse({}));
  });
}

async function renderAdd(apiOpts) {
  setApi(apiOpts);
  const view = render(
    <MemoryRouter initialEntries={['/collections/COL001/add']}>
      <Routes>
        <Route path="/collections/:code/add" element={<AddThingPage />} />
        <Route path="*" element={<div data-testid="navigated" />} />
      </Routes>
    </MemoryRouter>
  );
  await settle(apiFetch);
  return view;
}

async function renderEdit(apiOpts) {
  setApi(apiOpts);
  const view = render(
    <MemoryRouter initialEntries={['/things/THG001/edit']}>
      <Routes>
        <Route path="/things/:thingCode/edit" element={<EditThingPage />} />
        <Route path="*" element={<div data-testid="navigated" />} />
      </Routes>
    </MemoryRouter>
  );
  await settle(apiFetch);
  return view;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'ABC123');
  declarePalette({
    color_01: 'bus',
    color_02: 'suomenlinna-light',
    color_03: 'copper',
    color_04: 'black',
    color_05: 'white',
    color_06: 'white',
  });
  localStorage.setItem('koro', 'basic');
  vi.clearAllMocks();
  setApi();
});

// ════════════════════════════════════════════════════════════════════════
// AddThingPage — field visibility per kind of collection
//
// The fields follow the collection's kind, never the verb its price makes, so
// typing a price does not make another field appear or vanish.
// ════════════════════════════════════════════════════════════════════════
describe('AddThingPage — field visibility', () => {
  test('a stall: price, the endless switch, availability, condition, place, photos', async () => {
    const { container } = await renderAdd({
      collection: { kind: 'STALL', headline: 'Plain', mode: 'PROPRIETARY' },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    expect(container.querySelector('#add-thing-fee')).toBeTruthy();
    expect(container.querySelector('#add-thing-is-endless')).toBeTruthy();
    expect(screen.getByText('Availability')).toBeInTheDocument();
    expect(screen.getByText('Condition')).toBeInTheDocument();
    expect(container.querySelector('#add-thing-location')).toBeTruthy();
    expect(container.querySelector('#add-thing-deposit')).toBeNull();
    expect(screen.getByText('More photos')).toBeInTheDocument();
    expect(screen.getByText('Thumbnail')).toBeInTheDocument();
  });

  test('a library: rental price, deposit, condition and place — and no static availability', async () => {
    const { container } = await renderAdd({
      collection: { kind: 'LIBRARY', mode: 'PROPRIETARY' },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-deposit')).toBeTruthy());
    expect(container.querySelector('#add-thing-fee')).toBeTruthy();
    expect(container.querySelector('#add-thing-is-endless')).toBeNull();
    // A loan and a rental show their *live* availability from the calendar, so a
    // static hint would be data that never surfaces.
    expect(screen.queryByText('Availability')).toBeNull();
    expect(screen.getByText('Condition')).toBeInTheDocument();
    expect(container.querySelector('#add-thing-location')).toBeTruthy();
  });

  test('a shed: an optional price and a place, nothing of a loan or a gift', async () => {
    const { container } = await renderAdd({
      collection: { kind: 'SHED', mode: 'PROPRIETARY', allowed_thing_types: ['RESERVE_THING'] },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    expect(container.querySelector('#add-thing-fee')).toBeTruthy();
    expect(container.querySelector('#add-thing-deposit')).toBeNull();
    expect(container.querySelector('#add-thing-is-endless')).toBeNull();
    expect(screen.queryByText('Availability')).toBeNull();
    expect(screen.getByText('Condition')).toBeInTheDocument();
    expect(container.querySelector('#add-thing-location')).toBeTruthy();
  });

  test.each([
    ['STALL', 'Price (optional)', "No price, it's a gift."],
    ['LIBRARY', 'Rental price (optional)', "No price, it's lent for free."],
  ])('a %s says what no price means', async (kind, label, help) => {
    const { container } = await renderAdd({ collection: { kind, mode: 'PROPRIETARY' } });

    await waitFor(() => expect(container.querySelector('#add-thing-fee')).toBeTruthy());
    expect(container.querySelector('label[for="add-thing-fee"]')).toHaveTextContent(label);
    expect(screen.getByText(help)).toBeInTheDocument();
  });

  test.each([
    ['STALL', ['GIFT_THING']],
    ['LIBRARY', ['LEND_THING']],
  ])(
    'a community %s whose members may not set a price has no price field',
    async (kind, allowed) => {
      const { container } = await renderAdd({
        collection: { kind, mode: 'COMMUNITY', allowed_thing_types: allowed },
      });

      await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
      expect(container.querySelector('#add-thing-fee')).toBeNull();
    }
  );

  test('there is no selector of verbs, and nothing explaining them', async () => {
    const { container } = await renderAdd({ collection: { kind: 'STALL', mode: 'PROPRIETARY' } });

    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    expect(container.querySelector('#add-thing-type-main-button')).toBeNull();
    expect(screen.queryByRole('button', { name: 'What each type means' })).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════════
// AddThingPage — submit payload
// ════════════════════════════════════════════════════════════════════════
describe('AddThingPage — submit', () => {
  test('POSTs to /api/v1/things/ with headline and collection_code, and no type', async () => {
    const { container } = await renderAdd({ collection: { kind: 'STALL', mode: 'PROPRIETARY' } });

    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    fireEvent.change(container.querySelector('#add-thing-headline'), {
      target: { value: 'My Gift' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      const call = apiFetch.mock.calls.find(
        (c) => c[0] === '/api/v1/things/' && c[1]?.method === 'POST'
      );
      expect(call).toBeTruthy();
      const body = JSON.parse(call[1].body);
      expect(body).toMatchObject({ headline: 'My Gift', collection_code: 'COL001' });
      // The server puts the verb, from the kind and the price.
      expect(body).not.toHaveProperty('type');
    });
  });
});

// ════════════════════════════════════════════════════════════════════════
// EditThingPage — pre-population + PATCH
// ════════════════════════════════════════════════════════════════════════
describe('EditThingPage', () => {
  test('pre-populates the headline from the loaded thing', async () => {
    await renderEdit({
      thing: { code: 'THG001', type: 'GIFT_THING', headline: 'Existing Thing', description: '' },
    });

    expect(await screen.findByDisplayValue('Existing Thing')).toBeInTheDocument();
  });

  test('PATCHes /api/v1/things/{code}/ with the edited fields', async () => {
    const { container } = await renderEdit({
      thing: {
        code: 'THG001',
        type: 'GIFT_THING',
        collection_kind: 'STALL',
        headline: 'Existing Thing',
        description: '',
      },
    });

    await screen.findByDisplayValue('Existing Thing');
    fireEvent.change(container.querySelector('#edit-thing-headline'), {
      target: { value: 'Renamed Thing' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const call = apiFetch.mock.calls.find(
        (c) => c[0] === '/api/v1/things/THG001/' && c[1]?.method === 'PATCH'
      );
      expect(call).toBeTruthy();
      const body = JSON.parse(call[1].body);
      expect(body).toMatchObject({ headline: 'Renamed Thing' });
      expect(body).not.toHaveProperty('type');
    });
  });
});

// ════════════════════════════════════════════════════════════════════════
// EditThingPage — a deployment that has narrowed since the thing was offered
// ════════════════════════════════════════════════════════════════════════

describe('EditThingPage — the policy is asked about the verb the price makes', () => {
  /* A deployment that has stopped handing out one verb still lets a thing stay as it is
     — the server judges only a **change** — but a price that would turn a gift into a
     sale it does not give shows the "needs approval" notice and cannot be saved. The
     same for the other way round: what a thing already is is never withheld from it. */
  const caps = (thing_types) => ({
    collection_modes: ['PROPRIETARY'],
    thing_types,
    request_url: 'https://example.test/ask/',
  });

  function apiWith(thing, capabilities) {
    apiFetch.mockImplementation((url) => {
      if (url.includes('/auth/me/')) {
        return Promise.resolve(mockResponse({ capabilities }));
      }
      return Promise.resolve(mockResponse(thing));
    });
  }

  beforeEach(() => {
    // The capabilities cache is module-scope and keyed by account; a fresh code
    // keeps this independent of the tests above, which answer /auth/me/ with {}.
    localStorage.setItem('userCode', `NARROW${Math.random()}`);
  });

  const open = async () => {
    const view = render(
      <MemoryRouter initialEntries={['/things/THG001/edit']}>
        <Routes>
          <Route path="/things/:thingCode/edit" element={<EditThingPage />} />
        </Routes>
      </MemoryRouter>
    );
    await settle(apiFetch);
    return view;
  };

  test('a price that would make a sale the policy does not give shows the notice and blocks Save', async () => {
    apiWith(
      { code: 'THG001', type: 'GIFT_THING', collection_kind: 'STALL', headline: 'Vase', tags: [] },
      caps(['GIFT_THING'])
    );
    const { container } = await open();
    await waitFor(() => expect(container.querySelector('#edit-thing-fee')).toBeTruthy());
    // As it stands it is a gift, which is given: nothing to explain.
    editDescription();
    expect(screen.queryByText(/need approval/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    fireEvent.change(container.querySelector('#edit-thing-fee'), { target: { value: '5' } });

    expect(await screen.findByText(/need approval on this deployment: Sale/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    fireEvent.change(container.querySelector('#edit-thing-fee'), { target: { value: '' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  });

  test('a thing already offered under a verb the policy no longer gives stays editable', async () => {
    apiWith(
      {
        code: 'THG001',
        type: 'LEND_THING',
        collection_kind: 'LIBRARY',
        headline: 'Drill',
        tags: [],
      },
      caps(['GIFT_THING', 'SELL_THING'])
    );
    const { container } = await open();
    await waitFor(() => expect(container.querySelector('#edit-thing-fee')).toBeTruthy());

    editDescription();
    expect(screen.queryByText(/need approval/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('a loan a stall kept stays what it is, whatever its price would make it elsewhere', async () => {
    // The server leaves such a thing's verb alone (it is not one of the stall's); the
    // form must not ask the policy about the rental its price would be in a library.
    apiWith(
      {
        code: 'THG001',
        type: 'LEND_THING',
        collection_kind: 'STALL',
        headline: 'Old drill',
        fee: '5.00',
        tags: [],
      },
      caps(['GIFT_THING', 'SELL_THING'])
    );
    const { container } = await open();
    await waitFor(() => expect(container.querySelector('#edit-thing-fee')).toBeTruthy());

    editDescription();
    expect(screen.queryByText(/need approval/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});

// ════════════════════════════════════════════════════════════════════════
// ThingForm — the two controls that do more than copy a keystroke
// ════════════════════════════════════════════════════════════════════════

describe('AddThingPage — picking one of the collection’s tags', () => {
  /* A tag label may itself be one text per language, and the reader picks from
     the *resolved* labels while the vocabulary — and the thing — stores the raw
     value. Saving what the owner read instead of what they picked would put a
     string outside the collection's vocabulary onto the thing (the server
     checks tags against it), and would freeze one language into data every
     other member reads in theirs. */
  const KITCHEN = '{"es":"Cocina","ca":"Cuina","en":"Kitchen"}';

  test('stores the tag’s own value, not the label it was read as', async () => {
    const { container } = await renderAdd({
      collection: { mode: 'PROPRIETARY', tags: [KITCHEN, 'garden'] },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    fireEvent.change(container.querySelector('#add-thing-headline'), {
      target: { value: 'Blue pan' },
    });

    // The list offers the reader's language …
    fireEvent.click(container.querySelector('#add-thing-tags-main-button'));
    fireEvent.click(await screen.findByRole('option', { name: 'Kitchen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      const call = apiFetch.mock.calls.find(
        (c) => c[0] === '/api/v1/things/' && c[1]?.method === 'POST'
      );
      expect(call).toBeTruthy();
      // … and the thing keeps the value every language resolves from.
      expect(JSON.parse(call[1].body).tags).toEqual([KITCHEN]);
    });
  });
});

describe('AddThingPage — clearing a detail select', () => {
  /* Both selects are `clearable`, and clearing hands the change back an empty
     array. Reading `[0].value` off it throws inside the render tree, which in
     this app means the whole add-a-thing form disappears — for someone whose
     only mistake was changing their mind about "Immediate". */
  test('changing your mind about availability empties it instead of breaking', async () => {
    const { container } = await renderAdd({ collection: { mode: 'PROPRIETARY' } });

    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    fireEvent.change(container.querySelector('#add-thing-headline'), {
      target: { value: 'Blue pan' },
    });

    fireEvent.click(container.querySelector('#add-thing-availability-main-button'));
    fireEvent.click(await screen.findByRole('option', { name: 'Immediate' }));
    // The clear control is found by the choice it would undo, because HDS's own
    // wording for it is not in the reader's language here — `language="en"` as a
    // prop stopped being honoured in HDS 6 (see ShareCollectionMenu, which puts
    // it inside `texts`), so this button currently announces itself in Finnish.
    // Matching the quoted option instead keeps this test true either way.
    fireEvent.click(screen.getByRole('button', { name: /"Immediate"/ }));

    // Still standing, still submittable — and nothing was carried over.
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      const call = apiFetch.mock.calls.find(
        (c) => c[0] === '/api/v1/things/' && c[1]?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(JSON.parse(call[1].body).availability).toBeUndefined();
    });
  });
});

describe('AddThingPage — the empty selects speak the page’s language', () => {
  // HDS shows its own English "Choose one" in a clearable select with nothing chosen
  // unless it is handed a placeholder.
  afterEach(async () => {
    cleanup();
    await i18n.changeLanguage('en');
  });

  test('availability and condition, still empty, ask in Spanish', async () => {
    i18n.addResourceBundle('es', 'translation', es, true, true);
    await i18n.changeLanguage('es');
    const { container } = await renderAdd({
      collection: { kind: 'STALL', headline: 'Plain', mode: 'PROPRIETARY' },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    expect(screen.getAllByText(es.common.chooseOne)).toHaveLength(2);
    expect(screen.queryByText('Choose one')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════════
// Deposit — LEND/RENT only, and never left ambiguous across an edit
// ════════════════════════════════════════════════════════════════════════

describe('AddThingPage — the deposit field only exists in a library', () => {
  test('a stall never has a deposit input', async () => {
    const { container } = await renderAdd({
      collection: { kind: 'STALL', headline: 'Plain', mode: 'PROPRIETARY' },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-headline')).toBeTruthy());
    expect(container.querySelector('#add-thing-deposit')).toBeNull();
  });

  test('a library that only lends gets the field, with no default and never labelled as part of the price', async () => {
    const { container } = await renderAdd({
      collection: { kind: 'LIBRARY', mode: 'COMMUNITY', allowed_thing_types: ['LEND_THING'] },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-deposit')).toBeTruthy());
    // Empty, never pre-filled (DESIGN §6 — no suggested amount).
    expect(container.querySelector('#add-thing-deposit').value).toBe('');
    // A group that lends and does not rent has no price row: a shared euro icon with
    // no other cue is exactly how "10 + 50" becomes "60 €".
    expect(container.querySelector('#add-thing-fee')).toBeNull();
  });

  test('a library carries both fields, distinctly labelled', async () => {
    const { container } = await renderAdd({
      collection: { kind: 'LIBRARY', mode: 'PROPRIETARY' },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-fee')).toBeTruthy());
    expect(container.querySelector('#add-thing-deposit')).toBeTruthy();
    // Two different labels, not the same word twice — otherwise "10" next to
    // "50" reads as one 60 € cost instead of a price plus a returnable deposit.
    const feeLabel = container.querySelector('label[for="add-thing-fee"]');
    const depositLabel = container.querySelector('label[for="add-thing-deposit"]');
    expect(feeLabel.textContent).not.toBe(depositLabel.textContent);
    expect(depositLabel.textContent).toMatch(/deposit/i);
  });

  test('a deposit typed for a LEND thing reaches the POST body', async () => {
    const { container } = await renderAdd({
      collection: { kind: 'LIBRARY', mode: 'COMMUNITY', allowed_thing_types: ['LEND_THING'] },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-deposit')).toBeTruthy());
    fireEvent.change(container.querySelector('#add-thing-headline'), {
      target: { value: 'Drill' },
    });
    fireEvent.change(container.querySelector('#add-thing-deposit'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      const call = apiFetch.mock.calls.find(
        (c) => c[0] === '/api/v1/things/' && c[1]?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(JSON.parse(call[1].body)).toMatchObject({ deposit: '50' });
    });
  });

  test('leaving it empty never sends the field at all — nothing to clear on a brand-new thing', async () => {
    const { container } = await renderAdd({
      collection: { kind: 'LIBRARY', mode: 'COMMUNITY', allowed_thing_types: ['LEND_THING'] },
    });

    await waitFor(() => expect(container.querySelector('#add-thing-deposit')).toBeTruthy());
    fireEvent.change(container.querySelector('#add-thing-headline'), {
      target: { value: 'Drill' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      const call = apiFetch.mock.calls.find(
        (c) => c[0] === '/api/v1/things/' && c[1]?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(JSON.parse(call[1].body)).not.toHaveProperty('deposit');
    });
  });
});

describe('EditThingPage — a network’s thing is placed by its pickup point', () => {
  const networkThing = (over = {}) => ({
    code: 'THG001',
    type: 'LEND_THING',
    collection_kind: 'LIBRARY',
    collection_mode: 'NETWORK',
    headline: 'Drill',
    // The server shows none in a network; the column may still hold one.
    location: '',
    ...over,
  });
  const patchBody = () => {
    const call = apiFetch.mock.calls.find(
      (c) => c[0] === '/api/v1/things/THG001/' && c[1]?.method === 'PATCH'
    );
    return call && JSON.parse(call[1].body);
  };

  test('the form does not ask for a location and a save does not send one', async () => {
    const { container } = await renderEdit({ thing: networkThing() });
    await waitFor(() => expect(container.querySelector('#edit-thing-headline')).toBeTruthy());
    expect(container.querySelector('#edit-thing-location')).toBeNull();

    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(patchBody()).toBeTruthy());
    expect(patchBody()).not.toHaveProperty('location');
  });

  test('outside a network the location is asked and sent as ever', async () => {
    const { container } = await renderEdit({
      thing: networkThing({ collection_mode: 'PROPRIETARY', location: 'Gràcia' }),
    });
    await waitFor(() => expect(container.querySelector('#edit-thing-location')).toBeTruthy());

    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(patchBody()).toBeTruthy());
    expect(patchBody().location).toBe('Gràcia');
  });
});

describe('EditThingPage — deposit follows the type, explicitly', () => {
  test('a stored deposit pre-fills the field', async () => {
    const { container } = await renderEdit({
      thing: {
        code: 'THG001',
        type: 'LEND_THING',
        collection_kind: 'LIBRARY',
        headline: 'Drill',
        deposit: '50.00',
      },
    });

    await waitFor(() => expect(container.querySelector('#edit-thing-deposit')).toBeTruthy());
    expect(container.querySelector('#edit-thing-deposit').value).toBe('50');
  });

  test('the deposit is sent as null from a kind that has none, so a stored one cannot outlive it', async () => {
    // The server judges the row that lands (core/serializers/CLAUDE.md): an untouched
    // field keeps its stored value, so a thing in a stall that somehow carries a
    // deposit has to clear it itself or the save 400s.
    const { container } = await renderEdit({
      thing: {
        code: 'THG001',
        type: 'GIFT_THING',
        collection_kind: 'STALL',
        headline: 'Vase',
        deposit: '50.00',
      },
    });
    await waitFor(() => expect(container.querySelector('#edit-thing-fee')).toBeTruthy());
    expect(container.querySelector('#edit-thing-deposit')).toBeNull();

    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const call = apiFetch.mock.calls.find(
        (c) => c[0] === '/api/v1/things/THG001/' && c[1]?.method === 'PATCH'
      );
      expect(call).toBeTruthy();
      expect(JSON.parse(call[1].body).deposit).toBeNull();
    });
  });

  test('a library keeps sending the amount', async () => {
    const { container } = await renderEdit({
      thing: {
        code: 'THG001',
        type: 'LEND_THING',
        collection_kind: 'LIBRARY',
        headline: 'Drill',
        deposit: '50.00',
      },
    });
    await waitFor(() => expect(container.querySelector('#edit-thing-deposit')).toBeTruthy());

    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const call = apiFetch.mock.calls.find(
        (c) => c[0] === '/api/v1/things/THG001/' && c[1]?.method === 'PATCH'
      );
      expect(call).toBeTruthy();
      expect(JSON.parse(call[1].body).deposit).toBe('50.00');
    });
  });
});

describe('a text that opens like a language map and is not one', () => {
  // A map that parses already shows in the counter ("es 4/64 · ca 2/64"); a broken
  // one counted like prose and then showed on the card with its braces, and nothing
  // on the form said so.
  test('the headline and description say they will read as plain text', async () => {
    const { container } = await renderAdd({ collection: { allowed_thing_types: ['GIFT_THING'] } });
    const headline = await waitFor(() => {
      const el = container.querySelector('input[id$="-headline"]');
      expect(el).not.toBeNull();
      return el;
    });
    const description = container.querySelector('textarea[id$="-description"]');
    const warning = /Read as plain text/;

    fireEvent.change(headline, { target: { value: '{"es": "Taladro", "ca": "Trepant",}' } });
    expect(screen.getByText(warning)).toBeInTheDocument();

    fireEvent.change(headline, { target: { value: '{"es": "Taladro", "ca": "Trepant"}' } });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    expect(screen.getByText('es 7/64 · ca 7/64')).toBeInTheDocument();

    fireEvent.change(description, { target: { value: '{"es": "Funciona"' } });
    expect(screen.getByText(warning)).toBeInTheDocument();
  });
});

// ════════════════════════════════════════════════════════════════════════
// EditThingPage — the price puts the verb, so the price is what is edited
// ════════════════════════════════════════════════════════════════════════
describe('EditThingPage — what a save sends', () => {
  const patch = () => {
    const call = apiFetch.mock.calls.find(
      (c) => c[0] === '/api/v1/things/THG001/' && c[1]?.method === 'PATCH'
    );
    return call && JSON.parse(call[1].body);
  };

  const sale = {
    code: 'THG001',
    type: 'SELL_THING',
    collection_kind: 'STALL',
    collection_allowed_thing_types: ['GIFT_THING', 'SELL_THING'],
    headline: 'Bike',
    fee: '30.00',
  };

  test('a price is sent as typed, and no verb with it', async () => {
    const { container } = await renderEdit({ thing: sale });
    await waitFor(() => expect(container.querySelector('#edit-thing-fee')).toBeTruthy());

    fireEvent.change(container.querySelector('#edit-thing-fee'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(patch()).toBeTruthy());
    expect(patch().fee).toBe('25');
    expect(patch()).not.toHaveProperty('type');
  });

  test('clearing the price is said, so the sale becomes a gift again', async () => {
    const { container } = await renderEdit({ thing: sale });
    await waitFor(() => expect(container.querySelector('#edit-thing-fee')).toBeTruthy());

    fireEvent.change(container.querySelector('#edit-thing-fee'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(patch()).toBeTruthy());
    expect(patch().fee).toBeNull();
  });

  test('a community group whose members may not set a price has no price to edit or send', async () => {
    const { container } = await renderEdit({
      thing: {
        ...sale,
        type: 'GIFT_THING',
        fee: null,
        collection_allowed_thing_types: ['GIFT_THING'],
      },
    });
    await waitFor(() => expect(container.querySelector('#edit-thing-headline')).toBeTruthy());
    expect(container.querySelector('#edit-thing-fee')).toBeNull();

    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(patch()).toBeTruthy());
    expect(patch()).not.toHaveProperty('fee');
  });

  test('the endless switch is a stall’s, and a library’s thing has none', async () => {
    const stall = await renderEdit({ thing: sale });
    await waitFor(() =>
      expect(stall.container.querySelector('#edit-thing-is-endless')).toBeTruthy()
    );
    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patch()).toHaveProperty('is_endless'));
    stall.unmount();

    apiFetch.mockClear();
    const library = await renderEdit({
      thing: {
        code: 'THG001',
        type: 'LEND_THING',
        collection_kind: 'LIBRARY',
        collection_allowed_thing_types: ['LEND_THING', 'RENT_THING'],
        headline: 'Drill',
      },
    });
    await waitFor(() => expect(library.container.querySelector('#edit-thing-fee')).toBeTruthy());
    expect(library.container.querySelector('#edit-thing-is-endless')).toBeNull();
    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patch()).toBeTruthy());
    expect(patch()).not.toHaveProperty('is_endless');
  });

  test('a thing that is endless is loaded as endless, and a save of another field keeps it so', async () => {
    const { container } = await renderEdit({ thing: { ...sale, is_endless: true } });
    await waitFor(() => expect(container.querySelector('#edit-thing-is-endless')).toBeTruthy());
    expect(container.querySelector('#edit-thing-is-endless')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.change(container.querySelector('#edit-thing-headline'), {
      target: { value: 'Bike, retitled' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(patch()).toBeTruthy());
    expect(patch().headline).toBe('Bike, retitled');
    expect(patch().is_endless).toBe(true);
  });

  test('a sale a lending-only group kept has no price field: its collection decides, not its verb', async () => {
    const { container } = await renderEdit({
      thing: {
        code: 'THG001',
        type: 'SELL_THING',
        collection_kind: 'LIBRARY',
        collection_allowed_thing_types: ['LEND_THING'],
        headline: 'Old bike',
        fee: '30.00',
      },
    });
    await waitFor(() => expect(container.querySelector('#edit-thing-headline')).toBeTruthy());

    expect(container.querySelector('#edit-thing-fee')).toBeNull();
  });

  test('a loan a mixed stall kept is edited as a loan: its deposit stays, the stall’s switch does not appear', async () => {
    const { container } = await renderEdit({
      thing: {
        code: 'THG001',
        type: 'LEND_THING',
        collection_kind: 'STALL',
        collection_allowed_thing_types: ['GIFT_THING', 'SELL_THING'],
        headline: 'Old drill',
        deposit: '20.00',
        availability: 'IMMEDIATE',
      },
    });
    await waitFor(() => expect(container.querySelector('#edit-thing-deposit')).toBeTruthy());
    expect(container.querySelector('#edit-thing-is-endless')).toBeNull();

    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(patch()).toBeTruthy());
    expect(patch().deposit).toBe('20.00');
    // A loan's availability is live, from the calendar: the static hint is cleared.
    expect(patch().availability).toBe('');
    expect(patch()).not.toHaveProperty('type');
  });

  describe('when the save is refused', () => {
    const refusal = (status, body) => ({ ok: false, status, json: () => Promise.resolve(body) });

    const typeNewTitle = async (patchAnswer) => {
      const { container } = await renderEdit({ thing: sale, patch: patchAnswer });
      await waitFor(() => expect(container.querySelector('#edit-thing-headline')).toBeTruthy());
      const title = container.querySelector('#edit-thing-headline');
      fireEvent.change(title, { target: { value: 'Red bike' } });
      return title;
    };

    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const expectStayedWithWhatWasTyped = (title) => {
      expect(screen.queryByTestId('navigated')).toBeNull();
      expect(title).toHaveValue('Red bike');
    };

    test('a refusal the server coded is said in the reader’s language, not in its English', async () => {
      const title = await typeNewTitle(
        refusal(400, { type: ['This group doesn’t take prices.'], code: 'no_prices_here' })
      );

      save();

      expect(await screen.findByText(en.requestErrors.no_prices_here)).toBeInTheDocument();
      expect(screen.queryByText('This group doesn’t take prices.')).toBeNull();
      expectStayedWithWhatWasTyped(title);
    });

    test('a refusal without a code shows the server’s reason', async () => {
      const title = await typeNewTitle(refusal(400, { fee: ['Price must be positive.'] }));

      save();

      expect(await screen.findByText('Price must be positive.')).toBeInTheDocument();
      expectStayedWithWhatWasTyped(title);
    });

    test('a rate-limited save says "too many attempts", not that the form is wrong', async () => {
      const title = await typeNewTitle(refusal(429, {}));

      save();

      expect(await screen.findByText(en.common.tooManyAttempts)).toBeInTheDocument();
      expectStayedWithWhatWasTyped(title);
    });

    test('a request that fails says the connection is down', async () => {
      const title = await typeNewTitle(new Error('network down'));

      save();

      expect(await screen.findByText(en.common.connectionError)).toBeInTheDocument();
      expectStayedWithWhatWasTyped(title);
    });
  });

  test('a title of only spaces sends nothing and asks for one', async () => {
    const { container } = await renderEdit({ thing: sale });
    await waitFor(() => expect(container.querySelector('#edit-thing-headline')).toBeTruthy());
    const title = container.querySelector('#edit-thing-headline');
    fireEvent.change(title, { target: { value: '   ' } });

    // Nothing to press: Save waits and says the title is missing; leaving the field says it there.
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    expect(document.getElementById(save.getAttribute('aria-describedby'))).toHaveTextContent(
      'Missing: title.'
    );
    fireEvent.blur(title);
    expect(await screen.findByText(en.addThing.titleRequired)).toBeInTheDocument();
    expect(patch()).toBeUndefined();
    expect(screen.queryByTestId('navigated')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════════
// EditThingPage — what no price means: said only where it is true
// ════════════════════════════════════════════════════════════════════════
describe('EditThingPage — what no price means', () => {
  const GIFT_HELP = en.thingForm.priceStallHelp;
  const LEND_HELP = en.thingForm.priceLibraryHelp;

  test('a thing of a stall says no price is a gift', async () => {
    const { container } = await renderEdit({
      thing: { code: 'THG001', type: 'GIFT_THING', collection_kind: 'STALL', headline: 'Vase' },
    });

    await waitFor(() => expect(container.querySelector('#edit-thing-fee')).toBeTruthy());
    expect(screen.getByText(GIFT_HELP)).toBeInTheDocument();
  });

  test('a thing with no collection promises nothing about what no price makes it', async () => {
    const { container } = await renderEdit({
      thing: { code: 'THG001', type: 'GIFT_THING', headline: 'Vase' },
    });

    await waitFor(() => expect(container.querySelector('#edit-thing-fee')).toBeTruthy());
    expect(screen.queryByText(GIFT_HELP)).toBeNull();
    expect(screen.queryByText(LEND_HELP)).toBeNull();
    expect(container.querySelector('label[for="edit-thing-fee"]')).toHaveTextContent(
      en.addThing.priceOptionalLabel
    );
  });

  test('a loan a stall kept promises neither help, and its label is the neutral one', async () => {
    const { container } = await renderEdit({
      thing: {
        code: 'THG001',
        type: 'LEND_THING',
        collection_kind: 'STALL',
        collection_allowed_thing_types: ['GIFT_THING', 'SELL_THING'],
        headline: 'Old drill',
      },
    });

    await waitFor(() => expect(container.querySelector('#edit-thing-fee')).toBeTruthy());
    expect(screen.queryByText(GIFT_HELP)).toBeNull();
    expect(screen.queryByText(LEND_HELP)).toBeNull();
    expect(container.querySelector('label[for="edit-thing-fee"]')).toHaveTextContent(
      en.addThing.priceOptionalLabel
    );
  });
});

// ════════════════════════════════════════════════════════════════════════
// A thing's own schedule, in a shed that allows it
// ════════════════════════════════════════════════════════════════════════
describe('ThingForm — a machine’s own schedule', () => {
  const SHED = (unit, on = true) => ({
    kind: 'SHED',
    mode: 'PROPRIETARY',
    allowed_thing_types: ['RESERVE_THING'],
    reservation_unit: unit,
    things_own_schedule: on,
  });
  const posted = () => {
    const call = apiFetch.mock.calls.find(
      (c) => c[0] === '/api/v1/things/' && c[1]?.method === 'POST'
    );
    return call ? JSON.parse(call[1].body) : null;
  };
  const patched = () => {
    const call = apiFetch.mock.calls.find((c) => c[1]?.method === 'PATCH');
    return call ? JSON.parse(call[1].body) : null;
  };
  const following = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const create = async (container) => {
    fireEvent.change(container.querySelector('#add-thing-headline'), {
      target: { value: 'Lathe' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await settle(apiFetch);
  };
  const SHED_THING = (unit, own) => ({
    code: 'THG001',
    type: 'RESERVE_THING',
    headline: 'Lathe',
    collection_kind: 'SHED',
    collection_code: 'COL001',
    reservation_unit: unit,
    collection_things_own_schedule: true,
    ...own,
  });

  test('by the hour, its hours come after the place and before the photo', async () => {
    const { container } = await renderAdd({ collection: SHED('HOUR') });

    const hours = container.querySelector('#add-thing-own-hours');
    expect(hours).toBeTruthy();
    expect(screen.getByLabelText(en.thingForm.ownHoursLabel)).toBe(hours);
    expect(screen.getByText("Leave it blank to follow the shed's hours.")).toBeInTheDocument();
    expect(following(container.querySelector('#add-thing-location'), hours)).toBe(true);
    expect(following(hours, container.querySelector('[id^="add-thing-thumbnail"]'))).toBe(true);
  });

  test('by the day, its days are asked instead', async () => {
    const { container } = await renderAdd({ collection: SHED('DAY') });

    expect(screen.getByText(en.thingForm.ownDaysLabel)).toBeInTheDocument();
    expect(container.querySelector('#add-thing-own-hours')).toBeNull();
  });

  test.each([
    ['a shed with the switch off', SHED('HOUR', false)],
    ['a library', { kind: 'LIBRARY', mode: 'PROPRIETARY', things_own_schedule: true }],
  ])('%s asks for none and sends none', async (_label, collection) => {
    const { container } = await renderAdd({ collection });

    expect(screen.queryByText(en.thingForm.ownHoursLabel)).toBeNull();
    expect(screen.queryByText(en.thingForm.ownDaysLabel)).toBeNull();
    await create(container);
    expect(posted()).not.toHaveProperty('own_opening_hours');
    expect(posted()).not.toHaveProperty('own_open_weekdays');
  });

  test('left blank, the POST says null: it follows the shed', async () => {
    const { container } = await renderAdd({ collection: SHED('HOUR') });

    await create(container);

    expect(posted().own_opening_hours).toBeNull();
  });

  test('the hours typed reach the POST', async () => {
    const { container } = await renderAdd({ collection: SHED('HOUR') });
    const field = container.querySelector('#add-thing-own-hours');

    fireEvent.change(field, { target: { value: '{"5": [["16:00","20:00"]]}' } });
    fireEvent.blur(field);
    await create(container);

    expect(posted().own_opening_hours).toEqual({ 5: [['16:00', '20:00']] });
  });

  test('unreadable hours are refused before sending, as in Availability', async () => {
    const { container } = await renderAdd({ collection: SHED('HOUR') });
    const field = container.querySelector('#add-thing-own-hours');

    fireEvent.change(field, { target: { value: '{"5": [' } });
    fireEvent.blur(field);

    // Create waits and says why, above it; nothing is sent.
    const createButton = screen.getByRole('button', { name: 'Create' });
    expect(createButton).toBeDisabled();
    expect(
      document.getElementById(createButton.getAttribute('aria-describedby'))
    ).toHaveTextContent(en.formWait.openingHoursInvalid);
    expect(posted()).toBeNull();
  });

  test('the days chosen reach the POST', async () => {
    const { container } = await renderAdd({ collection: SHED('DAY') });

    fireEvent.click(screen.getByRole('button', { name: 'Saturday' }));
    await create(container);

    expect(posted().own_open_weekdays).toEqual([5]);
  });

  test('editing loads the days it had and the PATCH keeps them', async () => {
    await renderEdit({ thing: SHED_THING('DAY', { own_open_weekdays: [5] }) });
    const saturday = await screen.findByRole('button', { name: 'Saturday' });
    expect(saturday).toHaveAttribute('aria-pressed', 'true');

    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await settle(apiFetch);

    expect(patched().own_open_weekdays).toEqual([5]);
  });

  test('editing, emptying the days sends null: it follows the shed again', async () => {
    await renderEdit({ thing: SHED_THING('DAY', { own_open_weekdays: [5] }) });

    fireEvent.click(await screen.findByRole('button', { name: 'Saturday' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await settle(apiFetch);

    expect(patched().own_open_weekdays).toBeNull();
  });

  test('editing loads the hours it had', async () => {
    const { container } = await renderEdit({
      thing: SHED_THING('HOUR', { own_opening_hours: { 5: [['16:00', '20:00']] } }),
    });

    await waitFor(() => expect(container.querySelector('#edit-thing-own-hours')).toBeTruthy());
    expect(JSON.parse(container.querySelector('#edit-thing-own-hours').value)).toEqual({
      5: [['16:00', '20:00']],
    });
  });

  test('editing a thing of a shed without the switch shows and sends nothing', async () => {
    const { container } = await renderEdit({
      thing: SHED_THING('DAY', { collection_things_own_schedule: false }),
    });

    await waitFor(() => expect(container.querySelector('#edit-thing-headline')).toBeTruthy());
    expect(screen.queryByText(en.thingForm.ownHoursLabel)).toBeNull();
    expect(screen.queryByText(en.thingForm.ownDaysLabel)).toBeNull();
    editDescription();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await settle(apiFetch);
    expect(patched()).not.toHaveProperty('own_open_weekdays');
  });
});

describe('the one-text-per-language notice on the thing form', () => {
  test('is the same short notice as the collection forms, above the title', async () => {
    await renderAdd();

    const notice = screen.getByText(en.localized.textNotice);
    expect(screen.getByText(en.localized.textNoticeAfter)).toBeInTheDocument();
    expect(screen.getByText(/"es": "Las cosas de mamá"/).tagName).toBe('CODE');
    // Above the title it covers, not under the description.
    const title = document.getElementById('add-thing-headline');
    expect(notice.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('the title and the description point at it', async () => {
    await renderAdd();

    for (const id of ['add-thing-headline', 'add-thing-description']) {
      expect(document.getElementById(id).getAttribute('aria-describedby')).toContain(
        'add-thing-localized-info'
      );
    }
  });

  test('the component that held the long one is gone', () => {
    expect(Object.keys(import.meta.glob('../components/LocalizedInfo*'))).toEqual([]);
  });
});
