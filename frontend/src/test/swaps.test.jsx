import { useEffect } from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { axe, toHaveNoViolations } from 'jest-axe';
import i18n from 'i18next';
import en from '../i18n/locales/en.json';
import es from '../i18n/locales/es.json';
import ca from '../i18n/locales/ca.json';

expect.extend(toHaveNoViolations);

window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(() =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })
  ),
  getCsrfToken: vi.fn(() => 'mock-csrf'),
}));

import { apiFetch } from '../services/api';
import SwapPage from '../pages/SwapPage';
import ThingTags from '../components/ThingTags';
import InboxNotifications from '../components/InboxNotifications';
import AddThingPage from '../pages/AddThingPage';
import { settle } from './settle';
import declarePalette from './declarePalette';

/**
 * Swaps in the app: asking (only with something of one's own on offer), the
 * negotiation page with each side's moves in turn, the inbox, and a thing that came by
 * a swap going back in.
 */
const respond = (data, ok = true, status = ok ? 200 : 400) => ({
  ok,
  status,
  json: () => Promise.resolve(data),
  clone() {
    return respond(data, ok, status);
  },
});

const brief = (code, headline) => ({ code, headline, thumbnail_url: '', status: 'ACTIVE' });
const SWAP = {
  code: 'SWP001',
  status: 'OPEN',
  turn: 'OWNER',
  my_side: 'OWNER',
  my_turn: true,
  thing: brief('BIKE01', 'Bike'),
  owner: { code: 'LELE01', name: 'Lele' },
  requester: { code: 'LILI01', name: 'Lili' },
  offered: [],
  collection_code: 'SWAP01',
  collection_kind: 'SWAP',
  history: [{ by: 'REQUESTER', move: 'ask', things: [], at: '2027-01-06T10:00:00Z' }],
  requester_things: [
    brief('HELM01', 'Helmet'),
    brief('LAMP01', 'Lamp'),
    brief('BOOK01', 'Book'),
    brief('KETL01', 'Kettle'),
  ],
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('userCode', 'LELE01');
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
afterEach(() => vi.restoreAllMocks());

const posted = (pattern) =>
  apiFetch.mock.calls.find(([url, o]) => o?.method === 'POST' && pattern.test(url));

// A move that asks first: its trigger opens a modal dialog, and the dialog's own
// button is what sends it.
const openConfirm = (name) => {
  fireEvent.click(screen.getByRole('button', { name }));
  return screen.getByRole('dialog');
};
const confirmMove = (name, confirmName = name) =>
  fireEvent.click(within(openConfirm(name)).getByRole('button', { name: confirmName }));

function renderSwap(swap, after = (s) => s) {
  apiFetch.mockImplementation((url, opts = {}) => {
    if (opts.method === 'POST') return Promise.resolve(respond(after(swap)));
    return Promise.resolve(respond(swap));
  });
  return render(
    <MemoryRouter initialEntries={['/swaps/SWP001']}>
      <Routes>
        <Route path="/swaps/:code" element={<SwapPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('the negotiation page', () => {
  test('the owner’s first move is choosing one to three of the asker’s things', async () => {
    renderSwap(SWAP);
    await screen.findByText(en.swap.onTheTable);

    for (const name of ['Helmet', 'Lamp', 'Book']) {
      fireEvent.click(screen.getByRole('checkbox', { name }));
    }

    expect(screen.getByRole('checkbox', { name: 'Kettle' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: en.swap.accept })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: en.swap.propose }));
    await waitFor(() => expect(posted(/\/offer\/$/)).toBeTruthy());
    expect(JSON.parse(posted(/\/offer\/$/)[1].body)).toEqual({
      things: ['HELM01', 'LAMP01', 'BOOK01'],
    });
  });

  test('with an offer on the table, whoever has the turn accepts, counters or turns it down', async () => {
    renderSwap({ ...SWAP, offered: [brief('HELM01', 'Helmet')] }, (s) => ({
      ...s,
      status: 'AGREED',
      my_turn: false,
    }));
    await screen.findByText(en.swap.onTheTable);

    expect(screen.getByRole('button', { name: en.swap.counter })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.swap.reject })).toBeInTheDocument();
    confirmMove(en.swap.accept, en.swap.acceptConfirm);

    expect(await screen.findByText(en.swap.status.AGREED)).toBeInTheDocument();
    expect(posted(/\/accept\/$/)).toBeTruthy();
  });

  test('countering is choosing again', async () => {
    renderSwap({ ...SWAP, offered: [brief('HELM01', 'Helmet')] });
    await screen.findByText(en.swap.onTheTable);

    fireEvent.click(screen.getByRole('button', { name: en.swap.counter }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kettle' }));
    fireEvent.click(screen.getByRole('button', { name: en.swap.propose }));

    await waitFor(() => expect(posted(/\/offer\/$/)).toBeTruthy());
    expect(JSON.parse(posted(/\/offer\/$/)[1].body)).toEqual({ things: ['KETL01'] });
  });

  test('a counter-offer can be abandoned: Accept and Turn it down come back, nothing sent', async () => {
    renderSwap({ ...SWAP, offered: [brief('HELM01', 'Helmet')] });
    await screen.findByText(en.swap.onTheTable);

    fireEvent.click(screen.getByRole('button', { name: en.swap.counter }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kettle' }));
    fireEvent.click(screen.getByRole('button', { name: en.common.cancel }));

    expect(screen.getByRole('button', { name: en.swap.accept })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.swap.reject })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(apiFetch.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: en.swap.counter }));
    expect(screen.getByRole('checkbox', { name: 'Kettle' })).not.toBeChecked();
  });

  test('the owner’s first offer has nothing to go back to, so no Cancel', async () => {
    renderSwap(SWAP);
    await screen.findByRole('checkbox', { name: 'Helmet' });

    expect(screen.queryByRole('button', { name: en.common.cancel })).toBeNull();
  });

  test('not the reader’s turn: whose it is, and no moves — but the asker can withdraw', async () => {
    localStorage.setItem('userCode', 'LILI01');
    renderSwap({ ...SWAP, my_side: 'REQUESTER', my_turn: false });
    await screen.findByText(en.swap.onTheTable);

    expect(screen.getByText("It's Lele's turn.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.swap.accept })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    confirmMove(en.swap.withdraw);
    await waitFor(() => expect(posted(/\/withdraw\/$/)).toBeTruthy());
  });

  test('the history says who did what', async () => {
    renderSwap({
      ...SWAP,
      offered: [brief('HELM01', 'Helmet')],
      history: [
        ...SWAP.history,
        { by: 'OWNER', move: 'offer', things: ['HELM01'], at: '2027-01-07T10:00:00Z' },
      ],
    });

    await screen.findByText(en.swap.history);
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items.some((text) => text.startsWith('Lili asked for it'))).toBe(true);
    expect(items.some((text) => text.startsWith('You proposed: Helmet'))).toBe(true);
  });

  test('the owner reads who asks them, and chooses among the asker’s things', async () => {
    renderSwap(SWAP);
    await screen.findByText(en.swap.onTheTable);

    expect(
      screen.getByRole('heading', { level: 2, name: 'What Lili is asking you for' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: "Choose one to three of Lili's things" })
    ).toBeTruthy();
  });

  test('the asker reads whom they ask, and counters choosing among their own things', async () => {
    localStorage.setItem('userCode', 'LILI01');
    renderSwap({
      ...SWAP,
      my_side: 'REQUESTER',
      turn: 'REQUESTER',
      offered: [brief('HELM01', 'Helmet')],
    });
    await screen.findByText(en.swap.onTheTable);

    expect(
      screen.getByRole('heading', { level: 2, name: "What you're asking Lele for" })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.swap.counter }));
    expect(screen.getByRole('group', { name: 'Choose one to three of your things' })).toBeTruthy();
  });

  test('the thing asked for opens the page under a title of its own, before what is on the table', async () => {
    const { container } = renderSwap({
      ...SWAP,
      thing: { ...brief('BIKE01', 'Bike'), thumbnail_url: 'https://img.test/bike.jpg' },
      offered: [brief('HELM01', 'Helmet')],
    });
    await screen.findByText(en.swap.onTheTable);

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent.trim());
    expect(headings[0]).toBe('What Lili is asking you for');
    expect(headings.indexOf(en.swap.onTheTable)).toBeGreaterThan(0);
    // A heart in front of it, for the eye alone.
    const heading = screen.getByRole('heading', { name: headings[0] });
    expect(heading.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    // The thing, as the ones on the table: its picture and its name as a link to it.
    const row = within(heading.closest('section'))
      .getByRole('link', { name: 'Bike' })
      .closest('li');
    expect(row.querySelector('img').getAttribute('src')).toBe('https://img.test/bike.jpg');
    expect(row.querySelector('a')).toHaveAttribute('href', '/swap/SWAP01/things/BIKE01');
    // What this replaces is gone: the loose sentence and the second link.
    expect(screen.queryByText("Lili asks you for 'Bike'.")).toBeNull();
    expect(screen.queryByText('See the thing')).toBeNull();
    expect(container.querySelector('.swap-between')).toBeNull();
  });

  test('Propose with nothing chosen says what is missing, and the maximum is a visible notice', async () => {
    renderSwap(SWAP);
    await screen.findByRole('checkbox', { name: 'Helmet' });

    const propose = screen.getByRole('button', { name: en.swap.propose });
    expect(propose).toBeDisabled();
    expect(document.getElementById(propose.getAttribute('aria-describedby'))).toHaveTextContent(
      'Missing: something to propose.'
    );
    const group = screen.getByRole('group', { name: "Choose one to three of Lili's things" });
    const notice = document.getElementById(group.getAttribute('aria-describedby'));
    expect(notice).toHaveTextContent(
      'You can choose up to 3. With 3 chosen, untick one to choose another.'
    );
    expect(screen.queryByText(/chosen, up to/)).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Helmet' }));

    expect(propose).toBeEnabled();
    expect(document.getElementById('swap-propose-wait')).toBeNull();
  });

  test('axe finds nothing wrong on the turn of whoever chooses', async () => {
    const { container } = renderSwap(SWAP);
    await screen.findByRole('checkbox', { name: 'Helmet' });

    expect(await axe(container)).toHaveNoViolations();
  });

  test('axe finds nothing wrong while waiting for the other side', async () => {
    const { container } = renderSwap({
      ...SWAP,
      my_side: 'REQUESTER',
      my_turn: false,
      offered: [brief('HELM01', 'Helmet')],
    });
    await screen.findByText("It's Lele's turn.");

    expect(await axe(container)).toHaveNoViolations();
  });

  test('a refused move is said in the reader’s language', async () => {
    apiFetch.mockImplementation((url, opts = {}) =>
      Promise.resolve(
        opts.method === 'POST'
          ? respond({ code: 'swap_not_your_turn', error: 'x' }, false, 409)
          : respond({ ...SWAP, offered: [brief('HELM01', 'Helmet')] })
      )
    );
    render(
      <MemoryRouter initialEntries={['/swaps/SWP001']}>
        <Routes>
          <Route path="/swaps/:code" element={<SwapPage />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: en.swap.accept });
    confirmMove(en.swap.accept, en.swap.acceptConfirm);

    expect(await screen.findByText(en.requestErrors.swap_not_your_turn)).toBeInTheDocument();
  });
});

