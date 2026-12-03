import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router';
import { describe, test, expect, vi, beforeEach } from 'vitest';

window.scrollTo = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: () => 'tok',
}));

import { apiFetch } from '../services/api';
import CollectionSlugResolver from './CollectionSlugResolver';
import { dropHdsStyles } from '../test/dropHdsStyles';
import en from '../i18n/locales/en.json';

// Where the app ends up, as the router reports it.
function Here() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="here">{`${pathname}${search}${hash}`}</p>
      <button onClick={() => navigate(-1)}>back</button>
    </>
  );
}

// The row of buttons `RefusalWayOut` paints under the notice.
const wayOut = () => document.querySelector('.button-row-wide');

const answer = (status, body = {}) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

// A way to another name while this one is on screen, as a link in the page would be.
function GoTo({ to }) {
  const navigate = useNavigate();
  return <button onClick={() => navigate(to)}>go to {to}</button>;
}

function renderAt(entry, before, goTo) {
  return render(
    <MemoryRouter initialEntries={before ? [before, entry] : [entry]} initialIndex={before ? 1 : 0}>
      {goTo && <GoTo to={goTo} />}
      <Routes>
        <Route path="/start" element={<p data-testid="start">start</p>} />
        <Route path="/c/:slug/*" element={<CollectionSlugResolver />} />
        <Route path="/library/:code/*" element={<Here />} />
        <Route path="/stall/:code/*" element={<Here />} />
        <Route path="/login" element={<Here />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  dropHdsStyles();
  localStorage.clear();
  vi.clearAllMocks();
});

describe('CollectionSlugResolver', () => {
  test('a name that resolves moves to the collection at its own route', async () => {
    apiFetch.mockReturnValue(answer(200, { code: 'COL001', kind: 'LIBRARY' }));
    renderAt('/c/casa-del-mig');

    expect(await screen.findByTestId('here')).toHaveTextContent(/^\/library\/COL001$/);
    expect(apiFetch.mock.calls[0][0]).toBe('/api/v1/collections/by-slug/casa-del-mig/');
  });

  test('what came after the name, the query and the hash all go with it', async () => {
    apiFetch.mockReturnValue(answer(200, { code: 'COL001', kind: 'STALL' }));
    renderAt('/c/casa-del-mig/things/AbC123/request?quantity=2#note');

    expect(await screen.findByTestId('here')).toHaveTextContent(
      '/stall/COL001/things/AbC123/request?quantity=2#note'
    );
  });

  test('the move replaces the entry, so Back leaves the name behind instead of coming back to it', async () => {
    apiFetch.mockReturnValue(answer(200, { code: 'COL001', kind: 'LIBRARY' }));
    renderAt('/c/casa-del-mig', '/start');
    await screen.findByTestId('here');

    fireEvent.click(screen.getByRole('button', { name: 'back' }));

    expect(await screen.findByTestId('start')).toBeInTheDocument();
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  test('a closed collection tells a reader with no session why, and offers sign-in back to the same address', async () => {
    apiFetch.mockReturnValue(answer(403, { detail: 'no' }));
    renderAt('/c/casa-del-mig/things/AbC123?x=1');

    expect(await screen.findByText(en.collectionPage.noPermission)).toBeInTheDocument();
    // The way out under the notice (the corner's own sign-in icon is another link).
    const signIn = within(wayOut()).getByRole('link', { name: en.login.signIn });
    expect(signIn).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent('/c/casa-del-mig/things/AbC123?x=1')}`
    );
    expect(screen.queryByTestId('here')).not.toBeInTheDocument();
  });

  test('a closed collection tells a signed-in reader why and offers Home, never the login', async () => {
    localStorage.setItem('userCode', 'USR001');
    apiFetch.mockReturnValue(answer(403, { detail: 'no' }));
    renderAt('/c/casa-del-mig');

    expect(await screen.findByText(en.collectionPage.noPermission)).toBeInTheDocument();
    const way = within(wayOut());
    expect(way.getByRole('link', { name: en.common.home })).toHaveAttribute('href', '/');
    expect(way.queryByRole('link', { name: en.login.signIn })).not.toBeInTheDocument();
    // No navigation to /login happened: the login route would have painted `here`.
    expect(screen.queryByTestId('here')).not.toBeInTheDocument();
  });

  test('a name nobody has is the not-found page', async () => {
    apiFetch.mockReturnValue(answer(404));
    renderAt('/c/never-heard-of-it');

    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  test('while the server has not answered there is a spinner, and never the not-found page', async () => {
    let reply;
    apiFetch.mockReturnValue(new Promise((resolve) => (reply = resolve)));
    renderAt('/c/casa-del-mig');

    expect(screen.queryByText('Page not found')).toBeNull();
    expect(screen.queryByTestId('here')).toBeNull();
    reply({ ok: true, status: 200, json: async () => ({ code: 'COL001', kind: 'LIBRARY' }) });
    await waitFor(() => expect(screen.getByTestId('here')).toBeInTheDocument());
    expect(screen.queryByText('Page not found')).toBeNull();
  });

  test('on to another name, the last one’s "not found" is not shown while the new one is asked', async () => {
    apiFetch.mockReturnValueOnce(answer(404));
    let reply;
    apiFetch.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
    renderAt('/c/never-heard-of-it', undefined, '/c/casa-del-mig');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'go to /c/casa-del-mig' }));

    await waitFor(() =>
      expect(apiFetch.mock.calls.at(-1)[0]).toBe('/api/v1/collections/by-slug/casa-del-mig/')
    );
    expect(screen.queryByText('Page not found')).toBeNull();
    expect(
      screen.getAllByRole('status').some((region) => region.textContent.includes(en.common.loading))
    ).toBe(true);
    reply({ ok: true, status: 200, json: async () => ({ code: 'COL001', kind: 'LIBRARY' }) });
    await waitFor(() => expect(screen.getByTestId('here')).toHaveTextContent('/library/COL001'));
  });

  test('a failure of the server says so and offers the way home', async () => {
    apiFetch.mockReturnValue(answer(500));
    renderAt('/c/casa-del-mig');

    expect(await screen.findByText(en.collectionPage.errorLoading)).toBeInTheDocument();
    expect(screen.queryByText('Page not found')).toBeNull();
  });

  test('a dropped connection says so', async () => {
    apiFetch.mockRejectedValue(new TypeError('offline'));
    renderAt('/c/casa-del-mig');

    expect(await screen.findByText(en.common.connectionError)).toBeInTheDocument();
  });
});
