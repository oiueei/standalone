import { useRef } from 'react';
import { Dialog } from 'hds-react';
import useTheeeme from '../hooks/useTheeeme';

/**
 * HDS `Dialog` with its top line in the viewer's primary theeeme colour
 * (`color_01`, the fill of the primary button the dialog already carries) instead
 * of HDS's blue. Decoration, so no contrast requirement. Takes `Dialog`'s props
 * and parts (`ThemedDialog.Header`, `.Content`, `.ActionButtons`).
 *
 * Closing it, however that happens (Escape, the close button, a button of its own,
 * the dialog being unmounted), puts the focus back on what had it when the dialog
 * mounted, i.e. the button that opened it. A caller's own `focusAfterCloseElement` /
 * `focusAfterCloseRef` wins. If that element has left the page by then nothing is
 * focused: the caller that removed it decides where the focus goes.
 */
export default function ThemedDialog(props) {
  const { tc } = useTheeeme();
  const opener = useRef(undefined);
  if (opener.current === undefined) {
    const active = document.activeElement;
    opener.current = active && active !== document.body ? active : null;
  }
  const returnTo = useRef({
    get current() {
      return opener.current?.isConnected ? opener.current : null;
    },
  });
  const theme = tc.color_01 ? { '--accent-line-color': `var(--color-${tc.color_01})` } : undefined;
  const ownTarget = props.focusAfterCloseElement || props.focusAfterCloseRef;
  return (
    <Dialog
      theme={theme}
      focusAfterCloseRef={ownTarget ? undefined : returnTo.current}
      {...props}
    />
  );
}

ThemedDialog.Header = Dialog.Header;
ThemedDialog.Content = Dialog.Content;
ThemedDialog.ActionButtons = Dialog.ActionButtons;
