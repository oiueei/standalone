"""ASSET_THING — things a group shares, in a pool.

A member books a stretch of a shared thing: whole days, or date-time to date-time on a
30-minute grid that may run across midnight. A free stretch is theirs at once, like a
shed's reservation; each thing has its own rules (shortest and longest booking, how
many hours ahead at least, how many days ahead at most) and no opening hours. The
group's members see who holds each stretch, by name only.

The clock stands at Wednesday 6 January 2027, 12:00 (the deployment's time zone, UTC in
tests) for every test; clients sign in inside that moment.
"""

from datetime import date, datetime, time, timedelta

import pytest
import time_machine
from django.core import mail
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import BookingPeriod, Collection, Thing, User
from core.models.notification import InAppNotification
from core.models.transfer import ThingTransfer
from core.services.booking_service import asset_request_violation
from core.services.calendar_export_service import build_calendar_export
from core.services.google_calendar_service import _desired_events

pytestmark = pytest.mark.django_db

NOW = "2027-01-06 12:00:00+00:00"
WED = date(2027, 1, 6)
REQUEST_URL = "/api/v1/things/{}/request/"
CANCEL_URL = "/api/v1/bookings/{}/cancel/"


@pytest.fixture(autouse=True)
def frozen():
    with time_machine.travel(NOW, tick=False):
        yield


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


@pytest.fixture
def pool(user, user2):
    """Lala's (``user``) pool with a van booked by the hour (one hour to a day, two
    hours' notice, up to 60 days ahead) and a drone booked by the day (one to three);
    Lele (``user2``) and Lili are members."""
    lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
    collection = Collection.objects.create(
        code="POOL01",
        owner=user,
        headline="Shared things",
        kind=Collection.Kind.POOL,
        allowed_thing_types=["ASSET_THING"],
    )
    collection.invites.add(user2, lili)
    van = Thing.objects.create(
        code="VAN001",
        type=Thing.Type.ASSET_THING,
        owner=user,
        headline="Van",
        asset_unit=Thing.AssetUnit.HOUR,
        asset_min=60,
        asset_max=1440,
        asset_notice_hours=2,
        asset_horizon_days=60,
    )
    drone = Thing.objects.create(
        code="DRN001",
        type=Thing.Type.ASSET_THING,
        owner=user,
        headline="Drone",
        asset_unit=Thing.AssetUnit.DAY,
        asset_min=1,
        asset_max=3,
    )
    collection.things.add(van, drone)
    return {
        "collection": collection,
        "van": van,
        "drone": drone,
        "owner": user,
        "member": user2,
        "lili": lili,
    }


def _book(client, thing, start, end, note=""):
    return client.post(
        REQUEST_URL.format(thing.code),
        {"start": start, "end": end, "note": note},
        format="json",
    )


def _held(thing, requester, start, end):
    """An ACCEPTED booking of ``thing`` for the stretch ``[start, end)`` (datetimes)."""
    by_hour = thing.asset_unit == Thing.AssetUnit.HOUR
    return BookingPeriod.objects.create(
        thing_code=thing,
        thing_type=thing.type,
        requester_code=requester,
        requester_email=requester.email,
        owner_code=thing.owner,
        start_date=start.date(),
        end_date=end.date() + timedelta(days=1) if by_hour else end.date(),
        start_time=start.time() if by_hour else None,
        end_time=end.time() if by_hour else None,
        status=BookingPeriod.Status.ACCEPTED,
    )


class TestAFreeStretch:
    def test_is_the_members_at_once_and_the_group_is_told(
        self, pool, django_capture_on_commit_callbacks
    ):
        with django_capture_on_commit_callbacks(execute=True):
            response = _book(
                _client(pool["member"]), pool["van"], "2027-01-08T18:00", "2027-01-09T10:00", "Move"
            )

        assert response.status_code == 201, response.data
        booking = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert booking.status == BookingPeriod.Status.ACCEPTED
        assert booking.span() == (datetime(2027, 1, 8, 18), datetime(2027, 1, 9, 10))
        assert booking.project_note == "Move"
        assert booking.requester_email == pool["member"].email
        assert not ThingTransfer.objects.exists()
        assert InAppNotification.objects.filter(
            user=pool["owner"], type=InAppNotification.Type.ASSET_BOOKED
        ).exists()
        assert {m.to[0] for m in mail.outbox} == {
            pool["owner"].email,
            pool["member"].email,
            pool["lili"].email,
        }

    def test_by_the_day_it_is_whole_days(self, pool):
        response = _book(_client(pool["member"]), pool["drone"], "2027-01-10", "2027-01-12")

        assert response.status_code == 201, response.data
        booking = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert (booking.start_date, booking.end_date, booking.start_time) == (
            date(2027, 1, 10),
            date(2027, 1, 12),
            None,
        )


