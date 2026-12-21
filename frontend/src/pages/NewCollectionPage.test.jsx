import { readFileSync } from 'node:fs';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import en from '../i18n/locales/en.json';

expect.extend(toHaveNoViolations);

// What a deployment that hides nothing, or something, answers on `/auth/me/`.
// A core test cannot assume what `deployment/` hosts elsewhere, so the forms a
// deployment may host are switched off, as the other pages that carry the notice do.
vi.mock('../utils/externalForms', () => ({ externalFormUrl: () => null }));
// The pages a deployment may send "Request access" to (`requestAccessPaths`) are switched
// off the same way: this file pins what the standalone shows, whatever `deployment/` holds.
vi.mock('../deployment', async (orig) => ({ ...(await orig()), requestAccessPaths: {} }));

let capabilities;
globalThis.fetch = vi.fn(() =>
  Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ capabilities }) })
);

import NewCollectionPage from './NewCollectionPage';
import { settle } from '../test/settle';
import { resetModules } from '../test/resetModules';

const OPEN = {
  collection_modes: ['PROPRIETARY', 'COMMUNITY'],
  collection_kinds: ['STALL', 'LIBRARY', 'SHED', 'STUDIO', 'POOL', 'SWAP'],
  thing_types: [],
  request_url: null,
};

beforeEach(async () => {
  await resetModules();
  localStorage.clear();
  // One cached `/auth/me/` per account; a fresh code per test keeps them apart.
  localStorage.setItem('userCode', `U${Math.random()}`);
  capabilities = OPEN;
  globalThis.fetch.mockClear();
});

const FormProbe = () => <p data-testid="form-state">{JSON.stringify(useLocation().state)}</p>;

const renderPage = (entry = '/new') =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/new" element={<NewCollectionPage />} />
        <Route path="/:kind/new" element={<FormProbe />} />
      </Routes>
    </MemoryRouter>
  );

const cards = () => screen.getAllByRole('listitem');

describe('the six cards', () => {
  test('are a stall, a library, a shed, a studio, shared things and a swap, in that order, each with what it is for', async () => {
    renderPage();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    expect(cards()).toHaveLength(6);
    const names = cards().map((card) => within(card).getByRole('link').textContent);
    expect(names).toEqual([
      en.kinds.STALL.long,
      en.kinds.LIBRARY.long,
      en.kinds.SHED.long,
      en.kinds.STUDIO.long,
      en.kinds.POOL.long,
      en.kinds.SWAP.long,
    ]);
    expect(within(cards()[0]).getByText(en.kinds.STALL.what)).toBeInTheDocument();
    expect(within(cards()[1]).getByText(en.kinds.LIBRARY.what)).toBeInTheDocument();
    expect(within(cards()[2]).getByText(en.kinds.SHED.what)).toBeInTheDocument();
    expect(within(cards()[3]).getByText(en.kinds.STUDIO.what)).toBeInTheDocument();
    expect(within(cards()[4]).getByText(en.kinds.POOL.what)).toBeInTheDocument();
    expect(within(cards()[5]).getByText(en.kinds.SWAP.what)).toBeInTheDocument();
  });

  test('a card has no heading of its own: its text and a button named after the kind', async () => {
    renderPage();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    expect(within(document.querySelector('.kind-cards')).queryByRole('heading')).toBeNull();
    expect(document.querySelector('.kind-card-title')).toBeNull();
    for (const [index, kind] of ['STALL', 'LIBRARY', 'SHED', 'STUDIO', 'POOL', 'SWAP'].entries()) {
      const card = cards()[index];
      expect(within(card).getByText(en.kinds[kind].what)).toHaveClass('kind-card-what');
      expect(within(card).getByRole('link', { name: en.kinds[kind].long })).toHaveAttribute(
        'href',
        `/${kind.toLowerCase()}/new`
      );
    }
  });

  test('the text of a card is bold and the title rule is gone from the stylesheet', () => {
    const css = readFileSync('src/App.css', 'utf8');
    const what = /\.kind-card-what\s*\{([^}]*)\}/.exec(css);
    expect(what?.[1]).toMatch(/font-weight:\s*700/);
    expect(css).not.toContain('.kind-card-title');
  });

  test('the page is titled "Create collection" and the tab says so', async () => {
    renderPage();

    expect(
      await screen.findByRole('heading', { level: 1, name: en.createCollection.pageTitle })
    ).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(en.titles.newCollection));
  });

  test('each button goes to its own form, and there is one button per card', async () => {
    renderPage();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    const hrefs = cards().map((card) => {
      const links = within(card).getAllByRole('link');
      expect(links).toHaveLength(1);
      return [links[0].textContent, links[0].getAttribute('href')];
    });
    expect(hrefs).toEqual([
      [en.kinds.STALL.long, '/stall/new'],
      [en.kinds.LIBRARY.long, '/library/new'],
      [en.kinds.SHED.long, '/shed/new'],
      [en.kinds.STUDIO.long, '/studio/new'],
      [en.kinds.POOL.long, '/pool/new'],
      [en.kinds.SWAP.long, '/swap/new'],
    ]);
  });

  test("each kind's button is as wide as its card", async () => {
    renderPage();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    const buttons = cards().map((card) => within(card).getByRole('link'));
    expect(buttons).toHaveLength(6);
    for (const button of buttons) {
      expect(button).toHaveClass('button-link--full');
      // Full width by itself, not through a row that only stretches it on a phone.
      expect(button.closest('.button-row-wide')).toBeNull();
    }
  });

  test('has no accessibility violations, heading order included', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    await settle(globalThis.fetch);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('the kind is for good, and the page says so', () => {
  test('it is said above the cards', async () => {
    renderPage();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    expect(screen.getByText(en.kinds.chooseIntro)).toBeInTheDocument();
    expect(en.kinds.chooseIntro).toMatch(/can't be changed/);
  });

  test('it is said too when the cards have no button for the deployment', async () => {
    capabilities = {
      collection_modes: ['PROPRIETARY'],
      collection_kinds: ['STALL'],
      thing_types: ['GIFT_THING', 'SELL_THING'],
      request_url: null,
    };
    renderPage();
    await settle(globalThis.fetch);

    expect(screen.getByText(en.kinds.chooseIntro)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: en.kinds.LIBRARY.long })).toBeNull();
  });
});

