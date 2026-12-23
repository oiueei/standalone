import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button, Notification } from 'hds-react';
import PageLayout from '../components/PageLayout';
import { useFocusAfterRemoval } from '../utils/focusAfterRemoval';
import LoadingSpinner from '../components/LoadingSpinner';
import CollectionFormRefusal from '../components/CollectionFormRefusal';
import ConfirmDialog from '../components/ConfirmDialog';
import StatusRegion from '../components/StatusRegion';
import NotFoundPage from './NotFoundPage';
import useCollectionForm from '../hooks/useCollectionForm';
import useTheeeme from '../hooks/useTheeeme';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { apiFetch } from '../services/api';
import { useLocalized } from '../utils/localized';
import { formatDate, formatDateTime } from '../utils/rental';

const ERRORS = ['state', 'denied', 'google'];

// The connection is each curator's own, so any of them may open the page.
const everyCurator = (collection) => !!collection?.is_curator;

const CONNECT_ID = 'google-calendar-connect';

/**
 * A curator's own Google Calendar for this collection: connect it, see when it last
 * synced, sync now, disconnect. Every curator has their own link and reads only theirs
 * (`GET /collections/{code}/google-calendar/`). Reading is `useCollectionForm`'s, like
 * the settings pages, but not its rule of access: the connection is each person's, not a
 * setting of the group, so **every curator** comes in (in a network the dinamizadores
 * too, not only the founder); anyone else goes back to the collection. A deployment with no Google client has no such page.
 *
 * Connecting leaves the app for Google's consent page (`POST …/connect/` gives the
 * address); Google sends the curator back here with `?connected=1` or `?error=<code>`,
 * said in a `StatusRegion`.
 */
