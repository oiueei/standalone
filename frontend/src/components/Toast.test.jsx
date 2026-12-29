import { StrictMode } from 'react';
import { render, screen, act, fireEvent } from '@testing-library/react';
import i18n from 'i18next';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import Toast from './Toast';
import Announcer from './Announcer';
import { NoticeSlotProvider, NoticeSlotRegion } from './NoticeSlot';
import { ANNOUNCE_DELAY_MS } from '../utils/announce';
import { announced } from '../test/announced';

// A notice that answers what the reader just did stays in the page until they close it
// (WCAG 2.2.1): an error says why something did not happen, and a success is the only
// word a screen reader gets that the save worked. It sits in the flow of the page, under
// the hero, and takes the focus only when the control that was pressed is gone or the
// notice is out of sight from it. Timers are faked so the six seconds pass at once.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const WAIT_PAST_AUTO_CLOSE = 20000;

describe('Toast', () => {
  test.each(['error', 'success'])('a %s notice stays on screen long after six seconds', (type) => {
    const onClose = vi.fn();
    render(<Toast toast={{ type, message: 'The dates overlap.' }} onClose={onClose} />);

    act(() => vi.advanceTimersByTime(WAIT_PAST_AUTO_CLOSE));

    expect(screen.getByText('The dates overlap.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('has a close button that closes it', () => {
    const onClose = vi.fn();
    render(<Toast toast={{ type: 'success', message: 'Saved.' }} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    act(() => vi.advanceTimersByTime(1000)); // HDS lets its closing animation run first

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('is in the flow of the document, not floating over it', () => {
    const { container } = render(<Toast toast={{ type: 'error', message: 'Nope.' }} />);

    // A floating HDS notice is positioned (`position: fixed`) and given role="alert".
    expect(container.querySelector('[role="alert"]')).toBeNull();
    const region = container.querySelector('.status-region');
    expect(region).toContainElement(screen.getByText('Nope.'));
    expect(container.querySelector('[class*="position"]')).toBeNull();
  });

  test('neither it nor what holds it is a live region, so nothing is said twice', () => {
    const { container } = render(<Toast toast={{ type: 'error', message: 'Nope.' }} />);

    expect(container.querySelector('[aria-live], [role="status"], [role="alert"]')).toBeNull();
  });

  test.each([
    ['success', 'Done'],
    ['error', 'Error'],
    ['alert', 'Warning'],
    ['info', 'Notice'],
  ])('a %s toast is labelled %s, not always "Error"', (type, label) => {
    render(<Toast toast={{ type, message: 'Something.' }} />);

    expect(screen.getByText(label)).toBeInTheDocument();
    if (type !== 'error') expect(screen.queryByText('Error')).toBeNull();
  });

  test('a message key is translated where the toast is painted', () => {
    render(<Toast toast={{ type: 'error', messageKey: 'common.connectionError' }} />);

    expect(screen.getByText('Connection error.')).toBeInTheDocument();
  });
});

// Where the focus goes. The pressed control keeps it when it is still there and the
// notice is in sight (the live region says it); otherwise the notice takes it, so a
// keyboard or a screen reader lands on what just happened instead of the top of the page.
describe('Toast — the focus', () => {
  const toast = { type: 'error', message: 'Could not save.' };
  const notice = () => document.querySelector('.toast-notice');
  const offScreen = () =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
      return this.classList?.contains('toast-notice')
        ? { top: -300, bottom: -200, left: 0, right: 0, width: 0, height: 0 }
        : { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
    });

  function Page({ shown, onClose = () => {}, focus, label = 'Save' }) {
    return (
      <main>
        <h1>The page</h1>
        {label && <button type="button">{label}</button>}
        <Toast toast={shown} onClose={onClose} focus={focus} />
      </main>
    );
  }

  test('stays on the pressed control when the notice is in sight, which only announces it', () => {
    render(<Announcer />);
    const { rerender } = render(<Page shown={null} />);
    const save = screen.getByRole('button', { name: 'Save' });
    act(() => save.focus());

    rerender(<Page shown={toast} />);

    expect(save).toHaveFocus();
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS));
    expect(announced()).toBe('Error: Could not save.');
  });

  test('takes the focus when the pressed control is gone', () => {
    const { rerender } = render(<Page shown={null} label="Remove" />);
    act(() => screen.getByRole('button', { name: 'Remove' }).focus());

    rerender(<Page shown={toast} label={null} />);

    expect(notice()).toHaveFocus();
  });

  test('takes the focus when the pressed control is disabled', () => {
    const { rerender } = render(<Page shown={null} />);
    const save = screen.getByRole('button', { name: 'Save' });
    act(() => save.focus());
    save.disabled = true;

    rerender(<Page shown={toast} />);

    expect(notice()).toHaveFocus();
  });

  test('takes the focus when it is out of sight from the pressed control', () => {
    offScreen();
    const { rerender } = render(<Page shown={null} />);
    act(() => screen.getByRole('button', { name: 'Save' }).focus());

    rerender(<Page shown={toast} />);

    expect(notice()).toHaveFocus();
  });

  test('never takes the focus when the page says it should not (an arrival message)', () => {
    const { rerender } = render(<Toast toast={null} focus={false} />);

    rerender(<Toast toast={toast} focus={false} />);

    expect(notice()).not.toHaveFocus();
  });

  test('does not take the focus when it was already there as the page opened', () => {
    render(<Toast toast={toast} />);

    expect(notice()).not.toHaveFocus();
  });

  describe('closing it', () => {
    test('gives the focus back to the control that had it before, when it is still there', () => {
      offScreen();
      const onClose = vi.fn();
      const { rerender } = render(<Page shown={null} onClose={onClose} />);
      const save = screen.getByRole('button', { name: 'Save' });
      act(() => save.focus());
      rerender(<Page shown={toast} onClose={onClose} />);
      expect(notice()).toHaveFocus();

      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      act(() => vi.advanceTimersByTime(1000));
      rerender(<Page shown={null} onClose={onClose} />);

      expect(save).toHaveFocus();
    });

    test('gives it to the title of the page when that control is gone', () => {
      const onClose = vi.fn();
      const { rerender } = render(<Page shown={null} label="Remove" onClose={onClose} />);
      act(() => screen.getByRole('button', { name: 'Remove' }).focus());
      rerender(<Page shown={toast} label={null} onClose={onClose} />);
      expect(notice()).toHaveFocus();

      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      act(() => vi.advanceTimersByTime(1000));
      rerender(<Page shown={null} label={null} onClose={onClose} />);

      expect(screen.getByRole('heading', { name: 'The page' })).toHaveFocus();
    });

    test('gives it to the title when it was only on <main>, where a route change left it', () => {
      offScreen();
      const Arrived = ({ shown }) => (
        <main id="main" tabIndex={-1}>
          <h1>The page</h1>
          <Toast toast={shown} focus={false} />
        </main>
      );
      const { rerender, container } = render(<Arrived shown={null} />);
      act(() => container.querySelector('main').focus());
      rerender(<Arrived shown={toast} />);
      act(() => screen.getByRole('button', { name: 'Close' }).focus());

      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      act(() => vi.advanceTimersByTime(1000));
      rerender(<Arrived shown={null} />);

      expect(screen.getByRole('heading', { name: 'The page' })).toHaveFocus();
    });

    test('Escape with the focus inside the notice closes it like the button does', () => {
      offScreen();
      const onClose = vi.fn();
      const { rerender } = render(<Page shown={null} onClose={onClose} />);
      const save = screen.getByRole('button', { name: 'Save' });
      act(() => save.focus());
      rerender(<Page shown={toast} onClose={onClose} />);

      fireEvent.keyDown(notice(), { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
      rerender(<Page shown={null} onClose={onClose} />);

      expect(save).toHaveFocus();
    });

    test('Escape pressed somewhere else on the page does not close it', () => {
      const onClose = vi.fn();
      render(<Page shown={toast} onClose={onClose} />);

      fireEvent.keyDown(screen.getByRole('button', { name: 'Save' }), { key: 'Escape' });

      expect(onClose).not.toHaveBeenCalled();
    });
  });
});

// What is heard: a notice that takes the focus is read by it, any other is said once by the
// app's announcer.
describe('Toast — what is heard', () => {
  const wait = () => act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS));
  const saved = { type: 'success', message: 'Saved.' };
  const Both = ({ toast, focus }) => (
    <>
      <Announcer />
      <Toast toast={toast} focus={focus} />
    </>
  );

  test('one already there as the page opened is announced with its label', () => {
    render(<Both toast={saved} focus={false} />);
    wait();

    expect(announced()).toBe('Done: Saved.');
  });

  test('one that takes the focus is not announced, and is named by label and message', () => {
    const { rerender } = render(<Both toast={null} />);

    rerender(<Both toast={saved} />);
    wait();

    expect(screen.getByRole('group', { name: 'Done Saved.' })).toHaveFocus();
    expect(announced()).toBe('');
  });

  test('is announced once, however often the page renders again, in StrictMode too', () => {
    const view = render(
      <StrictMode>
        <Both toast={saved} focus={false} />
      </StrictMode>
    );
    wait();
    const region = screen.getByTestId('announcer');
    const first = region.firstChild;

    view.rerender(
      <StrictMode>
        <Both toast={saved} focus={false} />
      </StrictMode>
    );
    wait();

    expect(region.children).toHaveLength(1);
    expect(region.firstChild).toBe(first);
  });

  test('the same words as a new message are announced again', () => {
    const { rerender } = render(<Both toast={saved} focus={false} />);
    wait();

    rerender(<Both toast={{ ...saved }} focus={false} />);
    expect(announced()).toBe('');
    wait();

    expect(announced()).toBe('Done: Saved.');
  });

  test('a message key is said in the language the page has when it is said', async () => {
    i18n.addResourceBundle('es', 'translation', {
      common: { error: 'Error', connectionError: 'Error de conexión.' },
    });
    render(<Both toast={{ type: 'error', messageKey: 'common.connectionError' }} focus={false} />);

    await act(() => i18n.changeLanguage('es'));
    wait();
    const said = announced();
    await act(() => i18n.changeLanguage('en'));

    expect(said).toBe('Error: Error de conexión.');
  });
});

// A notice that answers what was done on the page before (saving, adding): there as this
// page opens, and it is what has to be read.
describe('Toast — an arrival that takes the focus', () => {
  const saved = { type: 'success', message: 'Saved.' };
  const notice = () => document.querySelector('.toast-notice');
  const close = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    act(() => vi.advanceTimersByTime(1000));
  };

  /** A page as `PageLayout` builds it: the slot and the notice are mounted together. */
  const Page = ({ shown = saved, focus }) => (
    <NoticeSlotProvider>
      <h1>The page</h1>
      <NoticeSlotRegion />
      <button type="button">Elsewhere</button>
      <Toast toast={shown} focus={focus} focusOnArrival onClose={() => {}} />
    </NoticeSlotProvider>
  );

  test('takes it, in its final place, and is not announced as well', () => {
    render(<Announcer />);
    render(<Page />);
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS));

    expect(notice()).toHaveFocus();
    expect(notice().closest('.notice-slot')).not.toBeNull();
    expect(announced()).toBe('');
  });

  test('is brought into sight by the focus, on a phone where the hero fills the screen', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    render(<Page />);

    const call = focus.mock.contexts.findIndex((el) => el.classList.contains('toast-notice'));
    expect(focus.mock.calls[call]?.[0]?.preventScroll).toBeFalsy();
    expect(call).toBeGreaterThanOrEqual(0);
  });

  test('takes it outside a layout too', () => {
    render(<Toast toast={saved} focusOnArrival />);

    expect(notice()).toHaveFocus();
  });

  test('takes it once: the effect running again leaves the focus where the reader took it', () => {
    const { rerender } = render(<Page />);
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    act(() => elsewhere.focus());

    rerender(<Page focus={false} />);

    expect(elsewhere).toHaveFocus();
  });

  test.each([
    ['the close button', () => close()],
    ['Escape', () => fireEvent.keyDown(notice(), { key: 'Escape' })],
  ])('closed with %s, it leaves the focus on the page’s title', (_, dismiss) => {
    const onClose = vi.fn();
    const Closable = ({ shown }) => (
      <NoticeSlotProvider>
        <h1>The page</h1>
        <NoticeSlotRegion />
        <button type="button">Before</button>
        <Toast toast={shown} focusOnArrival onClose={onClose} />
      </NoticeSlotProvider>
    );
    // Whatever had the focus when it arrived is not what the reader goes back to.
    const { rerender } = render(<Closable shown={null} />);
    act(() => screen.getByRole('button', { name: 'Before' }).focus());
    rerender(<Closable shown={saved} />);
    expect(notice()).toHaveFocus();

    dismiss();
    expect(onClose).toHaveBeenCalled();
    rerender(<Closable shown={null} />);

    expect(screen.getByRole('heading', { name: 'The page' })).toHaveFocus();
  });
});
