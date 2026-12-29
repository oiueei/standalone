import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { TextInput, Button } from 'hds-react';
import useTheeeme from '../hooks/useTheeeme';
import useJoin from '../hooks/useJoin';
import PageLayout from './PageLayout';
import ButtonLink from './ButtonLink';
import MarkdownText from './MarkdownText';
import useDocumentTitle from '../hooks/useDocumentTitle';
import FocusNotice from './FocusNotice';

/**
 * Shared join landing page: an email form that POSTs to `/auth/join/` and
 * swaps into a sent/error Notification. `SharePage` — and any door a deployment
 * adds — is this page with different copy and payload (`extraBody` carries
 * SharePage's `share_token`). JoinPage's variant (`JoinToAct`) stays separate on purpose —
 * it renders unboxed inside another page's hero and reports errors inline —
 * but the request itself is shared: both call `useJoin`.
 *
 * Props:
 * - `ns`: i18n namespace for the form strings ('share' here; a deployment
 *   that adds its own door passes its own, supplying the copy through
 *   `deploymentI18n` rather than editing the locale files)
 *   (emailLabel/emailPlaceholder/magicLinkSent/errorSendingLink/joining/join/
 *   alreadyHaveAccount) and the email input id (`{ns}-email`).
 * - `docTitleKey` / `titleKey` / `descriptionKey`: full i18n keys for the
 *   document title, hero title and intro paragraph (their names differ per page).
 * - `docTitleText` / `titleText` / `descriptionText`: literal strings that
 *   override the corresponding `*Key` when set. `SharePage` uses them to show
 *   the real collection name once its `/share/{token}/preview/` GET lands, so a
 *   stranger sees "Join the Chalmercadillo", not "Join us on OIUEEI".
 * - `collectionDescription`: the collection's own description (already resolved
 *   to the reader's language) — rendered in the hero, under the title, when
 *   present (PageLayout's `description` slot).
 * - `extraBody`: extra fields merged into the POST body.
 * - `endpoint`: which URL the form POSTs to (see `useJoin`) — every upstream
 *   caller leaves this at the default `/auth/join/`; a deployment's own open
 *   door passes its own.
 * - `children`: rendered just under the form, above the "already have an
 *   account?" button. Upstream `SharePage` passes none; a deployment's door uses it for
 *   its own footer link (a deployment can point it at its own FAQ, `faqPath`).
 * - `signedInAction`: optional. When set it takes the place of everything below
 *   the hero — the intro (which asks for an email), the form, and the rows that
 *   only make sense with one ("already have an account?").
 *   `SharePage` passes it to a reader who already has a session, so accepting the
 *   invitation is one button rather than email, inbox, link, back. Without it the
 *   page is exactly what it was, which is what a deployment's own door relies on.
 * - `offerSignIn` (default `true`): whether the page offers a way to `/login` at
 *   all — **two things**: the secondary "already have an account?"
 *   button that ends the page, and the "Sign in" icon of the
 *   hero's corner that a reader with no session otherwise gets on every page
 *   (`PageLayout` hands the prop to `AccountMenu`). `/share/:token` keeps both, and
 *   so does any door that does not say otherwise. A deployment's own door turns
 *   them off with `false` when it already sends the people it does not want here
 *   to `/login` by another road (a deployment's own `popInPath` door): the
 *   component is core's and has to be identical in both branches, so the switch is
 *   a prop rather than an edit. With `false` neither the button nor its row nor
 *   the corner icon renders; no caller in core passes it.
 */
export default function MagicLinkJoinPage({
  ns,
  docTitleKey,
  titleKey,
  descriptionKey,
  docTitleText,
  titleText,
  descriptionText,
  collectionDescription,
  extraBody,
  endpoint,
  children,
  signedInAction,
  offerSignIn = true,
}) {
  const { t } = useTranslation();
  const heroTitle = titleText || t(titleKey);
  const intro = descriptionText || t(descriptionKey);
  useDocumentTitle(docTitleText || t(docTitleKey));
  const { email, setEmail, loading, status, message, submit } = useJoin({
    sentMessageKey: `${ns}.magicLinkSent`,
    errorMessageKey: `${ns}.errorSendingLink`,
    extraBody,
    endpoint,
  });

  const { btnStyle, btnSecondaryStyle } = useTheeeme();

  if (signedInAction) {
    // Same hero, then the one action. The intro is left out: it says "enter your
    // email and we'll send you a magic link", which is exactly what this reader
    // no longer has to do.
    return (
      <PageLayout
        title={heroTitle}
        description={collectionDescription && <MarkdownText text={collectionDescription} />}
        offerSignIn={offerSignIn}
      >
        {signedInAction}
      </PageLayout>
    );
  }

  return (
    // The description is Markdown — CollectionPage paints it with MarkdownText — and this
    // is the page a stranger reads first, from a link in a chat. PageLayout already wraps
    // its `description` in `.form-hero-text`, so the class is not repeated here.
    <PageLayout
      title={heroTitle}
      description={collectionDescription && <MarkdownText text={collectionDescription} />}
      offerSignIn={offerSignIn}
    >
      {/* The door's first line of words, at the same size and weight as the
          front door's pitch (.login-pitch, Body XL bold). A <p> here, not the
          <h2> /login uses: this page's hero title is real words, so the intro
          is body copy and must not enter the heading outline. The owner's own
          description is already met above, in the hero. */}
      <p className="login-pitch measure">{intro}</p>
      {status ? (
        <>
          <FocusNotice
            label={status === 'success' ? t('common.sent') : t('common.error')}
            type={status}
            style={{ marginTop: 'var(--spacing-m)' }}
          >
            {message}
          </FocusNotice>
          {/* Air between the notice and this line: section-mt
              pinned it flush against the Notification above. */}
          {status === 'success' && (
            <p style={{ marginTop: 'var(--spacing-s)', marginBottom: 'var(--spacing-m)' }}>
              {t('common.closeThisTab')}
            </p>
          )}
        </>
      ) : (
        <form onSubmit={submit} className="measure">
          <TextInput
            id={`${ns}-email`}
            label={t(`${ns}.emailLabel`)}
            type="email"
            placeholder={t(`${ns}.emailPlaceholder`)}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            aria-invalid={false}
            className="section-mt"
          />
          <div>
            <Button type="submit" fullWidth disabled={loading} style={btnStyle}>
              {loading ? t(`${ns}.joining`) : t(`${ns}.join`)}
            </Button>
          </div>
        </form>
      )}
      {children && (
        <div className="measure" style={{ marginTop: 'var(--spacing-m)' }}>
          {children}
        </div>
      )}
      {/* The mirror of the front door's "new here?" button: someone who already
          has an account is one secondary button away from /login — same shape
          as the pop-in button there, so the two doors answer each other. A door
          that already leads people to /login another way turns it off. */}
      {offerSignIn && (
        <div className="measure" style={{ marginTop: 'var(--spacing-m)' }}>
          <ButtonLink to="/login" fullWidth style={btnSecondaryStyle}>
            {t(`${ns}.alreadyHaveAccount`)}
          </ButtonLink>
        </div>
      )}
    </PageLayout>
  );
}
