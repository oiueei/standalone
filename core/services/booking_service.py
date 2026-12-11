"""
Booking business logic for OIUEEI.

Extracts accept/reject logic from views into reusable service functions.
Uses transaction.atomic to ensure BookingPeriod and Thing updates are consistent.
"""

import logging
from datetime import date, datetime, time, timedelta

from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from core.models import RSVP, Collection, Thing
from core.models.booking import (
    ORDER_TYPES,
    SELF_BOOKED_TYPES,
    SINGLE_USE_TYPES,
    BookingPeriod,
    spans_overlap,
)
from core.models.event import Event
from core.models.notification import InAppNotification
from core.models.transfer import ThingTransfer
from core.services.contact_seal import seal, seal_phone
from core.services.team import load_team, pool_group

DEFAULT_AVAILABILITY_HORIZON_DAYS = 90

# How far ahead an order may be placed, whatever the thing's own notice.
ORDER_HORIZON_DAYS = 365

logger = logging.getLogger(__name__)

# How many emails to its whole group (ASSET_BOOKED and ASSET_FREED together) one
# person's bookings and cancellations may send to one pool in a day. Ten bookings an
# hour are allowed and cancelling has no limit, so booking and cancelling in a loop
# was some twenty emails an hour to every member. Past it the inbox notices are still
# written; only the email stops. A product rule, not an operator's setting; like the
# other daily counters it lives on the shared cache and follows RATELIMIT_ENABLE.
POOL_GROUP_EMAILS_PER_DAY = 10
# ~24h. The date is in the key, so the day rolls over on its own; the TTL only stops
# yesterday's keys accumulating in the cache table.
_POOL_QUOTA_TTL = 60 * 60 * 24


def _pool_quota_key(actor_code, collection_code):
    return f"poolq:{actor_code}:{collection_code}:{timezone.localdate().isoformat()}"


def _claim_pool_email(actor_code, collection_code):
    """Whether ``actor_code`` may send one more email to this pool's group today, and
    if so count it. Always yes with rate limiting off (development, tests).

    Read-then-set on a DatabaseCache is not atomic (see ``config/settings/base.py``),
    so a burst can slip one or two past the line: coarse abuse prevention, the same
    trade-off as the invitation and join counters."""
    if not getattr(settings, "RATELIMIT_ENABLE", True):
        return True
    key = _pool_quota_key(actor_code, collection_code)
    sent = cache.get(key, 0)
    if sent >= POOL_GROUP_EMAILS_PER_DAY:
        return False
    cache.set(key, sent + 1, _POOL_QUOTA_TTL)
    return True


class BookingRequestError(Exception):
    """A reservation request failed a business rule.

    Carries the HTTP status the view should return so the request handlers can
    live in this service layer without importing DRF. The view translates it to
    ``Response({"error": message}, status=status_code)`` — preserving the exact
    response shape the API had when these handlers lived on ``ThingRequestView``.

    ``code`` is an optional machine-readable marker, added on top of that shape
    rather than replacing it — most callers still get a bare ``{"error": ...}``.
    It exists so a client can act on *which* rule failed without pattern-matching
    English prose (or worse, any 403 at all): ``RequestThingPage``'s auto-join
    checks for ``code == "not_a_member"`` specifically, so a *different* 403 on
    this endpoint — e.g. the thing going INACTIVE out from under an open form —
    can't be mistaken for a membership gap and silently join the reader to a
    group over an unrelated error.

    A rule refusal from the model (``core.utils.Refusal``) brings its own
    ``code`` and ``params`` along, so ``raise BookingRequestError(violation)``
    carries them without restating them. ``as_body()`` is the response body:
    ``{"error": ...}`` plus ``code``/``params`` when there are any — what lets
    the request page say the refusal in the reader's language rather than the
    English sentence.
    """

    def __init__(self, message, status_code=400, code=None, params=None):
        super().__init__(message)
        self.message = str(message)
        self.status_code = status_code
        self.code = code if code is not None else getattr(message, "code", None)
        self.params = params if params is not None else getattr(message, "params", None) or {}

    def as_body(self):
        body = {"error": self.message}
        if self.code:
            body["code"] = self.code
        if self.params:
            body["params"] = self.params
        return body


def _pickup_blocked(day, ranges):
    """Is ``day`` inside any booking's ``[start, end)``? (The return day is free.)"""
    return any(start <= day < end for start, end in ranges)


def _range_conflicts(start, end, ranges):
    """Does ``[start, end]`` strictly overlap any booking? Mirrors
    ``BookingPeriod.has_overlap()`` — touching at a boundary is allowed."""
    return any(start < e and s < end for s, e in ranges)


def _pickup_available(day, ranges, weekdays, durations, closed=frozenset()):
    """Can a rental be picked up on ``day`` under the collection's rental rules?

    Mirrors the frontend picker (``frontend/src/utils/rental.js::isPickupDisabled``)
    so the card's availability indicator and the date picker can never contradict
    each other: the weekday must be allowed, the day must be free for pickup and
    not a closure day, and — once the collection fixes the rental lengths — at
    least one of those lengths must land its return day on an allowed, open
    weekday and fit without overlapping a booking.
    """
    if weekdays and day.weekday() not in weekdays:
        return False
    if day in closed:
        return False
    if _pickup_blocked(day, ranges):
        return False
    if not durations:
        return True
    return any(
        (not weekdays or (day + timedelta(days=n)).weekday() in weekdays)
        and (day + timedelta(days=n)) not in closed
        and not _range_conflicts(day, day + timedelta(days=n), ranges)
        for n in durations
    )


def compute_availability(
    blocked_periods,
    today=None,
    horizon_days=DEFAULT_AVAILABILITY_HORIZON_DAYS,
    allowed_weekdays=None,
    durations=None,
    closed_dates=None,
):
    """Compute live availability for a date-based thing from its blocked periods.

    Pure, side-effect-free helper (easy to unit test). Given an iterable of
    PENDING/ACCEPTED bookings (objects exposing ``start_date``/``end_date``),
    returns a ``(available_today, next_available)`` tuple:

    - ``available_today`` (bool): True when *today* is free for a fresh pickup.
    - ``next_available`` (date | None): the earliest day a pickup could start on
      or after today, or None when no day within ``horizon_days`` qualifies.

    Range semantics match ``BookingPeriod.has_overlap()``'s strict overlap: a
    booking ``[s, e]`` blocks pickup on ``[s, e)`` but **not** on its return day
    ``e`` — that day is free for the next pickup (back-to-back handovers). So a
    booking ending today leaves today available. Rows with a null
    ``start_date``/``end_date`` (non-date-based bookings) are skipped defensively.

    ``allowed_weekdays`` (Python weekdays, 0=Mon…6=Sun), ``durations`` (rental
    lengths in days) and ``closed_dates`` (an iterable of ``date`` objects —
    ``Collection.closed_date_set()``, the collection's holidays/closures) are the
    governing collection's rental rules (#7). With them, a day only counts as
    available if a real booking could actually start there: its weekday must be
    allowed, it (and, when the lengths are fixed, the return day) must not be a
    closure day, and at least one length must fit — otherwise a Wednesdays-only
    collection reported "available today" on a Monday while the picker offered no
    selectable day (the card and the picker disagreed). Any rule may be passed
    alone; with none (all ``None``/empty) the result is byte-identical to the
    unrestricted walk. Mirrors ``frontend/src/utils/rental.js::isPickupDisabled``.
    """
    if today is None:
        today = timezone.localdate()

    ranges = sorted(
        (b.start_date, b.end_date) for b in blocked_periods if b.start_date and b.end_date
    )
    weekdays = set(allowed_weekdays or ())
    lengths = sorted({int(d) for d in (durations or ())})
    closed = set(closed_dates or ())

    horizon = today + timedelta(days=horizon_days)

    if not weekdays and not lengths and not closed:
        cursor = today
        while cursor <= horizon:
            # A day is blocked for pickup only on [start, end) — the return day
            # (end) is free again, so jump straight to it rather than end + 1.
            covering = next((r for r in ranges if r[0] <= cursor < r[1]), None)
            if covering is None:
                return (cursor == today, cursor)
            cursor = covering[1]
        return (False, None)

    # With rules in play a blocked span can't be skipped wholesale (the next legal
    # pickup depends on the weekday, which lengths still fit, and closure days),
    # so walk day by day — at most horizon_days iterations.
    cursor = today
    while cursor <= horizon:
        if _pickup_available(cursor, ranges, weekdays, lengths, closed):
            return (cursor == today, cursor)
        cursor += timedelta(days=1)
    return (False, None)


