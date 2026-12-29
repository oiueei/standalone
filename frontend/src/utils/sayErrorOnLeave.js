import { announce } from './announce';

/**
 * An `onBlur` for a field whose error a screen reader would otherwise not hear: if leaving it
 * leaves an error painted (HDS's `#<id>-error` line), it is said through `announce`, every time.
 *
 * The line is read a tick after the blur: after the render the blur causes, and before a press
 * on the submit button that took the focus away has painted its own errors (the submit puts
 * the focus on the first one, which reads it). A blur because the window lost the focus says
 * nothing: nobody is there to hear it.
 */
export default function sayErrorOnLeave(event) {
  const { id } = event.target;
  if (!id) return;
  setTimeout(() => {
    if (!document.hasFocus()) return;
    const text = document.getElementById(`${id}-error`)?.textContent;
    if (text) announce(text);
  }, 0);
}
