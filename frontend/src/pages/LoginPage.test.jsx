import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, test, expect, vi, afterEach } from 'vitest';
import LoginPage from './LoginPage';
import en from '../i18n/locales/en.json';
import { expectFocusedNotice } from '../test/focusedNotice';

function renderLogin(url = '/login') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <LoginPage />
    </MemoryRouter>
  );
}

function submitEmail(email = 'lala3@your-domain.test') {
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('LoginPage magic-link request (the front door)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('submitting sends the typed email and shows the unified sent message', async () => {
    // The backend answers 200 whether or not the email exists (anti-enumeration),
    // so the page must show one unified message, never "unknown email".
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: 'Magic link sent' }),
    });
    renderLogin();

    submitEmail('lala3@your-domain.test');

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const [url, options] = globalThis.fetch.mock.calls[0];
    expect(url).toBe('/api/v1/auth/request-link/');
    expect(options.method).toBe('POST');
    expect(JSON.parse(options.body)).toEqual({ email: 'lala3@your-domain.test' });

    expect(
      await screen.findByText(/If this email is registered, your magic link is on its way/)
    ).toBeInTheDocument();
    await expectFocusedNotice('your magic link is on its way');
    // The form is replaced — no double submits from this screen.
    expect(screen.queryByLabelText(/Email/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try another email' })).toBeInTheDocument();
  });

  test('"Try another email" is as wide as the Sign in button it replaces', async () => {
    // After sending, the page's two buttons — this one and, on a
    // deployment with an open door, "New here?" — were two widths, because this one
    // hugged its own text. It takes the column and the full width the form had.
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: 'Magic link sent' }),
    });
    renderLogin();
    // HDS marks full width with a hashed CSS-modules class: read its stable part.
    const fullWidth = (el) => [...el.classList].filter((name) => /fullWidth/i.test(name));
    const reference = fullWidth(screen.getByRole('button', { name: 'Sign in' }));
    expect(reference).not.toEqual([]);

    submitEmail();

    const tryAnother = await screen.findByRole('button', { name: 'Try another email' });
    expect(fullWidth(tryAnother)).toEqual(reference);
  });

  test('nothing on the page keeps the 400px reading measure: it all takes the column', () => {
    const { container } = renderLogin();

    expect(container.querySelector('.measure')).toBeNull();
  });

  test('a login that came from a page carries where it was going, so the link can return there', async () => {
    // `?next=` is put on /login by apiFetch / RequireAuth when a session runs
    // out. It goes to the server, not into browser storage, because the magic
    // link is often opened in another browser.
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: 'Magic link sent' }),
    });
    renderLogin('/login?next=%2Fme%2Fedit');

    submitEmail('lala3@your-domain.test');

    expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body)).toEqual({
      email: 'lala3@your-domain.test',
      next: '/me/edit',
    });
    await screen.findByText(/your magic link is on its way/);
  });

  test.each([
    ['another origin', '/login?next=%2F%2Fevil.com'],
    ['a loop back to the login', '/login?next=%2Flogin'],
    ['no destination at all', '/login?next=%2F'],
  ])('a next that is not somewhere to return to is never sent (%s)', async (_label, url) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: 'Magic link sent' }),
    });
    renderLogin(url);

    submitEmail('lala3@your-domain.test');

    expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body)).toEqual({
      email: 'lala3@your-domain.test',
    });
    await screen.findByText(/your magic link is on its way/);
  });

  // The line says why they are on the login: the page they were opening. It is
  // read from en.json so the test survives rewording it — what is pinned is
  // when it shows, not its words.
  test('a login that arrives with somewhere to go back to says so above the form', () => {
    renderLogin('/login?next=%2Fcollections%2FX%2Fthings%2FY');

    const notice = screen.getByText(en.login.nextNotice);
    expect(notice).toHaveClass('text-muted');
    // Between the pitch and the form, as the reader meets them.
    const pitch = screen.getByText(en.login.pitch);
    const field = screen.getByLabelText(/Email/);
    expect(pitch.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test.each([
    ['no next at all', '/login'],
    ['a next that is not a same-site path', '/login?next=%2F%2Fevil.com'],
    ['a next that loops back to the login', '/login?next=%2Flogin'],
  ])('the line is absent with %s', (_label, url) => {
    renderLogin(url);

    expect(screen.queryByText(en.login.nextNotice)).not.toBeInTheDocument();
  });

  test('the result takes the focus the vanished button was holding', async () => {
    // The form is replaced by the message, so the Sign in button the reader had
    // just activated leaves the DOM — and focus with it, down to <body>, costing
    // them their place. `FocusNotice` moves focus onto the message instead,
    // which is also the only thing that gets it read out: an inline Notification
    // carries no role, so nothing else would announce it.
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: 'Magic link sent' }),
    });
    renderLogin();
    submitEmail();

    const message = await screen.findByText(/your magic link is on its way/);
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toContainElement(message);
    });
  });

  test('a rate-limited submit says "wait", not "broken"', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ detail: 'Request was throttled.' }),
    });
    renderLogin();

    submitEmail();

    expect(
      await screen.findByText('Too many attempts — please wait a moment and try again.')
    ).toBeInTheDocument();
  });

  test('a server failure shows a readable error instead of a dead end', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'boom' }),
    });
    renderLogin();

    submitEmail();

    expect(await screen.findByText('Error sending link.')).toBeInTheDocument();
  });

  test('a network failure shows the connection error, and "try another email" restores the form', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    renderLogin();

    submitEmail();

    expect(await screen.findByText('Connection error.')).toBeInTheDocument();

    // The locked-out user can always get back to a working form.
    fireEvent.click(screen.getByRole('button', { name: 'Try another email' }));
    expect(screen.getByLabelText(/Email/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });
});

