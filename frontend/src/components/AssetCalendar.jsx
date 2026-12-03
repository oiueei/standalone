import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../services/api';
import { bookingSpan, formatStretch } from '../utils/assetStretch';

/**
 * A shared thing's coming bookings, as its group's members see them: who holds each
 * stretch (by name, never more) and when; a request to give one up shows as such, and
 * the pause as the pause. It is what lets a group see who has the car, and choose a
 * stretch or ask for one. Read from the thing's calendar, which the server only names
 * for the group's members.
 */
export default function AssetCalendar({ thing }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState(null);

  useEffect(() => {
    let live = true;
    // `for=request`: the members' calendar for whoever runs the group too — with the
    // waiting requests and the pause — not the managers' list of bookings.
    apiFetch(`/api/v1/things/${thing.code}/calendar/?for=request`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (live) setRows(Array.isArray(data) ? data : []);
      })
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [thing.code]);

  if (!rows) return null;
  const now = new Date();
  const coming = rows
    .map((row) => ({ row, span: bookingSpan(row) }))
    .filter(({ span }) => span[1] > now)
    .sort((a, b) => a.span[0] - b.span[0]);

  return (
    <section aria-labelledby="asset-calendar-title" className="section-mt">
      <h2 id="asset-calendar-title">{t('assetCalendar.title')}</h2>
      {coming.length === 0 ? (
        <p className="text-muted">{t('assetCalendar.empty')}</p>
      ) : (
        <ul>
          {coming.map(({ row, span }) => {
            // A whole-day stretch (the pause, a booking by days) reads as days.
            const when = formatStretch(span, !!row.start_time);
            const name = row.requester_name || t('common.aMember');
            const key = `${row.start_date}-${row.start_time}-${row.status}-${name}`;
            if (row.pause) return <li key={key}>{t('assetCalendar.pause', { when })}</li>;
            return (
              <li key={key}>
                {row.displaces
                  ? t('assetCalendar.asking', { name, when })
                  : t('assetCalendar.held', { name, when })}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