class TestTheTeamReservesToo:
    """The van belongs to everyone: whoever runs a pool books its things like any member."""

    def test_the_owner_books_their_own_shared_thing(self, pool):
        response = _book(
            _client(pool["owner"]), pool["van"], "2027-01-08T18:00", "2027-01-09T10:00"
        )

        assert response.status_code == 201, response.data
        booking = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert booking.status == BookingPeriod.Status.ACCEPTED
        assert booking.requester_code == pool["owner"]

    def test_a_co_curator_books_it_too(self, pool):
        co = User.objects.create(code="COCU01", email="co@your-domain.test", name="Co")
        pool["collection"].invites.add(co)
        pool["collection"].co_owners.add(co)

        response = _book(_client(co), pool["drone"], "2027-01-10", "2027-01-11")

        assert response.status_code == 201, response.data
        booking = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert (booking.requester_code, booking.status) == (co, "ACCEPTED")

    def test_the_owner_is_not_told_of_their_own_booking_but_the_rest_of_the_group_is(
        self, pool, django_capture_on_commit_callbacks
    ):
        co = User.objects.create(code="COCU01", email="co@your-domain.test", name="Co")
        pool["collection"].invites.add(co)
        pool["collection"].co_owners.add(co)
        mail.outbox.clear()

        with django_capture_on_commit_callbacks(execute=True):
            _book(_client(pool["owner"]), pool["drone"], "2027-01-10", "2027-01-11")

        assert not InAppNotification.objects.filter(user=pool["owner"]).exists()
        assert InAppNotification.objects.filter(
            user=co, type=InAppNotification.Type.ASSET_BOOKED
        ).exists()
        assert pool["owner"].email in {m.to[0] for m in mail.outbox}  # their confirmation
        assert len([m for m in mail.outbox if m.to[0] == pool["owner"].email]) == 1

    def test_the_owner_can_be_asked_to_give_theirs_up_like_anyone(self, pool):
        _held(pool["van"], pool["owner"], datetime(2027, 1, 8, 13), datetime(2027, 1, 8, 15))

        response = _book(
            _client(pool["member"]), pool["van"], "2027-01-08T13:00", "2027-01-08T15:00"
        )

        assert response.status_code == 201, response.data
        request = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert request.displaces is not None
        assert InAppNotification.objects.filter(
            user=pool["owner"], type=InAppNotification.Type.CEDE_REQUESTED
        ).exists()

    def test_the_owner_can_ask_a_member_to_give_theirs_up(self, pool):
        _held(pool["van"], pool["member"], datetime(2027, 1, 8, 13), datetime(2027, 1, 8, 15))

        response = _book(
            _client(pool["owner"]), pool["van"], "2027-01-08T13:00", "2027-01-08T15:00"
        )

        assert response.status_code == 201, response.data
        assert InAppNotification.objects.filter(
            user=pool["member"], type=InAppNotification.Type.CEDE_REQUESTED
        ).exists()

    def test_a_loan_still_refuses_its_own_owner(self, pool, user):
        drill = Thing.objects.create(type=Thing.Type.LEND_THING, owner=user, headline="Drill")
        pool["collection"].things.add(drill)

        response = _client(user).post(REQUEST_URL.format(drill.code), {}, format="json")

        assert response.status_code == 400
        assert response.data["code"] == "cannot_request_own_thing"


