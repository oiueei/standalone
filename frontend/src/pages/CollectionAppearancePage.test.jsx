import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { axe, toHaveNoViolations } from 'jest-axe';

expect.extend(toHaveNoViolations);

window.scrollTo = vi.fn();

const navigate = vi.fn();
vi.mock('react-router', async () => ({
  ...(await vi.importActual('react-router')),
  useNavigate: () => navigate,
}));

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: () => 'tok',
}));

vi.mock('../hooks/useCollectionLanguage', () => ({ default: vi.fn() }));

import { apiFetch } from '../services/api';
import en from '../i18n/locales/en.json';
import CollectionAppearancePage from './CollectionAppearancePage';
import { dropHdsStyles } from '../test/dropHdsStyles';
import { settle } from '../test/settle';
import { rulesFor } from '../test/cssRules';
import { arrivalState } from '../hooks/useArrivalNotice';

// Save waits until something differs: a field these tests do not judge is edited.
const editHome = () =>
  fireEvent.change(document.querySelector('#appearance-home-page'), {
    target: { value: 'https://edited.example/' },
  });

const THEEEMES = [
  { code: 'T1', name: 'Pine', color_01: 'coat-of-arms', color_02: 'white', color_03: 'black-5' },
  { code: 'T2', name: 'Sky', color_01: 'bus', color_02: 'white', color_03: 'black-5' },
];

const COLLECTION = {
  code: 'COL001',
  is_curator: true,
  headline: 'Kitchen Collection',
  description: 'Things from the kitchen',
  kind: 'STALL',
  mode: 'COMMUNITY',
  // What other pages own: the PATCH of this page must leave all of it alone.
  allowed_thing_types: ['GIFT_THING'],
  welcome_doc: 'welcome.pdf',
  language: 'ca',
  theeeme: 'T2',
  koro: 'wave',
  tags: ['Kitchen'],
  home_page: 'https://example.test',
  thumbnail: 'logo.png',
  thumbnail_url: 'https://cdn.test/logo.png',
};

function mockApi({ collection = COLLECTION, save = { ok: true } } = {}) {
  apiFetch.mockImplementation((url, opts) => {
    if (opts?.method === 'PATCH') {
      return Promise.resolve({
        ok: save.ok,
        status: save.status ?? (save.ok ? 200 : 400),
        json: async () => save.body ?? {},
      });
    }
    if (String(url).includes('/theeemes/')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => THEEEMES });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => collection });
  });
}

const patchBody = () => {
  const call = apiFetch.mock.calls.find(([, opts]) => opts?.method === 'PATCH');
  return call ? JSON.parse(call[1].body) : null;
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/stall/COL001/settings/appearance']}>
      <Routes>
        <Route path="/stall/:code/settings/appearance" element={<CollectionAppearancePage />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  dropHdsStyles();
  localStorage.clear();
  localStorage.setItem('userCode', 'USR001');
  vi.clearAllMocks();
});
afterEach(() => vi.restoreAllMocks());

