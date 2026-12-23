import { render, screen, act, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import Toast from './Toast';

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

    // A floating HDS notice is positioned (`position: fixed`) and given role="alert";
    // this one is painted inside a polite live region that was already there.
    expect(container.querySelector('[role="alert"]')).toBeNull();
    const region = container.querySelector('[role="status"]');
    expect(region).toContainElement(screen.getByText('Nope.'));
    expect(container.querySelector('[class*="position"]')).toBeNull();
  });

  test('keeps its live region on the page when there is nothing to say', () => {
    const { container } = render(<Toast toast={null} />);

    expect(container.querySelector('[role="status"]')).toBeInTheDocument();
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
    const { rerender } = render(<Page shown={null} />);
    const save = screen.getByRole('button', { name: 'Save' });
    act(() => save.focus());

    rerender(<Page shown={toast} />);

    expect(save).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Could not save.');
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