class TestTheThingsRules:
    @pytest.mark.parametrize(
        "start,end",
        [
            ("2027-01-08T10:00", "2027-01-08T10:30"),  # under the hour
            ("2027-01-08T10:00", "2027-01-09T10:30"),  # over a day
        ],
    )
    def test_a_stretch_too_short_or_too_long_is_refused(self, pool, start, end):
        response = _book(_client(pool["member"]), pool["van"], start, end)

        assert response.status_code == 400
        assert response.data["code"] == "asset_length"
        assert response.data["params"] == {"min": 60, "max": 1440, "unit": "HOUR"}

    def test_the_shortest_and_the_longest_themselves_are_accepted(self, pool):
        client = _client(pool["member"])

        shortest = _book(client, pool["van"], "2027-01-08T10:00", "2027-01-08T11:00")
        longest = _book(client, pool["van"], "2027-01-10T10:00", "2027-01-11T10:00")

        assert (shortest.status_code, longest.status_code) == (201, 201)
        rows = BookingPeriod.objects.filter(thing_code=pool["van"]).order_by("start_date")
        assert [(row.span(), row.status) for row in rows] == [
            ((datetime(2027, 1, 8, 10), datetime(2027, 1, 8, 11)), "ACCEPTED"),
            ((datetime(2027, 1, 10, 10), datetime(2027, 1, 11, 10)), "ACCEPTED"),
        ]

    def test_by_the_day_four_days_is_too_long(self, pool):
        response = _book(_client(pool["member"]), pool["drone"], "2027-01-10", "2027-01-14")

        assert response.data["code"] == "asset_length"
        assert response.data["params"]["unit"] == "DAY"

    @pytest.mark.parametrize(
        "start,end",
        [
            ("2027-01-08T10:15", "2027-01-08T11:30"),  # the start off the grid
            ("2027-01-08T10:00", "2027-01-08T11:15"),  # the end off the grid
        ],
    )
    def test_either_end_off_the_grid_is_refused(self, pool, start, end):
        response = _book(_client(pool["member"]), pool["van"], start, end)

        assert response.status_code == 400
        assert response.data["code"] == "asset_off_grid"

    def test_off_the_half_hour_grid_is_refused(self, pool):
        response = _book(
            _client(pool["member"]), pool["van"], "2027-01-08T10:15", "2027-01-08T11:15"
        )

        assert response.status_code == 400
        assert response.data["code"] == "asset_off_grid"

    def test_inside_the_notice_is_refused_and_at_its_end_it_is_not(self, pool):
        client = _client(pool["member"])

        too_soon = _book(client, pool["van"], "2027-01-06T13:30", "2027-01-06T14:30")
        on_time = _book(client, pool["van"], "2027-01-06T14:00", "2027-01-06T15:00")

        assert too_soon.status_code == 400
        assert too_soon.data["code"] == "asset_too_soon"
        assert too_soon.data["params"] == {"hours": 2}
        assert on_time.status_code == 201, on_time.data

    def test_with_no_notice_it_can_start_now_but_not_before(self, pool):
        pool["van"].asset_notice_hours = 0
        pool["van"].save()
        client = _client(pool["member"])

        past = _book(client, pool["van"], "2027-01-06T11:30", "2027-01-06T13:00")
        now = _book(client, pool["van"], "2027-01-06T12:00", "2027-01-06T13:00")

        assert past.data["code"] == "asset_too_soon"
        assert now.status_code == 201, now.data

    def test_by_the_day_with_no_notice_today_is_bookable(self, pool):
        response = _book(_client(pool["member"]), pool["drone"], "2027-01-06", "2027-01-07")

        assert response.status_code == 201, response.data
        booking = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert (booking.start_date, booking.status) == (WED, "ACCEPTED")

    def test_the_last_day_of_the_horizon_is_bookable_and_the_next_is_not(self, pool):
        client = _client(pool["member"])
        last = WED + timedelta(days=60)
        after = last + timedelta(days=1)

        on_it = _book(client, pool["van"], f"{last}T10:00", f"{last}T11:00")
        beyond = _book(client, pool["van"], f"{after}T10:00", f"{after}T11:00")

        assert on_it.status_code == 201, on_it.data
        assert beyond.status_code == 400
        assert beyond.data["code"] == "asset_too_far"
        assert beyond.data["params"] == {"days": 60}

    def test_a_stretch_in_the_pause_is_refused(self, pool):
        pool["van"].paused_from = date(2027, 1, 9)
        pool["van"].paused_until = date(2027, 1, 9)
        pool["van"].save()

        response = _book(
            _client(pool["member"]), pool["van"], "2027-01-08T20:00", "2027-01-09T01:00"
        )

        assert response.status_code == 409
        assert response.data["code"] == "thing_paused"

    def test_somebody_outside_the_group_cannot_book(self, pool):
        outsider = User.objects.create(code="OUTS01", email="lulu@your-domain.test", name="Lulu")
        pool["collection"].visibility = Collection.Visibility.PUBLIC
        pool["collection"].save()

        response = _book(_client(outsider), pool["van"], "2027-01-08T10:00", "2027-01-08T11:00")

        assert response.status_code == 403
        assert response.data["code"] == "not_a_member"

    def test_seconds_at_either_end_are_off_the_grid(self, pool):
        on_the_hour = datetime(2027, 1, 8, 18)

        refusals = [
            asset_request_violation(pool["van"], start, end)
            for start, end in [
                (on_the_hour.replace(second=30), datetime(2027, 1, 8, 20)),
                (on_the_hour, datetime(2027, 1, 8, 20, 0, 30)),
            ]
        ]

        assert [r.code if r else None for r in refusals] == ["asset_off_grid"] * 2


