import { useLayoutEffect, useRef } from 'react';

// What a keyboard can land on inside a node that is not itself a control.
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Puts the focus on the element with that id, or, when it is a wrapper and no
 * control, on the first control inside it (a row, a notice). A wrapper that was made
 * focusable on purpose (`tabIndex={-1}`: a title, `<main>`) takes it itself when it has
 * no control. Returns whether the focus landed.
 */
export function focusById(id) {
  const el = typeof id === 'string' ? document.getElementById(id) : id;
  if (!el || !el.isConnected) return false;
  const target = el.matches(FOCUSABLE) ? el : el.querySelector(FOCUSABLE) || el;
  target.focus();
  return document.activeElement === target;
}

/** The first of `ids` that takes the focus, in order. Returns whether one did. */
export function focusFirstOf(ids) {
  return ids.some((id) => id && focusById(id));
}

/**
 * The ids to try when `node` (a row, a notice) is about to leave the page: the next
 * sibling's and then the previous one's, each the first element inside it (or itself)
 * that matches `idSelector` and has an id. Read **before** the removal, while the
 * neighbours are still in the DOM; the ids are looked up again after it.
 */
export function neighbourIds(node, idSelector) {
  if (!node) return [];
  const idIn = (sibling) =>
    sibling
      ? (sibling.matches(idSelector) ? sibling : sibling.querySelector(idSelector))?.id
      : null;
  return [idIn(node.nextElementSibling), idIn(node.previousElementSibling)].filter(Boolean);
}

/**
 * When the control that had the focus is about to vanish (a row cancelled, a notice
 * answered), the focus falls to the page and the next Tab starts again at its top.
 * `request(ids)` says where it goes instead: the first of `ids` still on the page when
 * the removal has been painted, in order (next row, previous row, then the title of
 * what holds them). Call it **right before** the state update that removes the node,
 * not before a request that may fail: the pressed control keeps the focus then.
 */
export function useFocusAfterRemoval() {
  const wanted = useRef(null);
  useLayoutEffect(() => {
    if (!wanted.current) return;
    const ids = wanted.current;
    wanted.current = null;
    focusFirstOf(ids);
  });
  return (ids) => {
    wanted.current = ids;
  };
}
