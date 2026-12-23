import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { axe, toHaveNoViolations } from 'jest-axe';

window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: () => 'tok',
}));
vi.mock('../hooks/useCollectionLanguage', () => ({ default: vi.fn() }));

import { apiFetch } from '../services/api';
import GoogleCalendarPage from './GoogleCalendarPage';
import en from '../i18n/locales/en.json';
import { settle } from '../test/settle';
import { dropHdsStyles } from '../test/dropHdsStyles';

expect.extend(toHaveNoViolations);

/**
 * A curator's own Google Calendar for a collection, in its three states (not
 * connected, connected, broken), what Google's return says, and what each button asks
 * of the server. A deployment with no Google client has no such page.
 */
const COLLECTION = {
  code: 'COL001',
  kind: 'LIBRARY',
  headline: 'Tool library',
  is_curator: true,
  mode: 'PROPRIETARY',
  owner: 'ABC123',
  google_calendar_enabled: true,
};
const NOT_CONNECTED = {
  enabled: true,
  connected: false,
  status: null,
  connected_at: null,
  last_synced_at: null,
};
const CONNECTED = {
  enabled: true,
  connected: true,
  status: 'OK',
  connected_at: '2026-12-01T09:00:00Z',
  last_synced_at: '2026-12-02T08:30:00Z',
};
const GC = en.googleCalendar;

const ok = (body, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

function mockApi({ collection = COLLECTION, link = NOT_CONNECTED, actions = {} } = {}) {
  apiFetch.mockImplementation((url, opts = {}) => {
    const method = opts.method || 'GET';
    if (url === '/api/v1/collections/COL001/') return ok(collection);
    if (url.endsWith('/google-calendar/connect/'))
      return actions.connect?.() ?? ok({ url: 'https://accounts.google.test/consent' });
    if (url.endsWith('/google-calendar/sync/'))
      return actions.sync?.() ?? ok({ ...CONNECTED, error: '' });
    if (url.endsWith('/google-calendar/') && method === 'DELETE') return ok({}, 204);
    if (url.endsWith('/google-calendar/')) return ok(link);
    return ok({});
  });
}

const calls = (pattern, method) =>
  apiFetch.mock.calls.filter(
    ([url, opts]) => pattern.test(url) && (opts?.method || 'GET') === method
  );

// Where the router is now, so a test can read what the page did to the address.
function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
}
const where = () => screen.getByTestId('where').textContent;

async function renderPage(search = '') {
  const view = render(
    <MemoryRouter initialEntries={[`/library/COL001/google-calendar${search}`]}>
      <Where />
      <Routes>
        <Route path="/:kind/:code/google-calendar" element={<GoogleCalendarPage />} />
        <Route path="*" element={<div data-testid="navigated" />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByRole('heading', { level: 1, name: GC.pageTitle });
  await settle(apiFetch);
  return view;
}

const originalLocation = window.location;
const assign = vi.fn();

beforeEach(() => {
  dropHdsStyles();
  localStorage.clear();
  localStorage.setItem('userCode', 'ABC123');
  vi.clearAllMocks();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, assign },
  });
});

afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
});