class TestWhatAStretchMeets:
    def test_one_across_midnight_meets_the_next_morning_and_not_the_afternoon(self, pool):
        _held(pool["van"], pool["lili"], datetime(2027, 1, 8, 18), datetime(2027, 1, 9, 10))
        client = _client(pool["member"])

        morning = _book(client, pool["van"], "2027-01-09T08:30", "2027-01-09T09:30")
        touching = _book(client, pool["van"], "2027-01-09T10:00", "2027-01-09T11:00")

        # Meeting Lili's booking makes it a request that she give it up (see
        # test_cede_requests.py); touching it does not.
        assert morning.status_code == 201, morning.data
        assert morning.data["status"] == BookingPeriod.Status.PENDING
        assert touching.status_code == 201, touching.data
        assert touching.data["status"] == BookingPeriod.Status.ACCEPTED

    def test_a_whole_day_meets_any_hour_of_it(self, pool):
        # A booking by days, left from before the van went by hours.
        BookingPeriod.objects.create(
            thing_code=pool["van"],
            thing_type="ASSET_THING",
            requester_code=pool["lili"],
            requester_email=pool["lili"].email,
            owner_code=pool["owner"],
            start_date=date(2027, 1, 9),
            end_date=date(2027, 1, 10),
            status="ACCEPTED",
        )

        response = _book(
            _client(pool["member"]), pool["van"], "2027-01-09T22:00", "2027-01-09T23:00"
        )

        asked = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert asked.status == BookingPeriod.Status.PENDING
        assert asked.displaces is not None

    def test_a_stretch_that_meets_ones_own_booking_says_so(self, pool):
        _held(pool["van"], pool["member"], datetime(2027, 1, 8, 10), datetime(2027, 1, 8, 12))

        response = _book(
            _client(pool["member"]), pool["van"], "2027-01-08T11:00", "2027-01-08T13:00"
        )

        assert response.status_code == 409
        assert response.data["code"] == "asset_own_overlap"

    def test_a_stretch_that_meets_two_bookings_is_refused(self, pool):
        _held(pool["van"], pool["lili"], datetime(2027, 1, 8, 10), datetime(2027, 1, 8, 12))
        _held(pool["van"], pool["owner"], datetime(2027, 1, 8, 13), datetime(2027, 1, 8, 15))

        response = _book(
            _client(pool["member"]), pool["van"], "2027-01-08T11:00", "2027-01-08T14:00"
        )

        assert response.status_code == 409
        assert response.data["code"] == "asset_overlaps_many"

    def test_a_booking_of_another_shared_thing_meets_nothing(self, pool):
        other = Thing.objects.create(
            code="VAN002",
            type=Thing.Type.ASSET_THING,
            owner=pool["owner"],
            headline="Other van",
            asset_unit=Thing.AssetUnit.HOUR,
            asset_min=60,
            asset_max=1440,
        )
        pool["collection"].things.add(other)
        _held(other, pool["lili"], datetime(2027, 1, 8, 10), datetime(2027, 1, 8, 12))

        response = _book(
            _client(pool["member"]), pool["van"], "2027-01-08T10:00", "2027-01-08T12:00"
        )

        assert response.status_code == 201, response.data
        booking = BookingPeriod.objects.get(code=response.data["booking_code"])
        assert (booking.status, booking.displaces_id) == (BookingPeriod.Status.ACCEPTED, None)

    def test_a_stretch_one_cancelled_can_be_booked_again(self, pool):
        client = _client(pool["member"])
        first = _book(client, pool["van"], "2027-01-08T10:00", "2027-01-08T12:00")
        assert client.post(CANCEL_URL.format(first.data["booking_code"])).status_code == 200

        again = _book(client, pool["van"], "2027-01-08T10:00", "2027-01-08T12:00")

        assert again.status_code == 201, again.data
        assert again.data["status"] == BookingPeriod.Status.ACCEPTED


