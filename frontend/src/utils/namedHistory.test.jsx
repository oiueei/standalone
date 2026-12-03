import { render, screen, waitFor, act, fireEvent, within } from '@testing-library/react';
import {
  Link,
  NavLink,
  Routes,
  useParams,
  Route,
  useLocation,
  useNavigate,
  unstable_HistoryRouter as HistoryRouter,
} from 'react-router';
import { Profiler, useEffect } from 'react';
import { describe, test, expect, beforeEach, vi } from 'vitest';

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  apiFetch: vi.fn(),
  getCsrfToken: () => 'tok',
}));

import { createNamedHistory, createSlugRegistry } from './namedHistory';
import { collectionNames, learnCollectionNames, resetCollectionNames } from './collectionNames';
import { useCanonicalCollectionPath } from '../hooks/useCollectionBase';
import { apiFetch } from '../services/api';
import { loginPathFor } from './nextPath';
import RefusalWayOut from '../components/RefusalWayOut';
import CollectionSlugResolver from '../components/CollectionSlugResolver';

const bar = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

function Seen() {
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="router">{`${pathname}${search}${hash}`}</p>
      <p data-testid="state">{JSON.stringify(state)}</p>
      <button onClick={() => navigate('/library/COL001/edit', { state: { a: 1 } })}>go-edit</button>
      <button onClick={() => navigate('/stall/PLAIN1')}>go-plain</button>
      <Link to="/library/COL001/things/AbC123">link</Link>
    </>
  );
}

// What the real resolver would do: ask the server (here: the answer is given), learn, move.
function Resolver({ answer }) {
  const navigate = useNavigate();
  const { search, hash } = useLocation();
  const { '*': tail } = useParams();
  useEffect(() => {
    registryRef.learn({
      code: answer.code,
      kind: answer.kind,
      slug: answer.slug,
      alias: answer.alias,
    });
    navigate(
      `/${answer.kind.toLowerCase()}/${answer.code}${tail ? `/${tail}` : ''}${search}${hash}`,
      { replace: true }
    );
  }, []); // eslint-disable-line
  return <p data-testid="resolving" />;
}
let registryRef;

function Page({ kind }) {
  useCanonicalCollectionPath(kind);
  return <p data-testid="page">page</p>;
}

function mount({ url, known, answer, kind }) {
  window.history.replaceState(null, '', url);
  const registry = createSlugRegistry();
  registryRef = registry;
  if (known) registry.learn(known);
  const history = createNamedHistory(registry);
  const utils = render(
    <HistoryRouter history={history}>
      <Seen />
      <Routes>
        <Route path="/c/:slug/*" element={<Resolver answer={answer} />} />
        <Route path="/library/:code/*" element={<Page kind={kind ?? 'LIBRARY'} />} />
        <Route path="/collections/:code/*" element={<Page kind={kind ?? 'LIBRARY'} />} />
        <Route path="/stall/:code/*" element={<Page kind="STALL" />} />
      </Routes>
    </HistoryRouter>
  );
  return { registry, history, ...utils };
}

const NAMED = { code: 'COL001', kind: 'LIBRARY', slug: 'casa-del-mig' };

beforeEach(() => window.history.replaceState(null, '', '/'));

