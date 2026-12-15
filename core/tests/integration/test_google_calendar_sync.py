"""Syncing a collection's reservations to a linked Google calendar.

Google itself is replaced by the client's functions mocked: what is checked is what the
sync decides to send. It sends what is new or changed and nothing else, takes out what
is gone, writes its ledger event by event so a failure half way repeats nothing, stops
for good on a refused token, and leaves a slow Google for the next pass.
"""

import datetime
from io import StringIO
from unittest import mock

import pytest
from django.core.management import call_command
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from core.models import BookingPeriod, Collection, Thing, User
from core.models.google_calendar import GoogleCalendarEvent, GoogleCalendarLink
from core.services import google_calendar_service as gc
from core.services.account_service import delete_account
from core.services.calendar_export_service import CALENDAR_TEXTS, event_fields
from core.views.google_calendar import INLINE_SYNC_MAX_CALLS

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def configured(settings):
    settings.GOOGLE_CALENDAR_CLIENT_ID = "client-id"
    settings.GOOGLE_CALENDAR_CLIENT_SECRET = "client-secret"


@pytest.fixture
def google():
    """The client's three calls a pass makes, mocked; ``token`` answers a fresh token."""
    with (
        mock.patch.object(gc, "access_token", return_value="access") as token,
        mock.patch.object(gc, "put_event") as put,
        mock.patch.object(gc, "delete_event") as delete,
    ):
        yield mock.Mock(token=token, put=put, delete=delete)


def _shed(code="GSSHD1"):
    owner = User.objects.create(code=f"O{code[1:]}", email=f"{code}@your-domain.test", name="Lala")
    shed = Collection.objects.create(
        code=code,
        owner=owner,
        headline="The shed",
        kind=Collection.Kind.SHED,
        allowed_thing_types=["RESERVE_THING"],
    )
    room = Thing.objects.create(
        code=f"T{code[1:]}", type=Thing.Type.RESERVE_THING, owner=owner, headline="Room"
    )
    shed.things.add(room)
    return shed, room


def _reserve(room, who, days_ahead, code):
    start = timezone.localdate() + datetime.timedelta(days=days_ahead)
    return BookingPeriod.objects.create(
        code=code,
        thing_code=room,
        thing_type=room.type,
        requester_code=who,
        requester_email=who.email,
        owner_code=room.owner,
        start_date=start,
        end_date=start + datetime.timedelta(days=1),
        status=BookingPeriod.Status.ACCEPTED,
    )


def _link(shed):
    link = GoogleCalendarLink(collection=shed, user=shed.owner, calendar_id="cal")
    link.keep_refresh_token("refresh")
    link.save()
    return link


@pytest.fixture
def three_reservations():
    shed, room = _shed()
    lele = User.objects.create(code="GSLELE", email="lele@your-domain.test", name="Lele")
    bookings = [_reserve(room, lele, n + 1, f"GSBK0{n}") for n in range(3)]
    return shed, bookings, _link(shed)


def _put_codes(google):
    return sorted(call.args[2] for call in google.put.call_args_list)


