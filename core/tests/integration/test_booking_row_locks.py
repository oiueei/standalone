"""The row locks in ``booking_service`` (and the collection lock behind the
co-curator ceiling) — tested as locks, not as re-reads.

Every accept/reject/cancel path re-reads its booking through
``select_for_update()`` and re-checks ``PENDING`` under that lock. Until this
file, **nothing in the suite could tell the lock from the re-read**: removing all
five ``select_for_update()`` calls (and the sixth in ``views/things.py``) left
1428 tests green. That is not a missing assertion, it is a missing *shape* — the
whole suite runs single-threaded, inside one transaction, on one connection, and
a ``FOR UPDATE`` never blocks against the transaction that took it. Zero tests
used ``transaction=True``; zero used threads.

So the guard has to be a real race: two connections, both reading the booking as
PENDING before either commits. Without the lock both proceed and the money /
ownership side effects run twice. With it, the second blocks until the first
commits, re-reads, finds the booking settled and returns ``None``.

**This file is why CI runs on Postgres.** SQLite reports
``has_select_for_update = False``, so Django drops the clause silently and these
tests would measure the unlocked behaviour — they skip there instead of lying.
Locally they are skipped; in CI (``DATABASE_URL`` → postgres:16) they run. The
skip must never happen *in the job that has Postgres*: ``tests.yml`` declares
``REQUIRE_POSTGRES_LOCK_TESTS=1`` next to its ``DATABASE_URL``, and under that
promise a lockless database fails the run instead of skipping it. To rehearse
one by hand, point DATABASE_URL at a Postgres and run this file; to rehearse
the guard, run it on SQLite with the variable set.

The barrier is the only artificial part, and it buys determinism rather than
behaviour: ``BookingPeriod.accept``/``reject``/``cancel`` are wrapped so the
first thread inside the transaction waits until the second has reached the
locked read. Nothing about the code under test is patched — the wrapper calls
straight through.
"""

import os
import threading
import time
from datetime import date, timedelta

import pytest
from django.core import mail
from django.db import connection, connections
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import Collection, Thing, User
from core.models.booking import BookingPeriod
from core.models.collection import kind_for_thing_type
from core.models.transfer import ThingTransfer
from core.services.booking_service import (
    BookingRequestError,
    accept_booking,
    cancel_booking,
    reject_booking,
    request_date_based_booking,
    request_reservation,
    request_standard_booking,
)

pytestmark = [pytest.mark.django_db(transaction=True)]


@pytest.fixture(autouse=True)
def _postgres_or_skip():
    """The module's database gate, checked per test so ``-k`` can deselect it.

    A ``skipif`` would keep the build green even where silence is the lie: if
    the CI job that owns this file ever lost its ``postgres`` service or its
    ``DATABASE_URL``, these lock tests would quietly not run. That job
    declares ``REQUIRE_POSTGRES_LOCK_TESTS=1`` next to its ``DATABASE_URL``
    (see ``tests.yml``), and under that promise a database without
    ``select_for_update`` fails the run instead of skipping it. Jobs without
    Postgres — ``hosted.yml``'s, which runs ``-k hosted`` and never collects
    this file — never set the variable. Locally on SQLite the tests skip as
    they always did; set the variable to rehearse the guard.
    """
    if connection.features.has_select_for_update:
        return
    if os.environ.get("REQUIRE_POSTGRES_LOCK_TESTS"):
        pytest.fail(
            "REQUIRE_POSTGRES_LOCK_TESTS is set — this job promises Postgres, but the "
            "database reports no select_for_update support, so these lock tests "
            "would silently not run",
            pytrace=False,
        )
    pytest.skip("SQLite drops FOR UPDATE silently — these prove the lock, so they need Postgres")


def _pending_booking(thing, owner, requester):
    return BookingPeriod.objects.create(
        thing_code=thing,
        thing_type=thing.type,
        requester_code=requester,
        requester_email=requester.email,
        owner_code=owner,
        status=BookingPeriod.Status.PENDING,
    )


# How long the first transaction keeps holding the row after the second has said
# it is about to read. There is no way to observe "that query is now blocked"
# without reading `pg_locks`, so this is the one timing constant in the file. It
# only ever has to outlast the second thread's own `SELECT … FOR UPDATE` reaching
# the server; a whole second is enormous for that and still costs three seconds
# across the file. The assertion does not depend on the value being *just* right:
# too short and the second thread simply is not blocked yet, which shows up as
# the "never blocked" failure below, never as a false pass.
_HOLD_SECONDS = 1.0