describe('a history that shows the name and routes by the code', () => {
  test('reading: the bar says /c/<name>, the router sees the collection route, query and hash intact', () => {
    mount({ url: '/c/casa-del-mig/things/AbC123?x=1#n', known: NAMED });
    expect(screen.getByTestId('router')).toHaveTextContent('/library/COL001/things/AbC123?x=1#n');
    expect(bar()).toBe('/c/casa-del-mig/things/AbC123?x=1#n');
  });

  test('writing: a navigation to the canonical route puts the name in the bar, with its state', () => {
    mount({ url: '/library/COL001', known: NAMED });
    fireEvent.click(screen.getByText('go-edit'));
    expect(screen.getByTestId('router')).toHaveTextContent('/library/COL001/edit');
    expect(bar()).toBe('/c/casa-del-mig/edit');
    expect(screen.getByTestId('state')).toHaveTextContent('{"a":1}');
  });

  test('a link draws its href with the name, and a collection without one keeps its own address', () => {
    mount({ url: '/library/COL001', known: NAMED });
    expect(screen.getByText('link')).toHaveAttribute('href', '/c/casa-del-mig/things/AbC123');
    fireEvent.click(screen.getByText('go-plain'));
    expect(bar()).toBe('/stall/PLAIN1');
  });

  test('a collection whose name is not known degrades to the long address and breaks nothing', () => {
    mount({ url: '/library/COL001' });
    expect(screen.getByText('link')).toHaveAttribute('href', '/library/COL001/things/AbC123');
  });

  test('first load on a name the app has not met: the router is told the canonical place, the bar is not touched', async () => {
    const before = window.history.length;
    mount({ url: '/c/casa-del-mig/join?thing=XyZ789', answer: NAMED });
    await waitFor(() => expect(screen.getByTestId('page')).toBeInTheDocument());
    expect(screen.getByTestId('router')).toHaveTextContent('/library/COL001/join?thing=XyZ789');
    expect(bar()).toBe('/c/casa-del-mig/join?thing=XyZ789');
    expect(window.history.length).toBe(before);
  });

  test('an old name that still resolves is replaced in the bar by the current one', async () => {
    mount({ url: '/c/old-name', answer: { ...NAMED, slug: 'casa-del-mig', alias: 'old-name' } });
    await waitFor(() => expect(screen.getByTestId('page')).toBeInTheDocument());
    expect(bar()).toBe('/c/casa-del-mig');
    expect(screen.getByTestId('router')).toHaveTextContent('/library/COL001');
  });

  test('a visit to the long address of a named collection is rewritten to its name once it is known', async () => {
    const { registry } = mount({ url: '/library/COL001/things/AbC123?x=1' });
    expect(bar()).toBe('/library/COL001/things/AbC123?x=1');
    act(() => registry.learn(NAMED)); // the collection's answer arrived
    expect(bar()).toBe('/c/casa-del-mig/things/AbC123?x=1');
    expect(screen.getByTestId('router')).toHaveTextContent('/library/COL001/things/AbC123?x=1');
  });

  test('the old /collections/ prefix moves to the kind and the name, without a loop', async () => {
    const { registry } = mount({ url: '/collections/COL001' });
    act(() => registry.learn(NAMED));
    await waitFor(() =>
      expect(screen.getByTestId('router')).toHaveTextContent(/^\/library\/COL001$/)
    );
    expect(bar()).toBe('/c/casa-del-mig');
  });

  test('Back and Forward between a named collection and an unnamed one', async () => {
    mount({ url: '/library/COL001', known: NAMED });
    fireEvent.click(screen.getByText('go-plain')); // push
    expect(bar()).toBe('/stall/PLAIN1');
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.getByTestId('router')).toHaveTextContent(/^\/library\/COL001$/)
    );
    expect(bar()).toBe('/c/casa-del-mig');
    act(() => window.history.forward());
    await waitFor(() => expect(screen.getByTestId('router')).toHaveTextContent('/stall/PLAIN1'));
    expect(bar()).toBe('/stall/PLAIN1');
  });
});

describe('a collection that loses its name', () => {
  // The app's own registry, fed the way the pages feed it.
  function mountApp(url) {
    window.history.replaceState(null, '', url);
    const history = createNamedHistory(collectionNames);
    render(
      <HistoryRouter history={history}>
        <Seen />
        <Routes>
          <Route path="/library/:code/*" element={<Page kind="LIBRARY" />} />
        </Routes>
      </HistoryRouter>
    );
    return history;
  }

  beforeEach(() => resetCollectionNames());

  test('read with no name, the bar goes back to the long address in place and links follow', () => {
    const history = mountApp('/library/COL001/things/AbC123?x=1');
    act(() => learnCollectionNames(NAMED));
    expect(bar()).toBe('/c/casa-del-mig/things/AbC123?x=1');
    expect(history.createHref('/library/COL001/edit')).toBe('/c/casa-del-mig/edit');
    const entries = window.history.length;

    act(() => learnCollectionNames({ code: 'COL001', kind: 'LIBRARY', slug: null }));

    expect(bar()).toBe('/library/COL001/things/AbC123?x=1');
    expect(window.history.length).toBe(entries);
    expect(screen.getByTestId('router')).toHaveTextContent('/library/COL001/things/AbC123?x=1');
    expect(history.createHref('/library/COL001/edit')).toBe('/library/COL001/edit');
  });

  test('an empty name is no name either', () => {
    mountApp('/library/COL001');
    act(() => learnCollectionNames(NAMED));
    expect(bar()).toBe('/c/casa-del-mig');

    act(() => learnCollectionNames([{ code: 'COL001', kind: 'LIBRARY', slug: '' }]));

    expect(bar()).toBe('/library/COL001');
  });

  test('an answer that does not carry the name at all forgets nothing', () => {
    const history = mountApp('/library/COL001');
    act(() => learnCollectionNames(NAMED));

    act(() => learnCollectionNames({ code: 'COL001', kind: 'LIBRARY', headline: 'Casa' }));

    expect(bar()).toBe('/c/casa-del-mig');
    expect(history.createHref('/library/COL001/edit')).toBe('/c/casa-del-mig/edit');
  });

  test('the old name typed afterwards still opens the collection, which the server keeps serving', () => {
    learnCollectionNames(NAMED);
    learnCollectionNames({ code: 'COL001', kind: 'LIBRARY', slug: null });

    mountApp('/c/casa-del-mig/edit');

    expect(screen.getByTestId('router')).toHaveTextContent('/library/COL001/edit');
  });

  test('forgetting a collection the app never named tells nobody', () => {
    const heard = vi.fn();
    const stop = collectionNames.subscribe(heard);

    learnCollectionNames({ code: 'PLAIN1', kind: 'STALL', slug: null });

    expect(heard).not.toHaveBeenCalled();
    stop();
  });
});

