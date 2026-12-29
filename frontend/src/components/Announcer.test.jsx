import { StrictMode } from 'react';
import { render, screen, act } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import Announcer from './Announcer';
import { ANNOUNCE_CLEAR_MS, ANNOUNCE_DELAY_MS, announce } from '../utils/announce';
import { announced } from '../test/announced';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const say = (message) => act(() => announce(message));
const wait = (ms = ANNOUNCE_DELAY_MS) => act(() => vi.advanceTimersByTime(ms));

describe('Announcer', () => {
  test('is a polite, hidden live region that is empty until something is said', () => {
    render(<Announcer />);

    const region = screen.getByRole('status');
    expect(region).toHaveClass('sr-only');
    expect(region).toBeEmptyDOMElement();
  });

  test('writes a message only after the wait, so a focus moved with it is read first', () => {
    render(<Announcer />);
    say('Saved.');

    wait(ANNOUNCE_DELAY_MS - 1);
    expect(announced()).toBe('');
    wait(1);

    expect(announced()).toBe('Saved.');
  });

  test('the same words twice are written twice, the region emptying between them', () => {
    render(<Announcer />);
    say('Copied.');
    wait();

    say('Copied.');
    expect(announced()).toBe('');
    wait();

    expect(announced()).toBe('Copied.');
  });

  test('two messages inside the wait are both written, in order', () => {
    render(<Announcer />);
    say('First.');
    wait(100);
    say('Second.');
    wait();

    const lines = [...screen.getByRole('status').children].map((el) => el.textContent);
    expect(lines).toEqual(['First.', 'Second.']);
  });

  test('a function is read when the message is written, not when it is asked for', () => {
    render(<Announcer />);
    let language = 'en';
    say(() => (language === 'es' ? 'Guardado.' : 'Saved.'));
    language = 'es';
    wait();

    expect(announced()).toBe('Guardado.');
  });

  test('says it in StrictMode too', () => {
    render(
      <StrictMode>
        <Announcer />
      </StrictMode>
    );
    say('Saved.');
    wait();

    expect(announced()).toBe('Saved.');
  });

  test('empties the region a while after writing, so the last words do not stay there', () => {
    render(<Announcer />);
    say('Saved.');
    wait();

    wait(ANNOUNCE_CLEAR_MS - 1);
    expect(announced()).toBe('Saved.');
    wait(1);

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  test('a message that arrives before then is not cut short by the one before it', () => {
    render(<Announcer />);
    say('First.');
    wait();
    // Asked for late enough to be on screen when the first one's time runs out.
    wait(ANNOUNCE_CLEAR_MS - ANNOUNCE_DELAY_MS - 100);
    say('Second.');
    wait();
    wait(100);
    expect(announced()).toBe('Second.');
    // …until its own time is up.
    wait(ANNOUNCE_CLEAR_MS - 100);
    expect(announced()).toBe('');
  });

  test('leaves no timer behind when it goes, after writing either', () => {
    const { unmount } = render(<Announcer />);
    say('Saved.');
    wait();

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });

  test('leaves no timer behind when it goes', () => {
    const { unmount } = render(<Announcer />);
    say('Saved.');

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});
