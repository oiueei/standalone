import { announce } from './announce';

// What was last said of each field, so leaving it again with nothing changed says nothing.
const said = new WeakMap();

/**
 * An `onBlur` for a field whose error a screen reader would otherwise not hear: if leaving it
 * leaves an error painted (HDS's `#<id>-error` line), it is said through `announce`.
 *
 * The line is read a tick after the blur: after the render the blur causes, and before a press
 * on the submit button that took the focus away has painted its own errors (the submit puts
 * the focus on the first one, which reads it).
 */
export default function sayErrorOnLeave(event) {
  const input = event.target;
  if (!input.id) return;
  setTimeout(() => {
    const text = document.getElementById(`${input.id}-error`)?.textContent || '';
    const key = text && `${input.value}|${text}`;
    if (said.get(input) === key) return;
    said.set(input, key);
    if (text) announce(text);
  }, 0);
}
