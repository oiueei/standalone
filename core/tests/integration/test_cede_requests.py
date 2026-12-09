"""Asking someone to give up a booking of a shared thing.

A stretch that overlaps one other member's booking becomes a request to give it up:
the holder decides, with two one-click links or from the app. Giving it up is
voluntary — with no answer the booking stays theirs, and the request lapses when it
expires or when their booking starts — and it cancels their whole booking.

The clock stands at Wednesday 6 January 2027, 12:00 (UTC in tests).
"""

from datetime import datetime, timedelta

import pytest
import time_machine
from django.core import mail
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import RSVP, BookingPeriod, Collection, Thing, User
from core.models.notification import InAppNotification

pytestmark = pytest.mark.django_db

NOW = "2027-01-06 12:00:00+00:00"
REQUEST_URL = "/api/v1/things/{}/request/"


@pytest.fixture(autouse=True)
def frozen():
    with time_machine.travel(NOW, tick=False) as traveller:
        yield traveller


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


@pytest.fixture
def van(user, user2):
    """Lala's (``user``) pool and its van by the hour; Lili holds Friday 18:00 to
    Saturday 10:00, and Lele (``user2``) wants Saturday 08:00 to 12:00."""
    lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
    pool = Collection.objects.create(
        code="POOL01",
        owner=user,
        headline="Shared things",
        kind=Collection.Kind.POOL,
        allowed_thing_types=["ASSET_THING"],
    )
    pool.invites.add(user2, lili)
    thing = Thing.objects.create(
        code="VAN001",
        type=Thing.Type.ASSET_THING,
        owner=user,
        headline="Van",
        asset_unit=Thing.AssetUnit.HOUR,
        asset_min=60,
        asset_max=1440,
    )
    pool.things.add(thing)
    held = BookingPeriod.objects.create(
        code="HELD01",
        thing_code=thing,
        thing_type=thing.type,
        requester_code=lili,
        requester_email=lili.email,
        owner_code=user,
        start_date=datetime(2027, 1, 8).date(),
        end_date=datetime(2027, 1, 10).date(),
        start_time=datetime(2027, 1, 8, 18).time(),
        end_time=datetime(2027, 1, 9, 10).time(),
        status=BookingPeriod.Status.ACCEPTED,
    )
    return {"thing": thing, "held": held, "owner": user, "asker": user2, "holder": lili}


def _ask(van, note="Moving house, only the morning."):
    response = _client(van["asker"]).post(
        REQUEST_URL.format(van["thing"].code),
        {"start": "2027-01-09T08:00", "end": "2027-01-09T12:00", "note": note},
        format="json",
    )
    assert response.status_code == 201, response.data
    return BookingPeriod.objects.get(code=response.data["booking_code"])


class TestAsking:
    def test_meeting_one_booking_asks_its_holder_and_nobody_else(self, van):
        mail.outbox.clear()

        request = _ask(van)

        assert request.status == BookingPeriod.Status.PENDING
        assert request.displaces_id == "HELD01"
        assert request.project_note == "Moving house, only the morning."
        (email,) = mail.outbox
        assert email.to == [van["holder"].email]
        assert "if you don't answer, it stays yours" in email.body
        assert "your whole booking is cancelled" in email.body
        assert "Moving house" in email.body
        notice = InAppNotification.objects.get(type=InAppNotification.Type.CEDE_REQUESTED)
        assert notice.user_id == van["holder"].code
        assert notice.payload["booking_code"] == request.code
        links = set(
            RSVP.objects.filter(target_code=request.code).values_list("action", "user_code")
        )
        assert links == {("ASSET_CEDE", "LILI01"), ("ASSET_KEEP", "LILI01")}

    def test_a_request_does_not_hold_the_stretch(self, van):
        _ask(van)

        van["thing"].refresh_from_db()
        assert BookingPeriod.objects.get(code="HELD01").status == "ACCEPTED"

    def test_one_waiting_request_per_booking(self, van):
        _ask(van)
        other = User.objects.create(code="LOLO01", email="lolo@your-domain.test", name="Lolo")
        van["thing"].collections.first().invites.add(other)

        response = _client(other).post(
            REQUEST_URL.format(van["thing"].code),
            {"start": "2027-01-09T09:00", "end": "2027-01-09T11:00"},
            format="json",
        )

        assert response.status_code == 409
        assert response.data["code"] == "asset_cede_pending"