class TestAPass:
    def test_the_first_pass_puts_every_reservation(self, google, three_reservations):
        _shed_, bookings, link = three_reservations

        result = gc.sync_link(link)

        assert result == {
            "put": 3,
            "deleted": 0,
            "broken": False,
            "error": "",
            "dropped": False,
            "partial": False,
        }
        assert _put_codes(google) == sorted(gc.event_id(link.code, b.code) for b in bookings)
        # Each event goes with the fresh token into the link's own calendar.
        assert {call.args[:2] for call in google.put.call_args_list} == {("access", "cal")}
        assert set(link.events.values_list("booking_code", flat=True)) == {b.code for b in bookings}
        link.refresh_from_db()
        assert link.last_synced_at is not None

    def test_each_event_speaks_the_curators_language_and_names_the_collection(
        self, google, three_reservations
    ):
        """The same event as the curator's .ics: their language, the group's name."""
        shed, bookings, link = three_reservations
        User.objects.filter(pk=shed.owner_id).update(language="es")
        link.refresh_from_db()

        gc.sync_link(link)

        sent = {call.args[2]: call.args[3] for call in google.put.call_args_list}
        for booking in bookings:
            booking.refresh_from_db()
            expected = event_fields(booking, CALENDAR_TEXTS["es"], "es", shed.headline)
            assert sent[gc.event_id(link.code, booking.code)] == expected

    def test_in_a_community_group_only_the_curators_own_things_reach_their_calendar(self, google):
        """A member's thing is theirs to run: the founder does not see who borrows it
        in the app, so their Google calendar does not get it either."""
        founder = User.objects.create(code="GSCOM1", email="lala7@your-domain.test", name="Lala")
        member = User.objects.create(code="GSCOM2", email="lili7@your-domain.test", name="Lili")
        borrower = User.objects.create(code="GSCOM3", email="lele8@your-domain.test", name="Lele")
        library = Collection.objects.create(
            code="GSCOML",
            owner=founder,
            headline="Biblioteca",
            kind=Collection.Kind.LIBRARY,
            mode=Collection.Mode.COMMUNITY,
            allowed_thing_types=["LEND_THING"],
        )
        library.invites.add(member, borrower)
        own = Thing.objects.create(
            code="GSCOT1", owner=founder, headline="Drill", type="LEND_THING"
        )
        theirs = Thing.objects.create(
            code="GSCOT2", owner=member, headline="Saw", type="LEND_THING"
        )
        library.things.add(own, theirs)
        mine = _reserve(own, borrower, 2, "GSCOB1")
        _reserve(theirs, borrower, 2, "GSCOB2")
        link = _link(library)

        gc.sync_link(link)

        assert _put_codes(google) == [gc.event_id(link.code, mine.code)]

    def test_a_second_pass_with_nothing_changed_sends_nothing(self, google, three_reservations):
        _shed_, _bookings, link = three_reservations
        gc.sync_link(link)
        google.put.reset_mock()

        result = gc.sync_link(link)

        google.put.assert_not_called()
        google.delete.assert_not_called()
        assert result["put"] == 0

    def test_a_cancelled_reservation_is_put_again_as_cancelled(self, google, three_reservations):
        _shed_, bookings, link = three_reservations
        gc.sync_link(link)
        google.put.reset_mock()
        BookingPeriod.objects.filter(pk=bookings[1].pk).update(
            status=BookingPeriod.Status.CANCELLED
        )

        gc.sync_link(link)

        assert google.put.call_count == 1
        _token, _calendar, event_code, fields = google.put.call_args.args
        assert event_code == gc.event_id(link.code, bookings[1].code)
        assert fields["cancelled"] is True

    def test_a_requester_with_no_name_is_sent_to_google_by_their_email(self, google):
        shed, room = _shed()
        nameless = User.objects.create(code="GSNONM", email="nameless@your-domain.test", name="")
        _reserve(room, nameless, 1, "GSBK10")

        gc.sync_link(_link(shed))

        (call,) = google.put.call_args_list
        assert call.args[3]["summary"].endswith("nameless@your-domain.test")
        assert "a member" not in call.args[3]["summary"].lower()

    def test_an_event_already_in_google_as_a_member_is_updated_to_the_email(self, google):
        shed, room = _shed()
        nameless = User.objects.create(code="GSNONM", email="nameless@your-domain.test", name="")
        booking = _reserve(room, nameless, 1, "GSBK10")
        link = _link(shed)
        gc.sync_link(link)
        # What the ledger holds for it is the event as it used to be titled.
        (sent,) = [call.args[3] for call in google.put.call_args_list]
        old = {**sent, "summary": "Room — a member"}
        GoogleCalendarEvent.objects.filter(link=link, booking_code=booking.code).update(
            fingerprint=gc.fingerprint(old)
        )
        google.put.reset_mock()

        result = gc.sync_link(link)

        assert result["put"] == 1
        assert google.put.call_args.args[3]["summary"].endswith("nameless@your-domain.test")

    def test_a_reservation_that_disappears_is_deleted(self, google, three_reservations):
        _shed_, bookings, link = three_reservations
        gc.sync_link(link)
        # Erasing the account of whoever reserved takes the reservation with it.
        User.objects.filter(code="GSLELE").delete()

        result = gc.sync_link(link)

        assert result["deleted"] == 3
        assert sorted(call.args[2] for call in google.delete.call_args_list) == sorted(
            gc.event_id(link.code, b.code) for b in bookings
        )
        assert not link.events.exists()

    def test_a_reservation_that_ended_stays_in_the_calendar(self, google, three_reservations):
        _shed_, bookings, link = three_reservations
        gc.sync_link(link)
        yesterday = timezone.localdate() - datetime.timedelta(days=1)
        BookingPeriod.objects.filter(pk=bookings[0].pk).update(
            start_date=yesterday - datetime.timedelta(days=1), end_date=yesterday
        )

        gc.sync_link(link)

        google.delete.assert_not_called()
        assert link.events.get(booking_code=bookings[0].code).ended is True

    def test_two_that_ended_since_the_last_pass_are_both_kept(self, google, three_reservations):
        _shed_, bookings, link = three_reservations
        gc.sync_link(link)
        _end(bookings[0])
        _end(bookings[1])

        gc.sync_link(link)

        google.delete.assert_not_called()
        assert set(link.events.filter(ended=True).values_list("booking_code", flat=True)) == {
            bookings[0].code,
            bookings[1].code,
        }

    def test_one_that_leaves_the_calendar_before_it_ends_is_taken_out(
        self, google, three_reservations
    ):
        """Still in the database, still ahead, but no longer a reservation the calendar
        shows: that is not a reservation that ended, and its event goes."""
        _shed_, bookings, link = three_reservations
        gc.sync_link(link)
        BookingPeriod.objects.filter(pk=bookings[0].pk).update(status=BookingPeriod.Status.EXPIRED)

        result = gc.sync_link(link)

        assert result["deleted"] == 1
        google.delete.assert_called_once_with(
            "access", "cal", gc.event_id(link.code, bookings[0].code)
        )
        assert not link.events.filter(booking_code=bookings[0].code).exists()


