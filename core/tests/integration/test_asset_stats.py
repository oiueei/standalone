"""A pool's figures: who used each shared thing how much, and how full it was, per month.

Only ACCEPTED bookings count, and one that crosses the turn of a month counts in each
month the part that falls in it. The clock stands at Wednesday 6 January 2027.
"""

from datetime import date, datetime, timedelta

import pytest
import time_machine
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import BookingPeriod, Collection, Thing, User

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def frozen():
    with time_machine.travel("2027-01-06 12:00:00+00:00", tick=False):
        yield


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


@pytest.fixture
def pool(user, user2):
    lili = User.objects.create(code="LILI01", email="lili@your-domain.test", name="Lili")
    collection = Collection.objects.create(
        code="POOL01",
        owner=user,
        headline="Pool",
        kind=Collection.Kind.POOL,
        allowed_thing_types=["ASSET_THING"],
    )
    collection.invites.add(user2, lili)
    van = Thing.objects.create(
        code="VAN001", type="ASSET_THING", owner=user, headline="Van", asset_unit="HOUR"
    )
    drone = Thing.objects.create(
        code="DRN001", type="ASSET_THING", owner=user, headline="Drone", asset_unit="DAY"
    )
    collection.things.add(van, drone)
    return {"collection": collection, "van": van, "drone": drone, "lele": user2, "lili": lili}


def _hours(thing, person, start, end, status="ACCEPTED"):
    """A booking by the hour, ``start``/``end`` datetimes."""
    return BookingPeriod.objects.create(
        thing_code=thing,
        thing_type="ASSET_THING",
        requester_code=person,
        requester_email=person.email,
        owner_code=thing.owner,
        start_date=start.date(),
        end_date=end.date() + timedelta(days=1),
        start_time=start.time(),
        end_time=end.time(),
        status=status,
    )


def _days(thing, person, first, free_again, status="ACCEPTED"):
    return BookingPeriod.objects.create(
        thing_code=thing,
        thing_type="ASSET_THING",
        requester_code=person,
        requester_email=person.email,
        owner_code=thing.owner,
        start_date=first,
        end_date=free_again,
        status=status,
    )


def _month(client, month):
    response = client.get(f"/api/v1/collections/POOL01/asset-stats/?month={month}")
    assert response.status_code == 200, response.data
    (only,) = response.data["months"]
    return only


def _thing(stats, code):
    return next(t for t in stats["things"] if t["code"] == code)


class TestHowTimeIsCounted:
    def test_a_booking_across_the_turn_of_a_month_counts_its_part_in_each(self, pool):
        _hours(pool["van"], pool["lele"], datetime(2027, 1, 31, 20), datetime(2027, 2, 1, 4))
        client = _client(pool["lele"])

        january = _thing(_month(client, "2027-01"), "VAN001")
        february = _thing(_month(client, "2027-02"), "VAN001")

        assert january["usage"] == [{"code": "TEST02", "name": "Test User 2", "amount": 4.0}]
        assert february["usage"] == [{"code": "TEST02", "name": "Test User 2", "amount": 4.0}]

    def test_a_cancelled_booking_and_a_waiting_request_do_not_count(self, pool):
        _hours(pool["van"], pool["lele"], datetime(2027, 1, 10, 10), datetime(2027, 1, 10, 12))
        _hours(
            pool["van"],
            pool["lili"],
            datetime(2027, 1, 11, 10),
            datetime(2027, 1, 11, 12),
            status="CANCELLED",
        )
        _hours(
            pool["van"],
            pool["lili"],
            datetime(2027, 1, 12, 10),
            datetime(2027, 1, 12, 12),
            status="PENDING",
        )

        van = _thing(_month(_client(pool["lele"]), "2027-01"), "VAN001")

        assert [row["code"] for row in van["usage"]] == ["TEST02"]

    def test_by_the_day_use_is_in_days_most_first_and_the_total_in_hours(self, pool):
        # Lele (code TEST02) uses most: the order is by use, not by code or name.
        _days(pool["drone"], pool["lili"], date(2027, 1, 4), date(2027, 1, 5))
        _days(pool["drone"], pool["lele"], date(2027, 1, 10), date(2027, 1, 13))
        _hours(pool["van"], pool["lili"], datetime(2027, 1, 20, 10), datetime(2027, 1, 20, 16))

        stats = _month(_client(pool["lele"]), "2027-01")

        drone = _thing(stats, "DRN001")
        assert drone["unit"] == "DAY"
        assert [(row["name"], row["amount"]) for row in drone["usage"]] == [
            ("Test User 2", 3.0),
            ("Lili", 1.0),
        ]
        assert [(row["name"], row["amount"]) for row in stats["total"]["usage"]] == [
            ("Test User 2", 72.0),
            ("Lili", 30.0),
        ]


class TestOccupancy:
    def test_three_days_of_a_thirty_day_month_is_ten_percent(self, pool):
        _days(pool["drone"], pool["lili"], date(2026, 11, 10), date(2026, 11, 13))

        assert _thing(_month(_client(pool["lele"]), "2026-11"), "DRN001")["occupancy"] == 10.0

    def test_and_of_a_thirty_one_day_month_a_little_less(self, pool):
        _days(pool["drone"], pool["lili"], date(2026, 12, 10), date(2026, 12, 13))

        assert _thing(_month(_client(pool["lele"]), "2026-12"), "DRN001")["occupancy"] == 9.7

    def test_a_whole_month_is_a_hundred(self, pool):
        _days(pool["drone"], pool["lili"], date(2026, 12, 1), date(2027, 1, 1))

        assert _thing(_month(_client(pool["lele"]), "2026-12"), "DRN001")["occupancy"] == 100.0


class TestWhoAsksAndWhat:
    def test_with_no_month_the_one_before_and_the_one_after_today(self, pool):
        response = _client(pool["lele"]).get("/api/v1/collections/POOL01/asset-stats/")

        assert [m["month"] for m in response.data["months"]] == ["2026-12", "2027-02"]

    def test_somebody_outside_the_group_cannot_tell_a_pool_from_nothing(self, pool, user2):
        """A code that names nothing, a pool they are not in and a private group of
        another kind answer the same bytes, so the endpoint is no way to learn which
        codes are groups, or which are pools."""
        outsider = User.objects.create(code="OUTS01", email="lulu@your-domain.test", name="Lulu")
        Collection.objects.create(code="STAL01", owner=user2, headline="Stall")
        client = _client(outsider)

        answers = [
            client.get(f"/api/v1/collections/{code}/asset-stats/")
            for code in ("NOPE01", "POOL01", "STAL01")
        ]

        assert {r.status_code for r in answers} == {404}
        assert answers[0].content == answers[1].content == answers[2].content

    def test_a_group_that_is_not_a_pool_has_none(self, user, collection):
        response = _client(user).get(f"/api/v1/collections/{collection.code}/asset-stats/")

        assert response.status_code == 404

    @pytest.mark.parametrize("month", ["2027-13", "2027-1", "January", "0000-01", "9999-12"])
    def test_a_month_not_written_as_year_and_month_is_refused(self, pool, month):
        response = _client(pool["lele"]).get(
            f"/api/v1/collections/POOL01/asset-stats/?month={month}"
        )

        assert response.status_code == 400
        assert response.data["code"] == "month_invalid"
