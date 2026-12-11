import { Link } from 'react-router';
import { Trans } from 'react-i18next';

/**
 * Why a thing's request button waits, under it and describing it (`id` is the button's
 * `aria-describedby`): today only a swap the reader has nothing of their own in, and
 * its words lead to the swap's page for adding a thing (`<0>` = `addPath`), the same
 * page the collection's "Add thing" opens. The card (`ThingLinkbox`) and the thing's
 * page say it alike.
 */
export default function ButtonWaitReason({ id, reasonKey, addPath }) {
  return (
    <p id={id} className="text-muted text-muted--flush">
      <Trans i18nKey={reasonKey} components={[<Link key="add" to={addPath} />]} />
    </p>
  );
}