def _end(booking):
    yesterday = timezone.localdate() - datetime.timedelta(days=1)
    BookingPeriod.objects.filter(pk=booking.pk).update(
        start_date=yesterday - datetime.timedelta(days=1), end_date=yesterday
    )


class TestAnEndedReservation:
    """What happened stays in the curator's Google calendar, unless the reservation
    itself is deleted: then its event (with the requester's name) goes too."""

    @pytest.fixture
    def ended(self, google, three_reservations):
        shed, bookings, link = three_reservations
        gc.sync_link(link)
        _end(bookings[0])
        gc.sync_link(link)
        google.put.reset_mock()
        return shed, bookings, link

    def test_a_later_pass_never_asks_about_it_again(self, google, ended):
        _shed_, bookings, link = ended

        with CaptureQueriesContext(connection) as queries:
            result = gc.sync_link(link)

        assert result["put"] == result["deleted"] == 0
        assert not any(bookings[0].code in query["sql"] for query in queries.captured_queries)
        google.put.assert_not_called()
        google.delete.assert_not_called()

    def test_it_stays_in_google_pass_after_pass(self, google, ended):
        _shed_, bookings, link = ended

        for _ in range(3):
            gc.sync_link(link)

        google.delete.assert_not_called()
        assert link.events.get(booking_code=bookings[0].code).ended is True

    def test_once_the_reservation_is_deleted_the_next_pass_takes_its_event_out(self, google, ended):
        _shed_, bookings, link = ended
        code = bookings[0].code

        bookings[0].delete()
        result = gc.sync_link(link)

        google.delete.assert_called_once_with("access", "cal", gc.event_id(link.code, code))
        assert result["deleted"] == 1
        assert not link.events.filter(booking_code=code).exists()

    def test_once_the_requester_erases_their_account_their_ended_events_go(self, google, ended):
        _shed_, bookings, link = ended
        lele = bookings[0].requester_code

        delete_account(lele)
        gc.sync_link(link)

        # The two upcoming ones went with the account as reservations no longer
        # wanted; the ended one is taken out too.
        deleted = sorted(call.args[2] for call in google.delete.call_args_list)
        assert deleted == sorted(gc.event_id(link.code, b.code) for b in bookings)
        assert not link.events.exists()

    def test_a_loan_lent_again_after_it_ended_is_live_once_more(self, google, ended):
        _shed_, bookings, link = ended
        tomorrow = timezone.localdate() + datetime.timedelta(days=1)
        BookingPeriod.objects.filter(pk=bookings[0].pk).update(end_date=tomorrow)

        gc.sync_link(link)
        gc.sync_link(link)

        assert google.put.call_count == 1
        assert link.events.get(booking_code=bookings[0].code).ended is False


