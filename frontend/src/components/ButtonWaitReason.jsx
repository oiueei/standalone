import { Link } from 'react-router';
import { Notification } from 'hds-react';
import { Trans, useTranslation } from 'react-i18next';

/**
 * Why a button waits, in a visible small notice right above it. `id` is the button's
 * `aria-describedby`, so the sentence is both seen and read with the button.
 *
 * Two shapes: `reasonKey` + `addPath` (a swap the reader has nothing of their own in:
 * its words lead to the swap's page for adding a thing, `<0>` = `addPath`; the card
 * and the thing's page say it alike) and `text` (a form that is missing something:
 * "Missing: day and duration."). Render it only while the button waits: the sentence
 * follows the form as it is filled in and goes when nothing is left to say.
 *
 * `label` names the notice's landmark after "Notice:" so two on a page (a grid of
 * cards) are never the same landmark twice; default, the sentence itself.
 */
export default function ButtonWaitReason({ id, reasonKey, addPath, text, label }) {
  const { t } = useTranslation();
  const words = text ?? t(reasonKey).replace(/<\/?\d+>/g, '');
  return (
    <Notification
      id={id}
      type="info"
      size="small"
      notificationAriaLabel={`${t('common.notice')}: ${label || words}`}
      style={{ marginBottom: 'var(--spacing-xs)' }}
    >
      {text ?? <Trans i18nKey={reasonKey} components={[<Link key="add" to={addPath} />]} />}
    </Notification>
  );
}