class TestCancelling:
    def test_whoever_booked_cancels_before_it_starts_and_the_group_is_told(self, pool):
        booking = _held(
            pool["van"], pool["member"], datetime(2027, 1, 8, 10), datetime(2027, 1, 8, 12)
        )

        response = _client(pool["member"]).post(CANCEL_URL.format(booking.code))

        assert response.status_code == 200, response.data
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.CANCELLED
        assert InAppNotification.objects.filter(
            user=pool["owner"], type=InAppNotification.Type.ASSET_FREED
        ).exists()

    def test_the_team_may_cancel_it_too(self, pool):
        booking = _held(
            pool["van"], pool["member"], datetime(2027, 1, 8, 10), datetime(2027, 1, 8, 12)
        )

        response = _client(pool["owner"]).post(CANCEL_URL.format(booking.code))

        assert response.status_code == 200, response.data
        booking.refresh_from_db()
        assert booking.status == BookingPeriod.Status.CANCELLED
        assert InAppNotification.objects.filter(
            user=pool["member"], type=InAppNotification.Type.RESERVATION_CANCELLED
        ).exists()

    def test_not_once_it_has_started(self, pool):
        booking = _held(
            pool["van"], pool["member"], datetime(2027, 1, 6, 10), datetime(2027, 1, 6, 14)
        )

        response = _client(pool["member"]).post(CANCEL_URL.format(booking.code))

        assert response.status_code == 400
        assert response.data["code"] == "reservation_started"