describe('what is on the table, and what to choose from, can be looked at', () => {
  const withPhoto = (code, headline) => ({
    ...brief(code, headline),
    thumbnail_url: `https://img.test/${code}.jpg`,
  });
  const ON_THE_TABLE = {
    ...SWAP,
    offered: [withPhoto('HELM01', 'Helmet'), brief('LAMP01', 'Lamp')],
  };
  const tableRows = () => {
    const heading = screen.getByRole('heading', { name: en.swap.onTheTable });
    return within(heading.closest('section')).getAllByRole('listitem');
  };

  // Where a link went, and what it carried: the thing's page as a probe.
  function Landed() {
    const { pathname, state } = useLocation();
    return <p data-testid="landed">{JSON.stringify({ pathname, state })}</p>;
  }
  const renderWithThingRoute = (swap) => {
    apiFetch.mockImplementation(() => Promise.resolve(respond(swap)));
    return render(
      <MemoryRouter initialEntries={['/swaps/SWP001']}>
        <Routes>
          <Route path="/swaps/:code" element={<SwapPage />} />
          <Route path="/swap/:code/things/:thingCode" element={<Landed />} />
        </Routes>
      </MemoryRouter>
    );
  };
  const landed = () => JSON.parse(screen.getByTestId('landed').textContent);

  test('each thing on the table is a row with its picture and its title linking to its page', async () => {
    renderSwap(ON_THE_TABLE);
    await screen.findByText(en.swap.onTheTable);

    const [helmet, lamp] = tableRows();
    expect(helmet.querySelector('img')).toHaveAttribute('src', 'https://img.test/HELM01.jpg');
    expect(helmet.querySelector('img')).toHaveAttribute('alt', '');
    expect(within(helmet).getByRole('link', { name: 'Helmet' })).toHaveAttribute(
      'href',
      '/swap/SWAP01/things/HELM01'
    );
    expect(within(lamp).getByRole('link', { name: 'Lamp' })).toHaveAttribute(
      'href',
      '/swap/SWAP01/things/LAMP01'
    );
  });

  test('without a photo, the row shows the placeholder, not a broken image', async () => {
    renderSwap(ON_THE_TABLE);
    await screen.findByText(en.swap.onTheTable);

    const lampPicture = tableRows()[1].querySelector('img');
    expect(lampPicture.getAttribute('src')).toMatch(/image-m\.png/);
  });

  test('following a thing on the table opens its page in this tab, saying the way back is this swap', async () => {
    renderWithThingRoute(ON_THE_TABLE);
    fireEvent.click(await screen.findByRole('link', { name: 'Helmet' }));

    expect(landed()).toEqual({
      pathname: '/swap/SWAP01/things/HELM01',
      state: { backPath: '/swaps/SWP001', backLabel: en.swap.title },
    });
  });

  test('to choose from: the checkbox, the picture and a link of its own naming the thing', async () => {
    renderWithThingRoute({
      ...SWAP,
      requester_things: [withPhoto('HELM01', 'Helmet'), brief('LAMP01', 'Lamp')],
    });
    const checkbox = await screen.findByRole('checkbox', { name: 'Helmet' });
    const row = checkbox.closest('.swap-thing-row');

    expect(row.querySelector('img')).toHaveAttribute('src', 'https://img.test/HELM01.jpg');
    const label = row.querySelector(`label[for="${checkbox.id}"]`);
    expect(within(label).queryByRole('link')).toBeNull();
    const seeIt = within(row).getByRole('link', { name: "See 'Helmet'" });
    expect(seeIt).toHaveTextContent(en.swap.seeIt);

    fireEvent.click(seeIt);
    expect(landed()).toEqual({
      pathname: '/swap/SWAP01/things/HELM01',
      state: { backPath: '/swaps/SWP001', backLabel: en.swap.title },
    });
  });

  test('a thing to choose from is still ticked by pressing its title', async () => {
    renderSwap(SWAP);
    const checkbox = await screen.findByRole('checkbox', { name: 'Lamp' });

    fireEvent.click(screen.getByText('Lamp', { selector: 'label' }));

    expect(checkbox).toBeChecked();
  });

  test('axe finds nothing wrong with the rows to choose from, pictures and links included', async () => {
    const { container } = renderSwap({
      ...SWAP,
      requester_things: [withPhoto('HELM01', 'Helmet'), brief('LAMP01', 'Lamp')],
    });
    await screen.findByRole('checkbox', { name: 'Helmet' });

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('the moves that cannot be undone ask first', () => {
  const OWNER_ANSWERING = { ...SWAP, offered: [brief('HELM01', 'Helmet')] };
  const ASKER_ANSWERING = {
    ...SWAP,
    my_side: 'REQUESTER',
    turn: 'REQUESTER',
    offered: [brief('HELM01', 'Helmet'), brief('LAMP01', 'Lamp')],
  };
  const anyPost = () => apiFetch.mock.calls.some(([, o]) => o?.method === 'POST');

  // Turning it down is the owner's; withdrawing, the asker's.
  const asSide = (move) => {
    if (move === 'reject') return OWNER_ANSWERING;
    localStorage.setItem('userCode', 'LILI01');
    return ASKER_ANSWERING;
  };

  test.each([
    ['accept', en.swap.accept, en.swap.acceptConfirmTitle],
    ['reject', en.swap.reject, en.swap.rejectConfirmTitle],
    ['withdraw', en.swap.withdraw, en.swap.withdrawConfirmTitle],
  ])('one press on %s sends nothing and asks', async (move, name, title) => {
    renderSwap(asSide(move));
    await screen.findByText(en.swap.onTheTable);

    fireEvent.click(screen.getByRole('button', { name }));

    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
    expect(anyPost()).toBe(false);
  });

  test.each([
    ['accept', en.swap.accept, en.swap.acceptConfirm, /\/accept\/$/],
    ['reject', en.swap.reject, en.swap.reject, /\/reject\/$/],
    ['withdraw', en.swap.withdraw, en.swap.withdraw, /\/withdraw\/$/],
  ])('confirming %s sends that move, and only it', async (move, name, confirmName, url) => {
    renderSwap(asSide(move), (s) => ({ ...s, status: 'AGREED', my_turn: false }));
    await screen.findByText(en.swap.onTheTable);

    confirmMove(name, confirmName);

    await waitFor(() => expect(posted(url)).toBeTruthy());
    expect(apiFetch.mock.calls.filter(([, o]) => o?.method === 'POST')).toHaveLength(1);
  });

  test('Cancel closes the box and sends nothing', async () => {
    renderSwap(OWNER_ANSWERING);
    await screen.findByText(en.swap.onTheTable);

    const box = openConfirm(en.swap.reject);
    fireEvent.click(within(box).getByRole('button', { name: en.common.cancel }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(anyPost()).toBe(false);
  });

  test('the owner reads that they give the thing asked for and get what is on the table', async () => {
    renderSwap({ ...OWNER_ANSWERING, offered: ASKER_ANSWERING.offered });
    await screen.findByText(en.swap.onTheTable);

    const box = openConfirm(en.swap.accept);

    expect(box).toHaveTextContent(
      "You give 'Bike' and get 'Helmet', 'Lamp'. The things change hands and it can't be undone."
    );
  });

  test('the asker reads that they give what is on the table and get the thing asked for', async () => {
    localStorage.setItem('userCode', 'LILI01');
    renderSwap(ASKER_ANSWERING);
    await screen.findByText(en.swap.onTheTable);

    const box = openConfirm(en.swap.accept);

    expect(box).toHaveTextContent(
      "You give 'Helmet', 'Lamp' and get 'Bike'. The things change hands and it can't be undone."
    );
  });
});

describe('the negotiation page, when the server does not go along', () => {
  const renderWith = (impl) => {
    apiFetch.mockImplementation(impl);
    return render(
      <MemoryRouter initialEntries={['/swaps/SWP001']}>
        <Routes>
          <Route path="/swaps/:code" element={<SwapPage />} />
        </Routes>
      </MemoryRouter>
    );
  };
  const ANSWERING = { ...SWAP, offered: [brief('HELM01', 'Helmet')] };

  test('a swap that does not exist, or is not the reader’s, says so', async () => {
    renderWith(() => Promise.resolve(respond({ detail: 'Not found.' }, false, 404)));

    expect(await screen.findByText(en.swap.notFound)).toBeInTheDocument();
    expect(screen.queryByText(en.swap.onTheTable)).toBeNull();
  });

  test('a move with no connection says so, and the moves stay to try again', async () => {
    renderWith((url, opts = {}) =>
      opts.method === 'POST'
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(respond(ANSWERING))
    );
    await screen.findByText(en.swap.onTheTable);

    confirmMove(en.swap.accept, en.swap.acceptConfirm);

    expect(await screen.findByText(en.common.connectionError)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.swap.accept })).toBeEnabled();
  });

  test('a refusal with no words of its own says that something went wrong', async () => {
    renderWith((url, opts = {}) =>
      Promise.resolve(
        opts.method === 'POST'
          ? respond({ detail: 'Server error' }, false, 500)
          : respond(ANSWERING)
      )
    );
    await screen.findByText(en.swap.onTheTable);

    expect(screen.queryByText(en.common.error)).toBeNull();
    confirmMove(en.swap.reject);

    // The toast's label and its message are both the generic word.
    await waitFor(() => expect(screen.getAllByText(en.common.error)).toHaveLength(2));
    expect(screen.getByText(en.swap.onTheTable)).toBeInTheDocument();
  });
});

describe('the negotiation page, turn by turn', () => {
  // The buttons of a turn are one block: the node they share holds no other control.
  const block = (...names) => {
    const parents = names.map((name) => screen.getByRole('button', { name }).parentElement);
    expect(new Set(parents).size).toBe(1);
    return parents[0];
  };
  const labels = (el) =>
    within(el)
      .getAllByRole('button')
      .map((b) => b.textContent);

  test('the owner choosing: Propose and Turn it down sit together, apart from the checkboxes', async () => {
    renderSwap(SWAP);
    await screen.findByRole('checkbox', { name: 'Helmet' });

    const actions = block(en.swap.propose, en.swap.reject);
    expect(labels(actions)).toEqual([en.swap.propose, en.swap.reject]);
    expect(within(actions).queryByRole('checkbox')).toBeNull();
  });

  test('the asker answering: Accept, Counter and Withdraw share one block, primary first, and no Turn it down', async () => {
    localStorage.setItem('userCode', 'LILI01');
    renderSwap({
      ...SWAP,
      my_side: 'REQUESTER',
      turn: 'REQUESTER',
      offered: [brief('HELM01', 'Helmet')],
    });
    await screen.findByText(en.swap.onTheTable);

    const actions = block(en.swap.accept, en.swap.counter, en.swap.withdraw);
    expect(labels(actions)).toEqual([en.swap.accept, en.swap.counter, en.swap.withdraw]);
    expect(screen.queryByRole('button', { name: en.swap.reject })).toBeNull();
  });

  test('the owner answering has Turn it down and no Withdraw', async () => {
    renderSwap({ ...SWAP, offered: [brief('HELM01', 'Helmet')] });
    await screen.findByText(en.swap.onTheTable);

    expect(labels(block(en.swap.accept, en.swap.counter, en.swap.reject))).toEqual([
      en.swap.accept,
      en.swap.counter,
      en.swap.reject,
    ]);
    expect(screen.queryByRole('button', { name: en.swap.withdraw })).toBeNull();
  });

  test('the asker choosing a counter: Propose, Cancel and Withdraw share the block', async () => {
    localStorage.setItem('userCode', 'LILI01');
    renderSwap({
      ...SWAP,
      my_side: 'REQUESTER',
      turn: 'REQUESTER',
      offered: [brief('HELM01', 'Helmet')],
    });
    fireEvent.click(await screen.findByRole('button', { name: en.swap.counter }));

    expect(labels(block(en.swap.propose, en.common.cancel, en.swap.withdraw))).toEqual([
      en.swap.propose,
      en.common.cancel,
      en.swap.withdraw,
    ]);
  });

  test('when it is not the reader’s turn, Withdraw is alone in its block', async () => {
    localStorage.setItem('userCode', 'LILI01');
    renderSwap({ ...SWAP, my_side: 'REQUESTER', my_turn: false });
    await screen.findByText(en.swap.onTheTable);

    expect(labels(block(en.swap.withdraw))).toEqual([en.swap.withdraw]);
  });

  test('a closed swap says what happened, and an agreed one what became of the things', async () => {
    const view = renderSwap({ ...SWAP, status: 'AGREED', my_turn: false });
    const note = (await screen.findByText(en.swap.status.AGREED)).closest('section, div');
    expect(screen.getByText(en.swap.statusBody.AGREED)).toBeInTheDocument();
    expect(note).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.swap.accept })).toBeNull();
    view.unmount();

    renderSwap({ ...SWAP, status: 'REJECTED', my_turn: false });
    expect(await screen.findByText(en.swap.status.REJECTED)).toBeInTheDocument();
    expect(screen.queryByText(en.swap.statusBody.AGREED)).toBeNull();
  });

  describe('the history, in the reader’s own grammar', () => {
    const asked = { by: 'REQUESTER', move: 'ask', things: [], at: '2027-01-06T10:00:00Z' };
    const offer = { by: 'OWNER', move: 'offer', things: ['HELM01'], at: '2027-01-07T10:00:00Z' };
    const accept = {
      by: 'REQUESTER',
      move: 'accept',
      things: ['HELM01'],
      at: '2027-01-08T10:00:00Z',
    };
    const reject = { by: 'OWNER', move: 'reject', things: [], at: '2027-01-09T10:00:00Z' };
    const withdraw = { by: 'REQUESTER', move: 'withdraw', things: [], at: '2027-01-10T10:00:00Z' };

    // Reset before each, with nothing mounted: switching while a page is on screen
    // re-renders it outside act.
    beforeEach(async () => {
      await i18n.changeLanguage('en');
    });

    const historyLines = async (swap, lang, resources) => {
      i18n.addResourceBundle(lang, 'translation', resources, true, true);
      await i18n.changeLanguage(lang);
      renderSwap(swap);
      const heading = await screen.findByRole('heading', {
        level: 2,
        name: resources.swap.history,
      });
      return within(heading.parentElement)
        .getAllByRole('listitem')
        .map((li) => li.textContent.split(' · ')[0]);
    };
    const base = (my_side, history) => ({
      ...SWAP,
      my_side,
      my_turn: false,
      offered: [brief('HELM01', 'Helmet')],
      history,
    });

    test('Spanish: the reader’s own moves are in the second person, the other side’s in the third', async () => {
      localStorage.setItem('userCode', 'LILI01');
      expect(await historyLines(base('REQUESTER', [asked, offer, accept]), 'es', es)).toEqual([
        'La pediste',
        'Lele propuso: Helmet',
        'Aceptaste: Helmet',
      ]);
    });

    test('Spanish: turning it down and withdrawing, from each side', async () => {
      expect(await historyLines(base('OWNER', [asked, reject]), 'es', es)).toEqual([
        'Lili la pidió',
        'Lo rechazaste',
      ]);
    });

    test('Catalan: the same, in the reader’s own grammar', async () => {
      localStorage.setItem('userCode', 'LILI01');
      expect(
        await historyLines(base('REQUESTER', [asked, offer, accept, withdraw]), 'ca', ca)
      ).toEqual([
        'La vas demanar',
        'Lele va proposar: Helmet',
        'Vas acceptar: Helmet',
        'El vas retirar',
      ]);
    });

    test('English: the reader’s own moves say “You”, in every key', async () => {
      localStorage.setItem('userCode', 'LILI01');
      expect(
        await historyLines(base('REQUESTER', [asked, offer, accept, withdraw]), 'en', en)
      ).toEqual([
        'You asked for it',
        'Lele proposed: Helmet',
        'You accepted: Helmet',
        'You withdrew',
      ]);
    });
  });
});

describe('asking for a thing in a swap', () => {
  const thing = {
    code: 'BIKE01',
    type: 'SWAP_THING',
    status: 'ACTIVE',
    headline: 'Bike',
    owner: 'LELE01',
    can_manage: false,
    in_negotiation: false,
    swap_offerable: true,
  };

  function Where() {
    return <p data-testid="where">{useLocation().pathname}</p>;
  }

  async function renderHook(over, options = {}) {
    const { renderHook: hook } = await import('@testing-library/react');
    const { default: useThingActions } = await import('../hooks/useThingActions');
    const wrapper = ({ children }) => (
      <MemoryRouter initialEntries={['/swap/SWAP01']}>
        {children}
        <Where />
      </MemoryRouter>
    );
    return hook(() => useThingActions({ ...thing, ...over }, 'LILI01', options), { wrapper });
  }

  test('with nothing of one’s own on offer the button waits and says why', async () => {
    const view = await renderHook({ swap_offerable: false });

    expect(view.result.current.buttonDisabled).toBe(true);
    expect(view.result.current.disabledReason).toBe('swap.nothingToOffer');
    expect(view.result.current.buttonLabel).toBe(en.thingCard.action.SWAP_THING);
  });

  test('a visitor with no session is not told to add something first', async () => {
    const view = await renderHook({ swap_offerable: false }, { loginToAct: true });

    expect(view.result.current.showButton).toBe(true);
    expect(view.result.current.disabledReason).toBe('');
  });

  test('otherwise it opens the negotiation and goes to it', async () => {
    apiFetch.mockImplementation(() => Promise.resolve(respond({ code: 'SWP009' }, true, 201)));
    const { act } = await import('@testing-library/react');
    const view = await renderHook({});

    expect(view.result.current.buttonDisabled).toBe(false);
    await act(() => view.result.current.handleRequest());

    expect(posted(/\/things\/BIKE01\/swap\/$/)).toBeTruthy();
    expect(screen.getByTestId('where')).toHaveTextContent('/swaps/SWP009');
  });

  test('a refused start is said in the reader’s language, and nobody moves', async () => {
    apiFetch.mockImplementation(() =>
      Promise.resolve(
        respond(
          { error: 'You are already negotiating this thing.', code: 'swap_already_open' },
          false,
          400
        )
      )
    );
    const { act } = await import('@testing-library/react');
    const setToast = vi.fn();
    const view = await renderHook({}, { setToast });

    await act(() => view.result.current.handleRequest());

    expect(setToast).toHaveBeenLastCalledWith({
      type: 'error',
      message: en.requestErrors.swap_already_open,
    });
    expect(screen.getByTestId('where')).toHaveTextContent('/swap/SWAP01');
  });

  test('a start with no connection says so, and nobody moves', async () => {
    apiFetch.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    const { act } = await import('@testing-library/react');
    const setToast = vi.fn();
    const view = await renderHook({}, { setToast });

    await act(() => view.result.current.handleRequest());

    expect(setToast).toHaveBeenLastCalledWith({
      type: 'error',
      message: en.common.connectionError,
    });
    expect(screen.getByTestId('where')).toHaveTextContent('/swap/SWAP01');
  });

  test('a thing being negotiated says so', () => {
    render(<ThingTags thing={{ ...thing, in_negotiation: true }} />);

    expect(screen.getByText(en.thingTags.inNegotiation)).toBeInTheDocument();
  });
});

describe('the inbox about swaps', () => {
  async function renderInbox(items) {
    apiFetch.mockImplementation((url, opts = {}) =>
      Promise.resolve(opts.method === 'POST' ? respond({}) : respond(items))
    );
    render(
      <MemoryRouter>
        <InboxNotifications />
      </MemoryRouter>
    );
    await settle(apiFetch);
  }

  test('a thing that is now the reader’s goes back in the swap with one press', async () => {
    await renderInbox([
      {
        code: 'NTC001',
        created: '2027-01-06T10:00:00Z',
        type: 'SWAP_YOURS',
        payload: { thing_headline: 'Bike', thing_code: 'BIKE01' },
      },
    ]);

    const putBack = await screen.findByRole('button', { name: en.swap.putBack });
    expect(putBack.parentElement).toHaveClass('button-row-wide', 'inbox-actions');
    expect([...putBack.classList].some((name) => /fullWidth/i.test(name))).toBe(true);
    expect(putBack.parentElement).not.toHaveAttribute('style');
    fireEvent.click(putBack);

    await waitFor(() => expect(screen.queryByText(en.home.swapYoursLabel)).toBeNull());
    expect(posted(/\/things\/BIKE01\/put-back\/$/)).toBeTruthy();
  });

  const SWAP_YOURS = {
    code: 'NTC001',
    created: '2027-01-06T10:00:00Z',
    type: 'SWAP_YOURS',
    payload: { thing_headline: 'Bike', thing_code: 'BIKE01' },
  };

  test('putting it back, refused: said under the button, and the notice stays', async () => {
    apiFetch.mockImplementation((url, opts = {}) =>
      Promise.resolve(
        opts.method === 'POST'
          ? respond({ error: 'This thing is not in a swap.', code: 'swap_not_a_swap' }, false, 400)
          : respond([SWAP_YOURS])
      )
    );
    render(
      <MemoryRouter>
        <InboxNotifications />
      </MemoryRouter>
    );
    await settle(apiFetch);

    fireEvent.click(await screen.findByRole('button', { name: en.swap.putBack }));

    expect(await screen.findByRole('alert')).toHaveTextContent(en.requestErrors.swap_not_a_swap);
    expect(screen.getByRole('button', { name: en.swap.putBack })).toBeEnabled();
  });

  test('putting it back with no connection: the page hears it, the notice stays', async () => {
    const onNetworkError = vi.fn();
    const cause = new TypeError('Failed to fetch');
    apiFetch.mockImplementation((url, opts = {}) =>
      opts.method === 'POST' ? Promise.reject(cause) : Promise.resolve(respond([SWAP_YOURS]))
    );
    render(
      <MemoryRouter>
        <InboxNotifications onNetworkError={onNetworkError} />
      </MemoryRouter>
    );
    await settle(apiFetch);

    fireEvent.click(await screen.findByRole('button', { name: en.swap.putBack }));

    await waitFor(() => expect(onNetworkError).toHaveBeenCalledWith(cause));
    expect(screen.getByRole('button', { name: en.swap.putBack })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a move leads to the negotiation', async () => {
    await renderInbox([
      {
        code: 'NTC002',
        created: '2027-01-06T10:00:00Z',
        type: 'SWAP_MOVE',
        payload: { move: 'offer', swap_code: 'SWP001', other_name: 'Lele', thing_headline: 'Bike' },
      },
    ]);

    expect(await screen.findByText('Lele has made a proposal for Bike.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.home.viewSwap })).toHaveAttribute(
      'href',
      '/swaps/SWP001'
    );
  });
});

describe('a swap’s form', () => {
  test('a thing in a swap has no price', async () => {
    apiFetch.mockImplementation((url) =>
      Promise.resolve(
        /\/collections\/[^/]+\//.test(url)
          ? respond({
              kind: 'SWAP',
              headline: 'Swap',
              mode: 'COMMUNITY',
              allowed_thing_types: ['SWAP_THING'],
              is_member: true,
            })
          : respond({})
      )
    );
    render(
      <MemoryRouter initialEntries={['/swap/SWAP01/add']}>
        <Routes>
          <Route path="/swap/:code/add" element={<AddThingPage />} />
        </Routes>
      </MemoryRouter>
    );
    await settle(apiFetch);
    await screen.findByLabelText(/Title/);

    expect(screen.queryByRole('spinbutton', { name: /price/i })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: en.addThing.depositLabel })).toBeNull();
  });
});

describe('the reader’s swaps in My bookings', () => {
  test('each one, with whom and whose turn it is', async () => {
    const { default: MyBookingsPage } = await import('../pages/MyBookingsPage');
    apiFetch.mockImplementation((url) =>
      Promise.resolve(
        url === '/api/v1/swaps/'
          ? respond([
              SWAP,
              { ...SWAP, code: 'SWP002', my_turn: false, thing: brief('VASE01', 'Vase') },
              { ...SWAP, code: 'SWP003', status: 'AGREED', thing: brief('LAMP01', 'Lamp') },
            ])
          : respond({ results: [], next: null })
      )
    );
    render(
      <MemoryRouter>
        <MyBookingsPage />
      </MemoryRouter>
    );

    const section = await screen.findByRole('region', { name: en.myBookings.swapsHeading });
    const table = within(section).getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent)
    ).toEqual([en.myBookings.colThing, en.myBookings.colWith, en.myBookings.colStatus]);
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    expect(rows).toEqual([
      ['Bike', 'Lili', en.myBookings.swapYourTurn],
      ['Vase', 'Lili', "Lili's turn"],
      ['Lamp', 'Lili', en.myBookings.swapState.AGREED],
    ]);
    expect(within(section).getByRole('link', { name: 'Bike' })).toHaveAttribute(
      'href',
      '/swaps/SWP001'
    );
    // The state is a label like «Confirmed» / «Cancelled» in the requests' tables.
    const label = within(table).getByText(en.myBookings.swapYourTurn);
    expect(label.className).toMatch(/statusLabel/i);
    expect(within(section).queryAllByRole('listitem')).toHaveLength(0);
  });
});