describe('the router keeps what the app depends on', () => {
  test('the history router and the browser history are still exported, and the router reads from a history it is given', async () => {
    const mod = await import('react-router');
    expect(typeof mod.unstable_HistoryRouter).toBe('function');
    expect(typeof mod.UNSAFE_createBrowserHistory).toBe('function');
    const h = mod.UNSAFE_createBrowserHistory({ v5Compat: true });
    for (const key of [
      'listen',
      'push',
      'replace',
      'go',
      'createHref',
      'createURL',
      'encodeLocation',
    ]) {
      expect(typeof h[key], key).toBe('function');
    }
    expect(h.location).toEqual(expect.objectContaining({ pathname: expect.any(String) }));
  });
});

describe('the bar is rewritten without the router noticing', () => {
  test('learning the name while on the long address changes no location and runs no effect again', () => {
    const commits = [];
    const keys = [];
    function Key() {
      const { key } = useLocation();
      useEffect(() => {
        keys.push(key);
      });
      return null;
    }
    window.history.replaceState(null, '', '/library/COL001/edit');
    const registry = createSlugRegistry();
    render(
      <Profiler id="router" onRender={() => commits.push(1)}>
        <HistoryRouter history={createNamedHistory(registry)}>
          <Key />
        </HistoryRouter>
      </Profiler>
    );
    const [commitsBefore, keysBefore] = [commits.length, keys.length];

    act(() => registry.learn(NAMED));

    expect(bar()).toBe('/c/casa-del-mig/edit');
    expect(commits).toHaveLength(commitsBefore);
    expect(keys).toHaveLength(keysBefore);
  });
});

describe('a link to a named collection is active where the router is', () => {
  test('a NavLink to the long address is active on the collection and draws the name as its href', () => {
    window.history.replaceState(null, '', '/c/casa-del-mig');
    const registry = createSlugRegistry();
    registry.learn(NAMED);
    render(
      <HistoryRouter history={createNamedHistory(registry)}>
        <NavLink to="/library/COL001">the collection</NavLink>
        <NavLink to="/stall/PLAIN1">another</NavLink>
      </HistoryRouter>
    );

    const link = screen.getByText('the collection');
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(link).toHaveAttribute('href', '/c/casa-del-mig');
    expect(screen.getByText('another')).not.toHaveAttribute('aria-current');
  });
});

describe('where a login comes back to', () => {
  const answer = (status, body = {}) =>
    Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

  test('what the bar shows is what `next` carries when it is read from the window', () => {
    window.history.replaceState(null, '', '/c/casa-del-mig/things/AbC123?q=1');
    expect(loginPathFor(window.location)).toBe(
      `/login?next=${encodeURIComponent('/c/casa-del-mig/things/AbC123?q=1')}`
    );
  });

  test('a refusal read from the router carries the long address, which the bar renames on the way back', () => {
    window.history.replaceState(null, '', '/c/casa-del-mig/edit');
    const registry = createSlugRegistry();
    registry.learn(NAMED);
    render(
      <HistoryRouter history={createNamedHistory(registry)}>
        <Routes>
          <Route path="/library/:code/*" element={<RefusalWayOut />} />
        </Routes>
      </HistoryRouter>
    );
    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent('/library/COL001/edit')}`
    );
  });

  test('a closed group opened by its name sends the reader back to that name, which nothing was learnt of', async () => {
    apiFetch.mockReturnValue(answer(403, { detail: 'no' }));
    window.history.replaceState(null, '', '/c/casa-del-mig/join');
    const registry = createSlugRegistry();
    render(
      <HistoryRouter history={createNamedHistory(registry)}>
        <Routes>
          <Route path="/c/:slug/*" element={<CollectionSlugResolver />} />
        </Routes>
      </HistoryRouter>
    );
    await screen.findByText(/permission|access/i);
    // The way out under the notice (the corner's own sign-in icon is another link).
    const signIn = within(document.querySelector('.button-row-wide')).getByRole('link', {
      name: /sign in/i,
    });
    expect(signIn).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent('/c/casa-del-mig/join')}`
    );
    expect(registry.collectionOf('casa-del-mig')).toBeUndefined();
  });
});