describe('LoginPage privacy claim (the promise the front door makes)', () => {
  test('states there is no cookie banner because there is nothing to consent to', () => {
    // This is a public, checkable claim, not decoration: it is what justifies
    // shipping the app without a consent banner. If the app ever gains a
    // tracker, this sentence becomes a lie and must be removed deliberately.
    renderLogin();
    expect(
      screen.getByText(/a cookie banner: there is nothing to consent to/i)
    ).toBeInTheDocument();
  });

  test('the claim carries a link to the README so it can be verified, not just believed', () => {
    renderLogin();
    const verify = screen.getByRole('link', { name: 'you can check' });
    // The anchor matters: it must land on the Privacy section, not the repo root.
    expect(verify).toHaveAttribute('href', 'https://github.com/oiueei/standalone#privacy');
    expect(verify).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  test('the per-deployment operator note stays hidden when no operator wrote one', () => {
    // The standalone repo ships login.operator empty — a self-hoster must never
    // inherit a claim about someone else's servers or whereabouts.
    const { container } = renderLogin();
    const paragraphs = [...container.querySelectorAll('p')];
    expect(paragraphs.some((p) => p.textContent.trim() === '')).toBe(false);
  });

  test('the front door says out loud that OIUEEI is in beta, right under the door', () => {
    // The same sentence the FAQ and the legal notice carry (common.betaNotice).
    // It sits between the sign-in button and the prose: the
    // whole point of the brick is that nobody signs in without having met it,
    // which a paragraph further down the page cannot promise.
    renderLogin();
    const notice = screen.getByText(/OIUEEI is in beta: it works and groups use it/i);
    const signIn = screen.getByRole('button', { name: 'Sign in' });
    const licence = screen.getByText(/OIUEEI's code is open source under the EUPL-1.2/i);
    expect(signIn.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.compareDocumentPosition(licence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('the no-banner claim’s link comes after the licence, below the door, whatever else the deployment adds', () => {
    // The things you look for deliberately belong at the foot and
    // not between a returning member and the field they came for. The page's own
    // "Legal notice & privacy" link went on 2026-10-03 and the "Trouble signing in?"
    // line on 2026-10-04, so what is left is the reading itself.
    //
    // It does not say which link is *last*: that depends on `deployment/` — upstream
    // the reading is the end of the page, and a deployment with a help page
    // (`faqPath`) puts that link after it (`deployment.test.jsx` pins that, with the
    // module mocked). A core test cannot assume what `deployment/` holds.
    renderLogin();
    const signIn = screen.getByRole('button', { name: 'Sign in' });
    const licence = screen.getByText(/OIUEEI's code is open source under the EUPL-1.2/i);
    const noBanner = document.querySelector(
      'a[href="https://github.com/oiueei/standalone#privacy"]'
    );

    expect(noBanner).not.toBeNull();
    expect(signIn.compareDocumentPosition(licence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      licence.compareDocumentPosition(noBanner) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  test('the page has no "Trouble signing in?" line, and nothing in its content links /contact', () => {
    // It was the locked-out user's way to a human and went on
    // 2026-10-04: that way out is the site footer's "Contact us", on every page.
    // The page alone has no footer, so a link to /contact here would be its own.
    const { container } = renderLogin();

    expect(screen.queryByRole('link', { name: /Trouble signing in/i })).toBeNull();
    expect(container.querySelector('a[href="/contact"]')).toBeNull();
  });

  test('the page itself does not link to /legal — the footer does, once', () => {
    renderLogin();
    expect(document.querySelector('a[href="/legal"]')).toBeNull();
    expect(screen.queryByRole('link', { name: /legal notice|privacy/i })).toBeNull();
  });
});

describe('LoginPage layout: the door first, the reading after', () => {
  // The order: title, then the form, then the way in for
  // someone with no account — and every explanatory paragraph below those.
  // Someone who already has an account should not have to scroll past the
  // manifesto to reach the one field they came for.
  test('the pitch is a heading in the page outline, not a bold paragraph', () => {
    renderLogin();
    const pitch = screen.getByRole('heading', {
      name: /Share what you have with the people around you/i,
    });
    // h2, not h4: the hero's <h1> is the logo, and skipping to 4 breaks the
    // outline (axe's heading-order). The Heading-4 SIZE lives in .login-pitch.
    expect(pitch.tagName).toBe('H2');
    expect(pitch).toHaveClass('login-pitch');
  });

  test('the email field comes before every explanatory paragraph', () => {
    renderLogin();
    const email = screen.getByLabelText(/Email/);
    for (const text of [
      /OIUEEI's code is open source under the EUPL-1.2/i,
      /a cookie banner: there is nothing to consent to/i,
    ]) {
      const prose = screen.getByText(text);
      expect(
        email.compareDocumentPosition(prose) & Node.DOCUMENT_POSITION_FOLLOWING,
        `"${prose.textContent.slice(0, 40)}…" must sit below the form`
      ).toBeTruthy();
    }
  });

  test('the page no longer repeats what OIUEEI is above the form', () => {
    // login.description was deleted outright — the licence
    // paragraph below already says the same in fewer words, and this one stood
    // between a returning member and the field they came for.
    renderLogin();
    expect(screen.queryByText(/Create a collection — things to gift, sell, rent/i)).toBeNull();
  });
});

describe('LoginPage hero title-logo', () => {
  test('the h1 keeps the accessible name "OIUEEI" even though the logo replaces the text', () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );
    // The logo is a decorative masked <span>, not text — aria-label on the h1
    // is what actually carries the accessible name here.
    const heading = screen.getByRole('heading', { name: 'OIUEEI' });
    expect(heading.tagName).toBe('H1');
    expect(heading).toHaveTextContent('');
  });
});