class TestTheRulesBelongToSharedThings:
    def _create(self, client, collection, **fields):
        return client.post(
            "/api/v1/things/",
            {"headline": "Car", "thumbnail": "img/x", "collection_code": collection.code, **fields},
            format="json",
        )

    def test_a_shared_thing_takes_its_rules(self, pool):
        response = self._create(
            _client(pool["owner"]),
            pool["collection"],
            asset_unit="HOUR",
            asset_min=30,
            asset_max=480,
            asset_notice_hours=2,
            asset_horizon_days=30,
        )

        assert response.status_code == 201, response.data
        car = Thing.objects.get(headline="Car")
        assert car.type == Thing.Type.ASSET_THING
        assert (car.asset_unit, car.asset_min, car.asset_max) == ("HOUR", 30, 480)

    def test_by_the_hour_without_lengths_takes_the_hours_defaults(self, pool):
        self._create(_client(pool["owner"]), pool["collection"], asset_unit="HOUR")

        car = Thing.objects.get(headline="Car")
        assert (car.asset_min, car.asset_max) == (60, 1440)

    def test_changing_the_unit_puts_the_lengths_back_to_its_defaults(self, pool):
        response = _client(pool["owner"]).patch(
            f"/api/v1/things/{pool['van'].code}/", {"asset_unit": "DAY"}, format="json"
        )

        assert response.status_code == 200, response.data
        pool["van"].refresh_from_db()
        assert (pool["van"].asset_min, pool["van"].asset_max) == (1, 3)

    @pytest.mark.parametrize(
        "fields,field",
        [
            ({"asset_unit": "HOUR", "asset_min": 45}, "asset_min"),
            ({"asset_unit": "HOUR", "asset_max": 20000}, "asset_max"),
            ({"asset_unit": "DAY", "asset_max": 31}, "asset_max"),
            ({"asset_unit": "DAY", "asset_min": 4, "asset_max": 2}, "asset_max"),
            ({"asset_notice_hours": 169}, "asset_notice_hours"),
            ({"asset_horizon_days": 0}, "asset_horizon_days"),
        ],
    )
    def test_out_of_bounds_rules_are_refused(self, pool, fields, field):
        response = self._create(_client(pool["owner"]), pool["collection"], **fields)

        assert response.status_code == 400
        assert field in response.data

    def test_a_stall_thing_cannot_carry_them(self, user, collection):
        response = self._create(_client(user), collection, asset_unit="HOUR")

        assert response.status_code == 400
        assert "asset_unit" in response.data

    def test_a_thing_that_stops_being_shared_goes_back_to_the_defaults(self, user):
        loose = Thing.objects.create(
            type=Thing.Type.ASSET_THING,
            owner=user,
            headline="Loose",
            asset_unit="HOUR",
            asset_min=120,
            asset_max=600,
            asset_notice_hours=5,
        )

        _client(user).patch(f"/api/v1/things/{loose.code}/", {"type": "GIFT_THING"}, format="json")

        loose.refresh_from_db()
        assert (loose.asset_unit, loose.asset_min, loose.asset_notice_hours) == ("DAY", 1, 0)


class TestWhatTheGroupSees:
    def test_a_card_in_the_pool_carries_the_things_own_rules(self, pool):
        data = _client(pool["member"]).get(f"/api/v1/collections/{pool['collection'].code}/").data

        card = next(t for t in data["things"] if t["code"] == "VAN001")
        assert {k: card[k] for k in card if k.startswith("asset_")} == {
            "asset_unit": "HOUR",
            "asset_min": 60,
            "asset_max": 1440,
            "asset_notice_hours": 2,
            "asset_horizon_days": 60,
        }

    def test_a_member_sees_who_holds_each_stretch_by_name_and_nothing_else(self, pool):
        _held(pool["van"], pool["lili"], datetime(2027, 1, 8, 18), datetime(2027, 1, 9, 10))

        rows = _client(pool["member"]).get(f"/api/v1/things/{pool['van'].code}/calendar/").data

        (row,) = rows
        assert row["requester_name"] == "Lili"
        assert "requester_email" not in row and "contact_phone" not in row
        assert "project_note" not in row
        assert "lili@your-domain.test" not in str(rows)

    def test_a_visitor_of_a_public_pool_sees_the_stretches_and_no_name(self, pool):
        pool["collection"].visibility = Collection.Visibility.PUBLIC
        pool["collection"].save()
        _held(pool["van"], pool["lili"], datetime(2027, 1, 8, 18), datetime(2027, 1, 9, 10))

        rows = APIClient().get(f"/api/v1/things/{pool['van'].code}/calendar/").data

        assert len(rows) == 1
        assert "requester_name" not in rows[0]

    def test_the_team_file_and_google_carry_the_bookings(self, pool):
        booking = _held(
            pool["van"], pool["member"], datetime(2027, 1, 8, 18), datetime(2027, 1, 9, 10)
        )

        ics, count, _ = build_calendar_export(pool["collection"], user=pool["owner"])

        class Link:
            collection = pool["collection"]
            user = pool["owner"]

        assert count == 1
        assert "DTSTART:20270108T180000Z" in ics.decode()
        assert "DTEND:20270109T100000Z" in ics.decode()
        assert booking.code in _desired_events(Link())


