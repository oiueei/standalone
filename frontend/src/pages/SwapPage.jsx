import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, Notification } from 'hds-react';
import { apiFetch, codedErrorMessage } from '../services/api';
import PageLayout from '../components/PageLayout';
import LoadingSpinner from '../components/LoadingSpinner';
import Toast from '../components/Toast';
import useTheeeme from '../hooks/useTheeeme';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { useLocalized } from '../utils/localized';
import { formatDate } from '../utils/rental';
import { collectionPath, collectionThingPath } from '../utils/collectionPath';

const MAX_OFFERED = 3;

/**
 * `/swaps/:code`: one swap, for its two sides. At the top the thing asked for and the
 * two people; in the middle what is on the table; then, when it is the reader's turn,
 * their moves — the owner's first is choosing one to three of the asker's things, and
 * from then on whoever has the turn accepts, counters (choosing again) or turns it
 * down. Whoever asked can withdraw at any time. Below, the history of moves. When it is
 * not the reader's turn the page says whose it is.
 */
export default function SwapPage() {
  const { code } = useParams();
  const { t } = useTranslation();
  const L = useLocalized();
  const { btnStyle, btnSecondaryStyle } = useTheeeme();
  useDocumentTitle(t('swap.title'));
  const [swap, setSwap] = useState(null);
  const [failed, setFailed] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);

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

  const move = async (name, body) => {
    setBusy(true);
    setToast(null);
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
  const firstOffer = open && swap.my_turn && mine === 'OWNER' && swap.offered.length === 0;
  const toggle = (thingCode) =>
    setChosen((current) =>
      current.includes(thingCode)
        ? current.filter((c) => c !== thingCode)
        : current.length < MAX_OFFERED
          ? [...current, thingCode]
          : current
    );

  const choosingNow = open && swap.my_turn && (firstOffer || choosing);
  const chooser = (
    <fieldset className="swap-block swap-choose">
      <legend>
        {mine === 'OWNER' ? t('swap.chooseTheirs', { name: otherName }) : t('swap.chooseYours')}
      </legend>
      <div className="swap-choose-list">
        {swap.requester_things.map((th) => (
          <Checkbox
            key={th.code}
            id={`swap-offer-${th.code}`}
            label={L(th.headline)}
            checked={chosen.includes(th.code)}
            disabled={!chosen.includes(th.code) && chosen.length >= MAX_OFFERED}
            onChange={() => toggle(th.code)}
          />
        ))}
      </div>
      <p className="text-muted">{t('swap.chooseHelp', { count: chosen.length })}</p>
    </fieldset>
  );

  const statusBody = swap.status === 'AGREED' ? t('swap.statusBody.AGREED') : null;
  const showActions = open && (swap.my_turn || mine === 'REQUESTER');

  return (
    <PageLayout
      title={t('swap.title')}
      backTo={collectionPath(swap.collection_code, swap.collection_kind)}
      backLabel={t('common.collection')}
    >
      <div className="swap-page">
        <div className="swap-between">
          <p>
            {mine === 'OWNER'
              ? t('swap.betweenToOwner', { thing: L(swap.thing.headline), requester: otherName })
              : t('swap.betweenToRequester', { thing: L(swap.thing.headline), owner: otherName })}
          </p>
          <Link
            to={collectionThingPath(swap.collection_code, swap.collection_kind, swap.thing.code)}
          >
            {t('swap.seeThing')}
          </Link>
        </div>

        <section className="swap-block">
          <h2>{t('swap.onTheTable')}</h2>
          {swap.offered.length === 0 ? (
            <p className="text-muted">{t('swap.nothingYet')}</p>
          ) : (
            <ul className="swap-list">
              {swap.offered.map((th) => (
                <li key={th.code}>{L(th.headline)}</li>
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
            {swap.my_turn && choosingNow && (
              <Button
                style={btnStyle}
                disabled={busy || chosen.length === 0}
                onClick={() => move('offer', { things: chosen })}
              >
                {t('swap.propose')}
              </Button>
            )}
            {swap.my_turn && !choosingNow && (
              <>
                <Button style={btnStyle} disabled={busy} onClick={() => move('accept')}>
                  {t('swap.accept')}
                </Button>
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
            {swap.my_turn && !choosing && (
              <Button
                variant="secondary"
                style={btnSecondaryStyle}
                disabled={busy}
                onClick={() => move('reject')}
              >
                {t('swap.reject')}
              </Button>
            )}
            {mine === 'REQUESTER' && (
              <Button
                variant="secondary"
                style={btnSecondaryStyle}
                disabled={busy}
                onClick={() => move('withdraw')}
              >
                {t('swap.withdraw')}
              </Button>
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

      <Toast toast={toast} onClose={() => setToast(null)} />
    </PageLayout>
  );
}
