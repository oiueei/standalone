import { useState } from 'react';
import { Notification } from 'hds-react';
import { useTranslation } from 'react-i18next';
import { focusById } from '../utils/focusAfterRemoval';

/**
 * A small inline help notice that sits open above the field it explains, instead
 * of behind an (i) button. Closing it hides it for as long as the component stays
 * mounted and nothing more: no storage and no server, so it comes back on reload
 * or when the page is opened again.
 *
 * Closing it takes the pressed button with it, so the focus goes to the field it
 * explained: the control that follows it (the notice sits right above its field), or
 * the one `fieldId` names.
 *
 * Props: `id`, `fieldId` (optional), `label` (the notice's accessible name), `children` (first
 * paragraph), `example` (optional code sample the owner copies) and `after`
 * (optional second paragraph). With `rich`, `children` is the whole body, written by the
 * caller (several paragraphs, a table, a link) and `example` / `after` are not used.
 * The field it explains points at it with `aria-describedby={id}`.
 */
export default function FieldNotice({ id, fieldId, label, children, example, after, rich }) {
  const { t } = useTranslation();
  const [closed, setClosed] = useState(false);

  if (closed) return null;

  return (
    <Notification
      id={id}
      type="info"
      size="small"
      label={label}
      // HDS names its landmark "Notification" by default; two notices on one page would
      // be two landmarks with the same name (axe: landmark-unique). The field's own name
      // follows "Notice:", so the landmark never answers to the label of its field.
      notificationAriaLabel={`${t('common.notice')}: ${label}`}
      dismissible
      closeButtonLabelText={t('common.close')}
      onClose={() => {
        // Before it unmounts, while it still says where it stands.
        focusById(fieldId || document.getElementById(id)?.nextElementSibling);
        setClosed(true);
      }}
      style={{ marginBottom: 'var(--spacing-xs)' }}
    >
      {rich ? (
        children
      ) : (
        <>
          <p>{children}</p>
          {example && <code className="localized-example">{example}</code>}
          {after && <p>{after}</p>}
        </>
      )}
    </Notification>
  );
}
