import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { settle, switchLanguage } from './settle';
import { resetModules } from './resetModules';

/**
 * `frontend/src/deployment/` — the directory a deployment replaces instead of
 * editing App.jsx, LoginPage.jsx and the locale files.
 *
 * Two halves are worth protecting. **Upstream adds nothing**: an OIUEEI
 * checkout must render exactly the app it rendered before this indirection
 * existed. And **a replacement actually takes effect** — a route that mounts
 * where it can still be reached, a button that follows the path it is given or
 * disappears when there is none.
 *
 * The mocked-module tests are the only way to exercise the second half from
 * this repository, since upstream's values are by definition the empty ones.
 */

// jsdom has no scrollTo (RouteFocusReset calls it) and App's mount effect hits
// the network — keep both inert.
window.scrollTo = vi.fn();
globalThis.fetch = vi.fn(() =>
  Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({}) })
);

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  await resetModules();
});

afterEach(() => {
  vi.doUnmock('../deployment');
  vi.doUnmock('../services/api');
  window.history.pushState({}, '', '/');
});

// A button-shaped link — one <a>, one tab stop — in the secondary style (a white
// fill, where the primary button wears the theeeme's colour), as wide as its column
// and not a sentence in a paragraph.
function expectSecondaryButton(link, href) {
  expect(link.tagName).toBe('A');
  expect(link).toHaveAttribute('href', href);
  expect(link.className).toMatch(/hds-button/);
  expect(link).toHaveClass('button-link--full');
  expect(link.style.getPropertyValue('--background-color')).toBe('var(--color-white)');
  expect(link.closest('p')).toBeNull();
}

