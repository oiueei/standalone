import { useEffect } from 'react';

/**
 * The shared dismissal behaviour of the hero's disclosure menus: Escape closes
 * and returns focus to the trigger (WCAG 1.4.13's "dismissible"); a `pointerdown` outside the wrapper closes without
 * moving focus at all. Both listeners live on `document` and only while the
 * panel is open, and neither stops propagation, so an ancestor dialog still
 * gets its own Escape.
 *
 * **One menu open at a time**: opening one announces itself on `document`, and every
 * other that is open closes, so two panels never lie over each other in the corner.
 *
 * Returns `{ onBlur }` for the wrapper of a menu that closes when the focus leaves it
 * (Tab past its last entry): only when the focus goes *somewhere else*, so a
 * `relatedTarget` of `null` does not close it (Safari does not focus a link on click, and
 * the trigger would blur into nothing just before the click lands).
 *
 * Extracted from `AccountMenu` (2026-10-03): the collection menu joining it
 * in the hero's corner needed exactly this contract, and two copies of a
 * focus promise is one copy too many.
 */
const OPENED = 'oiueei:menu-opened';

export default function useDismissable({ open, setOpen, wrapperRef, buttonRef }) {
  useEffect(() => {
    if (!open) return undefined;
    const wrapper = wrapperRef.current;
    const closeForAnother = (e) => {
      if (e.detail !== wrapper) setOpen(false);
    };
    document.addEventListener(OPENED, closeForAnother);
    document.dispatchEvent(new CustomEvent(OPENED, { detail: wrapper }));
    return () => document.removeEventListener(OPENED, closeForAnother);
  }, [open, setOpen, wrapperRef]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointerDown = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, setOpen, wrapperRef, buttonRef]);

  return {
    onBlur: (e) => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    },
  };
}
