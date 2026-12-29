import { useEffect, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, Notification, StatusLabel, Tag, IconCrossCircle } from 'hds-react';
import { apiFetch } from '../services/api';
import { answerCede as answerCedeRequest } from '../services/cede';
import { SELF_BOOKED_TYPES } from '../constants/things';
import PageLayout from '../components/PageLayout';
import LoadingSpinner from '../components/LoadingSpinner';
import Toast from '../components/Toast';
import TooltipButton from '../components/TooltipButton';
import useTheeeme from '../hooks/useTheeeme';
import { useLocalized } from '../utils/localized';
import { formatDate, formatBookingWhen, toISODate } from '../utils/rental';
import { markMixedVerbs } from '../utils/bookingRows';
import ButtonLink from '../components/ButtonLink';
import CancelReservationDialog from '../components/CancelReservationDialog';
import ConfirmDialog from '../components/ConfirmDialog';
import ResponsiveTable from '../components/ResponsiveTable';
import { neighbourIds, useFocusAfterRemoval } from '../utils/focusAfterRemoval';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { errorKey, translateError } from '../utils/errorKey';
import { withQuantity } from '../utils/quantity';
import { collectionThingPath } from '../utils/collectionPath';

// Booking status is a semantic state — HDS StatusLabel owns this (no hardcoded
// green/red hex). The thing *type* stays a plain Tag (it's a category, not a state).
// A swap's closed states, as labels: agreed is the one good ending.
const SWAP_STATE_TYPES = { AGREED: 'success', REJECTED: 'error' };

const STATUS_TYPES = {
  PENDING: 'alert',
  ACCEPTED: 'success',
  REJECTED: 'error',
  CANCELLED: 'neutral',
  EXPIRED: 'neutral',
};

