"""Each machine or space in a shed may keep its own schedule.

A shed's ``things_own_schedule`` switch lets a thing carry its own opening hours (HOUR
unit) or open weekdays (DAY unit), which then replace the shed's for that thing: the
request is judged by them, the live availability walks them and the thing's payload
serves them, so the page never offers what the server refuses. Off, what a thing holds
is kept and not applied. Empty is "follows the shed's".
"""

from datetime import time, timedelta

import pytest
from django.utils import timezone

from core.models import Collection, Thing, User
from core.serializers.thing import ThingSerializer
from core.services.booking_service import BookingRequestError, request_reservation

pytestmark = pytest.mark.django_db

SHED_HOURS = {str(d): [["10:00", "14:00"]] for d in range(7)}
OWN_HOURS = {str(d): [["16:00", "20:00"]] for d in range(7)}


def _next(weekday, after=3):
    """The first date with that weekday (0=Mon) at least ``after`` days from today."""
    day = timezone.localdate() + timedelta(days=after)
    return day + timedelta(days=(weekday - day.weekday()) % 7)


def _shed(owner, code, unit, **extra):
    collection = Collection.objects.create(
        code=code,
        owner=owner,
        headline="Shed",
        status="ACTIVE",
        mode=Collection.Mode.PROPRIETARY,
        kind=Collection.Kind.SHED,
        allowed_thing_types=["RESERVE_THING"],
        reservation_unit=unit,
        reservation_max_days=1,
        reservation_min_minutes=60,
        reservation_max_minutes=240,
        reservation_max_active_per_member=50,
        **extra,
    )
    return collection


def _space(collection, code, **own):
    thing = Thing.objects.create(
        code=code, type=Thing.Type.RESERVE_THING, owner=collection.owner, headline=code, **own
    )
    collection.things.add(thing)
    return thing


@pytest.fixture
def member(db):
    return User.objects.create(code="SCHMEM", email="member@your-domain.test")


@pytest.fixture
def hourly(user, member):
    shed = _shed(user, "SCHH01", "HOUR", opening_hours=SHED_HOURS, things_own_schedule=True)
    shed.invites.add(member)
    own = _space(shed, "SCHT01", opening_hours=OWN_HOURS)
    plain = _space(shed, "SCHT02")
    return shed, own, plain


@pytest.fixture
def daily(user, member):
    shed = _shed(user, "SCHD01", "DAY", rental_weekdays=[0, 1, 2, 3, 4], things_own_schedule=True)
    shed.invites.add(member)
    own = _space(shed, "SCHT03", open_weekdays=[5])
    plain = _space(shed, "SCHT04")
    return shed, own, plain


def _hourly_answer(shed, thing, member, day, start):
    """None when the slot is booked, else the refusal's code."""
    try:
        request_reservation(
            thing,
            member,
            shed.owner.email,
            day,
            collection_code=shed.code,
            start_time=time(start),
            end_time=time(start + 1),
        )
    except BookingRequestError as refusal:
        return refusal.code or str(refusal)
    return None


def _daily_answer(shed, thing, member, day):
    try:
        request_reservation(thing, member, shed.owner.email, day, 1, collection_code=shed.code)
    except BookingRequestError as refusal:
        return refusal.code or str(refusal)
    return None


class TestByTheHour:
    def test_with_the_switch_on_the_machine_takes_its_own_hours_and_not_the_sheds(
        self, hourly, member
    ):
        shed, own, _plain = hourly
        day = _next(2)

        assert _hourly_answer(shed, own, member, day, 16) is None
        assert _hourly_answer(shed, own, member, day, 10) is not None

    def test_with_the_switch_off_its_own_hours_are_kept_and_not_applied(self, hourly, member):
        shed, own, _plain = hourly
        shed.things_own_schedule = False
        shed.save()
        day = _next(2)

        assert _hourly_answer(shed, own, member, day, 10) is None
        assert _hourly_answer(shed, own, member, day, 16) is not None
        own.refresh_from_db()
        assert own.opening_hours == OWN_HOURS

    def test_another_machine_with_no_hours_of_its_own_follows_the_shed(self, hourly, member):
        shed, _own, plain = hourly
        day = _next(2)

        assert _hourly_answer(shed, plain, member, day, 10) is None
        assert _hourly_answer(shed, plain, member, day, 16) is not None


