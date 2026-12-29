import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Notification } from 'hds-react';
import { Link } from 'react-router';
import { apiFetch } from '../services/api';
import PageLayout from '../components/PageLayout';
import StatusRegion from '../components/StatusRegion';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { errorKey, translateError } from '../utils/errorKey';
import FocusNotice from '../components/FocusNotice';

/**
 * Step one of the right-to-erasure flow (`/me/delete`): states exactly what is
 * deleted and what stays (anonymised), then emails the confirmation link.
 * Nothing is deleted here — the commit happens on the page that link lands on
 * (VerifyPage), behind one more explicit button, so a stolen browser session
 * alone can never erase an account.
 */
export default function DeleteAccountPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('titles.deleteAccount'));
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const handleSend = async () => {
    setSending(true);
    setError('');
    try {
      const res = await apiFetch('/api/v1/auth/delete-account/', { method: 'POST' });
      if (res.ok) {
        setSent(true);
      } else if (res.status === 429) {
        setError(errorKey('common.tooManyAttempts'));
      } else {
        setError(errorKey('deleteAccount.error'));
      }
    } catch {
      setError(errorKey('common.connectionError'));
    } finally {
      setSending(false);
    }
  };

  return (
    <PageLayout
      title={t('deleteAccount.pageTitle')}
      backTo="/me/edit"
      backLabel={t('editProfile.pageTitle')}
      description={t('deleteAccount.intro')}
    >
      <div style={{ maxWidth: '600px' }}>
        {/* Portability before erasure: reading a copy is the sane order and
            the legally solid one, and this is where someone about to delete
            their account actually is when it matters. */}
        <Notification type="info" size="small" style={{ marginBottom: 'var(--spacing-m)' }}>
          {t('deleteAccount.exportFirst')}{' '}
          <Link to="/me/data">{t('deleteAccount.exportFirstLink')}</Link>
        </Notification>
        <h2>{t('deleteAccount.whatGoesTitle')}</h2>
        <p>{t('deleteAccount.whatGoes')}</p>
        <div className="spacer-m" />
        <h2>{t('deleteAccount.whatStaysTitle')}</h2>
        <p>{t('deleteAccount.whatStays')}</p>
        <div className="spacer-m" />
        <p>{t('deleteAccount.emailStep')}</p>
        <div className="spacer-m" />
        {sent ? (
          <FocusNotice label={t('deleteAccount.sentLabel')} type="success">
            {t('deleteAccount.sentBody')}
          </FocusNotice>
        ) : (
          <>
            <StatusRegion>
              {error && (
                <Notification
                  label={t('common.error')}
                  type="error"
                  style={{ marginBottom: 'var(--spacing-s)' }}
                >
                  {translateError(t, error)}
                </Notification>
              )}
            </StatusRegion>
            <Button variant="danger" disabled={sending} onClick={handleSend}>
              {sending ? t('deleteAccount.sending') : t('deleteAccount.sendButton')}
            </Button>
          </>
        )}
      </div>
    </PageLayout>
  );
}