describe('the module keeps its contract', () => {
  test('exports the values App.jsx and the pages read', async () => {
    /* Asserted as a **shape**, not as this checkout's values.

       The obvious version of this test — `deploymentRoutes` is `[]`, both paths
       are null — is true upstream and false by design in any deployment that
       replaces the directory, which is what the directory is *for*. A test that
       fails on the branch it was built to serve is one that branch has to edit,
       and editing it is a merge conflict on every release: exactly the cost
       this whole indirection exists to avoid.

       What matters on both sides is that the four exports still have the shapes
       App.jsx, LoginPage, SiteFooter, CollectionPage and VerifyPage read. The
       behaviours themselves are pinned below with the module mocked, which
       works identically wherever it runs. */
    const {
      deploymentRoutes,
      deploymentI18n,
      popInPath,
      aboutPath,
      faqPath,
      externalForms,
      requestAccessPaths,
      visitorHome,
    } = await import('../deployment');

    expect(Array.isArray(deploymentRoutes)).toBe(true);
    // A component (a `lazy` one is an object) or null: the page `/` shows a visitor.
    expect(visitorHome === null || ['function', 'object'].includes(typeof visitorHome)).toBe(true);
    deploymentRoutes.forEach((route) => {
      expect(typeof route.path).toBe('string');
      expect(route.Component).toBeTruthy();
    });
    expect(typeof deploymentI18n).toBe('object');
    expect(deploymentI18n).not.toBeNull();
    expect(popInPath === null || typeof popInPath === 'string').toBe(true);
    // One address, or one per language (`utils/deploymentPath.js`).
    [aboutPath, faqPath].forEach((path) => {
      if (path === null) return;
      for (const address of typeof path === 'string' ? [path] : Object.values(path))
        expect(address).toMatch(/^\//);
    });
    // The forms hosted elsewhere: null for none, else `{ contact, feedback,
    // requestAccess }`, each `{ es, ca, en }` of addresses, or null / absent. Core
    // reads them through `utils/externalForms.js`.
    expect(externalForms === null || typeof externalForms === 'object').toBe(true);
    // Where a request for access goes inside the app, by withheld value: a plain object
    // of routes (`{}` upstream), read by `ApprovalNotice`.
    expect(typeof requestAccessPaths).toBe('object');
    expect(requestAccessPaths).not.toBeNull();
    Object.values(requestAccessPaths).forEach((path) => expect(path).toMatch(/^\//));
    ['contact', 'feedback', 'requestAccess'].forEach((kind) => {
      const urls = externalForms?.[kind];
      if (!urls) return;
      ['es', 'ca', 'en'].forEach((language) => {
        expect(urls[language] == null || typeof urls[language] === 'string').toBe(true);
      });
    });
  });
});

describe('a deployment that adds a route', () => {
  test('mounts it where the catch-all cannot swallow it', async () => {
    // The failure this guards is silent: a route declared after `path="*"`
    // renders the 404 page, and nothing about the app looks broken — it just
    // insists the deployment's own page does not exist.
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [{ path: '/request-access', Component: () => <p>Ask to join</p> }],
      popInPath: null,
      visitorHome: null,
      aboutPath: null,
      faqPath: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: App } = await import('../App');

    window.history.pushState({}, '', '/request-access');
    render(<App />);

    expect(await screen.findByText('Ask to join')).toBeInTheDocument();
  });

  test('unknown paths still reach the 404 page', async () => {
    /* The catch-all must survive the insertion above it. */
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [{ path: '/request-access', Component: () => <p>Ask to join</p> }],
      popInPath: null,
      visitorHome: null,
      aboutPath: null,
      faqPath: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: App } = await import('../App');

    // Two segments on purpose: a single-segment path matches `/:userCode`, the
    // profile route, and would be answered by RequireAuth's redirect to /login
    // rather than by the catch-all this test is about.
    window.history.pushState({}, '', '/no-such/page');
    render(<App />);

    // Asserted on the title NotFoundPage sets, rather than its visible copy:
    // this file re-imports the module graph per test, so the i18n instance
    // React sees is not the one the shared test setup primed, and the rendered
    // strings can be raw keys. Either way the title names the page that
    // mounted, which is the fact under test.
    await waitFor(() => expect(document.title).toMatch(/not.?found/i));
    expect(screen.queryByText('Ask to join')).not.toBeInTheDocument();
  });
});

describe('the open-door button follows popInPath', () => {
  test('is not rendered at all when the deployment has no open door', async () => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath: null,
      faqPath: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: LoginPage } = await import('../pages/LoginPage');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    // Nothing dangling: no button, and no link pointing at the page that is
    // not there. Sending a stranger to a 404 is worse than telling them the
    // truth, which is that they get in by invitation.
    expect(screen.queryByRole('link', { name: /pop in|new here/i })).not.toBeInTheDocument();
    expect(document.querySelector('a[href="/popin"]')).toBeNull();
  });

  test('points wherever the deployment says, not at a hard-coded path', async () => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: '/join-us',
      aboutPath: null,
      faqPath: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: LoginPage } = await import('../pages/LoginPage');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(document.querySelector('a[href="/join-us"]')).not.toBeNull();
    });
  });

  test('is a secondary button labelled with the question alone', async () => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: '/join-us',
      aboutPath: null,
      faqPath: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: LoginPage } = await import('../pages/LoginPage');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    expectSecondaryButton(await screen.findByRole('link', { name: 'New here?' }), '/join-us');
  });
});