class TestFailures:
    def test_a_refused_token_breaks_the_link_and_sends_nothing(self, google, three_reservations):
        _shed_, _bookings, link = three_reservations
        google.token.side_effect = gc.GoogleCalendarError(
            "Google answered 400 invalid_grant", retryable=False, reason="invalid_grant"
        )

        result = gc.sync_link(link)

        assert result["broken"] is True
        assert result["error"] == "Google answered 400 invalid_grant"
        google.put.assert_not_called()
        link.refresh_from_db()
        assert link.status == GoogleCalendarLink.Status.BROKEN
        assert link.last_synced_at is None

    def test_google_down_while_refreshing_the_token_does_not_break_the_link(
        self, google, three_reservations
    ):
        _shed_, _bookings, link = three_reservations
        google.token.side_effect = gc.GoogleCalendarError(
            "Google answered 503", retryable=True, status=503
        )

        result = gc.sync_link(link)

        assert result["broken"] is False
        assert result["error"] == "Google answered 503"
        link.refresh_from_db()
        assert link.status == GoogleCalendarLink.Status.OK

    def test_a_timeout_half_way_keeps_what_was_done_and_the_next_pass_goes_on(
        self, google, three_reservations
    ):
        _shed_, _bookings, link = three_reservations
        google.put.side_effect = [None, gc.GoogleCalendarError("slow", retryable=True), None]

        first = gc.sync_link(link)

        assert first["put"] == 1 and first["error"] and not first["broken"]
        assert link.events.count() == 1
        link.refresh_from_db()
        assert link.last_synced_at is None
        assert link.status == GoogleCalendarLink.Status.OK

        google.put.reset_mock()
        google.put.side_effect = None
        second = gc.sync_link(link)

        assert second["put"] == 2
        assert link.events.count() == 3