describe('the way back', () => {
  const back = { backPath: '/welcome', backLabel: 'Welcome' };
  const from = { pathname: '/new', state: back };

  test('without a state the arrow goes home', async () => {
    renderPage();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    const arrow = screen.getByRole('link', { name: new RegExp(en.common.home) });
    expect(arrow).toHaveAttribute('href', '/');
  });

  test('the arrow follows the state of whoever opened the page', async () => {
    renderPage(from);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    const arrow = screen.getByRole('link', { name: /Welcome/ });
    expect(arrow).toHaveAttribute('href', '/welcome');
  });

  test('a kind button hands the same state on to its form', async () => {
    renderPage(from);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    fireEvent.click(within(cards()[1]).getByRole('link'));

    expect(await screen.findByTestId('form-state')).toHaveTextContent(JSON.stringify(back));
  });
});

describe('a deployment that gives out only some kinds', () => {
  const ONLY_STALL = {
    collection_modes: ['PROPRIETARY'],
    collection_kinds: ['STALL'],
    thing_types: ['GIFT_THING', 'SELL_THING'],
    request_url: 'https://example.test/ask/',
  };

  test('the others keep their card but lose the button, and say where to ask', async () => {
    capabilities = ONLY_STALL;
    renderPage();

    await waitFor(() =>
      expect(within(cards()[1]).queryByRole('link', { name: en.kinds.LIBRARY.long })).toBeNull()
    );
    expect(within(cards()[0]).getByRole('link', { name: en.kinds.STALL.long })).toHaveAttribute(
      'href',
      '/stall/new'
    );
    for (const [index, kind] of [
      [1, 'LIBRARY'],
      [2, 'SHED'],
      [3, 'STUDIO'],
      [4, 'POOL'],
      [5, 'SWAP'],
    ]) {
      const card = cards()[index];
      expect(within(card).getByText(en.kinds[kind].what)).toBeVisible();
      const ask = await within(card).findByRole('link', { name: /request access/i });
      expect(ask).toHaveAttribute('href', 'https://example.test/ask/');
      expect(card).toHaveTextContent(/need approval/i);
    }
    expect(screen.getAllByRole('link', { name: /request access/i })).toHaveLength(5);
  });

  test('with nowhere to ask it says the kind is not available, and offers no button', async () => {
    capabilities = { ...ONLY_STALL, request_url: null };
    renderPage();

    await waitFor(() => expect(cards()[1]).toHaveTextContent(/not available/i));
    expect(within(cards()[1]).queryByRole('link')).toBeNull();
    expect(within(cards()[2]).queryByRole('link')).toBeNull();
    expect(within(cards()[0]).getByRole('link')).toBeInTheDocument();
  });

  test('has no accessibility violations either', async () => {
    capabilities = ONLY_STALL;
    const { container } = renderPage();
    await waitFor(() => expect(cards()[2]).toHaveTextContent(/need approval/i));

    await settle(globalThis.fetch);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('when the answer is not known', () => {
  test('every card offers its button: the server is the gate', async () => {
    globalThis.fetch.mockImplementationOnce(() => Promise.reject(new Error('offline')));
    renderPage();

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(cards().flatMap((card) => within(card).getAllByRole('link'))).toHaveLength(6);
  });
});

// A deployment may give a withheld kind a page of its own to ask on
// (`deployment/requestAccessPaths`); the module is mocked, upstream's map is empty.
describe('a deployment with a page to ask on for what it withholds', () => {
  afterEach(() => vi.doUnmock('../deployment'));

  async function renderWith(paths, request_url = 'https://example.test/ask/') {
    await resetModules();
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath: null,
      faqPath: null,
      externalForms: null,
      deploymentI18n: {},
      requestAccessPaths: paths,
      NewCollectionNotice: null,
    }));
    capabilities = {
      collection_modes: ['PROPRIETARY'],
      collection_kinds: ['STALL'],
      thing_types: ['GIFT_THING', 'SELL_THING'],
      request_url,
    };
    const { default: Page } = await import('./NewCollectionPage');
    render(
      <MemoryRouter initialEntries={['/new']}>
        <Routes>
          <Route path="/new" element={<Page />} />
          <Route path="/access/:need" element={<p data-testid="access" />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findAllByRole('listitem');
  }

  const requestLink = async (cardIndex) =>
    within((await screen.findAllByRole('listitem'))[cardIndex]).findByRole('link', {
      name: /Request access/,
    });

  test('the library’s button goes to its page and the shed’s to its own, in the same tab', async () => {
    await renderWith({ LIBRARY: '/access/library', SHED: '/access/shed' });

    const library = await requestLink(1);
    expect(library).toHaveAttribute('href', '/access/library');
    expect(library).not.toHaveAttribute('target');
    const shed = await requestLink(2);
    expect(shed).toHaveAttribute('href', '/access/shed');
    expect(shed).not.toHaveAttribute('target');
  });

  test('a normal click on the library’s button navigates inside the app', async () => {
    await renderWith({ LIBRARY: '/access/library', SHED: '/access/shed' });

    fireEvent.click(await requestLink(1));

    expect(await screen.findByTestId('access')).toBeInTheDocument();
  });

  test('a kind with no page of its own keeps the address it always had, in a new tab', async () => {
    await renderWith({ LIBRARY: '/access/library' });

    const shed = await requestLink(2);
    expect(shed).toHaveAttribute('href', 'https://example.test/ask/');
    expect(shed).toHaveAttribute('target', '_blank');
  });
});

// A deployment may paint a notice of its own under the title (`deployment/NewCollectionNotice`);
// upstream exports `null`, and the module is mocked here to give it one.
describe('a notice of the deployment on the page', () => {
  afterEach(() => vi.doUnmock('../deployment'));

  async function renderWithNotice(NewCollectionNotice) {
    await resetModules();
    vi.doMock('../deployment', async (orig) => ({
      ...(await orig()),
      requestAccessPaths: {},
      NewCollectionNotice,
    }));
    const { default: Page } = await import('./NewCollectionPage');
    render(
      <MemoryRouter initialEntries={['/new']}>
        <Routes>
          <Route path="/new" element={<Page />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findAllByRole('listitem');
  }

  test('the standalone paints nothing besides the title and the six cards', async () => {
    await renderWithNotice(null);

    expect(screen.queryByTestId('deployment-notice')).toBeNull();
    expect(cards()).toHaveLength(6);
  });

  test('a notice is painted once, before the cards', async () => {
    await renderWithNotice(() => <p data-testid="deployment-notice">Beta</p>);

    const notice = screen.getAllByTestId('deployment-notice');
    expect(notice).toHaveLength(1);
    expect(
      notice[0].compareDocumentPosition(cards()[0]) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(cards()).toHaveLength(6);
  });
});