describe('without an open door, /login says that it works by invitation', () => {
  const noDoor = () => ({
    deploymentRoutes: [],
    popInPath: null,
    aboutPath: null,
    faqPath: null,
    deploymentI18n: {},
    externalForms: null,
    requestAccessPaths: {},
  });

  test('the line stands where the button would be, after the form', async () => {
    vi.doMock('../deployment', noDoor);
    const { default: LoginPage } = await import('../pages/LoginPage');
    const { default: en } = await import('../i18n/locales/en.json');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    // Read from en.json, so rewording it costs no test — but a raw key or an
    // empty string would fail.
    const line = screen.getByText(en.login.inviteOnly);
    expect(en.login.inviteOnly).toMatch(/invitation/);
    const form = document.querySelector('form');
    expect(form.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('it stays after the email is sent, when nothing may arrive', async () => {
    // The server answers an unknown address exactly as a known one, so the
    // moment the line matters most is after "If this email is registered…".
    vi.doMock('../deployment', noDoor);
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    const { default: LoginPage } = await import('../pages/LoginPage');
    const { default: en } = await import('../i18n/locales/en.json');
    const { fireEvent } = await import('@testing-library/react');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );
    fireEvent.change(screen.getByLabelText(/Email/), {
      target: { value: 'lala1@your-domain.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText(en.login.magicLinkSent)).toBeInTheDocument();
    expect(screen.getByText(en.login.inviteOnly)).toBeInTheDocument();
  });

  test('a deployment with an open door shows its button instead, not both', async () => {
    vi.doMock('../deployment', () => ({ ...noDoor(), popInPath: '/join-us' }));
    const { default: LoginPage } = await import('../pages/LoginPage');
    const { default: en } = await import('../i18n/locales/en.json');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    expect(await screen.findByRole('link', { name: 'New here?' })).toBeInTheDocument();
    expect(screen.queryByText(en.login.inviteOnly)).not.toBeInTheDocument();
  });
});

describe('the faq link follows faqPath', () => {
  test('is not rendered at all when the deployment has no help page', async () => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath: null,
      faqPath: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: LoginPage } = await import('../pages/LoginPage');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    // Same reasoning as the pop-in button: a link to a 404 is worse than one
    // link fewer, so upstream — with no FAQ content of its own — offers none.
    expect(screen.queryByRole('link', { name: /questions|faq/i })).not.toBeInTheDocument();
    expect(document.querySelector('a[href="/faq"]')).toBeNull();
  });

  test('points wherever the deployment says, not at a hard-coded path', async () => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath: null,
      faqPath: '/help',
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: LoginPage } = await import('../pages/LoginPage');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(document.querySelector('a[href="/help"]')).not.toBeNull();
    });
  });

  test('is a secondary button labelled with the question alone, not a line of text', async () => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath: null,
      faqPath: '/help',
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: LoginPage } = await import('../pages/LoginPage');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    expectSecondaryButton(
      await screen.findByRole('link', { name: 'Questions about this site?' }),
      '/help'
    );
  });

  test('sits at the foot of the page, after the reading, with nothing after it', async () => {
    // The link used to float between the beta notice and the
    // footnotes. Questions about the site belong with the other
    // deliberate-lookup links at the foot — not in a group of their own above
    // the reading. "Trouble signing in?" followed it until 2026-10-04, when it
    // went (the site footer's "Contact us" is the way out now), so it closes
    // the page.
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath: null,
      faqPath: '/help',
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: LoginPage } = await import('../pages/LoginPage');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    const faq = await screen.findByRole('link', { name: /questions about this site/i });
    const footnotes = document.querySelector('.login-footnotes');
    expect(faq.closest('.login-footnotes')).toBe(footnotes);
    // The licence and the no-banner claim come first; the help link is below them.
    const licence = screen.getByText(/OIUEEI's code is open source under the EUPL-1.2/i);
    expect(licence.compareDocumentPosition(faq) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // And it is the last link of the page: nothing is left after it.
    expect([...footnotes.querySelectorAll('a')].at(-1)).toBe(faq);
    expect(screen.queryByRole('link', { name: /Trouble signing in/i })).toBeNull();
  });
});

describe('the door’s two secondary buttons read as the question alone, in every language', () => {
  // `i18next` lives in node_modules, which `vi.resetModules()` does not reload: the
  // language this test picks would outlive it and reach the next section's English.
  let i18n;
  afterEach(async () => {
    await switchLanguage(i18n, 'en');
  });

  test.each([
    ['en', 'New here?', 'Questions about this site?'],
    ['es', '¿Nuevo por aquí?', '¿Dudas sobre este sitio?'],
    ['ca', 'Nou per aquí?', 'Dubtes sobre aquest lloc?'],
  ])('in %s they say "%s" and "%s"', async (language, popIn, faq) => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: '/join-us',
      aboutPath: null,
      faqPath: '/help',
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    ({ default: i18n } = await import('../i18n'));
    await switchLanguage(i18n, language);
    const { default: LoginPage } = await import('../pages/LoginPage');

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    expect((await screen.findByRole('link', { name: popIn })).textContent).toBe(popIn);
    expect(screen.getByRole('link', { name: faq }).textContent).toBe(faq);
  });
});