describe('GoogleCalendarPage — not connected', () => {
  test('says what goes to Google, whose account it is and how long it takes', async () => {
    mockApi();
    await renderPage();

    expect(screen.getByText(GC.whatGoes)).toBeInTheDocument();
    expect(screen.getByText(GC.ownAccount)).toBeInTheDocument();
    expect(screen.getByText(GC.delay)).toBeInTheDocument();
  });

  test('connecting asks the server for Google’s page and goes there', async () => {
    mockApi();
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: GC.connect }));
    await settle(apiFetch);

    expect(calls(/\/google-calendar\/connect\/$/, 'POST')).toHaveLength(1);
    expect(assign).toHaveBeenCalledWith('https://accounts.google.test/consent');
  });

  test('has no accessibility violations', async () => {
    mockApi();
    const { container } = await renderPage();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('GoogleCalendarPage — connected', () => {
  test('says since when and the last sync, and offers to sync and disconnect', async () => {
    mockApi({ link: CONNECTED });
    await renderPage();

    expect(screen.getByText('Connected since 01/12/2026.')).toBeInTheDocument();
    expect(screen.getByText(/^Last synced: 02\/12\/2026/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: GC.connect })).toBeNull();
  });

  test('“Sync now” syncs and says so where a screen reader hears it', async () => {
    mockApi({ link: CONNECTED });
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: GC.syncNow }));
    await settle(apiFetch);

    expect(calls(/\/google-calendar\/sync\/$/, 'POST')).toHaveLength(1);
    const status = screen.getAllByRole('status').find((r) => r.textContent.includes(GC.synced));
    expect(status).toBeTruthy();
  });

  test('a sync the server left half done says the rest is on its way', async () => {
    mockApi({
      link: CONNECTED,
      actions: { sync: () => ok({ ...CONNECTED, error: '', partial: true }) },
    });
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: GC.syncNow }));
    await settle(apiFetch);

    const status = screen
      .getAllByRole('status')
      .find((r) => r.textContent.includes(GC.syncedPartly));
    expect(status).toBeTruthy();
    expect(screen.queryByText(GC.synced)).toBeNull();
  });

  test('a whole sync still just says it synced', async () => {
    mockApi({
      link: CONNECTED,
      actions: { sync: () => ok({ ...CONNECTED, error: '', partial: false }) },
    });
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: GC.syncNow }));
    await settle(apiFetch);

    expect(screen.getAllByRole('status').some((r) => r.textContent.includes(GC.synced))).toBe(true);
    expect(screen.queryByText(GC.syncedPartly)).toBeNull();
  });

  test('disconnecting first says the calendar stays in Google, then forgets it', async () => {
    mockApi({ link: CONNECTED });
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: GC.disconnect }));
    expect(screen.getByText(GC.disconnectBody)).toBeInTheDocument();
    expect(calls(/\/google-calendar\/$/, 'DELETE')).toHaveLength(0);

    const confirm = screen.getByRole('dialog');
    fireEvent.click(within(confirm).getByRole('button', { name: GC.disconnect }));
    await settle(apiFetch);

    expect(calls(/\/google-calendar\/$/, 'DELETE')).toHaveLength(1);
    expect(screen.getByText(GC.disconnected)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: GC.connect })).toBeInTheDocument();
  });

  test('disconnecting, which takes its button away, sends the focus to the button that connects again', async () => {
    mockApi({ link: CONNECTED });
    await renderPage();
    const opener = screen.getByRole('button', { name: GC.disconnect });
    act(() => opener.focus());
    fireEvent.click(opener);

    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: GC.disconnect })
    );
    await settle(apiFetch);

    expect(screen.getByRole('button', { name: GC.connect })).toHaveFocus();
  });

  test('has no accessibility violations', async () => {
    mockApi({ link: CONNECTED });
    const { container } = await renderPage();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('GoogleCalendarPage — broken', () => {
  test('warns and offers to connect again', async () => {
    mockApi({ link: { ...CONNECTED, status: 'BROKEN' } });
    await renderPage();

    expect(screen.getByText(GC.brokenBody)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: GC.reconnect })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: GC.syncNow })).toBeNull();
  });

  test('has no accessibility violations', async () => {
    mockApi({ link: { ...CONNECTED, status: 'BROKEN' } });
    const { container } = await renderPage();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('GoogleCalendarPage — coming back from Google', () => {
  test.each([
    ['?connected=1', GC.connectedNotice],
    ['?error=denied', GC.errors.denied],
    ['?error=state', GC.errors.state],
    ['?error=whatever', GC.errors.google],
  ])('%s is said in a status region', async (search, text) => {
    mockApi({ link: CONNECTED });
    await renderPage(search);

    const region = screen.getAllByRole('status').find((r) => r.textContent.includes(text));
    expect(region).toBeTruthy();
  });

  test.each(['?connected=1', '?error=denied'])(
    '%s leaves the address once read, and the notice stays',
    async (search) => {
      mockApi({ link: CONNECTED });
      await renderPage(search);

      expect(where()).toBe('/library/COL001/google-calendar');
      const text = search === '?connected=1' ? GC.connectedNotice : GC.errors.denied;
      expect(screen.getByText(text)).toBeInTheDocument();
    }
  );

  test('any other parameter of the address is left where it was', async () => {
    mockApi({ link: CONNECTED });
    await renderPage('?connected=1&lang=ca');

    expect(where()).toBe('/library/COL001/google-calendar?lang=ca');
  });
});

test('a deployment with no Google client has no such page', async () => {
  mockApi({ collection: { ...COLLECTION, google_calendar_enabled: false } });
  render(
    <MemoryRouter initialEntries={['/library/COL001/google-calendar']}>
      <Routes>
        <Route path="/:kind/:code/google-calendar" element={<GoogleCalendarPage />} />
      </Routes>
    </MemoryRouter>
  );

  expect(await screen.findByRole('heading', { level: 1, name: en.notFound.title })).toBeVisible();
  expect(calls(/\/google-calendar\/$/, 'GET')).toHaveLength(0);
});

/**
 * The connection is each curator's own, not a setting of the group: in a network every
 * dinamizador opens the page, not only the founder (the settings pages' rule), and a
 * member still does not.
 */
describe('GoogleCalendarPage — who comes in', () => {
  test('a co-curator of a network sees the page', async () => {
    mockApi({ collection: { ...COLLECTION, mode: 'NETWORK', owner: 'FOUN01' } });
    await renderPage();

    expect(screen.getByRole('button', { name: GC.connect })).toBeInTheDocument();
    expect(screen.queryByTestId('navigated')).toBeNull();
  });

  test('a member is sent back to the collection', async () => {
    mockApi({ collection: { ...COLLECTION, is_curator: false, is_member: true } });
    render(
      <MemoryRouter initialEntries={['/library/COL001/google-calendar']}>
        <Routes>
          <Route path="/:kind/:code/google-calendar" element={<GoogleCalendarPage />} />
          <Route path="*" element={<div data-testid="navigated" />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByTestId('navigated')).toBeInTheDocument();
    expect(calls(/\/google-calendar\/$/, 'GET')).toHaveLength(0);
  });
});