class TestTheCommand:
    def test_without_the_variables_it_does_nothing_and_says_so(self, google, settings):
        settings.GOOGLE_CALENDAR_CLIENT_ID = ""
        out = StringIO()

        call_command("sync_google_calendars", stdout=out)

        assert "not configured" in out.getvalue()
        google.token.assert_not_called()

    def test_one_failing_link_does_not_stop_the_others(self, google, three_reservations):
        _shed_, _bookings, good = three_reservations
        other_shed, other_room = _shed("GSSHD2")
        _reserve(other_room, other_shed.owner, 2, "GSBK10")
        bad = _link(other_shed)
        broken_shed, _room = _shed("GSSHD3")
        resting = _link(broken_shed)
        GoogleCalendarLink.objects.filter(pk=resting.pk).update(
            status=GoogleCalendarLink.Status.BROKEN
        )

        def put(token, calendar, event_code, fields):
            if event_code == gc.event_id(bad.code, "GSBK10"):
                raise RuntimeError("unexpected")

        google.put.side_effect = put
        out = StringIO()

        call_command("sync_google_calendars", stdout=out)

        assert good.events.count() == 3
        summary = (
            "Links: 2 · put: 3 · deleted: 0 · broken: 0 · dropped (no longer curators): 0 · "
            "left for the next pass: 1"
        )
        assert summary in out.getvalue()

    def test_the_summary_counts_a_broken_link_and_one_left_for_later(
        self, google, three_reservations
    ):
        """A refused token marks its link broken; a busy Google leaves another for the
        next pass. The summary tells the two apart, and the healthy link is synced."""
        _shed_, _bookings, good = three_reservations
        refused_shed, refused_room = _shed("GSSHD4")
        _reserve(refused_room, refused_shed.owner, 2, "GSBK40")
        refused = _link(refused_shed)
        refused.keep_refresh_token("revoked")
        refused.save()
        busy_shed, busy_room = _shed("GSSHD5")
        _reserve(busy_room, busy_shed.owner, 2, "GSBK50")
        busy = _link(busy_shed)

        def token(refresh):
            if refresh == "revoked":
                raise gc.GoogleCalendarError("400", retryable=False, reason="invalid_grant")
            return "access"

        def put(token_, calendar, event_code, fields):
            if event_code == gc.event_id(busy.code, "GSBK50"):
                raise gc.GoogleCalendarError("Google answered 503", retryable=True, status=503)

        google.token.side_effect = token
        google.put.side_effect = put
        out = StringIO()

        call_command("sync_google_calendars", stdout=out)

        summary = (
            "Links: 3 · put: 3 · deleted: 0 · broken: 1 · dropped (no longer curators): 0 · "
            "left for the next pass: 1"
        )
        assert summary in out.getvalue()
        refused.refresh_from_db()
        busy.refresh_from_db()
        assert refused.status == GoogleCalendarLink.Status.BROKEN
        assert busy.status == GoogleCalendarLink.Status.OK
        assert good.events.count() == 3


class TestACappedPass:
    """A sync run inside a web request stops after a number of calls to Google; the
    scheduled command finishes what it left."""

    @pytest.fixture
    def five_reservations(self):
        shed, room = _shed()
        lele = User.objects.create(code="GSLELE", email="lele@your-domain.test", name="Lele")
        bookings = [_reserve(room, lele, n + 1, f"GSBK0{n}") for n in range(5)]
        return bookings, _link(shed)

    def test_it_stops_at_the_cap_keeps_what_it_wrote_and_says_so(self, google, five_reservations):
        _bookings, link = five_reservations

        result = gc.sync_link(link, max_calls=2)

        assert google.put.call_count == 2
        assert link.events.count() == 2
        assert result["put"] == 2
        assert result["partial"] is True
        assert result["error"] == ""
        link.refresh_from_db()
        assert link.last_synced_at is None

    def test_a_pass_without_a_cap_puts_only_what_was_left(self, google, five_reservations):
        bookings, link = five_reservations
        gc.sync_link(link, max_calls=2)
        done = set(link.events.values_list("booking_code", flat=True))
        google.put.reset_mock()

        result = gc.sync_link(link)

        assert result["put"] == 3
        assert result["partial"] is False
        left = {b.code for b in bookings} - done
        assert _put_codes(google) == sorted(gc.event_id(link.code, c) for c in left)
        link.refresh_from_db()
        assert link.last_synced_at is not None

    def test_a_pass_that_needs_exactly_the_cap_ends_whole(self, google, five_reservations):
        _bookings, link = five_reservations

        result = gc.sync_link(link, max_calls=5)

        assert result["put"] == 5
        assert result["partial"] is False
        link.refresh_from_db()
        assert link.last_synced_at is not None

    def test_deleting_an_event_counts_against_the_cap(self, google, five_reservations):
        bookings, link = five_reservations
        gc.sync_link(link)
        BookingPeriod.objects.filter(pk__in=[bookings[0].pk, bookings[1].pk]).delete()

        result = gc.sync_link(link, max_calls=1)

        assert google.delete.call_count == 1
        assert result["deleted"] == 1
        assert result["partial"] is True
        assert link.events.count() == 4

    @staticmethod
    def _clock(google, start=100.0, per_call=10.0):
        """A monotonic clock that moves `per_call` seconds with every event put."""
        now = [start]
        google.put.side_effect = lambda *a, **k: now.__setitem__(0, now[0] + per_call)
        fake = mock.Mock()
        fake.monotonic.side_effect = lambda: now[0]
        return mock.patch.object(gc, "time", fake)

    def test_it_stops_when_the_time_is_up_and_keeps_what_it_wrote(self, google, five_reservations):
        _bookings, link = five_reservations

        # 100 → 110 → 120: past 115 after the second call, so no third is started.
        with self._clock(google):
            result = gc.sync_link(link, deadline=115.0)

        assert google.put.call_count == 2
        assert link.events.count() == 2
        assert result["partial"] is True
        assert result["error"] == ""
        link.refresh_from_db()
        assert link.last_synced_at is None

    def test_without_a_deadline_a_slow_google_still_gets_every_event(
        self, google, five_reservations
    ):
        _bookings, link = five_reservations

        with self._clock(google, per_call=1000.0):
            result = gc.sync_link(link)

        assert result["put"] == 5
        assert result["partial"] is False
        link.refresh_from_db()
        assert link.last_synced_at is not None

    def test_the_command_puts_every_reservation_with_no_cap(self, google):
        shed, room = _shed()
        lele = User.objects.create(code="GSLELE", email="lele@your-domain.test", name="Lele")
        many = INLINE_SYNC_MAX_CALLS + 1
        for n in range(many):
            _reserve(room, lele, n + 1, f"GSB{n:03d}")
        link = _link(shed)

        call_command("sync_google_calendars", stdout=StringIO())

        assert google.put.call_count == many
        assert link.events.count() == many
        link.refresh_from_db()
        assert link.last_synced_at is not None