describe('the about link follows aboutPath', () => {
  test('the footer links it when the deployment has such a page', async () => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath: '/about-us',
      faqPath: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: SiteFooter } = await import('../components/SiteFooter');

    render(
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    );

    // Upstream this link is absent entirely (siteFooter.test.jsx pins that).
    // Here it exists and points where the deployment put its page — not at a
    // path this repository hard-codes.
    expect(document.querySelector('a[href="/about-us"]')).not.toBeNull();
    expect(document.querySelector('a[href="/legal"]')).not.toBeNull();
  });
});

describe('the footer’s FAQ link follows faqPath', () => {
  const footerHrefs = async (aboutPath, faqPath) => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath,
      faqPath,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: SiteFooter } = await import('../components/SiteFooter');
    localStorage.setItem('userCode', 'ABC123');
    const { container } = render(
      <MemoryRouter>
        <SiteFooter />
      </MemoryRouter>
    );
    return [...container.querySelectorAll('footer nav a')].map((a) => a.getAttribute('href'));
  };

  test('points where the deployment says, after the about page and before the legal one', async () => {
    expect(await footerHrefs('/about-us', '/help')).toEqual([
      '/about-us',
      '/help',
      '/legal',
      '/contact',
    ]);
    expect(screen.getByRole('link', { name: 'FAQ' })).toHaveAttribute('href', '/help');
  });

  test('is not there when the deployment has no help page', async () => {
    expect(await footerHrefs('/about-us', null)).toEqual(['/about-us', '/legal', '/contact']);
    expect(screen.queryByRole('link', { name: 'FAQ' })).toBeNull();
  });
});

describe("the dashboard's second button follows aboutPath", () => {
  /* The first screen a brand-new account sees: no collections yet, so the empty
     state offers "create your first" and — where there is something to read —
     "learn how".

     This is the one site the /welcome sweep missed. The route left with the
     demo, the footer got a test pinning its absence, and this button kept a
     hard-coded `to="/welcome"` that quietly resolved to the 404 page, on the
     screen least able to afford it. Hence a guard on both halves. */
  const ok = (body) =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

  function mockEmptyDashboard() {
    vi.doMock('../services/api', () => ({
      apiFetch: vi.fn((url) => {
        if (url.startsWith('/api/v1/auth/me/')) {
          return ok({ code: 'ABC123', name: 'Ada', koro: 'basic' });
        }
        // An account that owns nothing yet — the empty state under test.
        // Note the two shapes: /collections/ is paginated (`.results`) while
        // /invited-collections/ and /my-invitations/ answer a bare array, and
        // HomePage reads each accordingly.
        if (url.startsWith('/api/v1/collections/')) return ok({ results: [] });
        return ok([]);
      }),
      getCsrfToken: vi.fn(() => 'mock-csrf'),
      extractApiError: vi.fn(() => ''),
    }));
  }

  const renderHome = async () => {
    const { default: HomePage } = await import('../pages/HomePage');
    localStorage.setItem('userCode', 'ABC123');
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    );
  };

  test('no about page, no button — and nothing pointing at the route that left', async () => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath: null,
      faqPath: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    mockEmptyDashboard();
    await renderHome();

    // The empty state has rendered: it is the "create your first" button that
    // proves we are looking at it and not at a loading or error branch.
    await waitFor(() => expect(document.querySelector('a[href="/new"]')).not.toBeNull());
    expect(document.querySelector('a[href="/welcome"]')).toBeNull();
    // Scoped to the empty state by its own copy: HomePage has a second
    // `.button-row-wide` up in the hero, and a document-wide selector would be
    // asserting about that one too. Exactly one link here, and it is the only
    // one this screen can honestly offer — no dangling second button however
    // the href had been spelled.
    const emptyState = screen.getByText("You don't have a collection yet.").parentElement;
    const links = [...emptyState.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/new']);
    expect(screen.queryByText('See how it works')).not.toBeInTheDocument();
  });

  test('points wherever the deployment put its page', async () => {
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      popInPath: null,
      aboutPath: '/about-us',
      faqPath: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    mockEmptyDashboard();
    await renderHome();

    await waitFor(() => expect(document.querySelector('a[href="/about-us"]')).not.toBeNull());
    expect(document.querySelector('a[href="/about-us"]')).toHaveClass('button-link--full');
  });
});

