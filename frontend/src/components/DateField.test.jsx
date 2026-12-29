import { useState } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import DateField from './DateField';
import Announcer from './Announcer';
import { announced } from '../test/announced';
import { ANNOUNCE_DELAY_MS } from '../utils/announce';

const NOT_A_DATE = 'This is not a valid date. Write it as day/month/year, for example 15/01/2027.';
const HINT = 'Day/month/year, for example 15/01/2027.';
const TAKEN = 'Date overlaps with another booking.';

function Field(props) {
  const [value, setValue] = useState('');
  return (
    <>
      <Announcer />
      <DateField
        id="when"
        label="Start"
        value={value}
        onChange={setValue}
        blockedErrorText={TAKEN}
        minDate={new Date(2027, 0, 1)}
        maxDate={new Date(2027, 2, 31)}
        dateOutsideRangeErrorText="Out of range."
        isDateDisabledBy={(date) => date.getDate() === 10}
        required
        {...props}
      />
      <button type="button">Next</button>
    </>
  );
}

const input = () => screen.getByLabelText(/^Start/);
// Into the field and on to the next stop, as a person does. (jsdom says the document has no
// focus once a bare `blur()` leaves it on nothing, which a browser does not.)
const next = () => screen.getByRole('button', { name: 'Next' });
const leaveWith = (value) => {
  act(() => input().focus());
  fireEvent.change(input(), { target: { value } });
  act(() => next().focus());
};
const wait = () =>
  act(() => {
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS + 10);
  });

describe('DateField', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test.each(['40/01/2027', '31/02/2027', 'tomorrow'])(
    '%s is said not to be a date, not to be taken',
    (value) => {
      render(<Field />);
      leaveWith(value);
      expect(screen.getByText(NOT_A_DATE)).toBeInTheDocument();
      expect(screen.queryByText(TAKEN)).toBeNull();
    }
  );

  test('a day that is taken still says it overlaps', () => {
    render(<Field />);
    leaveWith('10/01/2027');
    expect(screen.getByText(TAKEN)).toBeInTheDocument();
    expect(screen.queryByText(NOT_A_DATE)).toBeNull();
  });

  test('a day outside the range says so, as before', () => {
    render(<Field />);
    leaveWith('15/06/2027');
    expect(screen.getByText('Out of range.')).toBeInTheDocument();
  });

  test('says how a date is written, after the help the field already had', () => {
    render(<Field helperText="Pick a Monday." />);
    expect(screen.getByText(`Pick a Monday. ${HINT}`)).toBeInTheDocument();
  });

  test('says how a date is written when it had no help', () => {
    render(<Field />);
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  test('is not announced as invalid while nothing is wrong, though it is required and empty', () => {
    render(<Field />);
    expect(input()).toHaveAttribute('aria-invalid', 'false');
    leaveWith('15/01/2027');
    expect(input()).toHaveAttribute('aria-invalid', 'false');
  });

  test('is invalid while an error shows, its own or the caller’s', () => {
    const { rerender } = render(<Field />);
    leaveWith('40/01/2027');
    expect(input()).toHaveAttribute('aria-invalid', 'true');
    leaveWith('15/01/2027');
    expect(input()).toHaveAttribute('aria-invalid', 'false');
    rerender(<Field errorText="Start is required." invalid />);
    expect(input()).toHaveAttribute('aria-invalid', 'true');
  });

  test('says the error on leaving the field', () => {
    render(<Field />);
    leaveWith('40/01/2027');
    wait();
    expect(announced()).toContain(NOT_A_DATE);
  });

  test('says nothing on leaving a field with nothing wrong', () => {
    render(<Field />);
    leaveWith('15/01/2027');
    wait();
    expect(announced()).toBe('');
  });

  test('says it each time the field is left with the error still there', () => {
    render(<Field />);
    leaveWith('40/01/2027');
    wait();
    act(() => input().focus());
    act(() => next().focus());
    // The region empties for the new message and is written again: two changes, so it is heard.
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(announced()).toBe('');
    wait();
    expect(announced()).toContain(NOT_A_DATE);
  });

  // Changing window blurs the field too, and nobody hears that one.
  test('says nothing when the window is what goes, and says it on leaving for real', () => {
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    render(<Field />);
    leaveWith('40/01/2027');
    wait();
    expect(announced()).toBe('');

    hasFocus.mockReturnValue(true);
    act(() => input().focus());
    act(() => next().focus());
    wait();
    expect(announced()).toContain(NOT_A_DATE);
    hasFocus.mockRestore();
  });

  test('says it again when the field is left with another wrong value', () => {
    render(<Field />);
    leaveWith('40/01/2027');
    wait();
    leaveWith('10/01/2027');
    wait();
    expect(announced()).toContain(TAKEN);
  });

  test('says nothing for an error that a submit put there', () => {
    const { rerender } = render(<Field />);
    fireEvent.blur(input());
    act(() => {
      vi.advanceTimersByTime(1);
    });
    rerender(<Field errorText="Start is required." invalid />);
    wait();
    expect(announced()).toBe('');
  });

  test('is the only place that uses the HDS DateInput', () => {
    const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const users = readdirSync(src, { recursive: true })
      .filter((f) => /\.jsx?$/.test(f) && !/\.test\.jsx?$/.test(f))
      .filter((f) =>
        /import\s*\{[^}]*\bDateInput\b[^}]*\}\s*from\s*'hds-react'/.test(
          readFileSync(path.join(src, f), 'utf8')
        )
      );
    expect(users).toEqual([path.join('components', 'DateField.jsx')]);
  });
});
