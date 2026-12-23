import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { describe, test, expect, vi } from 'vitest';
import { focusFirstInvalid, useFocusFirstInvalid } from './focusFirstInvalid';

// What a refusal that only the server can make does for a keyboard: the focus goes to the
// first field marked wrong, in the order of the page.
describe('focusFirstInvalid', () => {
  test('goes to the first field marked invalid, in document order, and scrolls to it', () => {
    render(
      <form>
        <input aria-label="ok" />
        <input aria-label="first" aria-invalid="true" />
        <input aria-label="second" aria-invalid="true" />
      </form>
    );
    const first = screen.getByLabelText('first');
    first.scrollIntoView = vi.fn();

    expect(focusFirstInvalid()).toBe(true);

    expect(first).toHaveFocus();
    expect(first.scrollIntoView).toHaveBeenCalled();
  });

  test('counts a field HDS points at an error line instead of marking it invalid', () => {
    render(
      <form>
        <input aria-label="fine" aria-describedby="x-help" />
        <textarea aria-label="refused" aria-describedby="x-help note-error" />
      </form>
    );

    expect(focusFirstInvalid()).toBe(true);

    expect(screen.getByLabelText('refused')).toHaveFocus();
  });

  test('does nothing, and says so, when no field is marked', () => {
    render(<input aria-label="fine" />);

    expect(focusFirstInvalid()).toBe(false);
    expect(screen.getByLabelText('fine')).not.toHaveFocus();
  });

  test('the hook waits for the render that paints the error before looking for it', () => {
    function Form() {
      const [refused, setRefused] = useState(false);
      const focusInvalid = useFocusFirstInvalid();
      return (
        <>
          <input aria-label="name" aria-invalid={refused ? 'true' : 'false'} />
          <button
            onClick={() => {
              setRefused(true);
              focusInvalid();
            }}
          >
            Send
          </button>
        </>
      );
    }
    render(<Form />);

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(screen.getByLabelText('name')).toHaveFocus();
  });
});