describe('the root follows visitorHome', () => {
  // The visitor's page says which language it was painted in: it has no language logic
  // of its own, only the interface's.
  async function renderRootWith(withHome, path = '/') {
    const { lazy } = await import('react');
    const { useTranslation } = await import('react-i18next');
    function FrontPage() {
      const { i18n } = useTranslation();
      return <h1>Our front page ({i18n.language})</h1>;
    }
    vi.doMock('../deployment', () => ({
      deploymentRoutes: [],
      visitorHome: withHome ? lazy(() => Promise.resolve({ default: FrontPage })) : null,
      popInPath: null,
      aboutPath: null,
      faqPath: null,
      curatorGuidePath: null,
      NewCollectionNotice: null,
      deploymentI18n: {},
      externalForms: null,
      requestAccessPaths: {},
    }));
    const { default: App } = await import('../App');
    window.history.pushState({}, '', path);
    // With a session the dashboard's chunk is asked for at once and can arrive before the
    // test starts waiting for it: the render is awaited inside `act`.
    const { act } = await import('react');
    let view;
    await act(async () => {
      view = render(<App />);
    });
    return view;
  }

  // Nobody is signed in: `/auth/me/` and the token refresh both answer 401, which is what
  // makes `apiFetch` leave for /login on its own unless it is told not to.
  function answerAsSignedOut() {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) })
    );
  }

  function answerAsSignedIn() {
    globalThis.fetch = vi.fn((url) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve(
            url.includes('/auth/me/') ? { code: 'ABC123', name: 'Ada', koro: 'basic' } : []
          ),
      })
    );
  }

  let i18n;
  beforeEach(async () => {
    ({ default: i18n } = await import('../i18n'));
  });
  afterEach(async () => {
    await switchLanguage(i18n, 'en');
  });

  // The dashboard is a lazy chunk and then asks for its data: wait for its own heading
  // and let those requests land before the test ends.
  async function dashboard() {
    await screen.findByRole('heading', { level: 1 });
    await settle(globalThis.fetch);
    expect(document.title).toMatch(/^Home/);
    expect(screen.queryByRole('heading', { name: /Our front page/ })).toBeNull();
  }

  // The login page is a lazy chunk too, and the address changes before it has loaded: a
  // test that ended there would leave it to resolve during a later one, which React then
  // fails for an update outside `act`.
  async function loginPage() {
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    await waitFor(() => expect(document.querySelector('.login-pitch')).not.toBeNull());
  }

  test('a visitor sees the deployment’s page at `/`, inside the app’s frame', async () => {
    answerAsSignedOut();
    const forgotten = vi.spyOn(localStorage, 'removeItem');
    const { container } = await renderRootWith(true);

    const heading = await screen.findByRole('heading', { name: 'Our front page (en)' });
    expect(heading.closest('main#main')).not.toBeNull();
    expect(container.querySelector('a.skip-link')).not.toBeNull();
    expect(container.querySelector('footer')).not.toBeNull();
    expect(window.location.pathname).toBe('/');
    // `apiFetch` forgets the session on its way out to /login: it was never asked to leave.
    expect(forgotten).not.toHaveBeenCalledWith('userCode');
    forgotten.mockRestore();
  });

  test('the page is painted in the interface’s language', async () => {
    answerAsSignedOut();
    await switchLanguage(i18n, 'ca');
    await renderRootWith(true);

    expect(await screen.findByRole('heading', { name: 'Our front page (ca)' })).toBeInTheDocument();
  });

  test('with no page of its own, a visitor goes to /login as before', async () => {
    answerAsSignedOut();
    const forgotten = vi.spyOn(localStorage, 'removeItem');
    await renderRootWith(false);

    await loginPage();
    expect(window.location.search).toBe('');
    expect(screen.queryByRole('heading', { name: /Our front page/ })).toBeNull();
    // And it is still `apiFetch` that gives the session up, as it does everywhere else.
    expect(forgotten).toHaveBeenCalledWith('userCode');
    forgotten.mockRestore();
  });

  test.each([
    ['with', true],
    ['without', false],
  ])('a session gets the dashboard %s a page of its own', async (_, withHome) => {
    answerAsSignedIn();
    localStorage.setItem('userCode', 'ABC123');
    await renderRootWith(withHome);

    await dashboard();
  });

  test('valid cookies with no userCode get the dashboard, not the visitor’s page', async () => {
    answerAsSignedIn();
    await renderRootWith(true);

    await dashboard();
    expect(localStorage.getItem('userCode')).toBe('ABC123');
  });

  // The session probe never answers: what the visitor sees meanwhile is what is asked.
  function leaveProbeHanging() {
    globalThis.fetch = vi.fn(() => new Promise(() => {}));
  }

  test('a visitor already has the page while the session is being checked', async () => {
    leaveProbeHanging();
    await renderRootWith(true);

    expect(await screen.findByRole('heading', { name: 'Our front page (en)' })).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/auth/me/'),
      expect.anything()
    );
    expect(document.querySelector('.spinner-container')).toBeNull();
  });

  test('the page gives way to the dashboard when the probe finds a session', async () => {
    // The guard's probe waits; once it is answered, so does everything after it.
    let signedIn = false;
    const waiting = [];
    const me = () => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ code: 'ABC123', name: 'Ada', koro: 'basic' }),
    });
    globalThis.fetch = vi.fn((url) => {
      if (!url.includes('/auth/me/'))
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) });
      return signedIn
        ? Promise.resolve(me())
        : new Promise((resolve) => waiting.push(() => resolve(me())));
    });
    await renderRootWith(true);
    expect(await screen.findByRole('heading', { name: 'Our front page (en)' })).toBeInTheDocument();

    const { act } = await import('react');
    await act(async () => {
      signedIn = true;
      waiting.forEach((answer) => answer());
    });
    await dashboard();
  });

  test('with no page of its own, the wait is still a spinner and never the page', async () => {
    leaveProbeHanging();
    await renderRootWith(false);

    await waitFor(() => expect(document.querySelector('.spinner-container')).not.toBeNull());
    expect(screen.queryByRole('heading', { name: /Our front page/ })).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  test('any other page still sends a visitor to /login with the way back', async () => {
    answerAsSignedOut();
    await renderRootWith(true, '/my-bookings');

    await loginPage();
    expect(window.location.search).toBe('?next=%2Fmy-bookings');
    expect(screen.queryByRole('heading', { name: /Our front page/ })).toBeNull();
  });
});