describe('CollectionAppearancePage', () => {
  test('shows what the collection has saved', async () => {
    mockApi();
    renderPage();

    expect(await screen.findByRole('heading', { level: 1, name: 'Appearance' })).toBeVisible();
    expect(screen.getByDisplayValue('https://example.test')).toBeInTheDocument();
    expect(screen.getByText('Kitchen')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Sky' })).toBeChecked());
    expect(screen.getByRole('radio', { name: 'Pine' })).not.toBeChecked();
    // The saved logo is shown as the preview, with its way to remove it.
    expect(screen.getByRole('img', { name: 'Image preview' })).toHaveAttribute(
      'src',
      'https://cdn.test/logo.png'
    );
  });

  test('without a logo it asks for one, naming the formats and the size the upload takes', async () => {
    mockApi({ collection: { ...COLLECTION, thumbnail: '', thumbnail_url: '' } });
    renderPage();

    expect(await screen.findByText('Logo or header image')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Bitmap image files only (JPG, PNG, WebP, GIF, HEIC/HEIF, AVIF, BMP and TIFF), max 10 MB.'
      )
    ).toBeInTheDocument();
  });

  test('lists the palettes the API lists, and nothing else', async () => {
    mockApi();
    renderPage();

    const group = await screen.findByRole('group', { name: 'Theeeme' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((r) => r.closest('label').textContent)
    ).toEqual(['Pine', 'Sky']);
    expect(document.body.textContent).not.toMatch(/braaanding|OIUEEI palette/i);
    // It is the saved palette, so there is nothing to say about a random draw.
    expect(screen.queryByText(/chosen at random/)).toBeNull();
  });

  test('marks the wave the collection has', async () => {
    mockApi();
    renderPage();

    const group = await screen.findByRole('group', { name: 'Koro' });
    expect(within(group).getByRole('radio', { name: 'Wave' })).toBeChecked();
    expect(within(group).getByRole('radio', { name: 'Basic' })).not.toBeChecked();
  });

  test('explains the tags in languages in a notice above the field', async () => {
    mockApi();
    renderPage();

    expect(await screen.findByText(/Write the tags in one language only/)).toBeInTheDocument();
    expect(screen.getByText('{"es": "Juguetes", "ca": "Joguines"}')).toBeInTheDocument();
  });

  test('saves exactly its own fields and nothing the collection keeps elsewhere', async () => {
    mockApi();
    renderPage();
    await screen.findByDisplayValue('https://example.test');
    await settle(apiFetch);

    editHome();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('/stall/COL001', {
        state: arrivalState('collectionPage.saved'),
      })
    );
    const body = patchBody();
    // The page's boundary: every key it may send, and no other. A copy of the edit
    // form's body would add `allowed_thing_types`, `welcome_doc` and `language`.
    expect(Object.keys(body).sort()).toEqual(['home_page', 'koro', 'tags', 'theeeme', 'thumbnail']);
    expect(body).toEqual({
      thumbnail: 'logo.png',
      koro: 'wave',
      tags: ['Kitchen'],
      home_page: 'https://edited.example/',
      theeeme: 'T2',
    });
  });

  test('sends no palette when the collection has none and none is picked', async () => {
    mockApi({ collection: { ...COLLECTION, theeeme: '' } });
    renderPage();
    await screen.findByDisplayValue('https://example.test');
    await settle(apiFetch);

    editHome();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(Object.keys(patchBody()).sort()).toEqual(['home_page', 'koro', 'tags', 'thumbnail']);
  });

  test('a palette and a wave picked on the page are what is saved', async () => {
    mockApi();
    renderPage();
    await screen.findByDisplayValue('https://example.test');
    fireEvent.click(await screen.findByRole('radio', { name: 'Pine' }));
    fireEvent.click(screen.getByRole('radio', { name: /Calm/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(patchBody()).toMatchObject({ theeeme: 'T1', koro: 'calm' });
  });

  test('an edited home page reaches the PATCH, trimmed', async () => {
    mockApi();
    renderPage();
    const web = await screen.findByDisplayValue('https://example.test');
    await settle(apiFetch);

    fireEvent.change(web, { target: { value: '  https://ateneu.example/  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(patchBody().home_page).toBe('https://ateneu.example/');
  });

  test('picking another palette moves the mark', async () => {
    mockApi();
    renderPage();
    const group = await screen.findByRole('group', { name: 'Theeeme' });
    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Sky' })).toBeChecked());

    fireEvent.click(within(group).getByRole('radio', { name: 'Pine' }));

    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Pine' })).toBeChecked());
    expect(within(group).getByRole('radio', { name: 'Sky' })).not.toBeChecked();
  });

  test('a list of palettes that cannot be read leaves the page working, with no picker', async () => {
    apiFetch.mockImplementation((url) =>
      String(url).includes('/theeemes/')
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({ ok: true, status: 200, json: async () => COLLECTION })
    );
    renderPage();
    await screen.findByDisplayValue('https://example.test');
    await settle(apiFetch);

    expect(screen.queryByRole('group', { name: 'Theeeme' })).not.toBeInTheDocument();
    // The wave still is.
    expect(screen.getByRole('group', { name: 'Koro' })).toBeInTheDocument();
  });

  test('a collection that cannot be read gives no form, so there is nothing to save', async () => {
    mockApi();
    // The collection read fails: no form is painted, so a save could never send blanks.
    apiFetch.mockImplementation((url) =>
      String(url).includes('/theeemes/')
        ? Promise.resolve({ ok: true, status: 200, json: async () => THEEEMES })
        : Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    );
    renderPage();

    expect(await screen.findByText(en.editCollection.errorLoading)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(patchBody()).toBeNull();
  });

  test('a refusal of the server is shown as its own message', async () => {
    mockApi({
      save: { ok: false, status: 400, body: { home_page: ['Enter a valid URL.'] } },
    });
    renderPage();
    await screen.findByDisplayValue('https://example.test');
    await settle(apiFetch);
    navigate.mockClear();

    editHome();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/Enter a valid URL/)).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('the web address', () => {
  const FIELD = /^Web address/;
  const TAKEN = 'This name is already taken. Choose another one.';
  const availabilityCalls = () =>
    apiFetch.mock.calls.filter(([url]) => String(url).includes('/slug-available/'));
  const lastQuestion = () => {
    const calls = availabilityCalls();
    return new URL(calls[calls.length - 1][0], 'http://x').searchParams;
  };

  // The API as the page sees it, with `/slug-available/` answered by `answer(slug)`.
  function mockWithAvailability(answer, collection = COLLECTION, save = { ok: true }) {
    apiFetch.mockImplementation((url, opts) => {
      if (String(url).includes('/slug-available/')) {
        const slug = new URL(url, 'http://x').searchParams.get('slug');
        return Promise.resolve({ ok: true, status: 200, json: async () => answer(slug) });
      }
      if (opts?.method === 'PATCH') {
        return Promise.resolve({
          ok: save.ok,
          status: save.status ?? (save.ok ? 200 : 400),
          json: async () => save.body ?? {},
          // The page reads a refusal off a copy, as a real Response allows.
          clone: () => ({ json: async () => save.body ?? {} }),
        });
      }
      if (String(url).includes('/theeemes/')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => THEEEMES });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => collection });
    });
  }
  const free = (slug) => ({ slug, available: true, reason: null });
  const type = (value) =>
    fireEvent.change(screen.getByRole('textbox', { name: FIELD }), { target: { value } });
  const load = async () => {
    renderPage();
    await screen.findByDisplayValue(COLLECTION.home_page);
    await settle(apiFetch);
  };
  const SLOW = { timeout: 2000 };

  test('shows the name the collection has, under the home page, with its notice and its rules', async () => {
    mockWithAvailability(free, { ...COLLECTION, slug: 'casa-de-lulu' });
    await load();

    const field = screen.getByRole('textbox', { name: FIELD });
    expect(field).toHaveValue('casa-de-lulu');
    const home = screen.getByRole('textbox', { name: /Home page/ });
    expect(home.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(en.collectionSettings.webAddress.notice)).toBeInTheDocument();
    expect(screen.getByText(en.collectionSettings.webAddress.helper)).toBeInTheDocument();
    // What it already has is not a question for the server.
    expect(availabilityCalls()).toHaveLength(0);
  });

  test('a name with the wrong shape is refused as it is typed, with no question to the server', async () => {
    mockWithAvailability(free);
    await load();

    type('ab');

    expect(
      (await screen.findAllByText(en.collectionSettings.webAddress.errors.format))[0]
    ).toBeVisible();
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    // The reason is said above Save, joined to it.
    expect(document.getElementById(save.getAttribute('aria-describedby'))).toHaveTextContent(
      en.collectionSettings.webAddress.errors.format
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(availabilityCalls()).toHaveLength(0);
  });

  test('a free name says it is available and shows the whole address', async () => {
    mockWithAvailability(free);
    await load();

    type('  Casa-De-Lulu ');

    const address = `${window.location.origin}/c/casa-de-lulu`;
    expect(await screen.findByText(`Available · ${address}`, {}, SLOW)).toBeVisible();
    expect(lastQuestion().get('slug')).toBe('casa-de-lulu');
    expect(lastQuestion().get('collection')).toBe('COL001');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test.each([
    ['taken', TAKEN],
    ['reserved', 'This name is reserved. Choose another one.'],
    ['limit', en.collectionSettings.webAddress.errors.limit],
    ['too_many', en.collectionSettings.webAddress.errors.too_many],
  ])(
    'a name the server says is %s is said in the field and cannot be saved',
    async (reason, text) => {
      mockWithAvailability((slug) => ({ slug, available: false, reason }));
      await load();

      type('casa-de-lulu');

      expect((await screen.findAllByText(text, {}, SLOW))[0]).toBeVisible();
      expect(screen.queryByText(/^Available/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    }
  );

  test('typing in quick succession asks the server once, about the last name', async () => {
    mockWithAvailability(free);
    await load();

    // Each key comes sooner than the pause, so none of the earlier names is asked.
    const pause = () => act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    type('cas');
    await pause();
    type('casa');
    await pause();
    type('casa-d');
    await screen.findByText(/^Available/, {}, SLOW);

    expect(availabilityCalls()).toHaveLength(1);
    expect(lastQuestion().get('slug')).toBe('casa-d');
  });

  test('the answer to an older name never replaces the answer to the one typed last', async () => {
    let answerFirst;
    apiFetch.mockImplementation((url) => {
      if (String(url).includes('/slug-available/')) {
        const slug = new URL(url, 'http://x').searchParams.get('slug');
        if (slug === 'first-name') {
          return new Promise((resolve) => {
            answerFirst = () =>
              resolve({
                ok: true,
                status: 200,
                json: async () => ({ slug, available: false, reason: 'taken' }),
              });
          });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => free(slug) });
      }
      if (String(url).includes('/theeemes/')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => THEEEMES });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => COLLECTION });
    });
    await load();

    type('first-name');
    await waitFor(() => expect(availabilityCalls()).toHaveLength(1), SLOW);
    type('second-name');
    expect(await screen.findByText(/^Available · .*second-name$/, {}, SLOW)).toBeVisible();

    await act(async () => answerFirst());

    expect(screen.getByText(/^Available · .*second-name$/)).toBeVisible();
    expect(screen.queryByText(TAKEN)).toBeNull();
  });

  test('the name goes in the PATCH normalized, and only when it changed', async () => {
    mockWithAvailability(free, { ...COLLECTION, slug: 'casa-de-lulu' });
    await load();

    editHome();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(patchBody()).not.toHaveProperty('slug');

    navigate.mockClear();
    apiFetch.mockClear();
    type('  New-Name ');
    await screen.findByText(/^Available/, {}, SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(patchBody().slug).toBe('new-name');
  });

  test('typing the same name in other letters is not a change', async () => {
    mockWithAvailability(free, { ...COLLECTION, slug: 'casa-de-lulu' });
    await load();

    type('  CASA-de-lulu ');
    editHome();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(patchBody()).not.toHaveProperty('slug');
    expect(availabilityCalls()).toHaveLength(0);
  });

  test('emptying the field sends an empty name, which removes it', async () => {
    mockWithAvailability(free, { ...COLLECTION, slug: 'casa-de-lulu' });
    await load();

    type('');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(patchBody().slug).toBe('');
  });

  test('a 400 on the slug is painted in the field and not as a toast', async () => {
    mockWithAvailability(free, COLLECTION, { ok: false, status: 400, body: { slug: ['taken'] } });
    await load();

    type('casa-de-lulu');
    await screen.findByText(/^Available/, {}, SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findAllByText(TAKEN))[0]).toBeVisible();
    // The refusal takes the focus to the field that has to change.
    await waitFor(() => expect(screen.getByRole('textbox', { name: FIELD })).toHaveFocus());
    expect(screen.queryByText(en.editCollection.errorSaving)).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    // Typing another name takes the refusal off the new one.
    type('other-name');
    expect(screen.queryByText(TAKEN)).toBeNull();
  });

  test('a 400 with a refusal the page has no words for is the toast, and the field stays clean', async () => {
    mockWithAvailability(free, COLLECTION, {
      ok: false,
      status: 400,
      body: { slug: ['Something else'] },
    });
    await load();

    type('casa-de-lulu');
    await screen.findByText(/^Available/, {}, SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/Something else/)).toBeVisible();
    const field = screen.getByRole('textbox', { name: FIELD });
    expect(field.getAttribute('aria-describedby') || '').not.toMatch(/-error/);
    expect(screen.queryByText(/webAddress\.errors/)).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  test('an availability reason the page has no words for is no verdict: neither refused nor available', async () => {
    mockWithAvailability((slug) => ({ slug, available: false, reason: 'something_new' }));
    await load();

    type('casa-de-lulu');
    await waitFor(() => expect(availabilityCalls()).toHaveLength(1), SLOW);
    await settle(apiFetch);

    const field = screen.getByRole('textbox', { name: FIELD });
    expect(field.getAttribute('aria-describedby') || '').not.toMatch(/-error/);
    expect(screen.queryByText(/^Available/)).toBeNull();
    expect(screen.queryByText(/webAddress\.errors/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('has no accessibility violations with the section on screen', async () => {
    mockWithAvailability(free, { ...COLLECTION, slug: 'casa-de-lulu' });
    const { container } = renderPage();
    await screen.findByDisplayValue('casa-de-lulu');
    await settle(apiFetch);

    expect(await axe(container)).toHaveNoViolations();
  });

  test('the section says the same in the three languages', async () => {
    const es = (await import('../i18n/locales/es.json')).default.collectionSettings.webAddress;
    const ca = (await import('../i18n/locales/ca.json')).default.collectionSettings.webAddress;
    for (const section of [es, ca]) {
      expect(Object.keys(section).sort()).toEqual(
        Object.keys(en.collectionSettings.webAddress).sort()
      );
      expect(Object.keys(section.errors).sort()).toEqual(
        Object.keys(en.collectionSettings.webAddress.errors).sort()
      );
      expect(section.available).toContain('{{url}}');
    }
  });
});

// One stop of Tab per group, and the arrows inside it: native radios, so the browser does it.
// jsdom has no Tab, so the rule is applied by hand: a radio group is one stop, wherever its
// checked radio is, and everything else is a stop unless it is taken out of the order.
describe('the palette and the wave are one stop of Tab each', () => {
  const stops = (root) => {
    const seen = new Set();
    return [...root.querySelectorAll('input, button, a[href], [tabindex]')].filter((el) => {
      if (el.tabIndex < 0 || el.disabled) return false;
      if (el.type === 'radio') {
        if (seen.has(el.name)) return false;
        seen.add(el.name);
      }
      return true;
    });
  };

  test('each is a set of native radios sharing a name of their own', async () => {
    mockApi();
    renderPage();
    const palettes = await screen.findByRole('group', { name: 'Theeeme' });
    const waves = screen.getByRole('group', { name: 'Koro' });

    const names = (group) =>
      new Set(
        within(group)
          .getAllByRole('radio')
          .map((r) => r.name)
      );
    expect(names(palettes).size).toBe(1);
    expect(names(waves).size).toBe(1);
    expect([...names(palettes)][0]).not.toBe([...names(waves)][0]);
    expect(within(waves).getAllByRole('radio')).toHaveLength(6);
    expect(palettes.tagName).toBe('FIELDSET');
  });

  test('Tab crosses either group in one stop', async () => {
    mockApi();
    renderPage();
    const palettes = await screen.findByRole('group', { name: 'Theeeme' });
    const waves = screen.getByRole('group', { name: 'Koro' });

    expect(stops(palettes)).toHaveLength(1);
    expect(stops(waves)).toHaveLength(1);
  });

  test('two pages of groups never share a name: the name comes from the instance', async () => {
    mockApi();
    const { container } = renderPage();
    await screen.findByRole('group', { name: 'Theeeme' });

    const names = [...container.querySelectorAll('input[type="radio"]')].map((r) => r.name);
    expect(names).toHaveLength(8);
    expect(new Set(names).size).toBe(2);
    expect(names.every((n) => n && n.length > 3)).toBe(true);
  });

  test('the focus ring is drawn on the option the hidden radio belongs to', () => {
    for (const option of ['.theeeme-option', '.koro-option']) {
      expect(
        rulesFor(`${option}:has(input:focus-visible)`).some((body) =>
          /outline|box-shadow/.test(body)
        )
      ).toBe(true);
    }
  });
});