describe('where the swaps sit in My bookings', () => {
  const BOOKING = {
    code: 'BKG001',
    status: 'PENDING',
    thing_code: 'THG001',
    thing_headline: 'Cordless drill',
    thing_type: 'LEND_THING',
    owner_name: 'Lala',
    start_date: '2027-02-01',
    end_date: '2027-02-08',
    created: '2027-01-01T10:00:00Z',
  };
  const CLOSED = { ...SWAP, code: 'SWP003', status: 'AGREED', thing: brief('LAMP01', 'Lamp') };
  const THEIRS = { ...SWAP, code: 'SWP002', my_turn: false, thing: brief('VASE01', 'Vase') };

  async function renderMyBookings({ swaps, bookings }) {
    const { default: MyBookingsPage } = await import('../pages/MyBookingsPage');
    apiFetch.mockImplementation((url) =>
      Promise.resolve(
        url === '/api/v1/swaps/' ? respond(swaps) : respond({ results: bookings, next: null })
      )
    );
    const view = render(
      <MemoryRouter>
        <MyBookingsPage />
      </MemoryRouter>
    );
    await screen.findByRole('heading', { name: en.myBookings.pageTitle });
    return view;
  }
  const swapsSection = () => screen.queryByRole('region', { name: en.myBookings.swapsHeading });
  const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  test('the reader’s turn first, then the other side’s, then the closed ones', async () => {
    await renderMyBookings({ swaps: [CLOSED, THEIRS, SWAP], bookings: [] });

    const rows = within(swapsSection())
      .getAllByRole('row')
      .slice(1)
      .map((tr) => tr.querySelector('a').textContent);
    expect(rows).toEqual(['Bike', 'Vase', 'Lamp']);
  });

  test('with one open, the swaps come before the requests', async () => {
    await renderMyBookings({ swaps: [CLOSED, THEIRS], bookings: [BOOKING] });

    const requests = await screen.findByText('Cordless drill');
    expect(before(swapsSection(), requests)).toBe(true);
  });

  test('with none open, they stay after the requests', async () => {
    await renderMyBookings({ swaps: [CLOSED], bookings: [BOOKING] });

    const requests = await screen.findByText('Cordless drill');
    expect(before(requests, swapsSection())).toBe(true);
  });

  test('with neither requests nor swaps, the page says there are none', async () => {
    await renderMyBookings({ swaps: [], bookings: [] });

    expect(screen.getByText(en.myBookings.noBookings)).toBeInTheDocument();
    expect(swapsSection()).toBeNull();
  });

  test('with swaps and no requests, only the swaps: no "no requests yet" above them', async () => {
    await renderMyBookings({ swaps: [CLOSED], bookings: [] });

    expect(swapsSection()).not.toBeNull();
    expect(screen.queryByText(en.myBookings.noBookings)).toBeNull();
    expect(screen.queryByRole('link', { name: en.myBookings.goHome })).toBeNull();
  });

  test('with requests and no swaps, the requests and no empty state', async () => {
    await renderMyBookings({ swaps: [], bookings: [BOOKING] });

    expect(await screen.findByText('Cordless drill')).toBeInTheDocument();
    expect(screen.queryByText(en.myBookings.noBookings)).toBeNull();
    expect(swapsSection()).toBeNull();
  });
});

