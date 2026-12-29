import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import RouteFocusReset, { HEADING_WAIT_MS } from './RouteFocusReset';

// A new page is said by its title: the focus goes to `<main>` at once and on to the `<h1>`
// as soon as the page has one.

beforeEach(() => {
  window.scrollTo = vi.fn();
});
afterEach(() => vi.useRealTimers());

/** Lets a test decide when a page that is loading paints its title. */
let finishLoading;
function Loading({ grab = false, rewrite = false }) {
  const [title, setTitle] = useState(null);
  const field = useRef(null);
  const navigate = useNavigate();
  useEffect(() => {
    finishLoading = () => act(async () => setTitle('Loaded page'));
  }, []);
  useEffect(() => {
    if (grab) field.current.focus();
    if (rewrite) navigate('.', { replace: true, state: null });
  }, [grab, rewrite, navigate]);
  return (
    <>
      {grab && <input ref={field} aria-label="Field" />}
      {title ? <h1>{title}</h1> : <p>Loading…</p>}
    </>
  );
}

function Go({ to, state }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to, { state })}>
      Go {to}
    </button>
  );
}

function renderApp(children, { useTransitions } = {}) {
  return render(
    <MemoryRouter initialEntries={['/']} useTransitions={useTransitions}>
      <Go to="/ready" />
      <Go to="/slow" />
      <Go to="/field" />
      <Go to="/rewrite" state={{ saved: true }} />
      <Go to="/bare" />
      <Go to="/lazy" />
      <Go to="/kept" state={{ keepFocus: true }} />
      <RouteFocusReset />
      <main id="main" tabIndex={-1}>
        <Suspense fallback={<p>Wait</p>}>
          <Routes>
            <Route path="/" element={<h1>Start</h1>} />
            <Route path="/ready" element={<h1>Ready page</h1>} />
            <Route path="/kept" element={<h1>Kept page</h1>} />
            <Route path="/slow" element={<Loading key="slow" />} />
            <Route path="/field" element={<Loading key="field" grab />} />
            <Route path="/rewrite" element={<Loading key="rewrite" rewrite />} />
            <Route path="/bare" element={<p>No title here</p>} />
            {children}
          </Routes>
        </Suspense>
      </main>
    </MemoryRouter>
  );
}

const go = (to) =>
  act(async () => {
    const button = screen.getByRole('button', { name: `Go ${to}` });
    button.focus();
    fireEvent.click(button);
  });
const heading = (name) => screen.getByRole('heading', { level: 1, name });
const main = () => screen.getByRole('main');

describe('RouteFocusReset', () => {
  test('leaves a first load alone, so the skip link stays the first stop', () => {
    renderApp();

    expect(document.body).toHaveFocus();
    expect(heading('Start')).not.toHaveAttribute('tabindex');
  });

  test('goes to the title of a page that has it at once', async () => {
    renderApp();

    await go('/ready');

    expect(heading('Ready page')).toHaveFocus();
    expect(heading('Ready page')).toHaveAttribute('tabindex', '-1');
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
  });

  test('waits on <main> for a title that comes with the data', async () => {
    renderApp();

    await go('/slow');
    expect(main()).toHaveFocus();

    await finishLoading();

    expect(heading('Loaded page')).toHaveFocus();
  });

  test('stays on <main> on a page with no title', async () => {
    renderApp();

    await go('/bare');

    expect(main()).toHaveFocus();
  });

  test('does not take the focus from where the page has put it meanwhile', async () => {
    renderApp();
    await go('/field');

    await finishLoading();

    expect(screen.getByRole('textbox', { name: 'Field' })).toHaveFocus();
  });

  test('keeps waiting when the page rewrites its own history entry', async () => {
    renderApp();
    await go('/rewrite');

    await finishLoading();

    expect(heading('Loaded page')).toHaveFocus();
  });

  test('gives up after a while', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp();
    await go('/slow');

    await act(() => vi.advanceTimersByTimeAsync(HEADING_WAIT_MS));
    await finishLoading();

    expect(main()).toHaveFocus();
  });

  test('does not take the title of the page being left while the new one loads', async () => {
    let arrive;
    const Later = lazy(
      () =>
        new Promise((resolve) => {
          arrive = () => resolve({ default: () => <h1>Lazy page</h1> });
        })
    );
    // Without a transition React keeps the old page in the document, hidden.
    renderApp(<Route path="/lazy" element={<Later />} />, { useTransitions: false });

    await go('/lazy');
    expect(main()).toHaveFocus();
    await act(async () => arrive());

    expect(heading('Lazy page')).toHaveFocus();
  });

  test('leaves focus and scroll alone for a move that asks to', async () => {
    renderApp();

    await go('/kept');

    expect(screen.getByRole('button', { name: 'Go /kept' })).toHaveFocus();
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});
