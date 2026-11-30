import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Notification } from 'hds-react';
import { apiFetch } from '../services/api';
import { collectionPath, namedCollectionPath } from '../utils/collectionPath';
import { loginPathFor } from '../utils/nextPath';
import LoadingSpinner from './LoadingSpinner';
import PageLayout from './PageLayout';
import NotFoundPage from '../pages/NotFoundPage';

/**
 * `/c/:slug/*`: a collection's web address, and every page under it.
 *
 * The name is asked of the server (`GET /collections/by-slug/<name>/`, open to a
 * visitor with no session), which answers:
 *
 * - **200** — the collection, by `{code, kind}`: the app moves to the collection's own
 *   route (`/{kind}/{code}` plus whatever followed the name, the query and the hash),
 *   replacing this entry so Back does not come to a page that only redirects. For now
 *   the bar shows that canonical route.
 * - **403** — the name exists but this reader may not see the collection: sign in, and
 *   come back to the same address afterwards (`next`). The answer carries neither a code
 *   nor a kind, so nothing of the group's is learnt here.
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
  const [outcome, setOutcome] = useState(null);

  // What came after the name: `/things/AbC123`, `/join`, … (nothing for the collection).
  const rest = tail ? `/${tail}` : '';

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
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
  if (outcome === 'closed') {
    return (
      <Navigate
        replace
        to={loginPathFor({ pathname: `${namedCollectionPath(slug)}${rest}`, search })}
      />
    );
  }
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