describe('creating a swap', () => {
  test('has no mode to choose and is created as a community, private', async () => {
    const { default: CreateCollectionPage } = await import('../pages/CreateCollectionPage');
    apiFetch.mockImplementation((url, opts = {}) =>
      Promise.resolve(
        url === '/api/v1/collections/' && opts.method === 'POST'
          ? respond({ code: 'SWAP01', kind: 'SWAP' }, true, 201)
          : respond({})
      )
    );
    render(
      <MemoryRouter initialEntries={['/swap/new']}>
        <Routes>
          <Route path="/swap/new" element={<CreateCollectionPage />} />
          <Route path="*" element={<div />} />
        </Routes>
      </MemoryRouter>
    );
    const title = await screen.findByLabelText(/^Title/);

    expect(screen.queryByText(en.createCollection.modeLabel)).toBeNull();
    fireEvent.change(title, { target: { value: 'Swap' } });
    fireEvent.click(screen.getByRole('button', { name: en.kinds.SWAP.create }));

    await waitFor(() => expect(posted(/^\/api\/v1\/collections\/$/)).toBeTruthy());
    expect(JSON.parse(posted(/^\/api\/v1\/collections\/$/)[1].body)).toMatchObject({
      kind: 'SWAP',
      mode: 'COMMUNITY',
      visibility: 'PRIVATE',
    });
  });
});

