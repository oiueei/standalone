import { useCallback, useEffect, useState } from 'react';

// A field the page has marked as wrong. HDS sets `aria-invalid` on most of its inputs and,
// on some (a text area, a checkbox), points `aria-describedby` at an `…-error` line instead;
// either one counts, in the order the page has them.
const INVALID =
  '[aria-invalid="true"], [aria-describedby$="-error"], [aria-describedby*="-error "]';

/**
 * Puts the focus on the first field of `root` that is marked wrong, in document order, and
 * brings it into view. Returns whether one took it. What only the server can judge (a name
 * taken, a field it refused) is painted beside its field; this is what lets a keyboard or a
 * screen reader find the field that needs to change instead of the top of the page.
 */
export function focusFirstInvalid(root = document) {
  const field = root.querySelector(INVALID);
  if (!field) return false;
  field.scrollIntoView?.({ block: 'center' });
  field.focus();
  return document.activeElement === field;
}

/**
 * `request()` asks for the focus to go to the first invalid field once the page has painted
 * what the server refused: call it where the refusal is put on its field. It runs after the
 * render that shows the error, so the field is already marked when it is looked for.
 */
export function useFocusFirstInvalid() {
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (asked) focusFirstInvalid();
  }, [asked]);
  return useCallback(() => setAsked((n) => n + 1), []);
}
