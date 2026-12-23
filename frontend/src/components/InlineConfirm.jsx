import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'hds-react';
import useTheeeme from '../hooks/useTheeeme';

/**
 * Inline consequence-confirm (DESIGN §3): a trigger Button whose `aria-expanded`
 * toggles a confirm box directly beneath it — no modal. The canonical pattern for
 * irreversible or "touches another person" actions (report a listing, resolve /
 * accept an ownership-transferring hold).
 *
 * Two modes:
 *  - Controlled (pass `open`): the parent owns the open state, so a list of rows
 *    can key it per-item and keep at most one open at a time. `onTriggerClick`
 *    toggles; `onClose` always closes (Cancel).
 *  - Uncontrolled (omit `open`): the component manages its own open state. Use for
 *    a single confirm whose trigger unmounts once the action resolves (e.g. the
 *    owner hold-confirm), so no stale open state can linger.
 *
 * The trigger and confirm Buttons are styled via `triggerProps` / `confirmProps`
 * (variant / size / style / iconStart / loadingText), mirroring the
 * `.thing-report-confirm` markup this replaces.
 *
 * Reserved for what can be taken back: what cannot be undone, or changes things for
 * someone else, is a `ConfirmDialog`. Opening it moves the focus to its title and
 * scrolls it into view; Escape or Cancel closes it and the focus goes back to the
 * trigger.
 *
 * Mobile first: the confirm button and Cancel are one under the other, each the whole
 * width of the column, at every width (`.button-stack`); Cancel is a secondary button.
 *
 * Required: triggerLabel, title, body, confirmLabel, onConfirm. Controlled also
 * needs: open, onTriggerClick, onClose. Optional: triggerProps, confirming,
 * confirmProps.
 */
export default function InlineConfirm({
  open: openProp,
  onTriggerClick,
  onClose,
  triggerLabel,
  triggerProps,
  title,
  body,
  confirmLabel,
  onConfirm,
  confirming = false,
  confirmProps,
}) {
  const { t } = useTranslation();
  const { btnSecondaryStyle } = useTheeeme();
  const panelId = useId();
  const controlled = openProp !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlled ? openProp : internalOpen;
  const handleTrigger = controlled ? onTriggerClick : () => setInternalOpen((o) => !o);
  const closeNow = controlled ? onClose : () => setInternalOpen(false);
  const triggerRef = useRef(null);
  const titleRef = useRef(null);
  const handleClose = () => {
    closeNow?.();
    triggerRef.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);
  // Escape closes it from wherever the focus is.
  const closeRef = useRef(handleClose);
  closeRef.current = handleClose;
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  // In uncontrolled mode, close the panel once the action settles (success or
  // error) so a re-rendered trigger — e.g. the next pending hold — starts fresh,
  // with no stale open state. Controlled mode leaves closing to the parent.
  const handleConfirmClick = controlled
    ? onConfirm
    : async () => {
        try {
          await onConfirm?.();
        } finally {
          setInternalOpen(false);
        }
      };

  return (
    <>
      <Button
        ref={triggerRef}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={handleTrigger}
        {...triggerProps}
      >
        {triggerLabel}
      </Button>
      {open && (
        <div id={panelId} className="thing-report-confirm">
          <p ref={titleRef} tabIndex={-1}>
            <strong>{title}</strong>
          </p>
          <p>{body}</p>
          <div className="button-stack">
            <Button
              fullWidth
              {...confirmProps}
              disabled={confirming}
              isLoading={confirming}
              onClick={handleConfirmClick}
            >
              {confirmLabel}
            </Button>
            <Button variant="secondary" fullWidth style={btnSecondaryStyle} onClick={handleClose}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