// A move rebuilds the page and the control that was pressed goes with the old one. A notice
// in the page says what happened and what comes next, and takes the focus.
describe('after a move the page says what happened, and the notice has the focus', () => {
  // Turning it down is the owner's; withdrawing, the asker's.
  const asSide = (move) => {
    if (move === 'withdraw') localStorage.setItem('userCode', 'LILI01');
    return move === 'withdraw'
      ? {
          ...SWAP,
          my_side: 'REQUESTER',
          turn: 'REQUESTER',
          offered: [brief('HELM01', 'Helmet'), brief('LAMP01', 'Lamp')],
        }
      : { ...SWAP, offered: [brief('HELM01', 'Helmet')] };
  };
  const notice = (text) => {
    const words = screen.getByText(text);
    return words.closest('[role="group"]');
  };

  test('proposing, the first move of the owner', async () => {
    renderSwap(SWAP, (s) => ({ ...s, offered: [brief('KETL01', 'Kettle')], my_turn: false }));
    await screen.findByRole('checkbox', { name: 'Kettle' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kettle' }));
    const propose = screen.getByRole('button', { name: en.swap.propose });
    act(() => propose.focus());

    fireEvent.click(propose);

    const text = en.swap.moved.proposed.replace('{{name}}', 'Lili');
    await waitFor(() => expect(notice(text)).toHaveFocus());
  });

  test('countering', async () => {
    renderSwap({ ...SWAP, offered: [brief('HELM01', 'Helmet')] }, (s) => ({
      ...s,
      my_turn: false,
    }));
    await screen.findByText(en.swap.onTheTable);
    fireEvent.click(screen.getByRole('button', { name: en.swap.counter }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kettle' }));
    const propose = screen.getByRole('button', { name: en.swap.propose });
    act(() => propose.focus());

    fireEvent.click(propose);

    const text = en.swap.moved.countered.replace('{{name}}', 'Lili');
    await waitFor(() => expect(notice(text)).toHaveFocus());
  });

  test.each([
    ['accept', en.swap.accept, en.swap.acceptConfirm, en.swap.moved.accept],
    ['reject', en.swap.reject, en.swap.reject, en.swap.moved.reject.replace('{{name}}', 'Lili')],
    [
      'withdraw',
      en.swap.withdraw,
      en.swap.withdraw,
      en.swap.moved.withdraw.replace('{{name}}', 'Lele'),
    ],
  ])('%s, confirmed in its dialog', async (move, name, confirmName, text) => {
    renderSwap(asSide(move), (s) => ({ ...s, status: 'AGREED', my_turn: false }));
    await screen.findByText(en.swap.onTheTable);

    confirmMove(name, confirmName);

    await waitFor(() => expect(notice(text)).toHaveFocus());
  });

  test('a move the server refuses says why, in the same place', async () => {
    apiFetch.mockImplementation((url, opts = {}) =>
      Promise.resolve(
        opts.method === 'POST'
          ? respond({ detail: 'Server error' }, false, 500)
          : respond({ ...SWAP, offered: [brief('HELM01', 'Helmet')] })
      )
    );
    render(
      <MemoryRouter initialEntries={['/swaps/SWP001']}>
        <Routes>
          <Route path="/swaps/:code" element={<SwapPage />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByText(en.swap.onTheTable);

    confirmMove(en.swap.reject);

    await waitFor(() => expect(screen.getAllByText(en.common.error).length).toBeGreaterThan(0));
    expect(screen.queryByText(en.swap.moved.reject.replace('{{name}}', 'Lili'))).toBeNull();
  });
});

describe('asking for a thing says so on the page it arrives at', () => {
  const here = { state: undefined };
  function Probe() {
    const { state } = useLocation();
    useEffect(() => {
      here.state = state;
    });
    return null;
  }
  const arrive = (state) => {
    localStorage.setItem('userCode', 'LILI01');
    const swap = { ...SWAP, my_side: 'REQUESTER', turn: 'OWNER', my_turn: false };
    apiFetch.mockImplementation(() => Promise.resolve(respond(swap)));
    return render(
      <MemoryRouter initialEntries={[{ pathname: '/swaps/SWP001', state }]}>
        <Probe />
        <Routes>
          <Route path="/swaps/:code" element={<SwapPage />} />
        </Routes>
      </MemoryRouter>
    );
  };

  test('the notice is there, and it does not take the focus from the page', async () => {
    arrive({ asked: true });

    const text = en.swap.moved.ask.replace('{{name}}', 'Lele').replace('{{thing}}', 'Bike');
    const words = await screen.findByText(text);
    expect(words.closest('[role="group"]')).not.toHaveFocus();
  });

  test('the navigation state is cleared, so a reload does not say it again', async () => {
    arrive({ asked: true });
    await screen.findByText(/You've asked Lele/);

    await waitFor(() => expect(here.state).toBeNull());
  });

  test('arriving any other way says nothing of the kind', async () => {
    arrive(null);
    await screen.findByText(en.swap.onTheTable);

    expect(screen.queryByText(/You've asked/)).toBeNull();
  });
});
