import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, Notification, ToggleButton } from 'hds-react';
import { getCsrfToken } from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import PageLayout from '../components/PageLayout';
import Toast from '../components/Toast';
import useTheeeme from '../hooks/useTheeeme';
import StatusRegion from '../components/StatusRegion';
import useDocumentTitle from '../hooks/useDocumentTitle';
import useUnchanged from '../hooks/useUnchanged';
import ButtonWaitReason from '../components/ButtonWaitReason';

export default function NotificationsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { token } = useParams();

  useDocumentTitle(t('titles.notifications'));

  const { toggleTheme, btnStyle } = useTheeeme();

  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [notifyActivity, setNotifyActivity] = useState(true);
  const [notifyNews, setNotifyNews] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState(null);
  const [saved, setSaved] = useState(false);
  const [invalidToken, setInvalidToken] = useState(false);

  useEffect(() => {
    if (!token) {
      navigate('/me/edit', { replace: true });
      return;
    }

    const load = async () => {
      try {
        // Plain fetch on purpose: the token in the URL is the whole credential,
        // and the backend answers 401 for an invalid/expired one. apiFetch's
        // 401 handling would bounce this (typically anonymous) reader to
        // /login instead of showing the invalid-link message below.
        const res = await fetch(`/api/v1/notifications/token/${token}/`);
        if (res.ok) {
          const data = await res.json();
          setNotifyActivity(data.notify_activity);
          setNotifyNews(data.notify_news);
          setLoaded(true);
        } else {
          setInvalidToken(true);
        }
      } catch {
        setToast({ type: 'error', message: t('common.connectionError') });
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [token, navigate, t]);

  // What Save sends, built in one place: the submit sends it and «has anything changed?» reads it.
  const buildBody = () => ({ notify_activity: notifyActivity, notify_news: notifyNews });
  const { unchanged, keep } = useUnchanged(buildBody(), loaded);

  const handleSave = async () => {
    if (unchanged) return;
    setSubmitting(true);
    setSaved(false);
    setToast(null);
    const body = buildBody();
    try {
      const res = await fetch(`/api/v1/notifications/token/${token}/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': getCsrfToken() },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        // The page stays: what was just saved is what there is to change now.
        keep();
        setSaved(true);
      } else {
        setToast({ type: 'error', message: t('notifications.errorSaving') });
      }
    } catch {
      setToast({ type: 'error', message: t('common.connectionError') });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <PageLayout backTo="/" backLabel={t('common.home')}>
      <h1 className="page-title-xl">{t('notifications.pageTitle')}</h1>

      {invalidToken ? (
        <Notification type="error" label={t('common.error')}>
          {t('notifications.invalidLink')}
        </Notification>
      ) : (
        <>
          <p>{t('notifications.intro')}</p>
          <div className="form-grid">
            <ToggleButton
              id="notify-magic"
              variant="inline"
              label={t('notifications.magicFull')}
              checked
              disabled
              onChange={() => {}}
              theme={toggleTheme}
            />
            <ToggleButton
              id="notify-activity"
              variant="inline"
              label={t('notifications.activityFull')}
              checked={notifyActivity}
              onChange={(val) => {
                setNotifyActivity(!val);
                setSaved(false);
              }}
              theme={toggleTheme}
            />
            <ToggleButton
              id="notify-news"
              variant="inline"
              label={t('notifications.newsFull')}
              checked={notifyNews}
              onChange={(val) => {
                setNotifyNews(!val);
                setSaved(false);
              }}
              theme={toggleTheme}
            />
          </div>
          <StatusRegion>
            {saved && (
              <Notification type="success" label={t('common.done')}>
                {t('notifications.saved')}
              </Notification>
            )}
          </StatusRegion>
          <div className="form-actions">
            {unchanged && (
              <ButtonWaitReason id="email-preferences-wait" text={t('formWait.unchanged')} />
            )}
            <Button
              fullWidth
              disabled={submitting || unchanged}
              aria-describedby={unchanged ? 'email-preferences-wait' : undefined}
              onClick={handleSave}
              style={btnStyle}
            >
              {submitting ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </>
      )}
      <Toast toast={toast} onClose={() => setToast(null)} />
    </PageLayout>
  );
}