// `aboutPath` and `faqPath` may be one address per language: whoever links to them follows the
// interface's, and nobody takes the object for an address.
describe('a deployment with one address per language', () => {
  const paths = () => ({
    deploymentRoutes: [],
    popInPath: null,
    aboutPath: { en: '/about-us', es: '/es/about-us' },
    faqPath: { en: '/help', es: '/es/help' },
    deploymentI18n: {},
    externalForms: null,
    requestAccessPaths: {},
  });

  const inLanguage = async (language) => {
    vi.doMock('../deployment', paths);
    const { default: i18n } = await import('i18next');
    await switchLanguage(i18n, language);
    return i18n;
  };

  test.each([
    ['es', '/es/help'],
    ['ca', '/help'],
  ])('/login in %s links to %s', async (language, href) => {
    const i18n = await inLanguage(language);
    const { default: LoginPage } = await import('../pages/LoginPage');

    const { container, unmount } = render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain(href);
    unmount();
    await switchLanguage(i18n, 'en');
  });

  test('Home’s "See how it works" goes to the one of the interface’s language', async () => {
    const ok = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body });
    vi.doMock('../services/api', () => ({
      getCsrfToken: () => 'mock-csrf',
      apiFetch: vi.fn((url) => {
        if (url.startsWith('/api/v1/auth/me/')) return ok({ code: 'USR001', name: 'Lulu' });
        if (url.startsWith('/api/v1/collections/')) return ok({ results: [] });
        return ok([]);
      }),
    }));
    localStorage.setItem('userCode', 'USR001');
    const i18n = await inLanguage('es');
    const { default: HomePage } = await import('../pages/HomePage');
    const { apiFetch } = await import('../services/api');

    const { container, unmount } = render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    );

    await waitFor(() => expect(container.querySelector('a[href="/es/about-us"]')).not.toBeNull());
    await settle(apiFetch);
    unmount();
    await switchLanguage(i18n, 'en');
  });
});