class TestAnswering:
    def test_giving_it_up_cancels_theirs_whole_and_makes_the_stretch_the_askers(
        self, van, django_capture_on_commit_callbacks
    ):
        request = _ask(van)
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            response = _client(van["holder"]).post(f"/api/v1/bookings/{request.code}/cede/")

        assert response.data == {"status": "ok", "outcome": "ceded"}
        van["held"].refresh_from_db()
        request.refresh_from_db()
        assert van["held"].status == BookingPeriod.Status.CANCELLED
        assert request.status == BookingPeriod.Status.ACCEPTED
        told = {m.to[0] for m in mail.outbox}
        assert told == {van["asker"].email, van["holder"].email, van["owner"].email}
        answered = InAppNotification.objects.get(type=InAppNotification.Type.CEDE_ANSWERED)
        assert (answered.user_id, answered.payload["outcome"]) == (van["asker"].code, "ceded")
        assert not InAppNotification.objects.filter(type="CEDE_REQUESTED").exists()
        assert not RSVP.objects.filter(target_code=request.code).exists()

    def test_keeping_it_tells_the_asker_kindly_and_changes_nothing_else(self, van):
        request = _ask(van)
        mail.outbox.clear()

        response = _client(van["holder"]).post(f"/api/v1/bookings/{request.code}/keep/")

        assert response.data["outcome"] == "kept"
        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.REJECTED
        assert BookingPeriod.objects.get(code="HELD01").status == "ACCEPTED"
        (email,) = mail.outbox
        assert email.to == [van["asker"].email]
        assert "another free stretch" in email.body

    def test_only_the_holder_answers(self, van):
        request = _ask(van)

        for intruder in (van["asker"], van["owner"]):
            response = _client(intruder).post(f"/api/v1/bookings/{request.code}/cede/")
            assert response.status_code == 403
            assert response.data["code"] == "cede_forbidden"
        assert BookingPeriod.objects.get(code="HELD01").status == "ACCEPTED"

    def test_nor_does_the_team_accept_it_as_a_request(self, van):
        request = _ask(van)

        response = _client(van["owner"]).post(f"/api/v1/bookings/{request.code}/accept/")

        assert response.status_code == 403
        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.PENDING

    def test_answered_once_it_cannot_be_answered_again(self, van):
        request = _ask(van)
        client = _client(van["holder"])
        client.post(f"/api/v1/bookings/{request.code}/keep/")

        again = client.post(f"/api/v1/bookings/{request.code}/cede/")

        assert again.status_code == 400
        assert again.data["code"] == "cede_not_pending"
        assert BookingPeriod.objects.get(code="HELD01").status == "ACCEPTED"

    def test_if_their_booking_has_started_by_then_the_request_lapses(self, van, frozen):
        request = _ask(van)
        frozen.move_to("2027-01-08 19:00:00+00:00")

        response = _client(van["holder"]).post(f"/api/v1/bookings/{request.code}/cede/")

        assert response.data["outcome"] == "expired"
        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.EXPIRED
        assert BookingPeriod.objects.get(code="HELD01").status == "ACCEPTED"


class TestTheLinks:
    def _link(self, request, action):
        return RSVP.objects.get(target_code=request.code, action=action)

    def test_opening_the_link_gives_nothing_up(self, van):
        request = _ask(van)
        token = self._link(request, "ASSET_CEDE").token

        preview = APIClient().get(f"/api/v1/auth/verify/{token}/")

        assert preview.data["requires_confirmation"] is True
        assert BookingPeriod.objects.get(code="HELD01").status == "ACCEPTED"
        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.PENDING

    def test_confirming_it_does(self, van):
        request = _ask(van)
        token = self._link(request, "ASSET_CEDE").token

        response = APIClient().post(f"/api/v1/auth/verify/{token}/")

        assert response.data["outcome"] == "ceded"
        assert BookingPeriod.objects.get(code="HELD01").status == "CANCELLED"

    def test_the_keep_link_keeps(self, van):
        request = _ask(van)
        token = self._link(request, "ASSET_KEEP").token

        APIClient().post(f"/api/v1/auth/verify/{token}/")

        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.REJECTED


class TestWithNoAnswer:
    def test_it_lapses_after_the_expiry_hours_and_the_asker_hears(self, van, settings, frozen):
        settings.BOOKING_EXPIRY_HOURS = 24
        request = _ask(van)
        mail.outbox.clear()
        frozen.move_to("2027-01-07 12:30:00+00:00")

        BookingPeriod.expire_old_pending()

        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.EXPIRED
        assert BookingPeriod.objects.get(code="HELD01").status == "ACCEPTED"
        (email,) = mail.outbox
        assert email.to == [van["asker"].email]
        assert InAppNotification.objects.get(type="CEDE_ANSWERED").payload["outcome"] == "expired"
        assert not InAppNotification.objects.filter(type="CEDE_REQUESTED").exists()

    def test_or_when_the_booking_it_asks_for_starts_whichever_is_first(self, van, frozen):
        request = _ask(van)
        frozen.move_to("2027-01-08 18:00:00+00:00")

        BookingPeriod.expire_old_pending()

        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.EXPIRED

    def test_not_before_either(self, van, frozen):
        request = _ask(van)
        frozen.move_to("2027-01-08 17:30:00+00:00")

        BookingPeriod.expire_old_pending()

        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.PENDING


class TestWithdrawing:
    def test_whoever_asked_withdraws_it_while_it_waits(self, van):
        request = _ask(van)

        response = _client(van["asker"]).post(f"/api/v1/bookings/{request.code}/cancel/")

        assert response.status_code == 200, response.data
        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.CANCELLED
        assert not RSVP.objects.filter(target_code=request.code).exists()
        assert not InAppNotification.objects.filter(type="CEDE_REQUESTED").exists()