export default function MyBookingsPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  // Owner content (headlines, tags) may carry one text per language.
  const L = useLocalized();
  const { btnStyle, btnSecondaryStyle, tableTheme } = useTheeeme();
  const [bookings, setBookings] = useState(null);
  const [next, setNext] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  // The request to give up a booking whose confirm is open: one at a time.
  const [cedeConfirmFor, setCedeConfirmFor] = useState(null);
  // A confirmed reservation waiting on the member's confirm before it is
  // cancelled — see CancelReservationDialog. A pending request of their own
  // still withdraws on one press.
  const [cancelRow, setCancelRow] = useState(null);
  // Cancelling takes the row out of the pending table, and the control that was
  // pressed with it. What was pressed and where the focus goes if it works (the next
  // row's thing, the previous one's, the table's title) are read at the press, while
  // the neighbours are still there; a refusal gives the focus back to the control.
  const focusAfter = useFocusAfterRemoval();
  const pressed = useRef(null);
  useDocumentTitle(t('titles.myBookings'));

  const STATUS_LABELS = {
    PENDING: t('myBookings.statusPending'),
    ACCEPTED: t('myBookings.statusConfirmed'),
    REJECTED: t('myBookings.statusRejected'),
    CANCELLED: t('myBookings.statusCancelled'),
    EXPIRED: t('myBookings.statusExpired'),
  };

  useEffect(() => {
    const fetchBookings = async () => {
      try {
        const res = await apiFetch('/api/v1/my-bookings/');
        if (res.ok) {
          const data = await res.json();
          setBookings(data.results);
          setNext(data.next || null);
        } else {
          setError(errorKey('myBookings.errorLoading'));
        }
      } catch {
        setError(errorKey('common.connectionError'));
      }
    };
    fetchBookings();
  }, [navigate, t]);

  // Answer a request to give up one of the reader's bookings: the row shows it given
  // up (cancelled) or kept, and the request is gone from it either way.
  const thingName = (b) => withQuantity(t, L(b.thing_headline) || b.thing_code, b.quantity);

  const answerCede = async (requestCode, answer) => {
    const answered = bookings.find((b) => b.cede_request?.code === requestCode);
    setCancelling(requestCode);
    const result = await answerCedeRequest(requestCode, answer);
    setCancelling(null);
    if (result.ok) {
      // The row stays, only its two buttons go: the focus goes to its thing.
      if (answered) focusAfter([`booking-link-${answered.code}`]);
      setBookings((prev) =>
        prev.map((b) =>
          b.cede_request?.code === requestCode
            ? {
                ...b,
                cede_request: null,
                status: result.outcome === 'ceded' ? 'CANCELLED' : b.status,
              }
            : b
        )
      );
      setToast({
        type: 'success',
        message: t(result.outcome === 'ceded' ? 'myBookings.ceded' : 'myBookings.kept', {
          thing: answered ? thingName(answered) : '',
        }),
      });
    } else if (result.network) {
      setToast({ type: 'error', message: t('common.connectionError') });
    } else {
      setToast({ type: 'error', message: result.error || t('common.error') });
    }
  };

  // The reader's swaps, from either side: whose turn it is, and the way to each.
  // `null` until they are known, so the page never says "no requests" before it has
  // heard of them.
  const [swaps, setSwaps] = useState(null);
  useEffect(() => {
    let live = true;
    apiFetch('/api/v1/swaps/')
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => live && setSwaps(Array.isArray(data) ? data : []))
      .catch(() => live && setSwaps([]));
    return () => {
      live = false;
    };
  }, []);

  const handleCancel = async (bookingCode, { doneKey = 'myBookings.requestCancelled' } = {}) => {
    // The notice names it: the focus goes to the next row, where «cancelled» would read as
    // that one.
    const thing = thingName(bookings.find((b) => b.code === bookingCode));
    setCancelling(bookingCode);
    try {
      const res = await apiFetch(`/api/v1/bookings/${bookingCode}/cancel/`, {
        method: 'POST',
      });
      if (res.ok) {
        focusAfter(pressed.current?.ids || []);
        setBookings((prev) =>
          prev.map((b) => (b.code === bookingCode ? { ...b, status: 'CANCELLED' } : b))
        );
        setToast({
          type: 'success',
          message: t(doneKey, { thing }),
        });
      } else {
        focusAfter([pressed.current?.trigger]);
        setToast({ type: 'error', message: t('myBookings.errorCancelling', { thing }) });
      }
    } catch {
      focusAfter([pressed.current?.trigger]);
      setToast({ type: 'error', message: t('common.connectionError') });
    } finally {
      setCancelling(null);
    }
  };

  const loadMore = async () => {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    try {
      // `next` is an absolute DRF URL; strip the origin so it goes through the
      // Vite proxy in dev and stays same-origin (sends auth cookies) everywhere.
      const path = next.replace(/^https?:\/\/[^/]+/, '');
      const res = await apiFetch(path);
      if (res.ok) {
        const data = await res.json();
        setBookings((prev) => [...prev, ...(data.results || [])]);
        setNext(data.next || null);
      } else {
        // A refused page used to fall out of here silently — the button
        // re-enabled and nothing else happened, so the reader was left pressing
        // a control that visibly did nothing.
        setToast({ type: 'error', message: t('common.loadMoreError') });
      }
    } catch {
      setToast({ type: 'error', message: t('common.connectionError') });
    } finally {
      setLoadingMore(false);
    }
  };

  if (error) {
    return (
      <PageLayout title={t('common.error')} backTo="/" backLabel={t('common.home')}>
        <Notification label={t('common.error')} type="error">
          {translateError(t, error)}
        </Notification>
      </PageLayout>
    );
  }

  if (!bookings || !swaps) {
    return <LoadingSpinner />;
  }

  // The swaps: open ones where it is the reader's turn, then open ones waiting on the
  // other side, then closed ones, each group in the server's order (latest move first).
  // With one open, the section goes above the bookings; otherwise it stays below them.
  const swapRank = (swap) => (swap.status !== 'OPEN' ? 2 : swap.my_turn ? 0 : 1);
  const orderedSwaps = [...swaps].sort((a, b) => swapRank(a) - swapRank(b));
  const swapsFirst = swaps.some((swap) => swap.status === 'OPEN');
  const swapRows = orderedSwaps.map((swap) => {
    const other = swap.my_side === 'OWNER' ? swap.requester : swap.owner;
    const name = other.name || t('common.aMember');
    const closed = swap.status !== 'OPEN';
    return {
      _id: swap.code,
      _code: swap.code,
      _thing: L(swap.thing.headline),
      _with: name,
      _state: closed
        ? t(`myBookings.swapState.${swap.status}`)
        : swap.my_turn
          ? t('myBookings.swapYourTurn')
          : t('myBookings.swapTheirTurn', { name }),
      _stateType: closed
        ? SWAP_STATE_TYPES[swap.status] || 'neutral'
        : swap.my_turn
          ? 'alert'
          : 'neutral',
    };
  });
  const swapCols = [
    {
      key: '_thing',
      headerName: t('myBookings.colThing'),
      transform: (row) => <Link to={`/swaps/${row._code}`}>{row._thing}</Link>,
    },
    { key: '_with', headerName: t('myBookings.colWith') },
    {
      key: '_state',
      headerName: t('myBookings.colStatus'),
      transform: (row) => <StatusLabel type={row._stateType}>{row._state}</StatusLabel>,
    },
  ];
  const swapSection = swaps.length > 0 && (
    <section aria-labelledby="my-swaps-title">
      <h2 id="my-swaps-title">{t('myBookings.swapsHeading')}</h2>
      <div className="spacer-s" />
      <ResponsiveTable
        cols={swapCols}
        caption={<span className="sr-only">{t('myBookings.swapsHeading')}</span>}
        rows={swapRows}
        indexKey="_id"
        renderIndexCol={false}
        dense
        theme={tableTheme}
      />
    </section>
  );

  const rows = bookings.map((b) => ({
    _id: b.code,
    _code: b.code,
    _type: b.thing_type,
    _status: b.status,
    _thingCode: b.thing_code,
    // Through its collection, so the thing's page keeps the group's palette and menu.
    _thingPath: b.collection_code
      ? collectionThingPath(b.collection_code, b.collection_kind, b.thing_code)
      : `/things/${b.thing_code}`,
    _thingHeadline: thingName(b),
    _ownerName: b.owner_name,
    _startDate: b.start_date,
    _endDate: b.end_date,
    _when: formatBookingWhen(b),
    _created: b.created,
    _projectNote: b.project_note,
    // A shared thing's booking someone asks the reader to give up, and the reader's own
    // request to someone else.
    _cedeRequest: b.cede_request || null,
    _displaces: b.displaces || null,
  }));

  // The reader's own day, not UTC's: past midnight in Spain, UTC is still yesterday.
  const todayIso = toISODate(new Date());
  // A confirmed reservation that hasn't started is "current", not "past" — and
  // the requester can still cancel it (frees the slot; the owner is told).
  const isFutureReservation = (row) =>
    SELF_BOOKED_TYPES.includes(row._type) &&
    row._status === 'ACCEPTED' &&
    row._startDate >= todayIso;
  // An accepted order is current until its day, and either side may still cancel it
  // before then (the day itself is too late: the server refuses it).
  const isFutureOrder = (row) =>
    row._type === 'ORDER_THING' && row._status === 'ACCEPTED' && row._startDate > todayIso;
  const isConfirmedAhead = (row) => isFutureReservation(row) || isFutureOrder(row);

  // What cancelling does, once, for the table's icon and the card's button alike:
  // a reservation or an order that is coming up asks first, a pending request goes at once.
  const cancelAction = (row, event) => {
    const trigger = event?.currentTarget;
    pressed.current = {
      trigger,
      ids: [
        ...neighbourIds(trigger?.closest('tr, li'), '[id^="booking-link-"]'),
        'my-bookings-pending-title',
      ],
    };
    return isConfirmedAhead(row) ? setCancelRow(row) : handleCancel(row._code);
  };
  const cancelLabel = (row) =>
    isFutureOrder(row)
      ? t('myBookings.cancelOrder')
      : isFutureReservation(row)
        ? t('myBookings.cancelReservation')
        : t('myBookings.cancelTooltip');
  const canCancel = (row) => row._status === 'PENDING' || isConfirmedAhead(row);

  const cols = [
    {
      key: '_thing',
      headerName: t('myBookings.colThing'),
      transform: (row) => (
        <div className="table-cell-lines">
          <Link id={`booking-link-${row._code}`} to={row._thingPath}>
            {row._thingHeadline}
          </Link>
          {row._ownerName && <p className="table-cell-line--muted">{row._ownerName}</p>}
        </div>
      ),
    },
    {
      key: '_when',
      headerName: t('myBookings.colWhen'),
      transform: (row) => (
        <div className="table-cell-lines">
          <p>
            {t('myBookings.requested', {
              date: formatDate(row._created),
            })}
          </p>
          <p>{row._when || t('myBookings.noDates')}</p>
          {/* Someone asks the reader to give this booking up: who, for when, and the two
              answers, the same as the email's. */}
          {row._cedeRequest && (
            <div className="table-cell-line--note">
              <p>
                {t('myBookings.cedeAsked', {
                  name: row._cedeRequest.requester_name || t('common.aMember'),
                  when: formatBookingWhen(row._cedeRequest),
                })}
              </p>
              {row._cedeRequest.note && (
                <p>{t('reservation.noteFrom', { note: row._cedeRequest.note })}</p>
              )}
              <div className="button-stack confirm-actions">
                <ConfirmDialog
                  open={cedeConfirmFor === row._cedeRequest.code}
                  onTriggerClick={() =>
                    setCedeConfirmFor((open) =>
                      open === row._cedeRequest.code ? null : row._cedeRequest.code
                    )
                  }
                  onClose={() => setCedeConfirmFor(null)}
                  triggerLabel={t('cede.give')}
                  triggerProps={{
                    fullWidth: true,
                    style: btnStyle,
                    disabled: cancelling === row._cedeRequest.code,
                  }}
                  title={t('cede.confirmTitle')}
                  body={t('cede.confirmBody', {
                    name: row._cedeRequest.requester_name || t('common.aMemberInline'),
                  })}
                  confirmLabel={t('cede.give')}
                  confirmProps={{ style: btnStyle }}
                  confirming={cancelling === row._cedeRequest.code}
                  onConfirm={async () => {
                    await answerCede(row._cedeRequest.code, 'cede');
                    setCedeConfirmFor(null);
                  }}
                />
                <Button
                  variant="secondary"
                  fullWidth
                  style={btnSecondaryStyle}
                  disabled={cancelling === row._cedeRequest.code}
                  onClick={() => answerCede(row._cedeRequest.code, 'keep')}
                >
                  {t('cede.keep')}
                </Button>
              </div>
            </div>
          )}
          {/* The reader's own request: whose booking it asks for. */}
          {row._displaces && row._status === 'PENDING' && (
            <p className="table-cell-line--note">
              {t('myBookings.cedeAsking', {
                name: row._displaces.holder_name || t('common.aMember'),
              })}
            </p>
          )}
          {/* What an order was asked with: the note goes to the studio and stays here. */}
          {row._type === 'ORDER_THING' && row._projectNote && (
            <p className="table-cell-line--note">
              {t('myBookings.yourNote', { note: row._projectNote })}
            </p>
          )}
        </div>
      ),
    },
    {
      key: '_status',
      headerName: t('myBookings.colStatus'),
      transform: (row) => (
        <div className="table-status-cell">
          {row._showType && <Tag>{t('types.' + row._type)}</Tag>}
          <StatusLabel type={STATUS_TYPES[row._status] || 'neutral'}>
            {STATUS_LABELS[row._status] || row._status}
          </StatusLabel>
          {row._status === 'EXPIRED' && (
            <p
              style={{
                margin: 0,
                fontSize: 'var(--fontsize-body-s)',
                color: 'var(--color-black-60)',
              }}
            >
              {t('myBookings.expiredHelper')}
            </p>
          )}
        </div>
      ),
    },
    {
      key: '_actions',
      // Named for a screen reader only: the buttons below say what they do,
      // and an empty <th> leaves the column nameless (axe empty-table-header).
      headerName: <span className="sr-only">{t('common.colActions')}</span>,
      transform: (row) =>
        canCancel(row) ? (
          <TooltipButton
            tooltip={cancelLabel(row)}
            ariaLabel={t('common.actionOn', {
              action: cancelLabel(row),
              thing: row._thingHeadline,
            })}
            onClick={(e) => cancelAction(row, e)}
            disabled={cancelling === row._code}
          >
            <IconCrossCircle aria-hidden />
          </TooltipButton>
        ) : null,
      // The card's face: the same cancel as a button that says what it does.
      cardTransform: (row) =>
        canCancel(row) ? (
          <div className="button-row-wide">
            <Button
              variant="secondary"
              style={btnSecondaryStyle}
              aria-label={t('common.actionOn', {
                action: cancelLabel(row),
                thing: row._thingHeadline,
              })}
              onClick={(e) => cancelAction(row, e)}
              disabled={cancelling === row._code}
            >
              {cancelLabel(row)}
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <PageLayout title={t('myBookings.pageTitle')} backTo="/" backLabel={t('common.home')}>
      {swapsFirst && (
        <>
          {swapSection}
          {bookings.length > 0 && <div className="spacer-xl" />}
        </>
      )}
      {bookings.length === 0 ? (
        // Empty only with neither requests nor swaps; with swaps alone, they are the page.
        swaps.length === 0 && (
          <div>
            <p>{t('myBookings.noBookings')}</p>
            <div className="spacer-m" />
            <div className="button-row-wide">
              <ButtonLink to="/" style={btnStyle}>
                {t('myBookings.goHome')}
              </ButtonLink>
            </div>
          </div>
        )
      ) : (
        <>
          {(() => {
            // Each table decides on its own whether its rows carry the verb's label:
            // only when it mixes verbs.
            const pendingRows = markMixedVerbs(
              rows.filter((r) => r._status === 'PENDING' || isConfirmedAhead(r))
            );
            const otherRows = markMixedVerbs(
              rows.filter((r) => !(r._status === 'PENDING' || isConfirmedAhead(r)))
            );
            const topHeading = rows.some(
              (r) => SELF_BOOKED_TYPES.includes(r._type) || r._type === 'ORDER_THING'
            )
              ? t('myBookings.currentHeading')
              : t('myBookings.statusPending');
            return (
              <>
                <h2 id="my-bookings-pending-title" tabIndex={-1}>
                  {topHeading}
                </h2>
                <div className="spacer-s" />
                {pendingRows.length === 0 ? (
                  <p className="text-muted">{t('myBookings.noPending')}</p>
                ) : (
                  <ResponsiveTable
                    cols={cols}
                    caption={<span className="sr-only">{t('myBookings.captionPending')}</span>}
                    rows={pendingRows}
                    indexKey="_id"
                    renderIndexCol={false}
                    dense
                    theme={tableTheme}
                  />
                )}
                {otherRows.length > 0 && (
                  <>
                    <div className="spacer-xl" />
                    <h2>{t('myBookings.pastRequests')}</h2>
                    <div className="spacer-s" />
                    <ResponsiveTable
                      cols={cols}
                      caption={<span className="sr-only">{t('myBookings.captionPast')}</span>}
                      rows={otherRows}
                      indexKey="_id"
                      renderIndexCol={false}
                      dense
                      theme={tableTheme}
                    />
                  </>
                )}
              </>
            );
          })()}
        </>
      )}

      {next && (
        <>
          <div className="spacer-s" />
          {/* A pager is a loose action button like any other: in a wide row, so on a
              phone it is the width of the screen. */}
          <div className="button-row-wide">
            <Button
              variant="secondary"
              onClick={loadMore}
              disabled={loadingMore}
              style={btnSecondaryStyle}
            >
              {t('common.loadMore')}
            </Button>
          </div>
        </>
      )}

      {!swapsFirst && swapSection && (
        <>
          {bookings.length > 0 && <div className="spacer-xl" />}
          {swapSection}
        </>
      )}

      {cancelRow && (
        <CancelReservationDialog
          row={cancelRow}
          title={isFutureOrder(cancelRow) ? t('order.cancelConfirmTitle') : undefined}
          body={
            isFutureOrder(cancelRow)
              ? t('myBookings.cancelOrderConfirmBody')
              : t('myBookings.cancelReservationConfirmBody')
          }
          confirmLabel={cancelLabel(cancelRow)}
          busy={cancelling === cancelRow._code}
          onConfirm={() => {
            const row = cancelRow;
            setCancelRow(null);
            handleCancel(row._code, {
              doneKey: isFutureOrder(row)
                ? 'myBookings.orderCancelled'
                : 'myBookings.reservationCancelled',
            });
          }}
          onClose={() => setCancelRow(null)}
          btnStyle={btnStyle}
          btnSecondaryStyle={btnSecondaryStyle}
        />
      )}

      <Toast toast={toast} onClose={() => setToast(null)} />
    </PageLayout>
  );
}