class TestByTheDay:
    def test_with_the_switch_on_the_machine_opens_on_its_own_days(self, daily, member):
        shed, own, _plain = daily

        assert _daily_answer(shed, own, member, _next(5)) is None
        assert _daily_answer(shed, own, member, _next(0)) == "reservation_weekday_closed"

    def test_with_the_switch_off_it_opens_on_the_sheds(self, daily, member):
        shed, own, _plain = daily
        shed.things_own_schedule = False
        shed.save()

        assert _daily_answer(shed, own, member, _next(0)) is None
        assert _daily_answer(shed, own, member, _next(5)) == "reservation_weekday_closed"

    def test_another_machine_follows_the_sheds_days(self, daily, member):
        shed, _own, plain = daily

        assert _daily_answer(shed, plain, member, _next(0)) is None
        assert _daily_answer(shed, plain, member, _next(5)) == "reservation_weekday_closed"


class TestThePageIsServedWhatTheServerApplies:
    """The thing's payload and its live availability read the same schedule."""

    def _payload(self, thing, shed):
        return ThingSerializer(thing, context={"collection": shed}).data

    def test_by_the_hour_in_the_three_cases(self, user):
        # The shed opens on Mondays only, the machine on Saturdays only.
        shed = _shed(
            user,
            "SCHH02",
            "HOUR",
            opening_hours={"0": [["10:00", "14:00"]]},
            things_own_schedule=True,
        )
        own = _space(shed, "SCHT05", opening_hours={"5": [["16:00", "20:00"]]})
        plain = _space(shed, "SCHT06")

        cases = [(own, True, "5"), (own, False, "0"), (plain, True, "0")]
        for thing, switch, open_day in cases:
            shed.things_own_schedule = switch
            shed.save()
            thing = Thing.objects.get(code=thing.code)
            window = thing.availability_window(collection=shed)
            payload = self._payload(thing, shed)

            assert list(payload["opening_hours"]) == [open_day]
            assert window["next_available"].weekday() == int(open_day)

    def test_by_the_day_in_the_three_cases(self, user):
        shed = _shed(user, "SCHD02", "DAY", rental_weekdays=[0], things_own_schedule=True)
        own = _space(shed, "SCHT07", open_weekdays=[5])
        plain = _space(shed, "SCHT08")

        for thing, switch, open_day in [(own, True, 5), (own, False, 0), (plain, True, 0)]:
            shed.things_own_schedule = switch
            shed.save()
            thing = Thing.objects.get(code=thing.code)
            window = thing.availability_window(collection=shed)
            payload = self._payload(thing, shed)

            assert payload["rental_weekdays"] == [open_day]
            assert window["next_available"].weekday() == open_day


class TestEmptyFollowsTheShed:
    @pytest.mark.parametrize("own", [{}, {"0": [], "3": []}, None])
    def test_hours_that_say_nothing(self, user, own):
        shed = _shed(user, "SCHH03", "HOUR", opening_hours=SHED_HOURS, things_own_schedule=True)
        thing = _space(shed, "SCHT09", opening_hours=own)

        assert shed.opening_hours_for(thing) == SHED_HOURS

    @pytest.mark.parametrize("own", [[], None])
    def test_days_that_say_nothing(self, user, own):
        shed = _shed(user, "SCHD03", "DAY", rental_weekdays=[1, 2], things_own_schedule=True)
        thing = _space(shed, "SCHT10", open_weekdays=own)

        assert shed.open_weekdays_for(thing) == [1, 2]


THINGS_URL = "/api/v1/things/"