class TestWhenItIsFree:
    def test_the_notice_and_a_booked_afternoon_push_the_first_free_stretch(self, pool):
        # From 14:00 (two hours' notice) a free hour is the first thing on offer.
        _held(pool["van"], pool["lili"], datetime(2027, 1, 6, 14), datetime(2027, 1, 7, 9))

        window = pool["van"].availability_window()

        assert window == {"available_today": False, "next_available": date(2027, 1, 7)}

    def test_with_a_free_afternoon_it_is_available_today(self, pool):
        assert pool["van"].availability_window()["available_today"] is True

    def test_by_the_day_a_booked_day_moves_it_to_the_next(self, pool):
        _held(pool["drone"], pool["lili"], datetime(2027, 1, 6), datetime(2027, 1, 7))

        window = pool["drone"].availability_window()

        assert window == {"available_today": False, "next_available": date(2027, 1, 7)}

    def test_nothing_free_until_the_horizon_says_none(self, pool):
        pool["drone"].asset_horizon_days = 2
        pool["drone"].save()
        _held(pool["drone"], pool["lili"], datetime(2027, 1, 6), datetime(2027, 1, 9))

        window = pool["drone"].availability_window()

        assert window == {"available_today": False, "next_available": None}

    def test_by_the_day_the_last_day_of_the_horizon_is_on_offer(self, pool):
        pool["drone"].asset_horizon_days = 2
        pool["drone"].save()
        _held(pool["drone"], pool["lili"], datetime(2027, 1, 6), datetime(2027, 1, 8))

        window = pool["drone"].availability_window()

        assert window == {"available_today": False, "next_available": date(2027, 1, 8)}

    def test_by_the_hour_the_last_day_of_the_horizon_is_on_offer(self, pool):
        pool["van"].asset_horizon_days = 1
        pool["van"].save()
        _held(pool["van"], pool["lili"], datetime(2027, 1, 6, 14), datetime(2027, 1, 7))

        window = pool["van"].availability_window()

        assert window == {"available_today": False, "next_available": date(2027, 1, 7)}

    def test_a_notice_ending_on_the_grid_offers_that_very_start(self, pool):
        # Two hours' notice from 12:00 ends at 14:00 exactly: 14:00-15:00 is the one
        # free hour today, and it is on offer.
        _held(pool["van"], pool["lili"], datetime(2027, 1, 6, 15), datetime(2027, 3, 8))

        window = pool["van"].availability_window()

        assert window == {"available_today": True, "next_available": WED}

    def test_a_pause_takes_its_days_out(self, pool):
        # Nothing is booked; the drone rests from today to Friday, both included.
        pool["drone"].paused_from = WED
        pool["drone"].paused_until = date(2027, 1, 8)
        pool["drone"].save()

        window = pool["drone"].availability_window()

        assert window == {"available_today": False, "next_available": date(2027, 1, 9)}

    def test_by_the_hour_nothing_free_until_the_horizon_says_none(self, pool):
        # Tomorrow is the last day it may be booked for, and from today's first bookable
        # hour (two hours' notice) to the end of tomorrow it is all taken.
        pool["van"].asset_horizon_days = 1
        pool["van"].save()
        _held(pool["van"], pool["lili"], datetime(2027, 1, 6, 14), datetime(2027, 1, 7))
        _held(pool["van"], pool["member"], datetime(2027, 1, 7), datetime(2027, 1, 8))

        window = pool["van"].availability_window()

        assert window == {"available_today": False, "next_available": None}


def _asking(thing, requester, start, end, displaced):
    """A request of ``requester`` waiting for ``displaced`` to be given up, for
    ``[start, end)``, as ``request_asset_booking`` leaves it."""
    row = _held(thing, requester, start, end)
    row.status = BookingPeriod.Status.PENDING
    row.displaces = displaced
    row.save()
    return row


