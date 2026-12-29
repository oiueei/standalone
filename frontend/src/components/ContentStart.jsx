/**
 * Where the content of a page starts, after its hero: the skip link takes the focus here, so
 * the next Tab is the first thing that can be done and not the hero's icons. A mark nobody
 * sees, focusable by script only (`tabIndex={-1}`), and not a control: it draws no ring
 * (`.content-start:focus` in App.css). One per page, first in the `.page-container`.
 * `#main` keeps its own id and role (route changes and «Back to top» use it).
 *
 * Its words are for the screen reader alone: with nothing to read in it, VoiceOver cannot
 * place its cursor there and stays in the header. A group named by them, because a `div` with
 * no role has no name to say when it takes the focus (as `NamedNotice`).
 */
import { useTranslation } from 'react-i18next';

export const CONTENT_START_ID = 'content-start';

export default function ContentStart() {
  const { t } = useTranslation();
  return (
    <div
      id={CONTENT_START_ID}
      className="content-start"
      role="group"
      aria-labelledby={`${CONTENT_START_ID}-words`}
      tabIndex={-1}
    >
      <span id={`${CONTENT_START_ID}-words`} className="sr-only">
        {t('common.contentStart')}
      </span>
    </div>
  );
}