class TestTheApi:
    def test_the_switch_is_kept_in_a_shed_and_ignored_in_a_library(
        self, authenticated_client, user
    ):
        shed = _shed(user, "SCHH04", "DAY")
        library = Collection.objects.create(
            code="SCHL01",
            owner=user,
            headline="Library",
            kind=Collection.Kind.LIBRARY,
            allowed_thing_types=["LEND_THING", "RENT_THING"],
        )

        for collection in (shed, library):
            resp = authenticated_client.patch(
                f"/api/v1/collections/{collection.code}/",
                {"things_own_schedule": True},
                format="json",
            )
            assert resp.status_code == 200, resp.data

        shed.refresh_from_db()
        library.refresh_from_db()
        assert shed.things_own_schedule is True
        assert library.things_own_schedule is False

    def test_a_space_is_created_with_its_own_hours_and_reads_them_back(
        self, authenticated_client, user
    ):
        shed = _shed(user, "SCHH05", "HOUR", opening_hours=SHED_HOURS, things_own_schedule=True)

        resp = authenticated_client.post(
            THINGS_URL,
            {
                "collection_code": shed.code,
                "headline": "Lathe",
                "own_opening_hours": {"2": [["18:00", "20:00"], ["16:00", "17:00"]]},
            },
            format="json",
        )

        assert resp.status_code == 201, resp.data
        thing = Thing.objects.get(headline="Lathe")
        # Validated and sorted like the shed's.
        assert thing.opening_hours == {"2": [["16:00", "17:00"], ["18:00", "20:00"]]}
        read = authenticated_client.get(f"{THINGS_URL}{thing.code}/?collection={shed.code}")
        assert read.data["own_opening_hours"] == thing.opening_hours
        assert read.data["opening_hours"] == thing.opening_hours
        assert read.data["collection_things_own_schedule"] is True

    @pytest.mark.parametrize("empty", [{}, [], None])
    def test_an_empty_schedule_is_stored_as_none(self, authenticated_client, user, empty):
        shed = _shed(user, "SCHD05", "DAY", rental_weekdays=[0], things_own_schedule=True)
        thing = _space(shed, "SCHT11", open_weekdays=[5], opening_hours={"5": [["9:00", "10:00"]]})
        field = "own_opening_hours" if isinstance(empty, dict) else "own_open_weekdays"

        resp = authenticated_client.patch(
            f"{THINGS_URL}{thing.code}/", {field: empty}, format="json"
        )

        assert resp.status_code == 200, resp.data
        thing.refresh_from_db()
        assert getattr(thing, field.removeprefix("own_")) is None

    def test_unreadable_hours_are_refused_like_the_sheds(self, authenticated_client, user):
        shed = _shed(user, "SCHH06", "HOUR", opening_hours=SHED_HOURS, things_own_schedule=True)
        thing = _space(shed, "SCHT12")

        resp = authenticated_client.patch(
            f"{THINGS_URL}{thing.code}/",
            {"own_opening_hours": {"0": [["14:00", "10:00"]]}},
            format="json",
        )

        assert resp.status_code == 400
        assert "own_opening_hours" in resp.data

    def test_a_library_thing_with_its_own_days_is_refused_with_its_code(
        self, authenticated_client, user
    ):
        library = Collection.objects.create(
            code="SCHL02",
            owner=user,
            headline="Library",
            kind=Collection.Kind.LIBRARY,
            allowed_thing_types=["LEND_THING", "RENT_THING"],
        )

        created = authenticated_client.post(
            THINGS_URL,
            {"collection_code": library.code, "headline": "Drill", "own_open_weekdays": [5]},
            format="json",
        )
        assert created.status_code == 400
        assert created.data["code"] == "schedule_only_in_sheds"
        assert not Thing.objects.filter(headline="Drill").exists()

        thing = Thing.objects.create(
            code="SCHT13", type=Thing.Type.LEND_THING, owner=user, headline="Saw"
        )
        library.things.add(thing)
        edited = authenticated_client.patch(
            f"{THINGS_URL}{thing.code}/", {"own_open_weekdays": [5]}, format="json"
        )
        assert edited.status_code == 400
        assert edited.data["code"] == "schedule_only_in_sheds"
        thing.refresh_from_db()
        assert thing.open_weekdays is None
