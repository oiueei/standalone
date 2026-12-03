import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Notification } from 'hds-react';
import { apiFetch } from '../services/api';
import { collectionPath } from '../utils/collectionPath';
import { collectionNames } from '../utils/collectionNames';
import LoadingSpinner from './LoadingSpinner';
import CollectionNoAccess from './CollectionNoAccess';
import PageLayout from './PageLayout';
import NotFoundPage from '../pages/NotFoundPage';

/**
 * `/c/:slug/*`: a collection's web address, and every page under it.
 *
 * The name is asked of the server (`GET /collections/by-slug/<name>/`, open to a
 * visitor with no session), which answers:
 *
 * - **200** — the collection, by `{code, kind, slug}`: the name is learnt (an old name
 *   too, which then reads as the current one) and the app moves to the collection's own
 *   route (`/{kind}/{code}` plus whatever followed the name, the query and the hash),
 *   replacing this entry so Back does not come to a page that only redirects. The
 *   history keeps `/c/<current name>/…` in the bar; the router reads the canonical route.
 * - **403** — the name exists but this reader may not see the collection: the same notice
 *   the collection's own page gives, with its way out — sign in (coming back to this very
 *   address) without a session, Home with one. The answer carries neither a code nor a
 *   kind, so nothing of the group's is learnt here.
 * - **404** — nobody has the name: the app's not-found page. Never shown before the
 *   answer, so a good name does not flash it.
 * - anything else — a message, and the way home.
 *
 * Nothing is rendered of the collection itself; a spinner until the answer lands.
 */
export default function CollectionSlugResolver() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { slug, '*': tail } = useParams();
  const { search, hash } = useLocation();
  // What came after the name: `/things/AbC123`, `/join`, … (nothing for the collection).
  const rest = tail ? `/${tail}` : '';
  // The answer is kept with the address it answers: the route stays mounted from one name
  // to the next, so a "not found" for the last name must not stand for this one while its
  // own answer is on the way.
  const key = `${slug}${rest}`;
  const [answer, setAnswer] = useState(null);
  const outcome = answer?.key === key ? answer.outcome : null;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const setOutcome = (value) => setAnswer({ key: `${slug}${rest}`, outcome: value });
    (async () => {
      try {
        const res = await apiFetch(`/api/v1/collections/by-slug/${encodeURIComponent(slug)}/`, {
          signal,
          optionalAuth: true,
        });
        if (signal.aborted) return;
        if (res.ok) {
          const data = await res.json();
          if (signal.aborted) return;
          // The name is learnt first, so the history writes it in the bar: the router
          // moves to the collection's route and the reader keeps `/c/<name>` (the
          // current name, when the one they typed was an old one).
          collectionNames.learn({
            code: data.code,
            kind: data.kind,
            slug: data.slug,
            alias: data.is_alias ? slug : undefined,
          });
          navigate(`${collectionPath(data.code, data.kind, rest)}${search}${hash}`, {
            replace: true,
          });
        } else if (res.status === 403) {
          setOutcome('closed');
        } else if (res.status === 404) {
          setOutcome('notFound');
        } else {
          setOutcome('error');
        }
      } catch (err) {
        if (!signal.aborted && err?.name !== 'AbortError') setOutcome('connection');
      }
    })();
    return () => controller.abort();
    // `search` and `hash` are read when the answer lands: they follow the name, they do
    // not make a new question of it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, rest]);

  if (outcome === 'notFound') return <NotFoundPage />;
  if (outcome === 'closed') return <CollectionNoAccess />;
  if (outcome === 'error' || outcome === 'connection') {
    return (
      <PageLayout title={t('common.error')} backTo="/" backLabel={t('common.home')}>
        <Notification label={t('common.error')} type="error">
          {t(outcome === 'connection' ? 'common.connectionError' : 'collectionPage.errorLoading')}
        </Notification>
      </PageLayout>
    );
  }
  return <LoadingSpinner />;
}