class TestAWaitingRequestHoldsItsStretch:
    """The card says what the request would answer: a stretch under a request still
    waiting for its answer is not free (``asset_cede_pending``)."""

    def test_by_the_hour_the_free_part_of_a_waiting_request_is_not_on_offer_today(self, pool):
        # Lili holds 14:00 to 20:00; Lele asks for 18:00 to midnight. Only 20:00 to
        # midnight is outside a booking, and that part is the waiting request's.
        held = _held(pool["van"], pool["lili"], datetime(2027, 1, 6, 14), datetime(2027, 1, 6, 20))
        _asking(pool["van"], pool["member"], datetime(2027, 1, 6, 18), datetime(2027, 1, 7), held)

        window = pool["van"].availability_window()

        assert window == {"available_today": False, "next_available": date(2027, 1, 7)}

    def test_by_the_day_the_day_only_a_request_asks_for_is_not_free(self, pool):
        # Wednesday is Lele's, Thursday Lili's; Lele asks for Thursday and Friday.
        _held(pool["drone"], pool["member"], datetime(2027, 1, 6), datetime(2027, 1, 7))
        held = _held(pool["drone"], pool["lili"], datetime(2027, 1, 7), datetime(2027, 1, 8))
        _asking(pool["drone"], pool["member"], datetime(2027, 1, 7), datetime(2027, 1, 9), held)

        window = pool["drone"].availability_window()

        assert window == {"available_today": False, "next_available": date(2027, 1, 9)}

    def test_a_request_that_can_no_longer_be_answered_holds_nothing(self, pool):
        # Lili's booking began at 11:00, so the request on it has lapsed: from 20:00
        # the van is free today.
        held = _held(pool["van"], pool["lili"], datetime(2027, 1, 6, 11), datetime(2027, 1, 6, 20))
        _asking(pool["van"], pool["member"], datetime(2027, 1, 6, 18), datetime(2027, 1, 7), held)

        window = pool["van"].availability_window()

        assert window == {"available_today": True, "next_available": date(2027, 1, 6)}

    def test_reading_the_pool_costs_the_same_however_many_requests_wait(self, pool):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        client = _client(pool["member"])
        urls = [
            f"/api/v1/collections/{pool['collection'].code}/",
            f"/api/v1/things/{pool['van'].code}/?collection={pool['collection'].code}",
        ]

        def cost():
            counts = []
            for url in urls:
                with CaptureQueriesContext(connection) as queries:
                    assert client.get(url).status_code == 200
                counts.append(len(queries))
            return counts

        def wait_on_a_booking(day):
            held = _held(
                pool["van"], pool["lili"], datetime(2027, 1, day, 9), datetime(2027, 1, day, 11)
            )
            _asking(
                pool["van"],
                pool["member"],
                datetime(2027, 1, day, 10),
                datetime(2027, 1, day, 12),
                held,
            )

        wait_on_a_booking(10)
        cost()  # the day's first request also writes the reader's activity
        with_one = cost()
        for day in (11, 12, 13):
            wait_on_a_booking(day)

        assert cost() == with_one


def test_no_return_reminder_for_an_order_or_a_shared_thing(pool, user2):
    from django.core.management import call_command

    tomorrow = WED + timedelta(days=1)
    _held(
        pool["drone"], user2, datetime.combine(WED, time.min), datetime.combine(tomorrow, time.min)
    )
    order = Thing.objects.create(type="ORDER_THING", owner=pool["owner"], headline="Cake")
    BookingPeriod.objects.create(
        thing_code=order,
        thing_type="ORDER_THING",
        requester_code=user2,
        requester_email=user2.email,
        owner_code=pool["owner"],
        start_date=WED,
        end_date=tomorrow,
        status="ACCEPTED",
    )
    mail.outbox.clear()

    call_command("send_reminders", verbosity=0)

    assert mail.outbox == []


def test_the_members_calendar_marks_the_pause_as_no_ones_booking(pool):
    pool["van"].paused_from = date(2027, 1, 20)
    pool["van"].paused_until = date(2027, 1, 20)
    pool["van"].save()
    _held(pool["van"], pool["lili"], datetime(2027, 1, 8, 18), datetime(2027, 1, 9, 10))

    rows = _client(pool["member"]).get(f"/api/v1/things/{pool['van'].code}/calendar/").data

    assert [(row["requester_name"], row["pause"]) for row in rows] == [
        ("Lili", False),
        (None, True),
    ]


@pytest.mark.parametrize(
    "start,end",
    [("2027-01-10T09:00", "2027-01-12"), ("2027-01-10", "2027-01-12T00:30")],
)
def test_by_the_day_a_time_of_day_is_off_the_grid(pool, start, end):
    response = _book(_client(pool["member"]), pool["drone"], start, end)

    assert response.status_code == 400
    assert response.data["code"] == "asset_off_grid"
