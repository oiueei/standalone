import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Notification, TextInput, TextArea } from 'hds-react';
import { apiFetch } from '../services/api';
import PageLayout from './PageLayout';
import useTheeeme from '../hooks/useTheeeme';
import StatusRegion from './StatusRegion';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { errorKey, translateError } from '../utils/errorKey';
import FocusNotice from './FocusNotice';

/**
 * The shared operator-message form, rendered by `ContactPage` with its own copy
 * — the same pattern as `MagicLinkJoinPage` for the join doors. Public on
 * purpose: the person who most needs the support form is the one who can't
 * sign in. Name (optional), a reply address and the message; the backend
 * forwards it to the operator with Reply-To set.
 *
 * It sends no `kind`: the server's default, `support`, is the only kind a page
 * here asks for. (`collab`, the collaborate page's, is still accepted there with
 * a subject of its own; no front-end page has sent it since 2026-10-04.)
 *
 * Props: `docTitleKey` / `titleKey` / `introKey` (full i18n keys — the copy
 * differs per page), `idPrefix` (input ids), `children` (optional extra content
 * under the form).
 */
export default function ContactFormPage({ docTitleKey, titleKey, introKey, idPrefix, children }) {
  const { t } = useTranslation();
  useDocumentTitle(t(docTitleKey));
  const { btnStyle } = useTheeeme();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const isLoggedIn = !!localStorage.getItem('userCode');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSending(true);
    setError('');
    try {
      const res = await apiFetch('/api/v1/contact/', {
        method: 'POST',
        body: JSON.stringify({ name, email, message }),
      });
      if (res.ok) {
        setSent(true);
      } else if (res.status === 429) {
        setError(errorKey('common.tooManyAttempts'));
      } else {
        setError(errorKey('contact.error'));
      }
    } catch {
      setError(errorKey('common.connectionError'));
    } finally {
      setSending(false);
    }
  };

  return (
    <PageLayout
      title={t(titleKey)}
      backTo={isLoggedIn ? '/' : '/login'}
      backLabel={isLoggedIn ? t('common.home') : t('verify.goToLogin')}
      description={t(introKey)}
    >
      <div style={{ maxWidth: '600px' }}>
        {sent ? (
          <FocusNotice label={t('contact.sentLabel')} type="success">
            {t('contact.sentBody')}
          </FocusNotice>
        ) : (
          <form onSubmit={handleSubmit} className="form-grid">
            <TextInput
              id={`${idPrefix}-name`}
              label={t('contact.nameLabel')}
              value={name}
              maxLength={32}
              onChange={(e) => setName(e.target.value)}
            />
            <TextInput
              id={`${idPrefix}-email`}
              label={t('contact.emailLabel')}
              type="email"
              required
              aria-invalid={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <TextArea
              id={`${idPrefix}-message`}
              label={t('contact.messageLabel')}
              required
              aria-invalid={false}
              value={message}
              maxLength={2000}
              onChange={(e) => setMessage(e.target.value)}
            />
            <StatusRegion>
              {error && (
                <Notification label={t('common.error')} type="error">
                  {translateError(t, error)}
                </Notification>
              )}
            </StatusRegion>
            <div className="button-row-wide">
              <Button type="submit" disabled={sending || !message.trim()} style={btnStyle}>
                {sending ? t('common.sending') : t('common.send')}
              </Button>
            </div>
          </form>
        )}
        {children}
      </div>
    </PageLayout>
  );
}
