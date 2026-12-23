import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, IconHeart, Notification } from 'hds-react';
import { apiFetch, codedErrorMessage } from '../services/api';
import PageLayout from '../components/PageLayout';
import LoadingSpinner from '../components/LoadingSpinner';
import Toast from '../components/Toast';
import ButtonWaitReason from '../components/ButtonWaitReason';
import { missingReason } from '../utils/missingFields';
import ConfirmDialog from '../components/ConfirmDialog';
import useTheeeme from '../hooks/useTheeeme';
import useCollectionTheeeme from '../hooks/useCollectionTheeeme';
import useCollectionLanguage from '../hooks/useCollectionLanguage';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { useLocalized } from '../utils/localized';
import { formatDate } from '../utils/rental';
import { collectionPath, collectionThingPath } from '../utils/collectionPath';
import { onImageError } from '../utils/imageFallback';
import placeholder from '../assets/image-m.png';

const MAX_OFFERED = 3;

// The page's title: the way back for a notice that is closed with nothing else to return to.
const TITLE_ID = 'swap-title';

/**
 * `/swaps/:code`: one swap, for its two sides. At the top the thing asked for and the
 * two people; in the middle what is on the table; then, when it is the reader's turn,
 * their moves — the owner's first is choosing one to three of the asker's things, and
 * from then on whoever has the turn accepts or counters (choosing again); the owner,
 * in their turn, can also turn it down, and whoever asked can withdraw at any time
 * (their way out, so they are not offered a second button that does the same). Below, the history of moves. When it is
 * not the reader's turn the page says whose it is. It wears the swap's palette and
 * speaks its language, like the group's other pages, and its back arrow names the swap.
 */
