import { useLayoutEffect, useRef, useState } from 'react';

const ALL = '__all';

/**
 * A row of buttons as one stop of Tab: a toolbar with a roving tabindex. `pressedKey` is the
 * key of the pressed button (`null` for the one that means «no filter», which is `All`).
 *
 * - Tab enters on the pressed button and the stop then follows the one that had the focus
 *   last, so Shift+Tab from the middle does not go through the pressed one first; when the
 *   pressed one changes, the stop goes back to it.
 * - ←/→ move the focus without pressing and **stop at the ends** (the bar scrolls sideways:
 *   a jump to the far end would lose the reader); Home and End go to the ends. Enter and
 *   Space are the buttons' own.
 * - The button that takes the focus is brought into sight along the bar only
 *   (`inline: 'nearest'`), never down the page.
 *
 * Spread `toolbarProps` on the row and `itemProps(key)` on each button, in the order shown.
 */
export default function useRovingToolbar(pressedKey) {
  const pressed = pressedKey ?? ALL;
  const [last, setLast] = useState({ pressed, key: pressed });
  const current = last.pressed === pressed ? last.key : pressed;
  const bar = useRef(null);

  // The bar can never be left with no stop of Tab: if the chip the stop followed is no longer
  // there, the stop goes back to the pressed one and, with that gone too, to the first.
  useLayoutEffect(() => {
    const buttons = [...(bar.current?.querySelectorAll('button[data-roving]') ?? [])];
    if (buttons.length === 0 || buttons.some((b) => b.tabIndex === 0)) return;
    const target = buttons.find((b) => b.dataset.roving === pressed) ?? buttons[0];
    // Straight on the DOM: React's own tabindex props say no button, and this is the one
    // place that repairs it (the next focus puts the state back in charge).
    target.tabIndex = 0;
  });

  const onFocus = (event) => {
    const key = event.target.dataset?.roving;
    if (key !== undefined) setLast({ pressed, key });
  };

  const onKeyDown = (event) => {
    const buttons = [...event.currentTarget.querySelectorAll('button[data-roving]')];
    const at = buttons.indexOf(event.target);
    if (at < 0) return;
    const to = {
      ArrowRight: Math.min(at + 1, buttons.length - 1),
      ArrowLeft: Math.max(at - 1, 0),
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    buttons[to].focus();
    buttons[to].scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  };

  return {
    toolbarProps: { role: 'toolbar', ref: bar, onFocus, onKeyDown },
    itemProps: (key) => ({
      'data-roving': key ?? ALL,
      tabIndex: (key ?? ALL) === current ? 0 : -1,
    }),
  };
}
