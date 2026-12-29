import { useId } from 'react';
import { Notification } from 'hds-react';

/**
 * An HDS `Notification` inside a group that can be given the focus, and that a screen reader
 * then names by its label **and** its message. HDS's own `autofocus` puts the focus on the
 * label, and only the label is read («Sent»). The label stays the heading HDS draws.
 * `ref` and the rest of the props but the Notification's go to the group.
 */
export default function NamedNotice({ label, type, children, notification, ...group }) {
  const labelId = useId();
  const bodyId = useId();
  return (
    <div role="group" aria-labelledby={`${labelId} ${bodyId}`} tabIndex={-1} {...group}>
      <Notification label={<span id={labelId}>{label}</span>} type={type} {...notification}>
        <div id={bodyId}>{children}</div>
      </Notification>
    </div>
  );
}
