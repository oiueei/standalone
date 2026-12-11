import { addDays, formatDate, parseLocalDate, toISODate } from './rental';

/**
 * The stretch a booking holds, as the server reads it (`booking_span`): without hours
 * `[start_date 00:00, end_date 00:00)`; with hours `[start_date start_time,
 * (end_date - 1) end_time)`, which may run across midnight. Local `Date`s.
 */
export function bookingSpan(row) {
  const start = parseLocalDate(row.start_date);
  if (!row.start_time || !row.end_time) return [start, parseLocalDate(row.end_date)];
  const end = addDays(row.end_date, -1);
  return [atTime(start, row.start_time), atTime(end, row.end_time)];
}

function atTime(day, hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  const at = new Date(day);
  at.setHours(h, m, 0, 0);
  return at;
}

/**
 * What a member is asking for on a shared thing's request page, as a stretch, or `null`
 * while a choice is missing. By days: a first day and how many. By hours: a start and
 * an end, each a day and an `HH:MM`.
 */
export function requestedStretch(unit, { startIso, days, startTime, endIso, endTime }) {
  if (!startIso) return null;
  if (unit === 'DAY') {
    if (!days) return null;
    const start = parseLocalDate(startIso);
    return [start, addDays(start, Number(days))];
  }
  if (!startTime || !endIso || !endTime) return null;
  return [atTime(parseLocalDate(startIso), startTime), atTime(parseLocalDate(endIso), endTime)];
}

/** Strict: two stretches that only touch at an end do not overlap. */
export const stretchesOverlap = (a, b) => a[0] < b[1] && b[0] < a[1];

/**
 * What a stretch would meet on a shared thing's calendar (the members' one:
 * `requester_name`, `pause`, `mine`, `displaces`, `status`): the reader's own bookings or
 * requests (`own`), other people's waiting requests to give a booking up, which keep
 * their stretch while they wait (`asked`), the other members' held bookings (`held`),
 * and whether it falls in the pause.
 */
export function stretchMeets(stretch, rows) {
  const held = [];
  let own = false;
  let asked = false;
  let paused = false;
  for (const row of rows) {
    if (!stretchesOverlap(stretch, bookingSpan(row))) continue;
    if (row.pause) paused = true;
    else if (row.mine) own = true;
    else if (row.status === 'PENDING') asked = true;
    else if (row.status === 'ACCEPTED') held.push(row);
  }
  return { held, own, asked, paused };
}

/** A local `Date`'s clock time, `HH:MM`. */
export const hhmm = (d) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** A stretch in words: '08/01/2027 18:00 → 09/01/2027 10:00', or the days alone. */
export function formatStretch([start, end], byHour) {
  if (!byHour) {
    const last = addDays(end, -1);
    const first = formatDate(toISODate(start));
    const lastText = formatDate(toISODate(last));
    return first === lastText ? first : `${first} — ${lastText}`;
  }
  return `${formatDate(toISODate(start))} ${hhmm(start)} → ${formatDate(toISODate(end))} ${hhmm(end)}`;
}

// A local `Date` as the clock on the wall reads it, in milliseconds: its local fields
// taken as if they were UTC, so a change of clock time adds or removes no hour.
const wallClock = (d) =>
  Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());

/**
 * How long a stretch lasts, in hours (one decimal when it is a half), counted on the
 * wall clock as the server counts it (`asset_request_violation` subtracts naive
 * datetimes): the night the clocks change, 22:00 to 10:00 is still 12 hours.
 */
export const stretchHours = ([start, end]) =>
  Math.round(((wallClock(end) - wallClock(start)) / 3600000) * 10) / 10;

/** The 48 half-hour starts of a day, 'HH:MM'. */
export const HALF_HOURS = Array.from(
  { length: 48 },
  (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`
);
