import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useNoticeSlot } from '../hooks/noticeSlot';
import { localizedText } from '../utils/localized';
import { uiLanguage } from '../utils/uiLanguage';
import { announce } from '../utils/announce';
import NamedNotice from './NamedNotice';

/**
 * `toast` is `{ type, message }`, or `{ type, messageKey, values? }` when the message is an
 * i18n key to translate where it is painted (`values` are names as stored, shown in the
 * reader's language). A load effect uses the second shape:
 * it must not read `t`, or it runs again whenever `t` changes identity (see
 * `useCollectionLanguage`), and a message it had translated on the way in would
 * stay in the language that happened to be current when the load failed.
 *
 * **A notice in the page, until it is closed.** Neither kind closes by itself: an error
 * says why something did not happen and often what to do next, and a success is the only
 * word a screen reader gets that the save worked; someone who reads slowly, or hears it,
 * can lose either in six seconds (WCAG 2.2.1, Timing Adjustable). It is not floating over
 * the page either (it covered the hero's icons and part of the forms): it is painted in
 * the slot `PageLayout` keeps under its hero, in the flow of the document, with a
 * close button; outside a `PageLayout` it stands where it is. Inside one it waits for the
 * slot: painted first elsewhere and then moved, it would lose whatever focus it was given.
 *
 * **What is heard.** The notice is not a live region. A notice that takes the focus is read
 * by the focus (its name is the label and the message); any other is said once through
 * `announce` («Done: Invite link copied.»). `toast` must keep its identity while it is the
 * same message: a new object is a new message, and is said again.
 *
 * **The focus.** It is decided in an effect, after the page's layout effects (so a
 * `useFocusAfterRemoval` has already put the focus on the neighbour of a removed row).
 * Whoever has the focus then is the control the reader pressed:
 * - still there, enabled, and the notice in sight → it keeps the focus and the
 *   message is announced;
 * - gone (the focus fell to the page), disabled, or the notice out of sight from it (a
 *   long form's Save at the bottom, the notice above) → the notice takes the focus
 *   (`tabIndex={-1}`), so a keyboard and a screen reader land on it.
 * A notice already there as the page opened does not take it, nor does any with
 * `focus={false}` (the reader has just been taken somewhere else). The exception is
 * `focusOnArrival`: the notice answers what was done on the page before («Changes saved.»),
 * so it takes the focus when it appears, once per message, and is brought into sight by it.
 *
 * Closing it (the button, or Escape inside it) gives
 * the focus back to the control that had it before, if it is still on the page, and to the
 * page's `<h1>` if not (`<main>` is no control).
 */
// The label says what kind of message this is. A bare "Error" on everything that
// is not a success mislabelled a warning or a note as a failure.
const LABEL_KEYS = {
  success: 'common.done',
  error: 'common.error',
  alert: 'common.warning',
  info: 'common.notice',
};

// The message of a toast that carries a key, with its values (names as their owners stored
// them) in the reader's language.
const translated = (i18n, { messageKey, values = {} }) => {
  const named = Object.entries(values).map(([name, value]) => [
    name,
    localizedText(value, uiLanguage(i18n)),
  ]);
  return i18n.t(messageKey, Object.fromEntries(named));
};

const usable = (el) =>
  !!el && el !== document.body && el.isConnected && !el.disabled && !el.closest('[inert]');

export default function Toast({ toast, onClose, focus = true, focusOnArrival = false }) {
  const { t, i18n } = useTranslation();
  const announced = useRef(null); // the message already dealt with, so it is heard once
  const slot = useNoticeSlot();
  const noticeRef = useRef(null);
  const before = useRef(null); // the control that had the focus when the notice came
  const closing = useRef(false); // the reader is closing it: the focus has to be placed
  const prior = useRef(undefined); // undefined: no run yet; false: the last run had nothing

  useEffect(() => {
    if (slot === null) return; // the notice is not in its place yet
    if (!toast) {
      if (closing.current) {
        // `<main>` had the focus only because a route change put it there: not a control
        // to go back to.
        const control = usable(before.current) && before.current.tagName !== 'MAIN';
        const back = control ? before.current : document.querySelector('h1');
        if (back) {
          if (!back.matches('a, button, input, select, textarea, [tabindex]')) {
            back.setAttribute('tabindex', '-1');
          }
          back.focus();
        }
      }
      closing.current = false;
      before.current = null;
      prior.current = false;
      announced.current = null;
      return;
    }
    const openedWithPage = prior.current === undefined;
    prior.current = true;
    const active = document.activeElement;
    const notice = noticeRef.current;
    // A second message replacing the first while the focus is on it keeps what the first
    // had remembered.
    const isNew = announced.current !== toast;
    announced.current = toast;
    // An arrival has no control to give the focus back to: closing it goes to the title.
    if (!notice?.contains(active)) {
      before.current = !focusOnArrival && usable(active) ? active : null;
    }
    let takesFocus = false;
    if (focusOnArrival) {
      takesFocus = isNew && !!notice;
    } else if (!openedWithPage && focus && notice) {
      const { top, bottom } = notice.getBoundingClientRect();
      const inSight = top >= 0 && bottom <= window.innerHeight;
      takesFocus = !before.current || !inSight;
    }
    if (takesFocus) notice.focus();
    else if (isNew) {
      const { type, message, messageKey } = toast;
      announce(
        () =>
          `${i18n.t(LABEL_KEYS[type] || 'common.notice')}: ${
            messageKey ? translated(i18n, toast) : message
          }`
      );
    }
  }, [toast, focus, focusOnArrival, i18n, slot]);

  // Escape inside the notice closes it. A listener rather than a JSX handler: the wrapper
  // is a focus target, not a control.
  const closeRef = useRef(null);
  useEffect(() => {
    const el = noticeRef.current;
    if (!el) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeRef.current?.();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [toast, slot]);

  const close = () => {
    closing.current = !!noticeRef.current?.contains(document.activeElement);
    onClose?.();
  };
  useEffect(() => {
    closeRef.current = close;
  });

  const notice = toast ? (
    <NamedNotice
      ref={noticeRef}
      className="toast-notice"
      label={t(LABEL_KEYS[toast.type] || 'common.notice')}
      type={toast.type}
      notification={{ dismissible: true, closeButtonLabelText: t('common.close'), onClose: close }}
    >
      {toast.messageKey ? translated(i18n, toast) : toast.message}
    </NamedNotice>
  ) : null;

  if (slot === undefined) return <div className="status-region">{notice}</div>;
  return slot && notice ? createPortal(notice, slot) : null;
}