export default function GoogleCalendarPage() {
  const { t } = useTranslation();
  const L = useLocalized();
  const { code } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { btnStyle, btnSecondaryStyle } = useTheeeme();
  const { loading, loaded, collection, refusal, base } = useCollectionForm(code, {
    mayOpen: everyCurator,
  });
  const [link, setLink] = useState(null);
  // Disconnecting swaps the connected page for the one that offers to connect, and the
  // button that was pressed with it: the focus goes to the button that connects again.
  const focusAfter = useFocusAfterRemoval();
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(() => {
    if (searchParams.get('connected') === '1') {
      return { type: 'success', key: 'googleCalendar.connectedNotice' };
    }
    const error = searchParams.get('error');
    if (error) {
      const known = ERRORS.includes(error) ? error : 'google';
      return { type: 'error', key: `googleCalendar.errors.${known}` };
    }
    return null;
  });

  // Google's answer is read once, into the notice above, and then leaves the address: a
  // reload (or a bookmark) would say "connected" or the error again. The page stays where it
  // is — `keepFocus`, and the path does not change, so `RouteFocusReset` leaves the focus.
  useEffect(() => {
    if (!searchParams.has('connected') && !searchParams.has('error')) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('connected');
        next.delete('error');
        return next;
      },
      { replace: true, state: { keepFocus: true } }
    );
  }, [searchParams, setSearchParams]);

  const headline = collection ? L(collection.headline) : '';
  useDocumentTitle(
    headline ? t('titles.googleCalendar', { headline }) : t('titles.googleCalendarDefault')
  );

  const enabled = !!collection?.google_calendar_enabled;
  const url = `/api/v1/collections/${code}/google-calendar/`;

  useEffect(() => {
    if (!(loaded && enabled)) return undefined;
    let alive = true;
    (async () => {
      try {
        const res = await apiFetch(url);
        if (!alive) return;
        if (res.ok) setLink(await res.json());
        else setMessage({ type: 'error', key: 'googleCalendar.errors.loading' });
      } catch {
        if (alive) setMessage({ type: 'error', key: 'common.connectionError' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [loaded, enabled, url]);

  const connect = async () => {
    setBusy('connect');
    setMessage(null);
    try {
      const res = await apiFetch(`${url}connect/`, { method: 'POST' });
      if (res.ok) {
        const { url: consent } = await res.json();
        window.location.assign(consent);
        return;
      }
      setMessage({ type: 'error', key: 'googleCalendar.errors.google' });
    } catch {
      setMessage({ type: 'error', key: 'common.connectionError' });
    }
    setBusy('');
  };

  const syncNow = async () => {
    setBusy('sync');
    setMessage(null);
    try {
      const res = await apiFetch(`${url}sync/`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setLink(data);
        let outcome = { type: 'success', key: 'googleCalendar.synced' };
        if (data.error) outcome = { type: 'error', key: 'googleCalendar.errors.sync' };
        else if (data.partial) outcome = { type: 'success', key: 'googleCalendar.syncedPartly' };
        setMessage(outcome);
      } else if (res.status === 429) {
        setMessage({ type: 'error', key: 'common.tooManyAttempts' });
      } else {
        setMessage({ type: 'error', key: 'googleCalendar.errors.sync' });
      }
    } catch {
      setMessage({ type: 'error', key: 'common.connectionError' });
    }
    setBusy('');
  };

  const disconnect = async () => {
    setBusy('disconnect');
    setMessage(null);
    try {
      const res = await apiFetch(url, { method: 'DELETE' });
      if (res.ok) {
        focusAfter([CONNECT_ID]);
        setLink({ ...link, connected: false, status: null, last_synced_at: null });
        setMessage({ type: 'success', key: 'googleCalendar.disconnected' });
      } else {
        setMessage({ type: 'error', key: 'googleCalendar.errors.google' });
      }
    } catch {
      setMessage({ type: 'error', key: 'common.connectionError' });
    }
    setBusy('');
  };

  if (loading) return <LoadingSpinner />;
  if (refusal) return <CollectionFormRefusal refusal={refusal} base={base} />;
  if (loaded && !enabled) return <NotFoundPage />;

  const broken = link?.connected && link.status === 'BROKEN';
  const connectButton = (labelKey) => (
    <div className="button-row-wide">
      <Button id={CONNECT_ID} style={btnStyle} disabled={!!busy} onClick={connect}>
        {busy === 'connect' ? t('googleCalendar.connecting') : t(labelKey)}
      </Button>
    </div>
  );

  return (
    <PageLayout backTo={base} backLabel={headline || t('common.collection')}>
      <h1 className="page-title-xl">{t('googleCalendar.pageTitle')}</h1>
      <StatusRegion>
        {message && (
          <Notification type={message.type} size="small">
            {t(message.key)}
          </Notification>
        )}
      </StatusRegion>
      {link && !link.connected && (
        <div className="form-grid">
          <p>{t('googleCalendar.whatGoes')}</p>
          <p>{t('googleCalendar.ownAccount')}</p>
          <p>{t('googleCalendar.delay')}</p>
          {connectButton('googleCalendar.connect')}
        </div>
      )}
      {broken && (
        <div className="form-grid">
          <Notification type="alert" label={t('googleCalendar.brokenLabel')}>
            {t('googleCalendar.brokenBody')}
          </Notification>
          {connectButton('googleCalendar.reconnect')}
        </div>
      )}
      {link?.connected && !broken && (
        <div className="form-grid">
          <p>{t('googleCalendar.connectedSince', { date: formatDate(link.connected_at) })}</p>
          <p>
            {link.last_synced_at
              ? t('googleCalendar.lastSync', { when: formatDateTime(link.last_synced_at) })
              : t('googleCalendar.notSyncedYet')}
          </p>
          <div className="button-row-wide">
            <Button style={btnStyle} disabled={!!busy} onClick={syncNow}>
              {busy === 'sync' ? t('googleCalendar.syncing') : t('googleCalendar.syncNow')}
            </Button>
          </div>
          <ConfirmDialog
            triggerLabel={t('googleCalendar.disconnect')}
            triggerProps={{ style: btnSecondaryStyle, variant: 'secondary' }}
            title={t('googleCalendar.disconnectTitle')}
            body={t('googleCalendar.disconnectBody')}
            confirmLabel={t('googleCalendar.disconnect')}
            confirmProps={{ style: btnStyle }}
            confirming={busy === 'disconnect'}
            onConfirm={disconnect}
          />
        </div>
      )}
    </PageLayout>
  );
}