def _run_both(first, second):
    """Run ``first`` and ``second`` concurrently, ``first`` holding its lock.

    Returns ``(first_result, second_result, was_blocked)``.

    The ordering is the whole test, and getting it wrong makes this file pass
    against unlocked code:

    1. ``first`` reaches the inside of its transaction, past the locked read,
       and signals ``inside``.
    2. ``second`` wakes, signals ``attempting`` and calls straight into its own
       locked read.
    3. ``first`` waits ``_HOLD_SECONDS`` *still holding the row*, then commits.

    Step 3 is what an earlier version of this helper got wrong: it released the
    first transaction the moment the second **woke up**, rather than after
    letting it run into the lock. The first could then commit before the second
    had read anything, so the second found the booking already settled and
    returned ``None`` — the exact result a working lock produces — with the lock
    playing no part. It would have passed with ``select_for_update()`` deleted.

    ``was_blocked`` is the direct evidence, rather than an inference from the
    outcome: it records whether the second call was *still running* at the moment
    the first was about to commit. Under a real lock it must be.
    """
    errors = []
    inside = threading.Event()
    attempting = threading.Event()
    second_done = threading.Event()
    observed = {}
    results = {}

    def guard():
        """Hold the row while the second transaction runs into it."""
        inside.set()
        attempting.wait(timeout=5)
        time.sleep(_HOLD_SECONDS)
        # Sampled before this transaction commits: with the row locked the other
        # one cannot have got past its own read yet.
        observed["blocked"] = not second_done.is_set()

    def run_first():
        try:
            results["first"] = first(guard)
        except BaseException as exc:  # noqa: BLE001 — re-raised by the caller
            errors.append(("first", exc))
        finally:
            connections.close_all()

    def run_second():
        try:
            inside.wait(timeout=5)
            attempting.set()
            results["second"] = second()
        except BaseException as exc:  # noqa: BLE001 — re-raised by the caller
            errors.append(("second", exc))
        finally:
            second_done.set()
            connections.close_all()

    threads = [threading.Thread(target=run_first), threading.Thread(target=run_second)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    assert not any(t.is_alive() for t in threads), "a thread deadlocked instead of serialising"

    # Without this, a thread that *crashed* leaves its result unset — and "unset"
    # reads as the `None` that means "the lock made me stand down", so the whole
    # file passes while proving nothing. That is exactly what happened on the
    # first run of these tests against SQLite, whose coarse table lock threw
    # `database table is locked` at the second thread. A blocked transaction
    # waits; it does not raise.
    assert not errors, "a transaction raised instead of waiting its turn: " + "; ".join(
        f"{who}: {exc!r}" for who, exc in errors
    )
    assert set(results) == {"first", "second"}, f"a thread produced no result at all: {results}"
    return results["first"], results["second"], observed.get("blocked", False)


def _with_barrier(model_method, guard):
    """Call ``guard()`` from inside the service's transaction, then carry on."""
    original = getattr(BookingPeriod, model_method)

    def wrapper(self, *args, **kwargs):
        guard()
        return original(self, *args, **kwargs)

    return original, wrapper


class TestOnlyOneTransitionWins:
    def test_two_concurrent_accepts_accept_the_booking_once(self, monkeypatch, user, user2, thing):
        """An owner double-clicking, or the email link racing the in-app button,
        must not run the transfer and the deal twice.

        The observable that needs the lock is the **pair** of return values:
        exactly one Thing and exactly one None. Unlocked, both transactions read
        PENDING and both return a Thing — and `ThingTransfer`'s unique constraint
        would hide it, since `get_or_create` quietly settles for the existing row.
        """
        booking = _pending_booking(thing, user, user2)

        def first(guard):
            original, wrapper = _with_barrier("accept", guard)
            monkeypatch.setattr(BookingPeriod, "accept", wrapper)
            try:
                return accept_booking(booking)
            finally:
                monkeypatch.setattr(BookingPeriod, "accept", original)

        first_result, second_result, was_blocked = _run_both(first, lambda: accept_booking(booking))

        assert was_blocked, "the second transaction read straight past the lock"
        assert [first_result, second_result].count(None) == 1, (
            "both transactions accepted the same booking — the row was never locked"
        )
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.ACCEPTED
        assert ThingTransfer.objects.filter(booking=booking).count() == 1

    def test_an_accept_racing_a_reject_settles_one_way_only(self, monkeypatch, user, user2, thing):
        """The two decisions are mutually exclusive, and the loser is a no-op —
        not a booking that ends up rejected while a transfer says it was lent."""
        booking = _pending_booking(thing, user, user2)

        def first(guard):
            original, wrapper = _with_barrier("accept", guard)
            monkeypatch.setattr(BookingPeriod, "accept", wrapper)
            try:
                return accept_booking(booking)
            finally:
                monkeypatch.setattr(BookingPeriod, "accept", original)

        first_result, second_result, was_blocked = _run_both(first, lambda: reject_booking(booking))

        assert was_blocked, "the reject read straight past the lock"
        assert [first_result, second_result].count(None) == 1
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.ACCEPTED
        # The reject lost, so nothing may claim the thing came back.
        assert ThingTransfer.objects.filter(booking=booking).count() == 1

    def test_a_requester_cancelling_cannot_race_the_owner_accepting(
        self, monkeypatch, user, user2, thing
    ):
        """The reported shape: the guest withdraws at the moment the owner says
        yes. One of them must find the booking already settled."""
        booking = _pending_booking(thing, user, user2)

        def first(guard):
            original, wrapper = _with_barrier("cancel", guard)
            monkeypatch.setattr(BookingPeriod, "cancel", wrapper)
            try:
                return cancel_booking(booking)
            finally:
                monkeypatch.setattr(BookingPeriod, "cancel", original)

        first_result, second_result, was_blocked = _run_both(first, lambda: accept_booking(booking))

        assert was_blocked, "the accept read straight past the cancel's lock"
        assert [first_result, second_result].count(None) == 1
        booking.refresh_from_db()
        assert booking.status in (
            BookingPeriod.Status.CANCELLED,
            BookingPeriod.Status.ACCEPTED,
        )


# ── The create side: two requests for one slot ───────────────────────────────
# `request_reservation` / `request_standard_booking` / `request_date_based_booking`
# each lock the Thing row and *then* check for a clash under that lock. Drop the
# lock and two requests for the same slot both read "free" before either commits,
# and both create the booking. The audit that added this file (2026-09) covered
# accept/reject/cancel; the create paths went in unguarded by any real race.


def _one_shot(original, guard):
    """Wrap ``original`` so ``guard()`` fires exactly once, on the first call.

    The second racing thread reaches the same patched callable once it unblocks
    — it must run straight through, not re-enter the barrier.
    """
    fired = threading.Event()

    def wrapper(*args, **kwargs):
        if not fired.is_set():
            fired.set()
            guard()
        return original(*args, **kwargs)

    return wrapper


class TestTwoRequestsForOneSlotAreSerialised:
    def _reservations_collection(self, owner, *members):
        coll = Collection.objects.create(
            code="RCEC01",
            owner=owner,
            headline="Rooms",
            mode=Collection.Mode.PROPRIETARY,
            kind=Collection.Kind.SHED,
            allowed_thing_types=["RESERVE_THING"],
            reservation_max_days=3,
        )
        coll.invites.add(*members)
        thing = Thing.objects.create(
            code="RCET01", type=Thing.Type.RESERVE_THING, owner=owner, headline="Sala"
        )
        coll.things.add(thing)
        return coll, thing

    def _group_of(self, owner, thing, code, *members):
        """An ACTIVE group holding ``thing`` with ``members`` in it: asking for any
        thing takes a seat in one of its groups, so the two requesters need one to
        reach the lock at all."""
        group = Collection.objects.create(
            code=code,
            owner=owner,
            headline="Neighbours",
            kind=kind_for_thing_type(thing.type),
        )
        group.invites.add(*members)
        group.things.add(thing)
        return group

    def test_a_reservation_clash_is_serialised_not_double_booked(self, monkeypatch, user, user2):
        """RESERVE auto-confirms with no owner step, so an unlocked clash is two
        members turning up to one room. The loser must get the 409, and exactly
        one ACCEPTED booking may exist."""
        other = User.objects.create(code="RCEUSR", email="lolo@your-domain.test")
        coll, thing = self._reservations_collection(user, user2, other)
        day = date.today() + timedelta(days=2)
        original = BookingPeriod.has_overlap

        def first(guard):
            monkeypatch.setattr(BookingPeriod, "has_overlap", _one_shot(original, guard))
            try:
                return request_reservation(
                    thing, user2, user.email, day, 1, collection_code=coll.code
                )
            finally:
                monkeypatch.setattr(BookingPeriod, "has_overlap", original)

        def second():
            try:
                return request_reservation(
                    thing, other, user.email, day, 1, collection_code=coll.code
                )
            except BookingRequestError as exc:
                return ("refused", exc.status_code)

        first_result, second_result, was_blocked = _run_both(first, second)

        assert was_blocked, "the second request read straight past the Thing lock"
        assert isinstance(first_result, BookingPeriod)
        assert second_result == ("refused", 409), second_result
        assert (
            BookingPeriod.objects.filter(
                thing_code=thing, status=BookingPeriod.Status.ACCEPTED
            ).count()
            == 1
        )

    def test_two_requests_for_the_last_unit_let_exactly_one_in(self, monkeypatch, user, user2):
        """A space with two identical units and one already taken: the last unit is
        asked for by two members at once. Both read "one booking, one free" before
        either commits unless the Thing lock serialises them; the loser must get the
        409 and the space must end with exactly two bookings, never three."""
        other = User.objects.create(code="RCEUSR", email="lolo@your-domain.test")
        holder = User.objects.create(code="RCEUS3", email="lulu@your-domain.test")
        coll, thing = self._reservations_collection(user, user2, other, holder)
        Thing.objects.filter(pk=thing.pk).update(units=2)
        thing.refresh_from_db()
        day = date.today() + timedelta(days=2)
        BookingPeriod.objects.create(
            thing_code=thing,
            thing_type=thing.type,
            requester_code=holder,
            requester_email=holder.email,
            owner_code=user,
            start_date=day,
            end_date=day + timedelta(days=1),
            status=BookingPeriod.Status.ACCEPTED,
        )
        original = BookingPeriod.has_overlap

        def first(guard):
            # With several units the first call is the one-person-at-a-time check,
            # inside the Thing lock and before the units are counted.
            monkeypatch.setattr(BookingPeriod, "has_overlap", _one_shot(original, guard))
            try:
                return request_reservation(
                    thing, user2, user.email, day, 1, collection_code=coll.code
                )
            finally:
                monkeypatch.setattr(BookingPeriod, "has_overlap", original)

        def second():
            try:
                return request_reservation(
                    thing, other, user.email, day, 1, collection_code=coll.code
                )
            except BookingRequestError as exc:
                return ("refused", exc.status_code)

        first_result, second_result, was_blocked = _run_both(first, second)

        assert was_blocked, "the second request read straight past the Thing lock"
        assert isinstance(first_result, BookingPeriod)
        assert second_result == ("refused", 409), second_result
        assert (
            BookingPeriod.objects.filter(
                thing_code=thing, status=BookingPeriod.Status.ACCEPTED
            ).count()
            == 2
        )

    def test_a_gift_cannot_be_claimed_twice_at_once(self, monkeypatch, user, user2):
        """Two members claiming the same single-use GIFT: one booking, the thing
        TAKEN once. Unlocked, both read status ACTIVE and both create."""
        other = User.objects.create(code="RCEG02", email="lala@your-domain.test")
        thing = Thing.objects.create(
            code="RCEG01", type=Thing.Type.GIFT_THING, owner=user, headline="A lamp"
        )
        self._group_of(user, thing, "RCEG03", user2, other)
        original = BookingPeriod.save

        def first(guard):
            monkeypatch.setattr(BookingPeriod, "save", _one_shot(original, guard))
            try:
                return request_standard_booking(thing, user2)
            finally:
                monkeypatch.setattr(BookingPeriod, "save", original)

        def second():
            try:
                return request_standard_booking(thing, other)
            except BookingRequestError as exc:
                return ("refused", exc.status_code)

        first_result, second_result, was_blocked = _run_both(first, second)

        assert was_blocked, "the second claim read past the lock the first was holding"
        assert isinstance(first_result, BookingPeriod)
        assert second_result[0] == "refused", second_result
        thing.refresh_from_db()
        assert thing.status == Thing.Status.TAKEN
        assert BookingPeriod.objects.filter(thing_code=thing).count() == 1

    def test_two_overlapping_loans_cannot_both_be_created(self, monkeypatch, user, user2):
        """Same dates, same drill: the second request finds the first's booking
        under the lock and is a 409, not a second row."""
        other = User.objects.create(code="RCEL02", email="lele@your-domain.test")
        thing = Thing.objects.create(
            code="RCEL01", type=Thing.Type.LEND_THING, owner=user, headline="A drill"
        )
        self._group_of(user, thing, "RCEL03", user2, other)
        start = date.today() + timedelta(days=3)
        end = start + timedelta(days=4)
        original = BookingPeriod.has_overlap

        def first(guard):
            monkeypatch.setattr(BookingPeriod, "has_overlap", _one_shot(original, guard))
            try:
                return request_date_based_booking(thing, user2, start, end)
            finally:
                monkeypatch.setattr(BookingPeriod, "has_overlap", original)

        def second():
            try:
                return request_date_based_booking(thing, other, start, end)
            except BookingRequestError as exc:
                return ("refused", exc.status_code)

        first_result, second_result, was_blocked = _run_both(first, second)

        assert was_blocked, "the second loan request read past the lock"
        assert isinstance(first_result, BookingPeriod)
        assert second_result == ("refused", 409), second_result
        assert BookingPeriod.objects.filter(thing_code=thing).count() == 1

    def test_two_requests_for_the_last_units_of_a_loan_let_exactly_one_in(
        self, monkeypatch, user, user2
    ):
        """A loan with three identical units and one already asked for: two members
        ask for two each at the same time. Both count "two free" before either
        commits unless the Thing lock serialises them; the loser must get the 409
        and the units held must add up to three, never five.

        With several units the first ``has_overlap`` the service makes inside the
        lock is the one-live-request-per-person check, before the units are counted,
        so the barrier sits there."""
        other = User.objects.create(code="RCEL12", email="lele@your-domain.test")
        holder = User.objects.create(code="RCEL13", email="lulu@your-domain.test")
        thing = Thing.objects.create(
            code="RCEL11",
            type=Thing.Type.LEND_THING,
            owner=user,
            headline="A ladder",
            units=3,
        )
        self._group_of(user, thing, "RCEL14", user2, other)
        start = date.today() + timedelta(days=3)
        end = start + timedelta(days=4)
        BookingPeriod.objects.create(
            thing_code=thing,
            thing_type=thing.type,
            requester_code=holder,
            requester_email=holder.email,
            owner_code=user,
            start_date=start,
            end_date=end,
            status=BookingPeriod.Status.PENDING,
            quantity=1,
        )
        original = BookingPeriod.has_overlap

        def first(guard):
            monkeypatch.setattr(BookingPeriod, "has_overlap", _one_shot(original, guard))
            try:
                return request_date_based_booking(thing, user2, start, end, quantity=2)
            finally:
                monkeypatch.setattr(BookingPeriod, "has_overlap", original)

        def second():
            try:
                return request_date_based_booking(thing, other, start, end, quantity=2)
            except BookingRequestError as exc:
                return ("refused", exc.status_code, exc.code)

        first_result, second_result, was_blocked = _run_both(first, second)

        assert was_blocked, "the second loan request counted the units past the lock"
        assert isinstance(first_result, BookingPeriod)
        assert second_result == ("refused", 409, "not_enough_units"), second_result
        held = BookingPeriod.objects.filter(
            thing_code=thing,
            status__in=[BookingPeriod.Status.PENDING, BookingPeriod.Status.ACCEPTED],
        )
        assert sum(row.quantity for row in held) == 3


# ── The collection row: the co-curator ceiling ───────────────────────────────
# `Collection.promote_co_owner` reads the set's size and adds under a lock on the
# collection row. A bare `count()` then `add()` (what the view did until
# 2026-09-29) lets promotions that run together all read the same count.


class TestTheCoCuratorCeilingIsAtomic:
    def test_two_promotions_at_the_last_place_cannot_both_win(self, monkeypatch, user):
        """The ceiling is what bounds a stolen curator credential, and a race is
        how to walk past it: with the set one short of `MAX_CO_OWNERS`, two
        promotions running together both read "room for one". Locked, the second
        waits for the first to commit, counts the full set and is refused.

        The barrier sits on the `add` — after the first promotion has read its
        count under the lock — so that, unlocked, the second one reads the same
        count while the first is still holding back its add. Nothing is patched
        away: the wrapper calls straight through.
        """
        group = Collection.objects.create(code="CORC01", owner=user, headline="Curators")
        for i in range(Collection.MAX_CO_OWNERS - 1):
            curator = User.objects.create(code=f"CORM{i:02d}", email=f"lulu{i}@your-domain.test")
            group.invites.add(curator)
            group.co_owners.add(curator)
        first_new = User.objects.create(code="CORN01", email="lili@your-domain.test")
        second_new = User.objects.create(code="CORN02", email="lolo1@your-domain.test")
        group.invites.add(first_new, second_new)
        manager = Collection.co_owners.related_manager_cls
        original = manager.add

        def first(guard):
            monkeypatch.setattr(manager, "add", _one_shot(original, guard))
            try:
                return group.promote_co_owner(first_new)
            finally:
                monkeypatch.setattr(manager, "add", original)

        first_result, second_result, was_blocked = _run_both(
            first, lambda: group.promote_co_owner(second_new)
        )

        assert was_blocked, "the second promotion read the count past the lock"
        assert first_result is Collection.Promotion.ADDED
        assert second_result is Collection.Promotion.FULL, second_result
        assert group.co_owners.count() == Collection.MAX_CO_OWNERS


# ── The return reminder: one nudge a day, even pressed twice at once ──────────
# `BookingRemindReturnView` claims the day with one conditional UPDATE before the
# email goes. There is no lock held across statements to block on, so this race
# is not run through `_run_both`: both presses are let past every check and then
# meet at the claim together.


class TestTwoRemindersAtOnceSendOne:
    def test_two_presses_together_mail_the_borrower_once(self, monkeypatch, user, user2):
        """A double click, or two curators pressing in the same second. Both requests
        load the booking and pass `can_be_return_reminded()` before either claims
        the day — the barrier sees to it. The conditional UPDATE is evaluated by the
        database against the row as the other request left it, so one matches and
        one gets the 429. A claim written as "read `return_reminded_at` off the
        loaded booking, then save" lets both through here and mails twice."""
        group = Collection.objects.create(
            code="RMRC01", owner=user, headline="Taller", kind=Collection.Kind.LIBRARY
        )
        group.invites.add(user2)
        drill = Thing.objects.create(code="RMRT01", owner=user, headline="Drill", type="LEND_THING")
        group.things.add(drill)
        today = date.today()
        booking = BookingPeriod.objects.create(
            thing_code=drill,
            thing_type=drill.type,
            requester_code=user2,
            requester_email=user2.email,
            owner_code=user,
            start_date=today - timedelta(days=10),
            end_date=today - timedelta(days=3),
            status=BookingPeriod.Status.ACCEPTED,
        )
        token = RefreshToken.for_user(user).access_token
        both_checked = threading.Barrier(2, timeout=5)
        original = BookingPeriod.can_be_return_reminded

        def checked_then_wait(self):
            answer = original(self)
            both_checked.wait()
            return answer

        monkeypatch.setattr(BookingPeriod, "can_be_return_reminded", checked_then_wait)
        statuses, errors = [], []

        def press():
            try:
                client = APIClient()
                client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
                response = client.post(f"/api/v1/bookings/{booking.code}/remind-return/")
                statuses.append(response.status_code)
            except BaseException as exc:  # noqa: BLE001 — reported below
                errors.append(exc)
            finally:
                connections.close_all()

        threads = [threading.Thread(target=press) for _ in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=30)

        assert not any(t.is_alive() for t in threads), "a press never came back"
        assert not errors, f"a press raised instead of answering: {errors!r}"
        assert sorted(statuses) == [200, 429], statuses
        assert [m.to for m in mail.outbox] == [[user2.email]]


# ── Marking a loan returned: two presses at once mark it once ─────────────────
# `BookingReturnedView` re-reads the booking under `select_for_update()` and
# judges `can_be_marked_returned` again inside the lock. Unlocked, both presses read
# "not returned yet" and both write; locked, the second waits for the first to
# commit, finds `returned_at` set and is refused.


class TestTwoReturnsAtOnceMarkOne:
    def test_the_second_press_waits_and_is_refused(self, monkeypatch, user, user2):
        group = Collection.objects.create(
            code="RTRC01", owner=user, headline="Taller", kind=Collection.Kind.LIBRARY
        )
        group.invites.add(user2)
        drill = Thing.objects.create(code="RTRT01", owner=user, headline="Drill", type="LEND_THING")
        group.things.add(drill)
        today = date.today()
        booking = BookingPeriod.objects.create(
            thing_code=drill,
            thing_type=drill.type,
            requester_code=user2,
            requester_email=user2.email,
            owner_code=user,
            start_date=today - timedelta(days=3),
            end_date=today + timedelta(days=4),
            status=BookingPeriod.Status.ACCEPTED,
        )
        token = RefreshToken.for_user(user).access_token

        def press():
            client = APIClient()
            client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
            return client.post(f"/api/v1/bookings/{booking.code}/returned/").status_code

        def first(guard):
            # The write happens inside the transaction, with the row locked: hold it
            # there until the second press has run into the lock.
            original = BookingPeriod.save
            monkeypatch.setattr(BookingPeriod, "save", _one_shot(original, guard))
            try:
                return press()
            finally:
                monkeypatch.setattr(BookingPeriod, "save", original)

        first_status, second_status, was_blocked = _run_both(first, press)

        assert was_blocked, "the second press read straight past the lock"
        assert sorted([first_status, second_status]) == [200, 400], (first_status, second_status)
        booking.refresh_from_db()
        assert booking.returned_at is not None
        assert booking.end_date == today


# ── A web address: two renames at once count against the real limit ───────────
# `set_slug` locks the collection's row before it counts the changes of the last
# thirty days. Unlocked, two renames running together both count the same number
# and both write, so a collection one change short of the limit ends one past it.


class TestTwoRenamesAtOnceCountAgainstTheLimit:
    def test_the_second_rename_waits_and_is_refused_at_the_limit(self, monkeypatch, user):
        """With two changes in the window, two renames to different free names run
        together. The barrier sits right after the first one has counted (under the
        lock) and before it writes, so unlocked the second counts the same two and
        both pass. Locked, the second waits for the first's commit, counts three and
        is refused with `limit`."""
        from core.models import CollectionSlugChange
        from core.services import collection_slugs
        from core.services.collection_slugs import SlugRefused, set_slug

        group = Collection.objects.create(code="SLRC01", owner=user, headline="Taller")
        set_slug(group, "casa-uno")
        set_slug(group, "casa-dos")
        assert CollectionSlugChange.objects.filter(collection=group).count() == 2
        original = collection_slugs.slug_refusal
        fired = threading.Event()

        def rename(name):
            try:
                set_slug(Collection.objects.get(pk=group.pk), name)
                return "ok"
            except SlugRefused as refusal:
                return refusal.code

        def first(guard):
            def counted_then_hold(*args, **kwargs):
                answer = original(*args, **kwargs)
                if not fired.is_set():
                    fired.set()
                    guard()
                return answer

            monkeypatch.setattr(collection_slugs, "slug_refusal", counted_then_hold)
            try:
                return rename("casa-tres")
            finally:
                monkeypatch.setattr(collection_slugs, "slug_refusal", original)

        first_result, second_result, was_blocked = _run_both(first, lambda: rename("casa-cuatro"))

        assert was_blocked, "the second rename counted the changes past the lock"
        assert first_result == "ok"
        assert second_result == "limit", second_result
        assert CollectionSlugChange.objects.filter(collection=group).count() == 3
        assert group.current_slug() == "casa-tres"


# ── Google Calendar: the scheduled pass and "Sync now" at the same time ──────
# `sync_link` writes its ledger with `update_or_create` and holds no lock. The job
# (every ten minutes) and a curator's "Sync now" can run one link together: both
# read an empty ledger, both put the event, both write its row. One row per
# reservation must come out of it, and neither pass may fail.


class TestTwoSyncsOfOneLinkAtOnce:
    def test_both_passes_finish_and_each_reservation_has_one_row(self, monkeypatch, user, user2):
        from core.models.google_calendar import GoogleCalendarEvent, GoogleCalendarLink
        from core.services import google_calendar_service as gc

        shed = Collection.objects.create(
            code="GCRC01",
            owner=user,
            headline="Shed",
            kind=Collection.Kind.SHED,
            allowed_thing_types=["RESERVE_THING"],
        )
        shed.invites.add(user2)
        room = Thing.objects.create(
            code="GCRT01", owner=user, headline="Room", type="RESERVE_THING"
        )
        shed.things.add(room)
        today = date.today()
        bookings = [
            BookingPeriod.objects.create(
                code=f"GCRB0{n}",
                thing_code=room,
                thing_type=room.type,
                requester_code=user2,
                requester_email=user2.email,
                owner_code=user,
                start_date=today + timedelta(days=n + 1),
                end_date=today + timedelta(days=n + 2),
                status=BookingPeriod.Status.ACCEPTED,
            )
            for n in range(2)
        ]
        link = GoogleCalendarLink(collection=shed, user=user, calendar_id="cal")
        link.keep_refresh_token("refresh")
        link.save()

        # Google, faked: both passes are let past every put before either writes
        # the ledger row of that put, which is where the two meet.
        both_put = threading.Barrier(2, timeout=5)

        def put_event(*args, **kwargs):
            both_put.wait()

        monkeypatch.setattr(gc, "access_token", lambda refresh: "access")
        monkeypatch.setattr(gc, "put_event", put_event)
        monkeypatch.setattr(gc, "delete_event", lambda *args, **kwargs: None)
        results, errors = [], []

        def sync():
            try:
                results.append(gc.sync_link(GoogleCalendarLink.objects.get(pk=link.pk)))
            except BaseException as exc:  # noqa: BLE001 — reported below
                errors.append(exc)
            finally:
                connections.close_all()

        threads = [threading.Thread(target=sync) for _ in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=30)

        assert not any(t.is_alive() for t in threads), "a pass never came back"
        assert not errors, f"a pass raised instead of finishing: {errors!r}"
        assert [r["error"] for r in results] == ["", ""], results
        rows = GoogleCalendarEvent.objects.filter(link=link)
        assert sorted(rows.values_list("booking_code", flat=True)) == sorted(
            b.code for b in bookings
        )


def _van_with_a_request(user, user2, held_code=None, request_code=None):
    """A pool's van by the hour: Lili holds 10:00-14:00 in five days, and ``user2``
    asks for 12:00-15:00, a request to give it up."""
    from datetime import datetime

    lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
    pool = Collection.objects.create(
        owner=user,
        headline="Pool",
        kind=Collection.Kind.POOL,
        allowed_thing_types=["ASSET_THING"],
    )
    pool.invites.add(user2, lili)
    van = Thing.objects.create(
        type=Thing.Type.ASSET_THING,
        owner=user,
        headline="Van",
        asset_unit=Thing.AssetUnit.HOUR,
        asset_min=60,
        asset_max=1440,
    )
    pool.things.add(van)
    start = datetime.combine(date.today() + timedelta(days=5), datetime.min.time())
    held = BookingPeriod.objects.create(
        **({"code": held_code} if held_code else {}),
        thing_code=van,
        thing_type=van.type,
        requester_code=lili,
        requester_email=lili.email,
        owner_code=user,
        start_date=start.date(),
        end_date=start.date() + timedelta(days=1),
        start_time=start.replace(hour=10).time(),
        end_time=start.replace(hour=14).time(),
        status=BookingPeriod.Status.ACCEPTED,
    )
    request = BookingPeriod.objects.create(
        **({"code": request_code} if request_code else {}),
        thing_code=van,
        thing_type=van.type,
        requester_code=user2,
        requester_email=user2.email,
        owner_code=user,
        start_date=start.date(),
        end_date=start.date() + timedelta(days=1),
        start_time=start.replace(hour=12).time(),
        end_time=start.replace(hour=15).time(),
        displaces=held,
    )
    return lili, held, request


class TestGivingUpABookingWhileItIsCancelled:
    def test_the_answer_waits_and_finds_the_request_answered(self, monkeypatch, user, user2):
        """The holder of a shared thing's booking cancels it at the moment they also
        give it up (from the email and the app at once, say). The cancellation holds the
        thing and the booking and answers the request itself: the stretch asked for is
        free, so it becomes the asker's. The answer must wait for the thing's lock and
        then find the request already answered — never accept it a second time or on
        top of a booking that is no longer there to give."""
        from core.services.booking_service import cancel_reservation, cede_booking

        lili, held, request = _van_with_a_request(user, user2)

        def first(guard):
            original_save = BookingPeriod.save
            monkeypatch.setattr(BookingPeriod, "save", _one_shot(original_save, guard))
            try:
                return cancel_reservation(
                    BookingPeriod.objects.select_related("thing_code").get(pk=held.pk), lili
                )
            finally:
                monkeypatch.setattr(BookingPeriod, "save", original_save)

        def second():
            try:
                return cede_booking(
                    BookingPeriod.objects.select_related("displaces").get(pk=request.pk), lili
                )
            except BookingRequestError as refusal:
                return refusal.code

        _, outcome, was_blocked = _run_both(first, second)

        assert was_blocked, "the answer read straight past the cancellation's lock"
        assert outcome == "cede_not_pending"
        held.refresh_from_db()
        request.refresh_from_db()
        assert held.status == BookingPeriod.Status.CANCELLED
        assert request.status == BookingPeriod.Status.ACCEPTED


class TestKeepingABookingWhileItIsCancelled:
    def test_both_finish_without_a_deadlock(self, monkeypatch, user, user2):
        """The holder presses "keep it" while the booking is cancelled (by them in another
        tab, or by the team). Keeping locks the request and the booking in code order; the
        cancellation, the booking and then its requests. With the request's code first,
        the two orders cross: unless both lock the thing before any row, each would hold
        the row the other waits for. Both must finish, the keep finding the request
        already answered by the cancellation."""
        from core.services.booking_service import cancel_reservation, keep_booking

        lili, held, request = _van_with_a_request(
            user, user2, held_code="ZZHELD", request_code="AAASKS"
        )

        def first(guard):
            original_save = BookingPeriod.save
            monkeypatch.setattr(BookingPeriod, "save", _one_shot(original_save, guard))
            try:
                return cancel_reservation(
                    BookingPeriod.objects.select_related("thing_code").get(pk=held.pk), lili
                )
            finally:
                monkeypatch.setattr(BookingPeriod, "save", original_save)

        def second():
            try:
                return keep_booking(
                    BookingPeriod.objects.select_related("displaces").get(pk=request.pk), lili
                )
            except BookingRequestError as refusal:
                return refusal.code

        _, outcome, was_blocked = _run_both(first, second)

        assert was_blocked, "keeping it read straight past the cancellation's lock"
        assert outcome == "cede_not_pending"
        held.refresh_from_db()
        request.refresh_from_db()
        assert held.status == BookingPeriod.Status.CANCELLED
        assert request.status == BookingPeriod.Status.ACCEPTED


class TestWithdrawingARequestWhileItIsCeded:
    def test_both_finish_and_never_two_bookings_hold_the_stretch(self, monkeypatch, user, user2):
        """Whoever asked withdraws the request while the holder gives the booking up. The
        cede locks the thing, then the request and the booking in code order; with the
        request's code first, a withdrawal that locked the request before the thing would
        hold the row the cede waits for while waiting for the thing the cede holds. Both
        must finish, the cede finding the request already withdrawn, and the holder keeps
        their booking."""
        from core.services.booking_service import cancel_booking, cede_booking

        lili, held, request = _van_with_a_request(
            user, user2, held_code="ZZHELD", request_code="AAASKS"
        )

        def first(guard):
            original_save = BookingPeriod.save
            monkeypatch.setattr(BookingPeriod, "save", _one_shot(original_save, guard))
            try:
                return cancel_booking(BookingPeriod.objects.get(pk=request.pk))
            finally:
                monkeypatch.setattr(BookingPeriod, "save", original_save)

        def second():
            try:
                return cede_booking(
                    BookingPeriod.objects.select_related("displaces").get(pk=request.pk), lili
                )
            except BookingRequestError as refusal:
                return refusal.code

        _, outcome, was_blocked = _run_both(first, second)

        assert was_blocked, "giving it up read straight past the withdrawal's lock"
        assert outcome == "cede_not_pending"
        held.refresh_from_db()
        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.CANCELLED
        assert held.status == BookingPeriod.Status.ACCEPTED
        accepted = BookingPeriod.objects.filter(
            thing_code=held.thing_code_id, status=BookingPeriod.Status.ACCEPTED
        )
        assert accepted.count() == 1


class TestTwoMovesOfOneSwapAtOnce:
    def test_the_second_waits_and_finds_the_turn_gone(self, monkeypatch, user, user2):
        """Whoever has the turn presses "Offer" and "Reject" at once (two tabs). The
        offer holds the negotiation's row; the rejection waits, re-reads it, finds the
        turn passed to the other side and is refused — never a rejected negotiation
        with an offer recorded on it."""
        from core.models import SwapRequest
        from core.services import swap_service

        lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
        group = Collection.objects.create(
            owner=user,
            headline="Swap",
            kind=Collection.Kind.SWAP,
            mode=Collection.Mode.COMMUNITY,
            allowed_thing_types=["SWAP_THING"],
        )
        group.invites.add(user2, lili)
        bike = Thing.objects.create(type="SWAP_THING", owner=user2, headline="Bike")
        helmet = Thing.objects.create(type="SWAP_THING", owner=lili, headline="Helmet")
        group.things.add(bike, helmet)
        swap = swap_service.request_swap(bike, lili)

        def first(guard):
            original_save = SwapRequest.save
            monkeypatch.setattr(SwapRequest, "save", _one_shot(original_save, guard))
            try:
                return swap_service.offer(swap, user2, [helmet.code]).turn
            finally:
                monkeypatch.setattr(SwapRequest, "save", original_save)

        def second():
            try:
                swap_service.reject(swap, user2)
            except swap_service.SwapError as exc:
                return exc.refusal.code
            return "rejected"

        turn, refusal, was_blocked = _run_both(first, second)

        assert was_blocked, "the rejection read straight past the offer's lock"
        assert (turn, refusal) == ("REQUESTER", "swap_not_your_turn")
        swap.refresh_from_db()
        assert swap.status == SwapRequest.Status.OPEN


class TestTwoCrossedSwapsAtOnce:
    def test_one_changes_hands_and_the_other_finds_itself_closed(self, monkeypatch, user, user2):
        """Lili asks Lele for his bike offering her helmet, Lele asks Lili for her helmet
        offering his bike, and both accept at once. Each acceptance locks the bike and
        the helmet **in code order**, so they queue instead of waiting on each other in
        a circle; the second finds its negotiation closed by the first and changes
        nothing."""
        from core.models import SwapRequest
        from core.services import swap_service

        lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
        group = Collection.objects.create(
            owner=user,
            headline="Swap",
            kind=Collection.Kind.SWAP,
            mode=Collection.Mode.COMMUNITY,
            allowed_thing_types=["SWAP_THING"],
        )
        group.invites.add(user2, lili)
        bike = Thing.objects.create(code="BIKE01", type="SWAP_THING", owner=user2, headline="Bike")
        helmet = Thing.objects.create(
            code="HELM01", type="SWAP_THING", owner=lili, headline="Helmet"
        )
        group.things.add(bike, helmet)
        lilis = swap_service.request_swap(bike, lili)
        swap_service.offer(lilis, user2, [helmet.code])  # Lili's turn to accept
        leles = swap_service.request_swap(helmet, user2)
        swap_service.offer(leles, lili, [bike.code])  # Lele's turn to accept

        def outcome(swap, user_):
            try:
                return swap_service.accept(swap, user_).status
            except swap_service.SwapError as exc:
                return exc.refusal.code

        def first(guard):
            original_save = Thing.save
            monkeypatch.setattr(Thing, "save", _one_shot(original_save, guard))
            try:
                return outcome(lilis, lili)
            finally:
                monkeypatch.setattr(Thing, "save", original_save)

        first_result, second_result, was_blocked = _run_both(first, lambda: outcome(leles, user2))

        assert was_blocked, "the second acceptance read straight past the first's locks"
        assert (first_result, second_result) == ("AGREED", "swap_not_open")
        assert Thing.objects.get(code="BIKE01").owner_id == "LILI01"
        assert Thing.objects.get(code="HELM01").owner_id == user2.code
        assert ThingTransfer.objects.count() == 2
        assert SwapRequest.objects.get(code=leles.code).status == "CLOSED"


class TestTwoFreeBookingsOfAPoolsThingAtOnce:
    def test_one_holds_the_stretch_and_the_other_asks_for_it(self, monkeypatch, user, user2):
        """Lele and Lili book the same free stretch of the van at once. The first holds
        the thing's row; the second waits, then finds the stretch held by someone else,
        which ``request_asset_booking`` turns into a request to give it up — never two
        ACCEPTED bookings on top of each other."""
        from datetime import datetime

        from core.services import booking_service

        lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
        pool = Collection.objects.create(
            owner=user,
            headline="Pool",
            kind=Collection.Kind.POOL,
            allowed_thing_types=["ASSET_THING"],
        )
        pool.invites.add(user2, lili)
        van = Thing.objects.create(
            type=Thing.Type.ASSET_THING,
            owner=user,
            headline="Van",
            asset_unit=Thing.AssetUnit.HOUR,
            asset_min=60,
            asset_max=1440,
        )
        pool.things.add(van)
        day = date.today() + timedelta(days=5)
        start = datetime.combine(day, datetime.min.time()).replace(hour=10)
        end = start.replace(hour=12)
        original = booking_service.asset_overlaps

        def first(guard):
            monkeypatch.setattr(booking_service, "asset_overlaps", _one_shot(original, guard))
            try:
                return booking_service.request_asset_booking(van, user2, start, end)
            finally:
                monkeypatch.setattr(booking_service, "asset_overlaps", original)

        def second():
            try:
                return booking_service.request_asset_booking(van, lili, start, end)
            except BookingRequestError as exc:
                return ("refused", exc.code)

        held, asked, was_blocked = _run_both(first, second)

        assert was_blocked, "the second booking read straight past the thing's lock"
        assert held.status == BookingPeriod.Status.ACCEPTED
        assert isinstance(asked, BookingPeriod), asked
        assert (asked.status, asked.displaces_id) == (BookingPeriod.Status.PENDING, held.code)
        assert (
            BookingPeriod.objects.filter(
                thing_code=van, status=BookingPeriod.Status.ACCEPTED
            ).count()
            == 1
        )


class TestTwoOrdersOfOnePersonAtOnce:
    def test_one_waits_for_the_studio_and_the_other_is_already_requested(
        self, monkeypatch, user, user2
    ):
        """Lele presses "Order" twice at once (two tabs). The first holds the thing's
        row; the second waits, then finds Lele's pending order and is refused — never
        two pending orders of one person for one thing."""
        from core.services.booking_service import request_order

        studio = Collection.objects.create(
            owner=user,
            headline="Obrador",
            kind=Collection.Kind.STUDIO,
            allowed_thing_types=["ORDER_THING"],
        )
        studio.invites.add(user2)
        cake = Thing.objects.create(
            type=Thing.Type.ORDER_THING, owner=user, headline="Cheesecake", order_max_quantity=4
        )
        studio.things.add(cake)
        day = date.today() + timedelta(days=5)
        original = Thing.pause_overlaps

        def first(guard):
            monkeypatch.setattr(Thing, "pause_overlaps", _one_shot(original, guard))
            try:
                return request_order(cake, user2, day)
            finally:
                monkeypatch.setattr(Thing, "pause_overlaps", original)

        def second():
            try:
                return request_order(cake, user2, day)
            except BookingRequestError as exc:
                return ("refused", exc.status_code, exc.code)

        order, refused, was_blocked = _run_both(first, second)

        assert was_blocked, "the second order read straight past the thing's lock"
        assert order.status == BookingPeriod.Status.PENDING
        assert refused == ("refused", 409, "already_requested")
        assert BookingPeriod.objects.filter(thing_code=cake, requester_code=user2).count() == 1


class TestTwoAsksForOneSwapThingAtOnce:
    def test_one_negotiation_opens_and_the_other_is_already_open(self, monkeypatch, user, user2):
        """Lili presses "Ask for it" twice at once. The first holds the thing's row; the
        second waits, then finds her open negotiation and is refused — never two open
        negotiations of one person for one thing."""
        from core.models import SwapRequest
        from core.services import swap_service

        lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
        group = Collection.objects.create(
            owner=user,
            headline="Swap",
            kind=Collection.Kind.SWAP,
            mode=Collection.Mode.COMMUNITY,
            allowed_thing_types=["SWAP_THING"],
        )
        group.invites.add(user2, lili)
        bike = Thing.objects.create(type="SWAP_THING", owner=user2, headline="Bike")
        helmet = Thing.objects.create(type="SWAP_THING", owner=lili, headline="Helmet")
        group.things.add(bike, helmet)
        original = swap_service._record

        def first(guard):
            monkeypatch.setattr(swap_service, "_record", _one_shot(original, guard))
            try:
                return swap_service.request_swap(bike, lili).status
            finally:
                monkeypatch.setattr(swap_service, "_record", original)

        def second():
            try:
                return swap_service.request_swap(bike, lili).status
            except swap_service.SwapError as exc:
                return exc.refusal.code

        opened, refused, was_blocked = _run_both(first, second)

        assert was_blocked, "the second ask read straight past the thing's lock"
        assert (opened, refused) == (SwapRequest.Status.OPEN, "swap_already_open")
        assert SwapRequest.objects.filter(thing=bike, requester=lili).count() == 1


def _a_swap_of_three(owner, member):
    """A swap where Lili asks for three of Lele's things, each with a helmet of hers to
    offer. Returns ``(negotiations, helmet)``, the negotiations in the order asked."""
    from core.services import swap_service

    lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
    group = Collection.objects.create(
        owner=owner,
        headline="Swap",
        kind=Collection.Kind.SWAP,
        mode=Collection.Mode.COMMUNITY,
        allowed_thing_types=["SWAP_THING"],
    )
    group.invites.add(member, lili)
    helmet = Thing.objects.create(type="SWAP_THING", owner=lili, headline="Helmet")
    wanted = [
        Thing.objects.create(type="SWAP_THING", owner=member, headline=headline)
        for headline in ("Bike", "Saw", "Tent")
    ]
    group.things.add(helmet, *wanted)
    return [swap_service.request_swap(thing, lili) for thing in wanted], helmet


class TestASwapThatMovesWhileItIsBeingExpired:
    def test_it_does_not_lapse_and_the_others_still_do(self, monkeypatch, user, user2):
        """Three negotiations nobody moved for eight days. The owner offers on the first
        just as the daily job runs: the job has listed all three, waits for the offer's
        lock, re-reads that row, finds it moved and leaves it open — and goes on to lapse
        the other two."""
        from django.utils import timezone

        from core.models import SwapRequest
        from core.services import swap_service

        swaps, helmet = _a_swap_of_three(user, user2)
        SwapRequest.objects.update(moved_at=timezone.now() - timedelta(days=8))
        moving = swaps[0]

        def first(guard):
            original_save = SwapRequest.save
            monkeypatch.setattr(SwapRequest, "save", _one_shot(original_save, guard))
            try:
                return swap_service.offer(moving, user2, [helmet.code]).turn
            finally:
                monkeypatch.setattr(SwapRequest, "save", original_save)

        turn, lapsed, was_blocked = _run_both(first, swap_service.expire_swaps)

        assert was_blocked, "the job read straight past the offer's lock"
        assert (turn, lapsed) == ("REQUESTER", 2)
        assert [SwapRequest.objects.get(code=s.code).status for s in swaps] == [
            SwapRequest.Status.OPEN,
            SwapRequest.Status.EXPIRED,
            SwapRequest.Status.EXPIRED,
        ]


class TestTwoReminderRunsAtOnce:
    def test_the_turn_is_reminded_once(self, monkeypatch, user, user2):
        """The daily job runs twice at once over one negotiation due its reminder. Both
        list it as never reminded; the conditional update lets one claim it, and the
        other waits for that row and then matches nothing.

        The first run is wrapped in a transaction only so that it can be held with its
        claim written and not committed while the second reads."""
        from django.db import transaction
        from django.utils import timezone

        from core.models import SwapRequest
        from core.models.notification import InAppNotification
        from core.services import swap_service

        swaps, _helmet = _a_swap_of_three(user, user2)
        due = swaps[0]
        SwapRequest.objects.filter(code=due.code).update(
            moved_at=timezone.now() - timedelta(days=6, hours=1)
        )
        original = swap_service.notify

        def first(guard):
            monkeypatch.setattr(swap_service, "notify", _one_shot(original, guard))
            try:
                with transaction.atomic():
                    return swap_service.remind_swaps()
            finally:
                monkeypatch.setattr(swap_service, "notify", original)

        one, other, was_blocked = _run_both(first, swap_service.remind_swaps)

        assert was_blocked, "the second run claimed the reminder without waiting"
        assert (one, other) == (1, 0)
        assert (
            InAppNotification.objects.filter(
                type=InAppNotification.Type.SWAP_MOVE, payload__move="remind"
            ).count()
            == 1
        )