class TestWhatEachSideSees:
    def test_the_holder_sees_who_asks_them_and_the_asker_whose_booking(self, van):
        request = _ask(van)

        mine = _client(van["holder"]).get("/api/v1/my-bookings/").data["results"]
        theirs = _client(van["asker"]).get("/api/v1/my-bookings/").data["results"]

        (held_row,) = mine
        assert held_row["cede_request"]["code"] == request.code
        assert held_row["cede_request"]["requester_name"] == van["asker"].name
        (asked_row,) = theirs
        assert asked_row["displaces"]["holder_name"] == "Lili"
        assert asked_row["cede_request"] is None

    def test_the_calendar_shows_the_request_as_one(self, van):
        request = _ask(van)

        rows = _client(van["asker"]).get(f"/api/v1/things/{van['thing'].code}/calendar/").data

        asked = next(r for r in rows if r["status"] == "PENDING")
        assert asked["displaces"] == "HELD01"
        assert next(r for r in rows if r["status"] == "ACCEPTED")["displaces"] is None
        assert request.code  # the row exists


def test_a_request_that_has_lapsed_is_no_longer_valid(van, frozen):
    request = _ask(van)
    assert request.is_valid()

    frozen.move_to(timezone.make_aware(datetime(2027, 1, 8, 18)) + timedelta(minutes=1))

    assert not BookingPeriod.objects.get(code=request.code).is_valid()


class TestAWaitingRequestKeepsItsStretch:
    """Review fix: a waiting request keeps the whole stretch it asks for, so giving the
    booking up never leaves two bookings on top of each other."""

    def test_nobody_books_the_free_part_of_it_while_it_waits(self, van):
        _ask(van)  # Saturday 08:00-12:00 over Lili's night; 10:00-12:00 is free
        lolo = User.objects.create(code="LOLO01", email="lolo@your-domain.test", name="Lolo")
        van["thing"].collections.first().invites.add(lolo)

        response = _client(lolo).post(
            REQUEST_URL.format(van["thing"].code),
            {"start": "2027-01-09T10:00", "end": "2027-01-09T12:00"},
            format="json",
        )

        assert response.status_code == 409
        assert response.data["code"] == "asset_cede_pending"
        assert not BookingPeriod.objects.filter(requester_code=lolo).exists()

    def test_and_if_something_got_there_anyway_giving_it_up_lets_the_request_lapse(self, van):
        request = _ask(van)
        lolo = User.objects.create(code="LOLO01", email="lolo@your-domain.test", name="Lolo")
        BookingPeriod.objects.create(
            thing_code=van["thing"],
            thing_type="ASSET_THING",
            requester_code=lolo,
            requester_email=lolo.email,
            owner_code=van["owner"],
            start_date=datetime(2027, 1, 9).date(),
            end_date=datetime(2027, 1, 10).date(),
            start_time=datetime(2027, 1, 9, 10).time(),
            end_time=datetime(2027, 1, 9, 12).time(),
            status="ACCEPTED",
        )

        response = _client(van["holder"]).post(f"/api/v1/bookings/{request.code}/cede/")

        assert response.data["outcome"] == "expired"
        assert BookingPeriod.objects.get(code="HELD01").status == "ACCEPTED"
        request.refresh_from_db()
        assert request.status == BookingPeriod.Status.EXPIRED

    def test_nor_over_the_pause(self, van):
        request = _ask(van)
        Thing.objects.filter(code="VAN001").update(
            paused_from=datetime(2027, 1, 9).date(), paused_until=datetime(2027, 1, 9).date()
        )

        response = _client(van["holder"]).post(f"/api/v1/bookings/{request.code}/cede/")

        assert response.data["outcome"] == "expired"


def test_a_request_lapses_when_the_stretch_it_asks_for_starts_first(van, frozen):
    """The stretch asked for may start before the booking it overlaps: Friday 16:00 to
    Saturday 10:00 over Lili's Friday 18:00."""
    response = _client(van["asker"]).post(
        REQUEST_URL.format(van["thing"].code),
        {"start": "2027-01-08T16:00", "end": "2027-01-09T10:00"},
        format="json",
    )
    request = BookingPeriod.objects.get(code=response.data["booking_code"])
    frozen.move_to("2027-01-08 16:30:00+00:00")

    answer = _client(van["holder"]).post(f"/api/v1/bookings/{request.code}/cede/")

    assert answer.data["outcome"] == "expired"
    assert BookingPeriod.objects.get(code="HELD01").status == "ACCEPTED"


def test_the_members_calendar_marks_what_is_the_readers(van):
    _ask(van)

    rows = _client(van["asker"]).get(f"/api/v1/things/{van['thing'].code}/calendar/").data

    assert {(row["status"], row["mine"]) for row in rows} == {
        ("ACCEPTED", False),
        ("PENDING", True),
    }


def test_whoever_runs_the_group_reads_the_members_calendar_when_asking_for_it(van):
    _ask(van)

    rows = (
        _client(van["owner"]).get(f"/api/v1/things/{van['thing'].code}/calendar/?for=request").data
    )

    asked = next(row for row in rows if row["status"] == "PENDING")
    assert asked["displaces"] == "HELD01"
    assert "requester_email" not in asked
