import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'hds-react';
import useTheeeme from '../hooks/useTheeeme';
import ThemedDialog from './ThemedDialog';

/**
 * Confirmation of what cannot be undone, or that changes things for someone else:
 * a trigger Button that opens a modal `ThemedDialog` (focus on the title, Escape
 * closes, the page dimmed, the focus back on the trigger when it closes). The
 * lighter sibling is `InlineConfirm`, which stays for what can be taken back.
 *
 * Same props as `InlineConfirm`, so a use moves from one to the other by renaming:
 *  - Controlled (pass `open`): the parent owns the open state (`onTriggerClick`
 *    toggles, `onClose` closes), e.g. to keep one open per row.
 *  - Uncontrolled (omit `open`): it keeps its own state and closes once the action
 *    settles, success or error.
 *
 * Required: triggerLabel, title, body, confirmLabel, onConfirm. Optional:
 * triggerProps, confirmProps, confirming (the confirm Button shows its spinner and
 * is disabled).
 */
export default function ConfirmDialog({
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
  const { btnStyle, btnSecondaryStyle } = useTheeeme();
  const id = useId();
  const controlled = openProp !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlled ? openProp : internalOpen;
  const handleTrigger = controlled ? onTriggerClick : () => setInternalOpen(true);
  const handleClose = controlled ? onClose : () => setInternalOpen(false);
  const handleConfirm = controlled
    ? onConfirm
    : async () => {
        try {
          await onConfirm?.();
        } finally {
          setInternalOpen(false);
        }
      };
  // The size of a trigger or an inline confirm box is wrong inside a dialog.
  const { size: _size, ...dialogConfirmProps } = confirmProps || {};

  return (
    <>
      <Button aria-haspopup="dialog" onClick={handleTrigger} {...triggerProps}>
        {triggerLabel}
      </Button>
      {open && (
        <ThemedDialog
          id={`confirm-${id}`}
          aria-labelledby={`confirm-${id}-title`}
          isOpen
          close={handleClose}
          closeButtonLabelText={t('common.close')}
        >
          <ThemedDialog.Header id={`confirm-${id}-title`} title={title} />
          <ThemedDialog.Content>
            <p style={{ marginBottom: 0 }}>{body}</p>
          </ThemedDialog.Content>
          <ThemedDialog.ActionButtons>
            <Button
              style={btnStyle}
              {...dialogConfirmProps}
              disabled={confirming}
              isLoading={confirming}
              onClick={handleConfirm}
            >
              {confirmLabel}
            </Button>
            <Button variant="secondary" style={btnSecondaryStyle} onClick={handleClose}>
              {t('common.cancel')}
            </Button>
          </ThemedDialog.ActionButtons>
        </ThemedDialog>
      )}
    </>
  );
}