export default function SwapPage() {
  const { code } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const L = useLocalized();
  const { btnStyle, btnSecondaryStyle } = useTheeeme();
  useDocumentTitle(t('swap.title'));
  const [swap, setSwap] = useState(null);
  const [failed, setFailed] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  // Arriving from asking for the thing: the notice that says so is an arrival message, so it
  // does not take the focus from the page the reader has just opened.
  const [arrived] = useState(!!location.state?.asked);
  const [arrivalNotice, setArrivalNotice] = useState(false);
  const arrivalHandled = useRef(false);
  useCollectionLanguage(swap?.collection_language, [swap?.collection_headline]);
  useCollectionTheeeme(swap?.collection_theeeme_colors, swap?.collection_koro);

  useEffect(() => {
    let live = true;
    apiFetch(`/api/v1/swaps/${code}/`)
      .then((res) => (res.ok ? res.json() : Promise.reject(res)))
      .then((data) => live && setSwap(data))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [code]);

  useEffect(() => {
    if (!arrived || !swap || arrivalHandled.current) return;
    arrivalHandled.current = true;
    const owner = swap.owner.name || t('common.aMember');
    setArrivalNotice(true);
    setToast({
      type: 'success',
      message: t('swap.moved.ask', { name: owner, thing: L(swap.thing.headline) }),
    });
    // Said once: a reload or a step back must not say it again.
    navigate(location.pathname, { replace: true, state: null });
  }, [arrived, swap, t, L, navigate, location.pathname]);

  // `said` is the key of what the move did, under `swap.moved`; the notice names the other
  // side where it needs to.
  const move = async (name, body, said = name) => {
    setBusy(true);
    setToast(null);
    setArrivalNotice(false);
    try {
      const res = await apiFetch(`/api/v1/swaps/${code}/${name}/`, {
        method: 'POST',
        body: JSON.stringify(body || {}),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setSwap(data);
        setChoosing(false);
        setChosen([]);
        setToast({ type: 'success', message: t(`swap.moved.${said}`, { name: otherName }) });
      } else {
        setToast({ type: 'error', message: codedErrorMessage(data) || t('common.error') });
      }
    } catch {
      setToast({ type: 'error', message: t('common.connectionError') });
    } finally {
      setBusy(false);
    }
  };

  if (failed) {
    return (
      <PageLayout
        title={t('swap.title')}
        backTo="/my-bookings"
        backLabel={t('myBookings.pageTitle')}
      >
        <Notification type="error" label={t('swap.notFound')} />
      </PageLayout>
    );
  }
  if (!swap) return <LoadingSpinner />;

  const open = swap.status === 'OPEN';
  const mine = swap.my_side;
  const other = mine === 'OWNER' ? swap.requester : swap.owner;
  const otherName = other.name || t('common.aMember');
  const thingHeadline = (codeOf) => {
    const all = [swap.thing, ...swap.offered, ...(swap.requester_things || [])];
    return L(all.find((th) => th.code === codeOf)?.headline || codeOf);
  };
  // What accepting hands over and brings in, from the reader's side: the thing asked
  // for is the owner's, what is on the table is the asker's.
  const quoted = (things) => things.map((th) => `'${L(th.headline)}'`).join(', ');
  const gives = mine === 'OWNER' ? [swap.thing] : swap.offered;
  const gets = mine === 'OWNER' ? swap.offered : [swap.thing];
  const firstOffer = open && swap.my_turn && mine === 'OWNER' && swap.offered.length === 0;
  const toggle = (thingCode) =>
    setChosen((current) =>
      current.includes(thingCode)
        ? current.filter((c) => c !== thingCode)
        : current.length < MAX_OFFERED
          ? [...current, thingCode]
          : current
    );

  // Each thing on the table, or to choose from, is a row: its picture (the placeholder
  // without one) and a way to its page, in this tab, whose back arrow returns here.
  const thingLinkProps = (th) => ({
    to: collectionThingPath(swap.collection_code, swap.collection_kind, th.code),
    state: { backPath: `/swaps/${swap.code}`, backLabel: t('swap.title') },
  });
  const thumbnail = (th) => (
    <img
      src={th.thumbnail_url || placeholder}
      alt=""
      className="swap-thing-thumb"
      loading="lazy"
      onError={onImageError}
    />
  );

  const choosingNow = open && swap.my_turn && (firstOffer || choosing);
  const chooser = (
    <fieldset className="swap-block swap-choose" aria-describedby="swap-choose-notice">
      <legend>
        {mine === 'OWNER' ? t('swap.chooseTheirs', { name: otherName }) : t('swap.chooseYours')}
      </legend>
      <div className="swap-choose-list">
        {swap.requester_things.map((th) => (
          // The checkbox's label is only the title: the way to the thing's page is a
          // link of its own beside it, never inside the label.
          <div key={th.code} className="swap-thing-row">
            <Checkbox
              id={`swap-offer-${th.code}`}
              label={L(th.headline)}
              checked={chosen.includes(th.code)}
              disabled={!chosen.includes(th.code) && chosen.length >= MAX_OFFERED}
              onChange={() => toggle(th.code)}
            />
            {thumbnail(th)}
            <Link
              {...thingLinkProps(th)}
              aria-label={t('swap.seeItNamed', { thing: L(th.headline) })}
            >
              {t('swap.seeIt')}
            </Link>
          </div>
        ))}
      </div>
      <ButtonWaitReason
        id="swap-choose-notice"
        text={t('swap.chooseNotice', { max: MAX_OFFERED })}
      />
    </fieldset>
  );

  const statusBody = swap.status === 'AGREED' ? t('swap.statusBody.AGREED') : null;
  // What «Propose» is waiting for, said beside it: nothing chosen yet.
  const waitReason = missingReason(t, i18n.language, chosen.length === 0 ? ['thingsToOffer'] : []);
  const showActions = open && (swap.my_turn || mine === 'REQUESTER');

  return (
    <PageLayout
      title={t('swap.title')}
      titleId={TITLE_ID}
      backTo={collectionPath(swap.collection_code, swap.collection_kind)}
      backLabel={L(swap.collection_headline) || t('common.collection')}
    >
      <div className="swap-page">
        <section className="swap-block">
          <h2>
            <IconHeart aria-hidden="true" /> {t(`swap.askedHeading.${mine}`, { name: otherName })}
          </h2>
          <ul className="swap-list">
            <li className="swap-thing-row">
              {thumbnail(swap.thing)}
              <Link {...thingLinkProps(swap.thing)}>{L(swap.thing.headline)}</Link>
            </li>
          </ul>
        </section>

        <section className="swap-block">
          <h2>{t('swap.onTheTable')}</h2>
          {swap.offered.length === 0 ? (
            <p className="text-muted">{t('swap.nothingYet')}</p>
          ) : (
            <ul className="swap-list">
              {swap.offered.map((th) => (
                <li key={th.code} className="swap-thing-row">
                  {thumbnail(th)}
                  <Link {...thingLinkProps(th)}>{L(th.headline)}</Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {!open && (
          <Notification type="info" label={t(`swap.status.${swap.status}`)}>
            {statusBody}
          </Notification>
        )}
        {open && !swap.my_turn && <p>{t('swap.theirTurn', { name: otherName })}</p>}

        {choosingNow && chooser}

        {showActions && (
          <div className="swap-block button-stack">
            {swap.my_turn && choosingNow && waitReason && (
              <ButtonWaitReason id="swap-propose-wait" text={waitReason} />
            )}
            {swap.my_turn && choosingNow && (
              <Button
                style={btnStyle}
                aria-describedby={waitReason ? 'swap-propose-wait' : undefined}
                disabled={busy || chosen.length === 0}
                onClick={() =>
                  move('offer', { things: chosen }, firstOffer ? 'proposed' : 'countered')
                }
              >
                {t('swap.propose')}
              </Button>
            )}
            {swap.my_turn && choosing && !firstOffer && (
              <Button
                variant="supplementary"
                disabled={busy}
                onClick={() => {
                  setChoosing(false);
                  setChosen([]);
                }}
              >
                {t('common.cancel')}
              </Button>
            )}
            {swap.my_turn && !choosingNow && (
              <>
                <ConfirmDialog
                  triggerLabel={t('swap.accept')}
                  triggerProps={{ style: btnStyle, disabled: busy }}
                  title={t('swap.acceptConfirmTitle')}
                  body={t('swap.acceptConfirmBody', { gives: quoted(gives), gets: quoted(gets) })}
                  confirmLabel={t('swap.acceptConfirm')}
                  confirmProps={{ style: btnStyle }}
                  confirming={busy}
                  onConfirm={() => move('accept')}
                />
                <Button
                  variant="secondary"
                  style={btnSecondaryStyle}
                  disabled={busy}
                  onClick={() => setChoosing(true)}
                >
                  {t('swap.counter')}
                </Button>
              </>
            )}
            {mine === 'OWNER' && swap.my_turn && !choosing && (
              <ConfirmDialog
                triggerLabel={t('swap.reject')}
                triggerProps={{ variant: 'secondary', style: btnSecondaryStyle, disabled: busy }}
                title={t('swap.rejectConfirmTitle')}
                body={t('swap.rejectConfirmBody')}
                confirmLabel={t('swap.reject')}
                confirmProps={{ variant: 'secondary', style: btnSecondaryStyle }}
                confirming={busy}
                onConfirm={() => move('reject')}
              />
            )}
            {mine === 'REQUESTER' && (
              <ConfirmDialog
                triggerLabel={t('swap.withdraw')}
                triggerProps={{ variant: 'secondary', style: btnSecondaryStyle, disabled: busy }}
                title={t('swap.withdrawConfirmTitle')}
                body={t('swap.withdrawConfirmBody')}
                confirmLabel={t('swap.withdraw')}
                confirmProps={{ variant: 'secondary', style: btnSecondaryStyle }}
                confirming={busy}
                onConfirm={() => move('withdraw')}
              />
            )}
          </div>
        )}

        <section className="swap-block">
          <h2>{t('swap.history')}</h2>
          <ol className="swap-history">
            {swap.history.map((entry) => (
              <li key={`${entry.at}-${entry.move}`}>
                {t(`swap.moves.${entry.move}`, {
                  context: entry.by === mine ? 'you' : undefined,
                  who: otherName,
                  things: entry.things.map(thingHeadline).join(', '),
                })}{' '}
                · {formatDate(entry.at)}
              </li>
            ))}
          </ol>
        </section>
      </div>

      <Toast toast={toast} focus={!arrivalNotice} onClose={() => setToast(null)} />
    </PageLayout>
  );
}
