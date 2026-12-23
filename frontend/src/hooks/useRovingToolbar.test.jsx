import { render, screen, act } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import useRovingToolbar from './useRovingToolbar';

function Bar({ keys, pressed }) {
  const bar = useRovingToolbar(pressed);
  return (
    <div aria-label="bar" {...bar.toolbarProps}>
      {keys.map((k) => (
        <button key={k ?? 'all'} type="button" {...bar.itemProps(k)}>
          {k ?? 'All'}
        </button>
      ))}
    </div>
  );
}

const stops = () =>
  screen
    .getAllByRole('button')
    .filter((b) => b.tabIndex === 0)
    .map((b) => b.textContent);

describe('useRovingToolbar never leaves the bar without a stop of Tab', () => {
  test('when the chip that had the focus last is gone, the stop goes back to the pressed one', () => {
    const { rerender } = render(<Bar keys={[null, 'a', 'b', 'c']} pressed="a" />);
    act(() => screen.getByRole('button', { name: 'c' }).focus());
    expect(stops()).toEqual(['c']);

    rerender(<Bar keys={[null, 'a', 'b']} pressed="a" />);

    expect(stops()).toEqual(['a']);
  });

  test('and with the pressed one gone too, to the first', () => {
    const { rerender } = render(<Bar keys={[null, 'a', 'b', 'c']} pressed="a" />);
    act(() => screen.getByRole('button', { name: 'c' }).focus());

    rerender(<Bar keys={['b', 'x']} pressed="a" />);

    expect(stops()).toEqual(['b']);
  });
});