def test_the_ledger_never_holds_two_rows_for_one_reservation(google, three_reservations):
    _shed_, bookings, link = three_reservations
    gc.sync_link(link)
    BookingPeriod.objects.filter(pk=bookings[0].pk).update(project_note="New note")

    gc.sync_link(link)

    assert GoogleCalendarEvent.objects.filter(link=link).count() == 3


class TestOnlyWhileTheyRunTheCollection:
    """A link belongs to someone who runs the collection. Once they no longer do, the
    next pass sends nothing more to their Google account: it revokes and forgets."""

    @pytest.fixture
    def co_curated(self, google):
        shed, room = _shed("GSSHD5")
        lele = User.objects.create(code="GSLEL5", email="lele5@your-domain.test", name="Lele")
        shed.invites.add(lele)
        shed.co_owners.add(lele)
        _reserve(room, shed.owner, 2, "GSBK50")
        link = GoogleCalendarLink(collection=shed, user=lele, calendar_id="cal")
        link.keep_refresh_token("lele-refresh")
        link.save()
        GoogleCalendarEvent.objects.create(link=link, booking_code="GSBK50", fingerprint="x")
        return shed, lele, link

    def test_a_demoted_co_curator_gets_nothing_more_and_the_link_goes(
        self, google, co_curated, django_capture_on_commit_callbacks
    ):
        shed, lele, link = co_curated
        shed.co_owners.remove(lele)

        with (
            mock.patch.object(gc, "revoke") as revoke,
            django_capture_on_commit_callbacks(execute=True),
        ):
            result = gc.sync_link(link)

        assert result["dropped"] is True
        google.token.assert_not_called()
        google.put.assert_not_called()
        google.delete.assert_not_called()
        revoke.assert_called_once_with("lele-refresh")
        assert not GoogleCalendarLink.objects.filter(pk=link.pk).exists()
        assert not GoogleCalendarEvent.objects.filter(link_id=link.pk).exists()

    def test_a_refused_revoke_still_forgets_the_link(
        self, google, co_curated, django_capture_on_commit_callbacks
    ):
        shed, lele, link = co_curated
        shed.co_owners.remove(lele)

        with (
            mock.patch.object(
                gc, "revoke", side_effect=gc.GoogleCalendarError("down", retryable=True)
            ) as revoke,
            django_capture_on_commit_callbacks(execute=True),
        ):
            result = gc.sync_link(link)

        revoke.assert_called_once_with("lele-refresh")
        assert result["dropped"] is True
        assert not GoogleCalendarLink.objects.filter(pk=link.pk).exists()

    def test_a_co_curator_who_still_runs_it_is_synced(self, google, co_curated):
        _shed_, _lele, link = co_curated

        with mock.patch.object(gc, "revoke") as revoke:
            result = gc.sync_link(link)

        assert result["dropped"] is False
        revoke.assert_not_called()
        assert google.put.call_count == 1

    def test_the_founder_is_synced(self, google, three_reservations):
        _shed_, _bookings, link = three_reservations

        with mock.patch.object(gc, "revoke") as revoke:
            result = gc.sync_link(link)

        assert result == {
            "put": 3,
            "deleted": 0,
            "broken": False,
            "error": "",
            "dropped": False,
            "partial": False,
        }
        revoke.assert_not_called()

    def test_the_command_counts_the_links_it_dropped(self, google, co_curated):
        shed, lele, _link = co_curated
        shed.co_owners.remove(lele)
        out = StringIO()

        with mock.patch.object(gc, "revoke"):
            call_command("sync_google_calendars", stdout=out)

        assert "dropped (no longer curators): 1" in out.getvalue()