def _day_has_a_free_hour(day, collection, blocked_periods, *, closed=None, earliest=0, thing=None):
    """Does ``day`` have at least one free slot — of the collection's own
    ``reservation_min_minutes``, not a fixed hour — within an HOUR-unit
    collection's opening blocks, given the thing's booked periods?

    A booking counts as occupying ``day`` when ``start_date <= day < end_date``
    — the same half-open day range every other date-based check uses. A
    whole-day booking (``start_time`` NULL — a LEND/RENT or a DAY-unit RESERVE
    sharing the thing) closes the whole day outright. Existing HOUR-unit
    bookings on the day are swept, in order, against each opening block to find
    a gap with room for the minimum **at a start on the step grid** — every
    ``reservation_min_minutes`` from the block's opening, the same starts
    ``RequestThingPage`` offers and ``Collection.reservation_hour_violation``
    accepts (2026-09-18). A 60-minute gap from 10:30 to 11:30 on a 60-minute
    grid is not a free slot: no reservation may start at 10:30. Overlapping
    sub-ranges can't occur between two ACCEPTED/PENDING bookings
    (``has_overlap`` already refuses that).

    Named for the hour-only shape 0150 replaced — kept rather than renamed so
    this diff stays legible next to the tests it already had; what changed is
    only the threshold, from a hardcoded 60 to ``collection.reservation_min_
    minutes``. Before 0150 the two were always the same number, which is
    exactly how a collection with a sub-hour minimum (the feature's whole
    point) ended up reported as having no free slot on a day that plainly had
    one — this function was never told the minimum had become configurable.

    ``closed`` is ``collection.closed_date_set()`` precomputed by a caller that
    asks about many days in a row (``compute_hourly_availability``) — the set
    is rebuilt from the stored ISO strings on every call otherwise.

    ``earliest`` (minutes since midnight) skips grid starts before it — for
    today, the current minute, so a gap that has already slipped into the past
    doesn't make a day "available" nobody can book any more.

    ``thing`` is the space being asked about: in a shed that lets each thing keep its
    own hours, they are its blocks (``Collection.opening_hours_for``).
    """
    if day in (collection.closed_date_set() if closed is None else closed):
        return False
    blocks = collection.day_opening_blocks(day, thing)
    if not blocks:
        return False
    step = collection.reservation_min_minutes

    def minutes(t):
        return t.hour * 60 + t.minute

    occupied = []
    for b in blocked_periods:
        if not (b.start_date and b.end_date and b.start_date <= day < b.end_date):
            continue
        if b.start_time is None:
            return False  # a whole-day booking blocks everything
        occupied.append((minutes(b.start_time), minutes(b.end_time)))
    occupied.sort()

    for block_start_time, block_end_time in blocks:
        block_start, block_end = minutes(block_start_time), minutes(block_end_time)

        def fits(gap_start, gap_end):
            # The first grid start at or after the gap opens (and not before
            # `earliest`) — the grid runs every `step` minutes from the block's
            # opening, as the picker's does.
            opens = max(gap_start, earliest)
            first = block_start + -(-(opens - block_start) // step) * step
            return first + step <= gap_end

        cursor = block_start
        for occ_start, occ_end in occupied:
            if occ_end <= cursor or occ_start >= block_end:
                continue  # outside this block
            if fits(cursor, occ_start):
                return True
            cursor = max(cursor, occ_end)
        if fits(cursor, block_end):
            return True
    return False


def compute_hourly_availability(blocked_periods, collection, today=None, now=None, thing=None):
    """The HOUR-unit twin of ``compute_availability``: same
    ``(available_today, next_available)`` shape, so ``Thing.availability_window``
    treats both units alike, but "available" means *some* opening block that
    day still has a gap of at least ``collection.reservation_min_minutes`` —
    never mind whether a specific duration/start-time combination is offered;
    ``RequestThingPage`` works that out from ``opening_hours`` + the calendar
    once a day is picked. Walks ``collection.reservation_horizon_days`` ahead,
    at most, like the day-based walk above does with its own horizon.
    """
    now = now or timezone.localtime()
    today = today or now.date()
    horizon = today + timedelta(days=collection.reservation_horizon_days)
    # Today's starts count only from the current minute — the same floor
    # `reservation_hour_violation` refuses below. Only for the real today: a
    # caller passing another `today` is asking about that day, not the clock.
    now_minutes = now.hour * 60 + now.minute if today == now.date() else 0
    # Parsed once for the whole walk, not once per day: this runs per thing on
    # every listing that shows availability, and a collection just switched to
    # HOUR (opening_hours still {}, every day closed) walks the full horizon —
    # up to 366 days, each re-parsing up to 60 closure dates.
    closed = collection.closed_date_set()
    cursor = today
    while cursor <= horizon:
        earliest = now_minutes if cursor == today else 0
        if _day_has_a_free_hour(
            cursor, collection, blocked_periods, closed=closed, earliest=earliest, thing=thing
        ):
            return (cursor == today, cursor)
        cursor += timedelta(days=1)
    return (False, None)


def cancel_booking(booking):
    """Cancel a booking by the requester and restore the Thing if single-use.

    Wrapped in transaction.atomic with select_for_update to prevent race
    conditions when updating both BookingPeriod status and Thing status.

    The booking row is locked and re-read FIRST, then its PENDING status is
    re-checked under the lock — so two concurrent transitions (e.g. cancel
    racing an owner accept) are serialised: the second one finds the booking
    no longer PENDING and returns None instead of double-processing.

    A shared thing's request (a request to give up a booking) locks the thing first,
    as everything else touching such a request does (``_locked_pair``): withdrawing it
    while the holder answers it must not wait on each other in opposite orders. Every
    other verb keeps booking, then thing, the order ``accept_booking`` takes too.

    Returns the Thing on success, or None if the booking was no longer PENDING.
    """
    with transaction.atomic():
        thing = None
        if booking.thing_type == Thing.Type.ASSET_THING:
            thing = Thing.objects.select_for_update().get(code=booking.thing_code_id)
        booking = BookingPeriod.objects.select_for_update().get(code=booking.code)
        if booking.status != BookingPeriod.Status.PENDING:
            return None
        booking.cancel()
        if thing is None:
            thing = Thing.objects.select_for_update().get(code=booking.thing_code_id)
        if booking.thing_type in SINGLE_USE_TYPES and not thing.is_endless:
            thing.status = Thing.Status.ACTIVE
            thing.save(update_fields=["status"])
    _clear_request_notifications(booking)
    return thing


def accept_booking(booking):
    """Accept a booking and update the Thing if it's single-use.

    Wrapped in transaction.atomic with select_for_update to prevent race
    conditions when updating both BookingPeriod status and Thing status.

    The booking row is locked and re-read FIRST, then its PENDING status is
    re-checked under the lock, so a concurrent double-accept (owner double
    click, or email link racing the in-app action) cannot run the transfer /
    ThingTransfer / deal side effects twice. ThingTransfer creation uses
    get_or_create for idempotency, backed by the (booking, thing) unique
    constraint.

    Returns the Thing on success, or None if the booking was no longer PENDING.
    """
    with transaction.atomic():
        booking = BookingPeriod.objects.select_for_update().get(code=booking.code)
        if booking.status != BookingPeriod.Status.PENDING:
            return None
        thing = Thing.objects.select_for_update().get(code=booking.thing_code_id)
        booking.accept()
        if booking.thing_type in SINGLE_USE_TYPES:
            if not thing.is_endless:
                thing.status = Thing.Status.INACTIVE
                thing.save(update_fields=["status"])
                thing.deal.add(booking.requester_code)

        # Record the transfer (item changing hands) — skip for endless things, and
        # for an order: what is made to order is a catalogue entry, not a unit that
        # moves.
        if not thing.is_endless and booking.thing_type not in ORDER_TYPES:
            ThingTransfer.objects.get_or_create(
                thing=thing,
                booking=booking,
                defaults={
                    "from_user": booking.owner_code,
                    "to_user": booking.requester_code,
                    "lent_date": booking.start_date or date.today(),
                },
            )

    return thing


def reject_booking(booking):
    """Reject a booking and restore the Thing if it's single-use.

    Wrapped in transaction.atomic with select_for_update to prevent race
    conditions when updating both BookingPeriod status and Thing status.
    The booking row is locked and re-read FIRST and its PENDING status
    re-checked under the lock (see accept_booking for rationale).

    Returns the Thing on success, or None if the booking was no longer PENDING.
    """
    with transaction.atomic():
        booking = BookingPeriod.objects.select_for_update().get(code=booking.code)
        if booking.status != BookingPeriod.Status.PENDING:
            return None
        booking.reject()
        thing = Thing.objects.select_for_update().get(code=booking.thing_code_id)
        if booking.thing_type in SINGLE_USE_TYPES and not thing.is_endless:
            thing.status = Thing.Status.ACTIVE
            thing.save(update_fields=["status"])
    return thing


def _when_payload(booking):
    """The dates an in-app notice about a request carries under its body: a loan or
    a rental its ``start_date``/``end_date``, an order its ``day`` (the one it was
    asked for; its stored ``end_date`` is only the day after), a gift or a sale
    none."""
    if not (booking.start_date and booking.end_date):
        return {}
    if booking.thing_type in ORDER_TYPES:
        return {"day": str(booking.start_date)}
    return {"start_date": str(booking.start_date), "end_date": str(booking.end_date)}


def _delete_booking_rsvps(booking_code):
    """Invalidate every accept/reject RSVP link for a booking."""
    RSVP.objects.filter(
        target_code=booking_code,
        action__in=[
            RSVP.Action.BOOKING_ACCEPT,
            RSVP.Action.BOOKING_REJECT,
            RSVP.Action.ASSET_CEDE,
            RSVP.Action.ASSET_KEEP,
        ],
    ).delete()


def receives_booking_requests(user):
    """Whether anything of this person's can be asked for, so that "Requests to
    me" has something to show them.

    True when they **own a thing** — a member of a COMMUNITY collection who has
    contributed one gets requests on it — or when they **run a PROPRIETARY
    collection**, as its founder or a co-curator, whose curators answer for every
    thing in it — or when they **founded a NETWORK**, whose founder can reject a
    pending request on any entity's thing before having uploaded one (a network's
    co-curators receive only their own things, which the first case covers).

    It is the reach of ``OwnerBookingsView`` read as a yes/no, and it is asked of
    the server because the browser cannot know it: someone who only joined a
    group has nothing to receive, and the account menu used to offer the page to
    everybody. Two ``EXISTS`` queries, nothing loaded.
    """
    if Thing.objects.filter(owner=user).exists():
        return True
    return Collection.objects.filter(
        Q(mode=Collection.Mode.PROPRIETARY, owner=user)
        | Q(mode=Collection.Mode.PROPRIETARY, co_owners=user)
        | Q(mode=Collection.Mode.NETWORK, owner=user)
    ).exists()


def _clear_request_notifications(booking):
    """Drop every copy of the "someone asked for this" notification once the request is settled.

    A BOOKING_REQUESTED notification is a question put to the whole team that
    manages the thing (see ``send_booking_request_notifications``): accept or
    reject? Accept, reject and requester-cancel all answer it (a request that
    lapses is cleared by ``BookingPeriod.expire_old_pending``), so leaving any
    copy in an inbox asks for a decision that no longer exists — the reader takes
    it as still pending and can't tell the stale ones from the live ones.
    Deliberately **not** scoped to ``booking.owner_code``: the co-curators'
    copies go too, whoever settled it.

    Matched by ``payload__booking_code``, so notifications created before that key
    existed simply don't match — they stay until dismissed by hand.
    """
    InAppNotification.objects.filter(
        type__in=[InAppNotification.Type.BOOKING_REQUESTED, InAppNotification.Type.CEDE_REQUESTED],
        payload__booking_code=booking.code,
    ).delete()


def _notify_team_of_decision(booking, thing, collection, decider, accepted):
    """Leave a BOOKING_DECIDED record with the rest of the team that runs the thing.

    A hold request is a question put to the whole team that manages it, so its
    answer has to reach them all: every manager (``thing.managers()`` — the
    thing's owner plus a PROPRIETARY collection's curators) **except the requester
    and whoever decided**. The requester gets their own BOOKING_ACCEPTED/REJECTED,
    and a "so-and-so decided" line about their own request would be noise in their
    inbox. The decider just did it: a card telling them "You confirmed the request"
    was the reader being told what they had pressed a moment ago (three of five
    cards in one inbox). Without this record at all, a
    co-curator's inbox kept a request the founder had already settled; with it,
    that co-curator hears the decision once.

    Runs after ``_clear_request_notifications``, which is type-scoped to
    BOOKING_REQUESTED: the decision record carries the same ``booking_code``
    but a different type, so the clear leaves it standing. Records written
    before 2026-10-02 may carry ``by_you: true`` (the decider's own); the inbox
    still reads them, nothing writes new ones.
    """
    audience = {}
    for manager in thing.managers():
        if manager.code in (booking.requester_code_id, decider.code):
            continue
        audience.setdefault(manager.code, manager)

    for manager in audience.values():
        payload = {
            "thing_headline": thing.headline,
            # The requester is named the way the request that asked about them
            # named them (`send_booking_request_notifications`): the name, or their
            # email when they set none. Every reader here manages the thing, and the
            # request already showed them that address — a bare name here made the
            # same person "a member" in one card and an email in the next. The
            # decider is a co-member, so theirs stays the bare name.
            "requester_name": booking.requester_code.display_name,
            "decider_name": decider.name,
            "accepted": accepted,
            "booking_code": booking.code,
            "thing_code": thing.code,
            "collection_code": collection.code if collection else "",
        }
        if booking.quantity > 1:
            payload["quantity"] = booking.quantity
        payload.update(_when_payload(booking))
        InAppNotification.objects.create(
            user=manager,
            type=InAppNotification.Type.BOOKING_DECIDED,
            payload=payload,
        )


def finalize_booking_decision(booking, accepted, decided_by=None):
    """Apply an owner's accept/reject decision and run the shared side-effects.

    Wraps accept_booking()/reject_booking() (which perform the locked, race-safe
    status transition) and, on success, notifies the requester (in-app + email)
    and invalidates the booking's outstanding accept/reject RSVP links. Shared by
    the email/RSVP path (VerifyLinkView) and the in-app API path
    (BookingActionView) so this money/ownership-sensitive sequence lives in one
    place.

    ``decided_by`` is the account that made the call, and it is who the
    requester's notice names — a decision may be a co-curator's since 2026-09,
    and "the founder confirmed your request" would be false in their mouth.
    ``None`` (and the emailed RSVP path, which passes the owner explicitly)
    falls back to ``booking.owner_code``, the thing's owner.

    Returns the updated Thing, or None when the booking was no longer PENDING (a
    concurrent transition already handled it) — each caller turns None into its
    own "expired or already processed" response.
    """
    from core.services.email_service import send_booking_decision_email

    thing = accept_booking(booking) if accepted else reject_booking(booking)
    if thing is None:
        return None

    # ``thing`` is the row the transition just locked, and a fresh row has no
    # collections loaded: walking them for the requester's collection and the
    # team's notice would cost a few queries per collection. The booking's own
    # thing is the same row as the caller loaded it — with its collections
    # prefetched by the views that decide — so the team is read from there, and
    # ``load_team`` covers a caller that did not (a no-op when it did).
    team = load_team(booking.thing_code)

    # Bare name, matching `MyBookingSerializer.get_owner_name`: the reader is
    # the requester, a co-member, and the API withholds the owner's address from
    # them everywhere else.
    decider = decided_by if decided_by is not None else booking.owner_code
    owner_name = decider.name
    # The booking doesn't record which collection it was made through, so the
    # requester-side notification deep-links through the same approximation the
    # request-side one used.
    # Only collections the requester may read: this one also picks the email
    # note the accepted decision carries to them.
    collection = resolve_request_collection(team, requester=booking.requester_code)
    payload = {
        "thing_headline": thing.headline,
        "owner_name": owner_name,
        # The codes let the inbox deep-link the request the way the request-side
        # notice does.
        "booking_code": booking.code,
        "thing_code": thing.code,
        "collection_code": collection.code if collection else "",
    }
    if booking.quantity > 1:
        payload["quantity"] = booking.quantity
    # A loan or rental ran for dates, an order is for a day: the requester's notice
    # says which, under the body, the way their request told the owner. GIFT/SELL
    # carry none, and neither does a decision on one.
    payload.update(_when_payload(booking))
    InAppNotification.objects.create(
        user=booking.requester_code,
        type=(
            InAppNotification.Type.BOOKING_ACCEPTED
            if accepted
            else InAppNotification.Type.BOOKING_REJECTED
        ),
        payload=payload,
    )
    send_booking_decision_email(
        booking, thing, accepted=accepted, collection=collection, decided_by=decider
    )
    _clear_request_notifications(booking)
    _notify_team_of_decision(booking, team, collection, decider, accepted)
    if accepted:
        # Anchored to the requester (like HOLD_REQUESTED) so a guest's request→accept
        # funnel and the overall holds success rate are both a plain count by kind.
        Event.log(
            Event.Kind.HOLD_ACCEPTED,
            actor=booking.requester_code,
            thing=thing,
            thing_type=booking.thing_type,
        )
    _delete_booking_rsvps(booking.code)

    return thing


# ── Reservation requests ──────────────────────────────────────────────────
# Business logic for creating a booking, one function per thing-type family.
# Each mirrors the old ThingRequestView._handle_* method: it performs the
# locked create + status transition and then fans out the request emails /
# in-app notification / event via the shared *_notifications helpers. Rule
# violations raise BookingRequestError so the view maps them to the exact
# {"error": ...} response + status they used to return inline.


def _readable_collections(collections, requester):
    """The ``collections`` ``requester`` may read — all of them when there is no
    requester to ask about. Their membership is settled in **one** query for the
    whole list instead of an ``is_invited`` per collection, which is what made a
    request's notices cost more the more groups the thing sits in; the rules
    themselves are still ``Collection.can_view``'s, not a copy of them."""
    if requester is None:
        return list(collections)
    invited_to = set(
        requester.invited_to_collections.filter(
            code__in=[collection.code for collection in collections]
        ).values_list("code", flat=True)
    )
    return [c for c in collections if c.can_view(requester.code, invited_to=invited_to)]


def _readable_by(collection, requester):
    """Whether ``requester`` may read ``collection`` — ``True`` when there is no
    requester to ask about (internal callers, the availability indicator).

    A request's ``collection_code`` is whatever the client sent, and a thing can
    sit in a PRIVATE group and a PUBLIC one at once. Nothing a requester is told
    about their request — a group's email note, a notification filed under it —
    may come from a collection they could not have opened themselves.
    """
    return requester is None or collection.can_view(requester.code)


def resolve_rental_collection(thing, collection_code=None, requester=None):
    """Resolve which collection's rental rules (#7) apply to a LEND/RENT request.

    Prefers the collection the request was made through (``collection_code`` —
    the SPA passes the collection context) **when the requester may read it**;
    a code naming any other collection is ignored, so it can't be used to pick
    the rules of a group the requester was never in. Otherwise the thing's first
    collection that actually defines rental rules. Returns ``None`` when no
    collection constrains the dates (legacy free-range behaviour).
    """
    collections = list(thing.collections.all())
    code = (collection_code or "").strip()
    if code:
        for collection in collections:
            if collection.code == code and _readable_by(collection, requester):
                return collection
    for collection in collections:
        # A network may set no rules of its own and still have them: its
        # dinamizadores' pickup points carry theirs.
        if collection.has_rental_rules() or collection.is_network():
            return collection
    return None


def resolve_request_collection(thing, collection_code=None, requester=None):
    """Resolve which collection a booking request was made through.

    Feeds the notification payload (it deep-links there and the collection's own
    inbox filters by it) and the requester's emails, which carry that
    collection's ``email_note``. A thing lives in one collection, but a row from
    before that rule can sit in more, so the request's own context wins —
    ``collection_code`` is the collection the requester was actually looking at
    when they asked. Without it (a request from
    the standalone /things/<code> page) this is an approximation: the collection
    whose rental rules govern the thing, else its first ACTIVE one.

    With a ``requester``, only collections **they may read** are candidates, for
    the named one and both fallbacks alike: the code is the client's to send, and
    the first collection with rules may be a PRIVATE group they are not in — whose
    note would then reach them by email.
    Returns None when no candidate is left — the notification then carries no
    collection and the emails no note.
    """
    collections = _readable_collections(thing.collections.all(), requester)
    code = (collection_code or "").strip()
    if code:
        for collection in collections:
            if collection.code == code:
                return collection
    with_rules = next((c for c in collections if c.has_rental_rules()), None)
    if with_rules:
        return with_rules
    # Lowest code first, which is what `.first()` on the unordered M2M returned.
    active = [c for c in collections if c.status == Collection.Status.ACTIVE]
    return min(active, key=lambda c: c.code, default=None)


def has_a_seat(thing, user):
    """Whether ``user`` has a place in an ACTIVE collection of ``thing``: in its
    ``invites`` or among its curators (``require_a_seat``'s rule, as a yes/no)."""
    if user is None or not getattr(user, "is_authenticated", False):
        return False
    active = [c for c in thing.collections.all() if c.status == Collection.Status.ACTIVE]
    invited_to = set(
        user.invited_to_collections.filter(code__in=[c.code for c in active]).values_list(
            "code", flat=True
        )
    )
    return any(c.code in invited_to or c.is_curator(user.code) for c in active)


def require_a_seat(thing, requester):
    """Asking for a thing is being part of the group that lists it.

    Raises the same ``not_a_member`` 403 a reservation does when ``requester``
    has no place in **any ACTIVE collection** of ``thing``. A place is being in
    ``invites`` or being a curator: whoever founds a group is not in ``invites``
    and, in COMMUNITY, may ask for a member's thing. One collection is enough.
    Without this a signed-in reader of a PUBLIC group could ask for things
    without being a member — so the person who runs the thing could not open
    their profile and they never received the group's summary — whereas anyone
    who arrived without a session ends up a member.
    """
    if has_a_seat(thing, requester):
        return
    raise BookingRequestError(
        "You need to be a member of this group to ask for this.",
        status_code=403,
        code="not_a_member",
    )


def _thing_paused():
    """The refusal of a request that overlaps the thing's pause."""
    return BookingRequestError(
        "This thing is paused on those dates.", status_code=409, code="thing_paused"
    )


def request_date_based_booking(
    thing,
    requester,
    start_date,
    end_date,
    rental_collection=None,
    collection_code=None,
    quantity=1,
    lending_contact=None,
    terms_doc=None,
):
    """LEND/RENT — date-based booking with rental-rules + overlap enforcement.

    ``quantity`` is how many of a thing's identical units the request holds (1 to
    ``thing.units``). With several units: one live request per person on the same
    dates, and the request must fit among the units still free.

    ``lending_contact`` is the borrower's cleaned contact details, when the library asks for
    them (the view validates them): they are stored sealed (``core.services.contact_seal``),
    never as readable text.

    ``terms_doc`` is the welcome document the borrower just accepted, when the library asks
    for that (the view checked the box): it is recorded with the moment of acceptance.
    ``None`` = the library did not ask, nothing is recorded.
    """
    require_a_seat(thing, requester)
    # Enforce the collection's rental rules (fixed durations + allowed pickup/
    # return weekdays). The frontend already prevents these — server-side backstop.
    if rental_collection:
        violation = rental_collection.rental_violation(
            start_date, end_date, owner_code=thing.owner_id
        )
        if violation:
            raise BookingRequestError(violation)

    with transaction.atomic():
        locked = Thing.objects.select_for_update().get(code=thing.code)

        if locked.pause_overlaps(start_date, end_date):
            raise _thing_paused()

        if quantity is None or not 1 <= quantity <= locked.units:
            raise BookingRequestError(
                f"Ask for between 1 and {locked.units}.",
                code="quantity_invalid",
                params={"max": locked.units},
            )

        if locked.units > 1:
            # One live request per person and thing on the same dates: to change how
            # many, cancel the pending one and ask again.
            if BookingPeriod.has_overlap(
                thing.code, start_date, end_date, requester_code=requester.code
            ):
                raise BookingRequestError(
                    "You already have a request for this on those dates.",
                    status_code=409,
                    code="loan_one_per_person",
                )
            if BookingPeriod.has_overlap(
                thing.code, start_date, end_date, units=locked.units, quantity=quantity
            ):
                raise BookingRequestError(
                    f"There aren't {quantity} free on those dates.",
                    status_code=409,
                    code="not_enough_units",
                    params={"count": quantity},
                )
        elif BookingPeriod.has_overlap(thing.code, start_date, end_date):
            raise BookingRequestError(
                "Selected dates overlap with existing booking",
                status_code=409,
                code="dates_taken",
            )

        booking = BookingPeriod.objects.create(
            thing_code=thing,
            thing_type=thing.type,
            deposit_amount=thing.deposit,
            requester_code=requester,
            requester_email=requester.email,
            owner_code=thing.owner,
            start_date=start_date,
            end_date=end_date,
            quantity=quantity,
            lending_contact=seal(lending_contact) if lending_contact else "",
            terms_accepted_at=timezone.now() if terms_doc is not None else None,
            terms_doc=terms_doc or "",
        )

    send_booking_request_notifications(requester, thing, booking, collection_code)
    return booking


# How long a reminder lends a loan again when its collection has no fixed lengths.
OVERDUE_EXTENSION_DAYS = 7


def extend_overdue_loan(booking, today=None):
    """What a "remind them to return it" does to the loan: keeps it going for a while.

    A reminded borrower still holds the thing, so it must not read as free to the next
    person. The loan is lent again **from today**: for the shortest fixed length of the
    collection that governs it (a library that lends by the day gives 1, by the week 7),
    or ``OVERDUE_EXTENSION_DAYS`` when it has none. The pickup and return weekdays and the
    closures are **not** applied: this is a decision of whoever lends, not a request.

    Only over free days. Under the lock the requests take on the thing, the stretch from
    today to the new end is judged like any request (the booking itself aside, with the
    thing's units and the booking's quantity) and, if it meets another live request, is
    shortened a day at a time to the last end that fits; if not even one day fits, the
    loan is left as it was. Nothing is ever cancelled or touched but this booking.

    Returns ``(extended_to, cut_short)``: the new end date (``None`` when nothing was
    extended) and whether it came out shorter than wanted, or not at all.
    """
    today = today or timezone.localdate()
    with transaction.atomic():
        thing = Thing.objects.select_for_update().get(code=booking.thing_code_id)
        collection = resolve_rental_collection(thing)
        lengths = collection.rental_durations if collection else []
        wanted = today + timedelta(days=min(lengths) if lengths else OVERDUE_EXTENSION_DAYS)
        new_end = wanted
        while new_end > today and BookingPeriod.has_overlap(
            thing.code,
            today,
            new_end,
            exclude_booking_code=booking.code,
            units=thing.units,
            quantity=booking.quantity,
        ):
            new_end -= timedelta(days=1)
        if new_end <= today:
            return None, True
        BookingPeriod.objects.filter(code=booking.code).update(end_date=new_end)
    return new_end, new_end < wanted


def request_standard_booking(thing, requester, collection_code=None):
    """GIFT/SELL — no dates; single-use things flip to TAKEN to block other requests."""
    # ``locked`` is the row read under ``select_for_update`` — fresh, but with no
    # collections prefetched. The caller's ``thing`` is kept for the notices: the
    # view loaded it with its collections manager-ready, so fanning the request
    # out to the whole team (``thing.managers()``) costs no query per collection.
    require_a_seat(thing, requester)
    with transaction.atomic():
        locked = Thing.objects.select_for_update().get(code=thing.code)

        if not locked.is_endless and locked.status != Thing.Status.ACTIVE:
            raise BookingRequestError(
                "Thing is not available for reservation", code="not_available"
            )

        if BookingPeriod.objects.filter(
            thing_code=locked,
            requester_code=requester,
            status=BookingPeriod.Status.PENDING,
        ).exists():
            raise BookingRequestError(
                "You already have a pending request for this thing", code="already_requested"
            )

        booking = BookingPeriod.objects.create(
            thing_code=locked,
            thing_type=locked.type,
            deposit_amount=locked.deposit,
            requester_code=requester,
            requester_email=requester.email,
            owner_code=locked.owner,
        )

        if not locked.is_endless:
            locked.status = Thing.Status.TAKEN
            locked.save(update_fields=["status"])

    send_booking_request_notifications(requester, thing, booking, collection_code)
    return booking


def request_order(
    thing, requester, day, quantity=1, note="", collection_code=None, contact_phone=""
):
    """ORDER_THING — ask a studio for ``quantity`` of a thing for ``day``, with a note.

    The order is a PENDING ``BookingPeriod`` (``start_date`` = ``day``, ``end_date``
    the day after, so every reader by date sees one day) decided like a SELL request
    (``finalize_booking_decision``). The thing never changes status and orders never
    clash with each other: two people may order the same thing for the same day.

    Refused, each with its code: not a member of the group (403 ``not_a_member``); a
    quantity outside 1 to the thing's ``order_max_quantity`` (400 ``quantity_invalid``);
    a day before ``today + order_notice_days`` (400 ``order_too_soon``) or more than
    ``ORDER_HORIZON_DAYS`` ahead (400 ``order_too_far``); a day inside the thing's
    pause (409 ``thing_paused``); and a second pending order of the same person for the
    same thing (409 ``already_requested``). Judged under the thing's lock.

    ``contact_phone`` is what the view passes when the studio asks for one (it has
    refused an empty one already): kept **sealed**, like a reservation's, in the same
    column, so it is served only to whoever manages the order, blank from the day after
    (``end_date`` is the day after the order) and emptied for good by
    ``purge_expired_data``. Nothing is kept when none comes.
    """
    require_a_seat(thing, requester)
    today = timezone.localdate()
    with transaction.atomic():
        locked = Thing.objects.select_for_update().get(code=thing.code)

        if quantity is None or not 1 <= quantity <= locked.order_max_quantity:
            raise BookingRequestError(
                f"Ask for between 1 and {locked.order_max_quantity}.",
                code="quantity_invalid",
                params={"max": locked.order_max_quantity},
            )
        if day < today + timedelta(days=locked.order_notice_days):
            raise BookingRequestError(
                f"Order this at least {locked.order_notice_days} days ahead.",
                code="order_too_soon",
                params={"days": locked.order_notice_days},
            )
        if day > today + timedelta(days=ORDER_HORIZON_DAYS):
            raise BookingRequestError(
                "Orders can be placed at most a year ahead.", code="order_too_far"
            )
        if locked.pause_overlaps(day, day + timedelta(days=1)):
            raise _thing_paused()
        if BookingPeriod.objects.filter(
            thing_code=locked,
            requester_code=requester,
            status=BookingPeriod.Status.PENDING,
        ).exists():
            raise BookingRequestError(
                "You already have a pending request for this thing",
                status_code=409,
                code="already_requested",
            )

        booking = BookingPeriod.objects.create(
            thing_code=locked,
            thing_type=locked.type,
            requester_code=requester,
            requester_email=requester.email,
            owner_code=locked.owner,
            start_date=day,
            end_date=day + timedelta(days=1),
            quantity=quantity,
            project_note=note or "",
            contact_phone=seal_phone(contact_phone) if contact_phone else "",
        )

    send_booking_request_notifications(requester, thing, booking, collection_code)
    return booking


def cancel_order(booking, by_user):
    """Cancel an **accepted** order before its day — allowed to whoever ordered and to
    whoever manages the thing (``Thing.can_manage``). The side that did not cancel is
    told (an ``ORDER_CANCELLED`` notice and an email): the requester when the team
    cancelled, every manager bar the one who cancelled either way.

    A pending order is cancelled by its requester through ``cancel_booking``, like any
    request; this is the one shape a team member may cancel as well.

    Raises ``BookingRequestError``: 403 ``order_cancel_forbidden`` for anyone else, 400
    ``order_day_reached`` on the day itself or after it, 400 ``order_inactive`` when
    it is no longer accepted (checked again under the row's lock). Returns the booking.
    """
    thing = booking.thing_code
    if booking.thing_type not in ORDER_TYPES:
        raise BookingRequestError("Not an order.")
    if by_user.code != booking.requester_code_id and not thing.can_manage(by_user.code):
        raise BookingRequestError(
            "You can't cancel this order.", status_code=403, code="order_cancel_forbidden"
        )
    if booking.start_date <= timezone.localdate():
        raise BookingRequestError(
            "An order can only be cancelled before its day.", code="order_day_reached"
        )
    with transaction.atomic():
        locked = BookingPeriod.objects.select_for_update().get(code=booking.code)
        if locked.status != BookingPeriod.Status.ACCEPTED:
            raise BookingRequestError("This order is no longer active.", code="order_inactive")
        locked.cancel()

    _notify_order_cancelled(locked, thing, by_user)
    return locked


def _notify_order_cancelled(booking, thing, by_user):
    """Tell everyone on the other side of an order that it is off: the requester (unless
    they cancelled it) and every manager of the thing bar whoever cancelled. Each gets
    an ``ORDER_CANCELLED`` notice and an email; ``other_name`` is always whoever
    cancelled, and ``cancelled_by_team`` is true only on the requester's copy."""
    from core.services.email_service import send_order_cancelled_email

    requester_id = booking.requester_code_id
    recipients = {}
    if by_user.code != requester_id:
        recipients[requester_id] = (booking.requester_code, booking.requester_email)
    for manager in thing.managers():
        if manager.code not in (by_user.code, requester_id):
            recipients.setdefault(manager.code, (manager, manager.email))

    collection = resolve_request_collection(thing)
    payload = {
        "thing_headline": thing.headline,
        "other_name": by_user.name,
        "booking_code": booking.code,
        "thing_code": thing.code,
        "collection_code": collection.code if collection else "",
        **_when_payload(booking),
    }
    if booking.quantity > 1:
        payload["quantity"] = booking.quantity
    for code, (user, email) in recipients.items():
        to_requester = code == requester_id
        InAppNotification.objects.create(
            user=user,
            type=InAppNotification.Type.ORDER_CANCELLED,
            payload={**payload, "cancelled_by_team": to_requester},
        )
        if email:
            send_order_cancelled_email(
                email, by_user.name, thing, booking, to_requester=to_requester
            )


def send_booking_request_notifications(requester, thing, booking, collection_code=None):
    """Fan out a hold request: to each manager an email with their own
    accept/reject links and an in-app notification, the requester's
    confirmation, and a HOLD_REQUESTED event.

    A hold request is a question put to the whole team that can answer it —
    ``thing.managers()``: the thing's owner plus the curators of every
    PROPRIETARY collection it sits in, all of whom may decide (``can_manage``).
    Each gets a BOOKING_REQUESTED notice and an email, **except the requester**:
    a co-curator who asks for a thing is not warned about their own request.
    ``thing`` should be the caller's prefetched instance
    (``managers_ready_collections``), not a freshly locked one, or the fan-out
    pays a query per collection.

    **Every manager's email carries their own RSVP pair**, minted to them
    (``RSVP.create_booking_pair(booking, manager)``): using the link signs the
    decision as whoever it was minted to (``VerifyLinkView``), and the RSVPs
    are all deleted once anyone decides. A shared pair would make the decision
    the founder's whoever pressed it."""
    from core.services.email_service import (
        send_booking_confirmation_email,
        send_booking_request_email,
    )

    managers = [manager for manager in thing.managers() if manager.code != requester.code]
    for manager in managers:
        if not manager.email:
            continue
        rsvp_accept, rsvp_reject = RSVP.create_booking_pair(booking, manager)
        send_booking_request_email(
            requester,
            thing,
            booking,
            manager.email,
            rsvp_accept.action_link(),
            rsvp_reject.action_link(),
        )
    # Resolved before the requester's confirmation so that email can carry the
    # owner's email_note for the group the request was actually made through —
    # the one the member was browsing is the one whose note the request page
    # showed them.
    collection = resolve_request_collection(thing, collection_code, requester)
    send_booking_confirmation_email(requester, thing, booking, collection, informed=len(managers))
    payload = {
        "thing_headline": thing.headline,
        "requester_name": requester.display_name,
        # The codes let the inbox deep-link the request, show it on its own
        # collection's page, and drop it once the owner has decided.
        "booking_code": booking.code,
        "thing_code": thing.code,
        "collection_code": collection.code if collection else "",
    }
    if booking.quantity > 1:
        payload["quantity"] = booking.quantity
    # A loan or rental asks for dates, an order for a day: the inbox says which,
    # under the body, the way a reservation notice does. GIFT/SELL carry none.
    payload.update(_when_payload(booking))
    for manager in managers:
        InAppNotification.objects.create(
            user=manager,
            type=InAppNotification.Type.BOOKING_REQUESTED,
            payload=payload,
        )
    Event.log(
        Event.Kind.HOLD_REQUESTED,
        actor=requester,
        thing=thing,
        thing_type=booking.thing_type,
    )


# ── On-site reservations (RESERVE_THING) ──────────────────────────────────
# A different shape from every other booking: **auto-confirmed**. There is no
# owner accept/reject step, so the booking is created straight to ACCEPTED, no
# RSVP pair is minted, and no ThingTransfer is written (the thing is used on the
# owner's premises and never leaves). Both parties are emailed at once. Either
# of them may later cancel a reservation that has not started.


def resolve_reservations_collection(thing, collection_code=None):
    """The reservations collection a RESERVE request is made through.

    Prefers the collection named in the request (``collection_code`` — the SPA
    passes it); otherwise the thing's first reservations collection. Every
    collection a RESERVE thing lives in is a reservations collection (the
    allowlist rule), so the fallback is just "the first one". Returns ``None``
    only for a RESERVE thing that sits in no reservations collection at all — a
    misconfiguration the caller turns into a refusal.
    """
    collections = list(thing.collections.all())
    code = (collection_code or "").strip()
    if code:
        for collection in collections:
            if collection.code == code and collection.is_reservations_collection():
                return collection
    for collection in collections:
        if collection.is_reservations_collection():
            return collection
    return None


def request_reservation(
    thing,
    requester,
    owner_email,
    start_date,
    duration_days=None,
    project_note="",
    collection_code=None,
    *,
    start_time=None,
    end_time=None,
    contact_phone="",
):
    """RESERVE_THING — create an auto-confirmed on-site reservation.

    Two shapes, chosen by ``rc.is_hourly_reservations()`` — never both at once:
    a **DAY**-unit collection takes ``duration_days`` (the original shape,
    unchanged); an **HOUR**-unit one takes ``start_time``/``end_time`` instead,
    and the stored booking still gets ``end_date = start_date + 1`` — never a
    date range — so every date-only consumer downstream (reminders,
    ``close_transfers``, the calendar export's date filter) keeps working
    without change; only ``has_overlap`` is told about the hours.

    Raises ``BookingRequestError`` on any rule failure (403 not a member, 400 a
    reservation-rule violation, 409 a clash). On success the booking is already
    ``ACCEPTED``; both the requester and the owner are emailed and the owner
    gets an in-app notice.
    """
    rc = resolve_reservations_collection(thing, collection_code)
    if rc is None:
        raise BookingRequestError("This thing is not in a reservations collection.")

    if not rc.is_invited(requester.code):
        raise BookingRequestError(
            "You need to be a member of this group to reserve.",
            status_code=403,
            code="not_a_member",
        )

    if rc.is_hourly_reservations():
        if start_time is None or end_time is None:
            raise BookingRequestError(
                "This space is booked by the hour — pick a start and end time.",
                code="reservation_needs_times",
            )
        violation = rc.reservation_hour_violation(start_date, start_time, end_time, thing=thing)
        if violation:
            raise BookingRequestError(violation)
        end_date = start_date + timedelta(days=1)
    else:
        if duration_days is None:
            raise BookingRequestError(
                "This space is booked by the day — pick a length in days.",
                code="reservation_needs_days",
            )
        # reservation_violation covers duration, the every-day-open-weekday rule
        # AND the collection's "how far ahead" horizon — one backstop.
        violation = rc.reservation_violation(start_date, duration_days, thing=thing)
        if violation:
            raise BookingRequestError(violation)
        end_date = start_date + timedelta(days=duration_days)
        start_time = None
        end_time = None

    with transaction.atomic():
        locked = Thing.objects.select_for_update().get(code=thing.code)
        if locked.pause_overlaps(start_date, end_date):
            raise _thing_paused()
        if rc.active_reservation_count(requester.code) >= rc.reservation_max_active_per_member:
            raise BookingRequestError(
                "You've reached the maximum number of active reservations for this space.",
                code="reservation_max_active",
                params={"max": rc.reservation_max_active_per_member},
            )
        if locked.units > 1 and BookingPeriod.has_overlap(
            thing.code,
            start_date,
            end_date,
            start_time=start_time,
            end_time=end_time,
            requester_code=requester.code,
        ):
            # A person takes one unit at a time: otherwise one of them could hold all.
            raise BookingRequestError(
                "You already have a booking of this at that time.",
                status_code=409,
                code="reservation_one_per_person",
            )
        if BookingPeriod.has_overlap(
            thing.code,
            start_date,
            end_date,
            start_time=start_time,
            end_time=end_time,
            units=locked.units,
        ):
            clash_message = (
                "That time is already taken." if start_time else "Those dates are already taken."
            )
            raise BookingRequestError(
                clash_message,
                status_code=409,
                code="time_taken" if start_time else "dates_taken",
            )
        booking = BookingPeriod.objects.create(
            thing_code=thing,
            thing_type=thing.type,
            requester_code=requester,
            requester_email=requester.email,
            owner_code=thing.owner,
            start_date=start_date,
            end_date=end_date,
            start_time=start_time,
            end_time=end_time,
            project_note=project_note or "",
            # Kept only when the group asked for it (a number nobody was told would
            # be stored is not stored), and sealed: never readable in the column.
            contact_phone=seal_phone(contact_phone) if rc.reservation_asks_phone else "",
            status=BookingPeriod.Status.ACCEPTED,
        )

    _send_reservation_notifications(requester, thing, booking, owner_email, rc)
    return booking


def _send_reservation_notifications(requester, thing, booking, owner_email, collection):
    """Fan out a confirmed reservation: the requester's confirmation, and — to
    **every manager** of the thing (owner + the reservations collection's
    co-curators, ``Thing.managers``), minus the requester if they are one — the
    notice email + in-app record. Plus the request→accept event pair (the
    funnel is instant here).

    ``owner_email`` is the view's pre-validated ``thing.owner`` address; the
    owner is one of the managers below and is reached there at their own.
    """
    from core.services.email_service import (
        send_reservation_confirmed_email,
        send_reservation_notice_email,
    )

    send_reservation_confirmed_email(requester, thing, booking, collection)

    if booking.thing_type == Thing.Type.ASSET_THING:
        # A shared thing's booking takes the stretch from the whole group: everyone with
        # a seat is told, the team included, in place of the team's own notice.
        _tell_the_pool(thing, booking, requester, InAppNotification.Type.ASSET_BOOKED)
        Event.log(
            Event.Kind.HOLD_REQUESTED, actor=requester, thing=thing, thing_type=booking.thing_type
        )
        Event.log(
            Event.Kind.HOLD_ACCEPTED, actor=requester, thing=thing, thing_type=booking.thing_type
        )
        return

    payload = {
        "thing_headline": thing.headline,
        "requester_name": requester.display_name,
        "start_date": str(booking.start_date),
        "end_date": str(booking.end_date),
        "start_time": booking.start_time.strftime("%H:%M") if booking.start_time else None,
        "end_time": booking.end_time.strftime("%H:%M") if booking.end_time else None,
        "booking_code": booking.code,
        "thing_code": thing.code,
        "collection_code": collection.code if collection else "",
    }
    for curator in thing.managers():
        if curator.code == requester.code:
            continue
        if curator.email:
            send_reservation_notice_email(curator.email, requester, thing, booking, collection)
        InAppNotification.objects.create(
            user=curator,
            type=InAppNotification.Type.RESERVATION_MADE,
            payload=payload,
        )

    Event.log(
        Event.Kind.HOLD_REQUESTED, actor=requester, thing=thing, thing_type=booking.thing_type
    )
    Event.log(Event.Kind.HOLD_ACCEPTED, actor=requester, thing=thing, thing_type=booking.thing_type)


def _tell_the_pool(thing, booking, actor, kind, skip=()):
    """Tell a shared thing's whole group that ``actor`` booked a stretch (``ASSET_BOOKED``)
    or cancelled one (``ASSET_FREED``): everyone with a seat in the pool but ``actor`` and
    the codes in ``skip`` (whoever already has a notice of their own about it).

    One pass for the group: the in-app records in a single insert, the emails in one
    send after the transaction commits, composed once per language and sent off the
    request (``send_in_background``): one send per member would otherwise hold it. The
    notice names the thing and the stretch and links to the thing — never the booking's
    note or any contact detail, which are for the team.

    At most ``POOL_GROUP_EMAILS_PER_DAY`` such sends a day are charged to ``actor`` in
    one pool, bookings and cancellations alike (a cession's or a freed request's
    ``ASSET_BOOKED`` too); past them the notices are still written and no email goes.
    """
    from core.services.email_service import send_asset_group_email, send_in_background

    members, pool = pool_group(thing)
    left_out = {actor.code, *skip}
    group = [u for u in members if u.code not in left_out]
    if not group:
        return
    payload = {
        "thing_headline": thing.headline,
        "start_date": str(booking.start_date),
        "end_date": str(booking.end_date),
        "start_time": booking.start_time.strftime("%H:%M") if booking.start_time else None,
        "end_time": booking.end_time.strftime("%H:%M") if booking.end_time else None,
        "thing_code": thing.code,
        "collection_code": pool.code,
    }
    # Bare name: the notice and the email cover an unset one ("a member").
    if kind == InAppNotification.Type.ASSET_BOOKED:
        payload["requester_name"] = actor.name
    else:
        payload["other_name"] = actor.name
    InAppNotification.objects.bulk_create(
        [InAppNotification(user=u, type=kind, payload=payload) for u in group]
    )
    emails = [u.email for u in group if u.email]
    if emails:
        booked = kind == InAppNotification.Type.ASSET_BOOKED

        def send():
            # Counted when the send is scheduled, after the commit, so a booking
            # that rolled back costs nothing (POOL_GROUP_EMAILS_PER_DAY).
            if not _claim_pool_email(actor.code, pool.code):
                logger.info("Pool %s: daily group emails of one member reached", pool.code)
                return
            send_in_background(
                send_asset_group_email, emails, booked, actor.name, thing, booking, pool
            )

        transaction.on_commit(send)


def cancel_reservation(booking, by_user):
    """Cancel a not-yet-started reservation — a shed's or a shared thing's
    (``SELF_BOOKED_TYPES``) — allowed to the **requester, or any curator** of the
    collection (owner or co-curator, rule 4; 2026-09). Frees the slot and tells
    everyone who wasn't the one to cancel.

    A shared thing's booking may have a request waiting to have it given up. With the
    booking gone, that request is answered here, in the same transaction: its stretch
    becomes the asker's (``ACCEPTED``, outcome ``"freed"``) when it is free and has not
    started, and lapses (``EXPIRED``) otherwise. Locks the thing first, then the
    booking, then the requests in code order, like ``cede_booking``.

    Raises ``BookingRequestError`` (403 wrong person, 400 nothing to cancel /
    already started / not a reservation). Returns the booking on success.
    """
    thing = booking.thing_code
    if booking.thing_type not in SELF_BOOKED_TYPES:
        raise BookingRequestError("Not a reservation.")
    if by_user.code != booking.requester_code_id and not thing.can_manage(by_user.code):
        raise BookingRequestError(
            "You can't cancel this reservation.", status_code=403, code="cancel_forbidden"
        )
    now = timezone.localtime()
    if booking.start_date and booking.start_date < now.date():
        raise BookingRequestError(
            "This reservation has already started.", code="reservation_started"
        )
    # An HOUR-unit reservation starts at its time, not at midnight: cancelling
    # this morning's slot this afternoon would free, and announce, something
    # that already happened. Same "current minute has not begun" rule as a
    # request (`reservation_hour_violation`).
    if (
        booking.start_time is not None
        and booking.start_date == now.date()
        and booking.start_time.hour * 60 + booking.start_time.minute < now.hour * 60 + now.minute
    ):
        raise BookingRequestError(
            "This reservation has already started.", code="reservation_started"
        )

    is_asset = booking.thing_type == Thing.Type.ASSET_THING
    answered = []  # (request code, outcome, asker) of the requests to give it up
    with transaction.atomic():
        if is_asset:
            locked_thing = Thing.objects.select_for_update().get(code=thing.code)
        locked = BookingPeriod.objects.select_for_update().get(code=booking.code)
        if locked.status != BookingPeriod.Status.ACCEPTED:
            raise BookingRequestError(
                "This reservation is no longer active.", code="reservation_inactive"
            )
        locked.status = BookingPeriod.Status.CANCELLED
        locked.save(update_fields=["status"])
        if is_asset:
            answered = _answer_requests_for_cancelled(locked_thing, locked)

    # Whoever the stretch went to hears it is theirs, not that it is free again.
    freed_askers = tuple(asker for _, outcome, asker in answered if outcome == "freed")
    _notify_reservation_cancelled(booking, thing, by_user, freed_askers=freed_askers)
    for code, outcome, _ in answered:
        request = BookingPeriod.objects.select_related(
            "thing_code", "requester_code", "displaces__requester_code"
        ).get(code=code)
        _settle_cede_request(request)
        notify_cede_outcome(request, outcome)
    return locked


def _answer_requests_for_cancelled(thing, held):
    """The requests waiting to have ``held`` given up, now that it is cancelled: each one
    whose stretch is free and has not started becomes the asker's booking (``"freed"``),
    like a booking made on a free stretch; any other lapses (``"expired"``). Called
    under the lock of ``thing`` and of ``held``; ``displaces`` stays as history."""
    now = _naive_now()
    answered = []
    waiting = (
        BookingPeriod.objects.select_for_update()
        .filter(displaces=held, status=BookingPeriod.Status.PENDING)
        .order_by("code")
    )
    for request in waiting:
        if request.span()[0] <= now or _stretch_taken(thing, request, held):
            request.expire()
            answered.append((request.code, "expired", request.requester_code_id))
        else:
            request.status = BookingPeriod.Status.ACCEPTED
            request.save(update_fields=["status"])
            answered.append((request.code, "freed", request.requester_code_id))
    return answered


def _notify_reservation_cancelled(booking, thing, by_user, freed_askers=()):
    """Tell the member (unless they cancelled) and every curator (bar whoever
    cancelled) that the slot is free again. `other_name` is always the person
    who actually cancelled, so the copy — "{other} cancelled a reservation of
    {thing}" — is true for every reader.

    Whoever cancelled gets their own confirmation too — an email and, since
    2026-09-29, an in-app record of their own: the reservation's whole story
    lives in the inbox, and theirs stopped at the confirmation, with no trace
    that they were the one who ended it.

    ``freed_askers``: on a shared thing, whoever asked to have this booking given up and
    now has the stretch (``"freed"``). They get their own "it's yours" instead of the
    group's "free again", which would be untrue for them."""
    from core.services.email_service import (
        send_reservation_cancel_confirmation_email,
        send_reservation_cancelled_email,
    )

    requester_id = booking.requester_code_id

    recipients = {}  # code -> (User, email)
    if by_user.code != requester_id:
        recipients[requester_id] = (booking.requester_code, booking.requester_email)
    is_asset = booking.thing_type == Thing.Type.ASSET_THING
    if not is_asset:
        # A shared thing tells the whole group instead (below), the team included.
        for curator in thing.managers():
            if curator.code != by_user.code:
                recipients.setdefault(curator.code, (curator, curator.email))

    # Bare name: the email's `_member_name` and the frontend's
    # `common.aMember` cover an unset name.
    payload = {
        "thing_headline": thing.headline,
        "other_name": by_user.name,
        "start_date": str(booking.start_date),
        "end_date": str(booking.end_date),
        "start_time": booking.start_time.strftime("%H:%M") if booking.start_time else None,
        "end_time": booking.end_time.strftime("%H:%M") if booking.end_time else None,
        "thing_code": thing.code,
    }
    for code, (user, email) in recipients.items():
        to_the_member = code == requester_id
        InAppNotification.objects.create(
            user=user,
            type=InAppNotification.Type.RESERVATION_CANCELLED,
            payload={**payload, "cancelled_by_owner": to_the_member},
        )
        if email:
            send_reservation_cancelled_email(
                email, by_user.name, thing, booking, cancelled_by_owner=to_the_member
            )

    if is_asset:
        # The stretch is free again for everyone else in the pool; whoever held it has
        # their own notice above (when someone else cancelled), never both.
        _tell_the_pool(
            thing,
            booking,
            by_user,
            InAppNotification.Type.ASSET_FREED,
            skip=(requester_id, *freed_askers),
        )

    # The one recipient the loop above never reaches, by construction — a
    # confirmation, not the "somebody else acted" notice the others get. The
    # record says so in its own words (`by_you`), and names whose reservation
    # it was when the canceller is a curator, not the member.
    is_own_reservation = by_user.code == requester_id
    self_payload = {**payload, "by_you": True}
    if not is_own_reservation:
        self_payload["member_name"] = booking.requester_code.name
    InAppNotification.objects.create(
        user=by_user,
        type=InAppNotification.Type.RESERVATION_CANCELLED,
        payload=self_payload,
    )
    if by_user.email:
        send_reservation_cancel_confirmation_email(
            by_user.email,
            thing,
            booking,
            is_own_reservation=is_own_reservation,
            member_name=None if is_own_reservation else booking.requester_code.name,
        )


# ── Shared things (ASSET_THING) ───────────────────────────────────────────
# A pool's things: booked by the member who uses them, ACCEPTED at once when the
# stretch is free, like a shed's reservation, but with each thing's own rules and no
# opening hours. A stretch is whole days (``asset_unit`` DAY) or date-time to date-time
# on a 30-minute grid (HOUR), and may run across midnight (``booking_span``).

ASSET_GRID_MINUTES = 30


def _naive_now():
    return timezone.localtime().replace(tzinfo=None, second=0, microsecond=0)


def asset_request_violation(thing, start, end, now=None):
    """The coded refusal of a stretch ``[start, end)`` of a shared thing, by the thing's
    own rules, or ``None``. ``start``/``end`` are naive local ``datetime``s; for a thing
    booked by days they are midnights (``end`` the day it is free again).

    Too short or too long (400 ``asset_length`` ``{min, max, unit}``, in days or
    minutes), off the 30-minute grid (400 ``asset_off_grid``, HOUR only), starting
    before ``now + asset_notice_hours`` (400 ``asset_too_soon`` ``{hours}``; by days,
    the day the notice ends on is the first one) or after ``today + asset_horizon_days``
    (400 ``asset_too_far`` ``{days}``).
    """
    now = now or _naive_now()
    by_hour = thing.asset_unit == Thing.AssetUnit.HOUR
    # By the day a stretch is whole days: a time other than midnight is off its grid
    # too, rather than compared with and then dropped when the days are stored.
    if not by_hour and (start.time() != time.min or end.time() != time.min):
        return BookingRequestError("Book whole days: no time of day.", code="asset_off_grid")
    if by_hour and (
        start.minute % ASSET_GRID_MINUTES
        or end.minute % ASSET_GRID_MINUTES
        or start.second
        or end.second
    ):
        return BookingRequestError(
            "Book on the half hour: starts and ends at :00 or :30.", code="asset_off_grid"
        )
    length = (
        int((end - start).total_seconds() // 60) if by_hour else (end.date() - start.date()).days
    )
    if not thing.asset_min <= length <= thing.asset_max:
        return BookingRequestError(
            "That length isn't allowed for this thing.",
            code="asset_length",
            params={"min": thing.asset_min, "max": thing.asset_max, "unit": thing.asset_unit},
        )
    earliest = now + timedelta(hours=thing.asset_notice_hours)
    if (start < earliest) if by_hour else (start.date() < earliest.date()):
        return BookingRequestError(
            f"Book it at least {thing.asset_notice_hours} hours ahead.",
            code="asset_too_soon",
            params={"hours": thing.asset_notice_hours},
        )
    if start.date() > now.date() + timedelta(days=thing.asset_horizon_days):
        return BookingRequestError(
            f"It can be booked at most {thing.asset_horizon_days} days ahead.",
            code="asset_too_far",
            params={"days": thing.asset_horizon_days},
        )
    return None


def asset_row_fields(thing, start, end):
    """The ``BookingPeriod`` columns of a stretch of a shared thing: whole days without
    hours, or ``start_date`` + ``start_time`` and ``end_date`` (the day after the one the
    stretch ends on) + ``end_time`` — so that ``booking_span`` gives the stretch back."""
    if thing.asset_unit == Thing.AssetUnit.DAY:
        return {
            "start_date": start.date(),
            "end_date": end.date(),
            "start_time": None,
            "end_time": None,
        }
    return {
        "start_date": start.date(),
        "start_time": start.time(),
        "end_date": end.date() + timedelta(days=1),
        "end_time": end.time(),
    }


def asset_overlaps(thing_code, start, end):
    """The live bookings of a shared thing whose stretch overlaps ``[start, end)``: every
    ACCEPTED one and every PENDING one, which the caller tells apart."""
    rows = BookingPeriod.objects.filter(
        thing_code=thing_code,
        status__in=[BookingPeriod.Status.PENDING, BookingPeriod.Status.ACCEPTED],
        start_date__lte=end.date(),
        end_date__gt=start.date() - timedelta(days=1),
    ).select_related("requester_code", "displaces")
    return [row for row in rows if spans_overlap(row.span(), (start, end))]


def request_asset_booking(thing, requester, start, end, note="", collection_code=None):
    """ASSET_THING — book a stretch ``[start, end)`` of a shared thing.

    Refused, each with its code: not a member (403 ``not_a_member``); the thing's own
    rules (``asset_request_violation``); a stretch in the thing's pause (409
    ``thing_paused``); one that overlaps a booking of the requester's own (409
    ``asset_own_overlap``) or the bookings of two or more others (409
    ``asset_overlaps_many``). A stretch that overlaps **one** other member's booking
    becomes a **request to give it up**: a PENDING booking with ``displaces`` set,
    told to whoever holds it (``notify_cede_request``) — unless that booking already
    has one waiting (409 ``asset_cede_pending``). A free one is created **ACCEPTED** at
    once and told like a shed's reservation (the requester's confirmation, the team's
    notice). All of it under the thing's lock, like ``request_reservation``.

    A waiting request that can no longer be answered (``cede_request_lapsed``: the
    booking it asks for has started, gone or stopped holding) keeps nothing: it lapses
    here, before any of the checks, and whoever asked is told, so the stretch is not
    held until the daily ``expire_bookings``.
    """
    require_a_seat(thing, requester)
    violation = asset_request_violation(thing, start, end)
    if violation:
        raise violation
    collection = resolve_request_collection(thing, collection_code, requester)
    with transaction.atomic():
        locked = Thing.objects.select_for_update().get(code=thing.code)
        pause = locked.pause_period()
        if pause is not None and spans_overlap(pause.span(), (start, end)):
            raise _thing_paused()
        clashes = asset_overlaps(locked.code, start, end)
        lapsed = [
            row
            for row in clashes
            if row.status == BookingPeriod.Status.PENDING and row.cede_request_lapsed()
        ]
        for row in lapsed:
            row.expire()
        clashes = [row for row in clashes if row not in lapsed]
        if any(row.requester_code_id == requester.code for row in clashes):
            raise BookingRequestError(
                "You already have a booking of this at that time.",
                status_code=409,
                code="asset_own_overlap",
            )
        # A waiting request to give a booking up keeps its whole stretch while it waits:
        # booking under it would leave two bookings on top of each other if it is ceded.
        if any(row.status == BookingPeriod.Status.PENDING for row in clashes):
            raise BookingRequestError(
                "Someone has already asked for that stretch: wait for the answer.",
                status_code=409,
                code="asset_cede_pending",
            )
        held = [row for row in clashes if row.status == BookingPeriod.Status.ACCEPTED]
        if len(held) > 1:
            raise BookingRequestError(
                "That stretch overlaps several bookings: choose one that overlaps only one.",
                status_code=409,
                code="asset_overlaps_many",
            )
        if held:
            (displaced,) = held
            if displaced.cede_requests.filter(status=BookingPeriod.Status.PENDING).exists():
                raise BookingRequestError(
                    "Someone has already asked for that stretch: wait for the answer.",
                    status_code=409,
                    code="asset_cede_pending",
                )
            request = BookingPeriod.objects.create(
                thing_code=locked,
                thing_type=locked.type,
                requester_code=requester,
                requester_email=requester.email,
                owner_code=locked.owner,
                project_note=note or "",
                displaces=displaced,
                **asset_row_fields(locked, start, end),
            )
        else:
            request = None
            booking = BookingPeriod.objects.create(
                thing_code=locked,
                thing_type=locked.type,
                requester_code=requester,
                requester_email=requester.email,
                owner_code=locked.owner,
                project_note=note or "",
                status=BookingPeriod.Status.ACCEPTED,
                **asset_row_fields(locked, start, end),
            )
    _tell_lapsed_requests(lapsed)
    if request is not None:
        notify_cede_request(request, collection)
        return request
    _send_reservation_notifications(requester, thing, booking, thing.owner.email, collection)
    return booking


def _tell_lapsed_requests(lapsed):
    """Whoever asked for each request that lapsed on the way to a new booking hears so,
    and the holder's links and notice go."""
    for row in lapsed:
        request = BookingPeriod.objects.select_related(
            "thing_code", "requester_code", "displaces__requester_code"
        ).get(code=row.code)
        _settle_cede_request(request)
        notify_cede_outcome(request, "expired")


def _holds_asset_stretch(period, now):
    """Whether a blocked row of a shared thing takes its stretch: an ACCEPTED booking
    always, a pending request to give one up until it lapses."""
    status = getattr(period, "status", BookingPeriod.Status.ACCEPTED)
    if status == BookingPeriod.Status.ACCEPTED:
        return True
    return status == BookingPeriod.Status.PENDING and not period.cede_request_lapsed(now)


def compute_asset_availability(thing, blocked_periods, now=None):
    """``(available_today, next_available)`` of a shared thing: the first day, from the
    thing's notice to its horizon, with room for its shortest booking — a free whole day
    when it goes by days, a free stretch of ``asset_min`` minutes starting on the
    half-hour grid when it goes by hours. ACCEPTED bookings and the pause hold it, and so
    does a pending request to give one up while it can still be answered: it keeps its
    whole stretch, as ``request_asset_booking`` does, so the card never offers a stretch
    the request would refuse. One that can no longer be answered
    (``cede_request_lapsed``) holds nothing. ``blocked_periods`` should come with
    ``displaces`` already joined, or each pending row reads it with a query."""
    now = now or _naive_now()
    today = now.date()
    spans = [
        p.span()
        for p in blocked_periods
        if p.start_date and p.end_date and _holds_asset_stretch(p, now)
    ]
    pause = thing.pause_period(today)
    if pause is not None:
        spans.append(pause.span())
    last_day = today + timedelta(days=thing.asset_horizon_days)
    earliest = now + timedelta(hours=thing.asset_notice_hours)

    if thing.asset_unit == Thing.AssetUnit.DAY:
        day = earliest.date()
        while day <= last_day:
            begins = datetime.combine(day, time.min)
            stretch = (begins, begins + timedelta(days=thing.asset_min))
            if not any(spans_overlap(span, stretch) for span in spans):
                return day == today, day
            day += timedelta(days=1)
        return False, None

    grid = timedelta(minutes=ASSET_GRID_MINUTES)
    length = timedelta(minutes=thing.asset_min)
    start = datetime.combine(earliest.date(), time.min)
    while start < earliest:
        start += grid
    while start.date() <= last_day:
        stretch = (start, start + length)
        blocking = [span for span in spans if spans_overlap(span, stretch)]
        if not blocking:
            return start.date() == today, start.date()
        # Jump past what blocks, back onto the grid.
        start = max(span[1] for span in blocking)
        midnight = datetime.combine(start.date(), time.min)
        steps = -(-(start - midnight) // grid)
        start = midnight + steps * grid
    return False, None


# ── Asking someone to give up a booking (ASSET_THING) ─────────────────────


def notify_cede_request(request, collection=None):
    """Ask the holder of the booking ``request`` displaces to give it up: an email with
    their own two one-click links (``ASSET_CEDE`` / ``ASSET_KEEP``, which only act on a
    POST) and a ``CEDE_REQUESTED`` notice. Nobody else is told: it is between the two."""
    from core.services.email_service import send_cede_request_email

    held = request.displaces
    holder = held.requester_code
    thing = request.thing_code
    cede = RSVP.create_for_booking(RSVP.Action.ASSET_CEDE, request, holder)
    keep = RSVP.create_for_booking(RSVP.Action.ASSET_KEEP, request, holder)
    if holder.email:
        send_cede_request_email(
            holder.email,
            request.requester_code,
            thing,
            request,
            held,
            cede.action_link(),
            keep.action_link(),
        )
    payload = {
        "thing_headline": thing.headline,
        "requester_name": request.requester_code.name,
        "booking_code": request.code,
        "displaces_code": held.code,
        "thing_code": thing.code,
        "collection_code": collection.code if collection else "",
        **_stretch_payload(request),
    }
    InAppNotification.objects.create(
        user=holder, type=InAppNotification.Type.CEDE_REQUESTED, payload=payload
    )


def _stretch_payload(booking):
    """A booking's stretch for an in-app notice: its dates and, with hours, its times."""
    return {
        "start_date": str(booking.start_date),
        "end_date": str(booking.end_date),
        "start_time": booking.start_time.strftime("%H:%M") if booking.start_time else None,
        "end_time": booking.end_time.strftime("%H:%M") if booking.end_time else None,
    }


def _locked_pair(request_code, held_code):
    """The request and the booking it displaces, locked **in code order**, so two answers
    (or an answer and a cancellation) touching the same rows never wait on each other in
    opposite orders.

    Everything that touches a pair of a request and the booking it displaces locks the
    **thing first** (``cede_booking``, ``keep_booking``, ``cancel_reservation``, the lapse
    in ``request_asset_booking`` and ``cancel_booking`` of a shared thing's request), and only
    then these rows: otherwise keeping a booking (request, then booking) and cancelling
    it (booking, then request) could each hold the row the other waits for."""
    rows = {}
    for code in sorted(c for c in (request_code, held_code) if c):
        rows[code] = BookingPeriod.objects.select_for_update().get(code=code)
    return rows[request_code], rows.get(held_code)


def _answer_guard(request, by_user):
    held = request.displaces
    if held is None or by_user.code != held.requester_code_id:
        raise BookingRequestError(
            "Only whoever holds the booking can answer.",
            status_code=403,
            code="cede_forbidden",
        )


def cede_booking(request, by_user):
    """The holder gives up their booking to whoever asked: theirs goes ``CANCELLED`` and
    the request ``ACCEPTED``, both rows locked in code order. If the booking has gone,
    stopped holding or started by then, the request lapses (``EXPIRED``) instead and
    whoever asked hears so. Returns ``"ceded"`` or ``"expired"``.

    Raises ``BookingRequestError``: 403 ``cede_forbidden`` for anyone but the holder,
    400 ``cede_not_pending`` once the request has been answered or withdrawn."""
    _answer_guard(request, by_user)
    with transaction.atomic():
        # The thing first, as a booking of it does: nothing can be booked on it while
        # the stretch changes hands. Then the two rows, in code order.
        thing = Thing.objects.select_for_update().get(code=request.thing_code_id)
        locked, held = _locked_pair(request.code, request.displaces_id)
        if locked.status != BookingPeriod.Status.PENDING:
            raise BookingRequestError(
                "This request has already been answered.", code="cede_not_pending"
            )
        if held is None or locked.cede_request_lapsed() or _stretch_taken(thing, locked, held):
            locked.expire()
            outcome = "expired"
        else:
            held.status = BookingPeriod.Status.CANCELLED
            held.save(update_fields=["status"])
            locked.status = BookingPeriod.Status.ACCEPTED
            locked.save(update_fields=["status"])
            outcome = "ceded"
    locked = BookingPeriod.objects.select_related(
        "thing_code", "requester_code", "displaces__requester_code"
    ).get(code=locked.code)
    _settle_cede_request(locked)
    notify_cede_outcome(locked, outcome)
    return outcome


def _stretch_taken(thing, request, held):
    """Whether the stretch asked for now meets something other than the booking being
    given up: another held booking, or the pause. Asking keeps a stretch, so it should
    not; if it does, the request lapses rather than leave two bookings on one stretch."""
    stretch = request.span()
    pause = thing.pause_period()
    if pause is not None and spans_overlap(pause.span(), stretch):
        return True
    return any(
        row.status == BookingPeriod.Status.ACCEPTED and row.code != held.code
        for row in asset_overlaps(thing.code, *stretch)
    )


def keep_booking(request, by_user):
    """The holder keeps their booking: the request goes ``REJECTED`` and whoever asked
    is told, kindly, to look for another stretch. Same refusals as ``cede_booking``."""
    _answer_guard(request, by_user)
    with transaction.atomic():
        # The thing first, as every path over this pair does (``_locked_pair``).
        Thing.objects.select_for_update().get(code=request.thing_code_id)
        locked, _ = _locked_pair(request.code, request.displaces_id)
        if locked.status != BookingPeriod.Status.PENDING:
            raise BookingRequestError(
                "This request has already been answered.", code="cede_not_pending"
            )
        locked.reject()
    locked = BookingPeriod.objects.select_related(
        "thing_code", "requester_code", "displaces__requester_code"
    ).get(code=locked.code)
    _settle_cede_request(locked)
    notify_cede_outcome(locked, "kept")
    return "kept"


def _settle_cede_request(request):
    """An answered request asks nothing any more: its links and the holder's notice go."""
    _delete_booking_rsvps(request.code)
    _clear_request_notifications(request)


def notify_cede_outcome(request, outcome):
    """Tell whoever asked how their request to give up a booking ended — ``ceded`` (the
    stretch is theirs), ``freed`` (the holder cancelled their booking, so the stretch is
    theirs), ``kept`` or ``expired`` — by email and a ``CEDE_ANSWERED`` notice. When it
    was ceded, the holder gets their own confirmation and the rest of the pool an
    ``ASSET_BOOKED`` notice; when it was freed, the same notice, and the holder no
    confirmation of their own (their cancellation already brought one)."""
    from core.services.email_service import send_cede_done_email, send_cede_outcome_email

    thing = request.thing_code
    held = request.displaces
    holder = held.requester_code if held else None
    holder_name = holder.name if holder else ""
    if request.requester_email:
        send_cede_outcome_email(request.requester_email, holder_name, thing, request, outcome)
    InAppNotification.objects.create(
        user=request.requester_code,
        type=InAppNotification.Type.CEDE_ANSWERED,
        payload={
            "thing_headline": thing.headline,
            "holder_name": holder_name,
            "outcome": outcome,
            "booking_code": request.code,
            "thing_code": thing.code,
            **_stretch_payload(request),
        },
    )
    if outcome not in ("ceded", "freed") or holder is None:
        return
    requester_name = request.requester_code.name
    if outcome == "ceded" and holder.email:
        send_cede_done_email(holder.email, holder_name, requester_name, thing, request)
    # The rest of the group hears one thing: the stretch is now the requester's, as for
    # any booking. On a cession it never became free, so there is no "cancelled" to
    # add; when it was freed, the group has already had its ``ASSET_FREED``. The holder
    # has their own confirmation either way.
    _tell_the_pool(
        thing,
        request,
        request.requester_code,
        InAppNotification.Type.ASSET_BOOKED,
        skip=(holder.code,),
    )
