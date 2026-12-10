import { useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Notification } from 'hds-react';
import PageLayout from '../components/PageLayout';
import { useLocalized } from '../utils/localized';
import StatusRegion from '../components/StatusRegion';
import useDocumentTitle from '../hooks/useDocumentTitle';

/**
 * Landing page for the one-click "stop the summaries from this group" link in
 * every digest footer. Public route — the signed token in the URL is the whole
 * credential, and requiring a login here would defeat the point: this is the
 * unsubscribe, and it must work for someone who has forgotten they have an
 * account.
 *
 * **The POST fires from JS on mount, not from the email's GET.** A mail client's
 * link scanner or a prefetch loads the URL without running JavaScript, so it
 * can't unsubscribe anyone on the member's behalf — the same guard the booking
 * accept/reject links use (see `core/views/CLAUDE.md` → VerifyLinkView). The ref
 * stops React 19 StrictMode's double-invoked effect from POSTing twice; the
 * endpoint is idempotent anyway, but a second call would be noise.
 */
export default function DigestMutePage() {
  const { token } = useParams();
  const { t } = useTranslation();
  const L = useLocalized();
  const [status, setStatus] = useState('working'); // 'working' | 'done' | 'error'
  const [headline, setHeadline] = useState('');
  // A pool's link silences its emails about the shared things, not a summary.
  const [pool, setPool] = useState(false);
  const sentRef = useRef(false);

  useDocumentTitle(t('digestMute.pageTitle'));

  useEffect(() => {
    if (sentRef.current) return;
    sentRef.current = true;
    (async () => {
      try {
        const res = await fetch(`/api/v1/digest/mute/${token}/`, { method: 'POST' });
        if (!res.ok) {
          setStatus('error');
          return;
        }
        const data = await res.json().catch(() => ({}));
        setHeadline(data.collection_headline || '');
        setPool(data.collection_kind === 'POOL');
        setStatus('done');
      } catch {
        setStatus('error');
      }
    })();
  }, [token]);

  return (
    <PageLayout title={t('digestMute.title')}>
      <StatusRegion>
        {status === 'working' && <p className="section-mt">{t('digestMute.working')}</p>}
        {status === 'done' && (
          <>
            <Notification label={t('digestMute.doneLabel')} type="success">
              {headline
                ? t(pool ? 'digestMute.doneGroupNamed' : 'digestMute.doneNamed', {
                    collection: L(headline),
                  })
                : t(pool ? 'digestMute.doneGroup' : 'digestMute.done')}
            </Notification>
            <p className="section-mt measure">
              {t(pool ? 'digestMute.stillGetGroup' : 'digestMute.stillGet')}
            </p>
          </>
        )}
        {status === 'error' && (
          <Notification label={t('common.error')} type="error">
            {t('digestMute.error')}
          </Notification>
        )}
      </StatusRegion>
      <p className="section-mt">
        <Link to="/">{t('common.home')}</Link>
      </p>
    </PageLayout>
  );
}