class TestACalendarDeletedInGoogle:
    """The person may delete the "OIUEEI · …" calendar from Google. Putting an event
    there then answers 404 (or 410) on every pass: the link turns BROKEN, so the page
    offers to connect again, instead of failing quietly forever. A 404 deleting one
    *event* is that event, already gone, and counts as done."""

    @pytest.mark.parametrize("status", [404, 410])
    def test_putting_into_a_calendar_that_is_gone_breaks_the_link(
        self, google, three_reservations, status
    ):
        _shed_, _bookings, link = three_reservations
        google.put.side_effect = gc.GoogleCalendarError(
            f"Google answered {status}", retryable=False, status=status
        )

        result = gc.sync_link(link)

        assert result["broken"] is True
        assert google.put.call_count == 1
        link.refresh_from_db()
        assert link.status == GoogleCalendarLink.Status.BROKEN
        assert link.last_synced_at is None

    def test_a_broken_google_is_not_a_deleted_calendar(self, google, three_reservations):
        _shed_, _bookings, link = three_reservations
        google.put.side_effect = gc.GoogleCalendarError(
            "Google answered 500", retryable=True, status=500
        )

        first = gc.sync_link(link)
        google.put.side_effect = None
        google.put.reset_mock()
        second = gc.sync_link(link)

        assert first["broken"] is False and first["error"]
        link.refresh_from_db()
        assert link.status == GoogleCalendarLink.Status.OK
        assert second["put"] == 3

    def test_an_event_google_no_longer_has_is_deleted_without_breaking_anything(
        self, three_reservations
    ):
        _shed_, bookings, link = three_reservations
        GoogleCalendarEvent.objects.create(link=link, booking_code="GONE01", fingerprint="x")
        gone = mock.Mock(status_code=404, ok=False)
        gone.json.return_value = {"error": {"status": "NOT_FOUND"}}
        created = mock.Mock(status_code=200, ok=True)
        with (
            mock.patch.object(gc, "access_token", return_value="access"),
            mock.patch.object(gc.requests, "request") as http,
        ):
            http.side_effect = lambda method, url, **kw: gone if method == "DELETE" else created
            result = gc.sync_link(link)

        assert result == {
            "put": 3,
            "deleted": 1,
            "broken": False,
            "error": "",
            "dropped": False,
            "partial": False,
        }
        link.refresh_from_db()
        assert link.status == GoogleCalendarLink.Status.OK
        assert not link.events.filter(booking_code="GONE01").exists()
