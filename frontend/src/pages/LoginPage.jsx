import { useState } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { TextInput, Button, Notification, Koros } from 'hds-react';
import { getCsrfToken } from '../services/api';
import { safeNextPath } from '../utils/nextPath';
import useTheeeme from '../hooks/useTheeeme';
import AccountMenu from '../components/AccountMenu';
import { popInPath, faqPath } from '../deployment';
import { deploymentPath } from '../utils/deploymentPath';
import { uiLanguage } from '../utils/uiLanguage';
import ButtonLink from '../components/ButtonLink';
import useDocumentTitle from '../hooks/useDocumentTitle';

export default function LoginPage() {
  const { t, i18n } = useTranslation();
  const faq = deploymentPath(faqPath, uiLanguage(i18n));
  useDocumentTitle(t('titles.login'));
  // Where the reader was going when their session ran out (`?next=`, put there
  // by `apiFetch` / `RequireAuth`). Sent with the request so the magic link comes
  // back to it — even when it is opened in another browser, which is why the
  // server keeps it and the browser's storage does not. Anything that is not a
  // same-site path is dropped here too; the server checks again.
  const [searchParams] = useSearchParams();
  const next = safeNextPath(searchParams.get('next'));
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(null); // 'success' | 'alert' | 'error'
  const [message, setMessage] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setStatus(null);
    setLoading(true);
    try {
      const res = await fetch('/api/v1/auth/request-link/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': getCsrfToken(),
        },
        body: JSON.stringify(next ? { email, next } : { email }),
      });
      if (res.ok) {
        setStatus('success');
        setMessage(t('login.magicLinkSent'));
      } else if (res.status === 429) {
        setStatus('error');
        setMessage(t('common.tooManyAttempts'));
      } else {
        setStatus('error');
        setMessage(t('login.errorSendingLink'));
      }
    } catch {
      setStatus('error');
      setMessage(t('common.connectionError'));
    } finally {
      setLoading(false);
    }
  };

  const { tc, koro, btnStyle, btnSecondaryStyle } = useTheeeme();

  return (
    <div
      className="form-page"
      style={tc.color_02 ? { backgroundColor: `var(--color-${tc.color_02})` } : undefined}
    >
      <div
        className="form-hero"
        style={tc.color_03 ? { backgroundColor: `var(--color-${tc.color_03})` } : undefined}
      >
        <div
          className="form-hero-content"
          style={tc.color_05 ? { '--hero-text-color': `var(--color-${tc.color_05})` } : undefined}
        >
          <span className="hero-corners">
            <AccountMenu />
          </span>
          <h1 className="form-hero-title" aria-label={t('login.title')}>
            <span className="form-hero-title-logo" aria-hidden="true" />
          </h1>
        </div>
        <Koros
          className="form-hero-koros"
          type={koro}
          style={tc.color_02 ? { fill: `var(--color-${tc.color_02})` } : undefined}
        />
      </div>
      <div className="page-container">
        {/* What this page is, as a heading rather than a bold paragraph — the
            hero's own <h1> is the logo, so this is the first thing with words
            in it. Level 2 keeps the outline whole (h1 → h2); how big it looks
            (Body XL bold) lives in .login-pitch. */}
        <h2 className="login-pitch measure">{t('login.pitch')}</h2>
        {/* Why they are here, when they arrive with somewhere to go back to: the
            page they were opening. It says nothing about a session having
            expired — for someone who never had one (a stranger who opened a
            private page) that would be false. */}
        {next && <p className="measure text-muted">{t('login.nextNotice')}</p>}
        {status ? (
          <>
            <Notification
              autofocus
              label={
                status === 'success'
                  ? t('common.sent')
                  : status === 'alert'
                    ? t('common.warning')
                    : t('common.error')
              }
              type={status}
            >
              {message}
            </Notification>
            {/* The column and the full width of the form it replaces, so it is as wide as
                "New here?" under it (it used to hug its own text). */}
            <div className="measure" style={{ marginTop: 'var(--spacing-s)' }}>
              <Button
                variant="secondary"
                fullWidth
                style={btnSecondaryStyle}
                onClick={() => {
                  setStatus(null);
                  setMessage('');
                }}
              >
                {t('login.tryAnotherEmail')}
              </Button>
            </div>
          </>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="measure"
            style={{ marginTop: 'var(--spacing-s)' }}
          >
            <TextInput
              id="login-email"
              label={t('login.emailLabel')}
              type="email"
              placeholder={t('login.emailPlaceholder')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="section-mt"
            />
            <div>
              <Button type="submit" fullWidth disabled={loading} style={btnStyle}>
                {loading ? t('common.sending') : t('login.signIn')}
              </Button>
            </div>
          </form>
        )}
        {/* Only when this deployment has an open door (frontend/src/deployment).
            Without one there is nowhere for the button to go, and offering it
            would send a stranger to a 404 instead of telling them the truth:
            you get in here by invitation. So that is what the page says in its
            place — before and after the email is sent, since the server answers
            an unknown address exactly as it answers a known one and nothing will
            arrive. */}
        {popInPath ? (
          <div className="measure" style={{ marginTop: 'var(--spacing-s)' }}>
            <ButtonLink to={popInPath} fullWidth style={btnSecondaryStyle}>
              {t('login.popIn')}
            </ButtonLink>
          </div>
        ) : (
          <p className="measure text-muted" style={{ marginTop: 'var(--spacing-s)' }}>
            {t('login.inviteOnly')}
          </p>
        )}
        {/* The one expectation this screen owes a newcomer, in brick and at a
            size that is read rather than skimmed past — directly under the
            door, so nobody signs in without having met it. Same sentence, word
            for word, as the FAQ and the legal notice (common.betaNotice). */}
        <p className="login-beta measure">{t('common.betaNotice')}</p>
        {/* Everything a newcomer may want to read BEFORE typing an email, below
            the door rather than in front of it: whoever already has an account
            sees only the title and the form. The claims themselves are
            unchanged — what moved is when you meet them. One block, one text
            size (.login-footnotes), so a checkable claim never reads as small
            print next to the licence. */}
        <div className="login-footnotes">
          <p className="measure">
            <Trans
              i18nKey="login.licence"
              components={[
                <span key="0" />,
                // eslint-disable-next-line jsx-a11y/anchor-has-content -- the link text is injected by <Trans> from the i18n string at runtime
                <a
                  key="1"
                  href="https://github.com/oiueei/standalone"
                  target="_blank"
                  rel="noopener noreferrer"
                />,
              ]}
            />
          </p>
          <p
            className="measure"
            style={{ marginTop: 'var(--spacing-s)', color: 'var(--color-black-60)' }}
          >
            <Trans
              i18nKey="login.noBanner"
              components={[
                <span key="0" />,
                // eslint-disable-next-line jsx-a11y/anchor-has-content -- the link text is injected by <Trans> from the i18n string at runtime
                <a
                  key="1"
                  href="https://github.com/oiueei/standalone#privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                />,
              ]}
            />
          </p>
          {/* Per-deployment note (who operates this instance and where it runs): empty in
              the standalone repo, filled on the deploy branch — the same split as
              src/legal/. Only rendered when the operator has actually written one. */}
          {t('login.operator') ? (
            <p
              className="measure"
              style={{ marginTop: 'var(--spacing-2-xs)', color: 'var(--color-black-60)' }}
            >
              {t('login.operator')}
            </p>
          ) : null}
          {/* The deployment's help page (frontend/src/deployment), when it has
              one — upstream there is no FAQ content to link to, and a link to a
              404 is worse than one link fewer. It is a thing you go looking
              for deliberately, so it sits at the foot with nothing after it,
              and not between someone and the field they came for. Two lines used to follow it that no longer do: the
              legal notice (the site footer, on this same page,
              already links /legal, which is where the art. 13 information has
              to be) and the locked-out user's lifeline, "Trouble signing in?
              Tell us…", a link to /contact (simpler without it). That way
              out is not gone, it moved: "Contact us" is the third door of the
              site footer, on every page and so on this one. */}
          {faq && (
            <div className="measure" style={{ marginTop: 'var(--spacing-m)' }}>
              <ButtonLink to={faq} fullWidth style={btnSecondaryStyle}>
                {t('login.faqLink')}
              </ButtonLink>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
