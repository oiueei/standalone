"""A booking's stretch is date-time to date-time, and every reader of it agrees.

Without hours it is ``[start_date 00:00, end_date 00:00)``; with hours it is
``[start_date start_time, (end_date - 1) end_time)``. A shed's hourly slot stores
``end_date = start_date + 1`` and reads as before; a stretch whose ``end_date - 1`` is
a later day runs across midnight. The ones that cross midnight are built here by hand:
nothing in the product makes them yet.
"""

from datetime import date, datetime, time, timedelta

import pytest

from core.models import BookingPeriod, Thing
from core.models.booking import booking_span, saturated_periods
from core.services.calendar_export_service import CALENDAR_TEXTS, event_fields
from core.services.email_service import _fmt_when

pytestmark = pytest.mark.django_db

FRI = date(2027, 1, 8)
SAT = FRI + timedelta(days=1)


@pytest.fixture
def car(user):
    return Thing.objects.create(code="CAR001", type="RESERVE_THING", owner=user, headline="Car")


def _book(thing, requester, start_date, end_date, start_time=None, end_time=None, code=None):
    return BookingPeriod.objects.create(
        code=code or BookingPeriod._meta.get_field("code").default(),
        thing_code=thing,
        thing_type=thing.type,
        requester_code=requester,
        requester_email=requester.email,
        owner_code=thing.owner,
        start_date=start_date,
        end_date=end_date,
        start_time=start_time,
        end_time=end_time,
        status=BookingPeriod.Status.ACCEPTED,
    )


def _night(car, user2, code="NIGHT1"):
    """Friday 18:00 to Saturday 10:00: ``end_date`` is Sunday, since ``end_date - 1``
    is the day the stretch ends on."""
    return _book(car, user2, FRI, SAT + timedelta(days=1), time(18), time(10), code=code)


class TestTheSpan:
    def test_a_whole_day_booking_runs_from_its_first_midnight_to_the_day_it_is_free(self):
        assert booking_span(FRI, FRI + timedelta(days=3)) == (
            datetime(2027, 1, 8, 0, 0),
            datetime(2027, 1, 11, 0, 0),
        )

    def test_a_sheds_slot_is_on_its_own_day(self):
        assert booking_span(FRI, SAT, time(10), time(13)) == (
            datetime(2027, 1, 8, 10, 0),
            datetime(2027, 1, 8, 13, 0),
        )

    def test_a_stretch_whose_last_day_is_later_runs_across_midnight(self, car, user2):
        assert _night(car, user2).span() == (
            datetime(2027, 1, 8, 18, 0),
            datetime(2027, 1, 9, 10, 0),
        )


class TestWhatClashes:
    def test_a_whole_day_blocks_any_hour_of_it(self, car, user2):
        _book(car, user2, FRI, SAT)

        assert BookingPeriod.has_overlap(car.code, FRI, SAT, start_time=time(3), end_time=time(4))

    @pytest.mark.parametrize(
        "start,end,clashes",
        [
            (time(9), time(11), True),  # Saturday morning, inside the night's stretch
            (time(10), time(12), False),  # starts as it ends: touching is no clash
            (time(15), time(17), False),  # Saturday afternoon, after it
        ],
    )
    def test_a_stretch_across_midnight_meets_the_next_morning_only(
        self, car, user2, start, end, clashes
    ):
        _night(car, user2)

        assert (
            BookingPeriod.has_overlap(
                car.code, SAT, SAT + timedelta(days=1), start_time=start, end_time=end
            )
            is clashes
        )

    def test_and_the_evening_before_it_only_from_its_start(self, car, user2):
        _night(car, user2)

        assert not BookingPeriod.has_overlap(
            car.code, FRI, SAT, start_time=time(16), end_time=time(18)
        )
        assert BookingPeriod.has_overlap(car.code, FRI, SAT, start_time=time(17), end_time=time(19))

    def test_with_two_units_two_nights_fill_the_next_morning_and_leave_the_afternoon(
        self, car, user, user2
    ):
        _night(car, user2, code="NIGHT1")
        _night(car, user, code="NIGHT2")
        rows = list(BookingPeriod.objects.filter(thing_code=car))

        full = [p.span() for p in saturated_periods(rows, 2)]

        assert (datetime(2027, 1, 9, 0, 0), datetime(2027, 1, 9, 10, 0)) in full
        assert BookingPeriod.has_overlap(
            car.code, SAT, SAT + timedelta(days=1), start_time=time(9), end_time=time(11), units=2
        )
        assert not BookingPeriod.has_overlap(
            car.code, SAT, SAT + timedelta(days=1), start_time=time(11), end_time=time(12), units=2
        )


class TestTheReadersFollowIt:
    def test_the_calendar_file_ends_the_event_on_the_next_morning(self, car, user2, settings):
        settings.TIME_ZONE = "UTC"
        night = _night(car, user2)

        event = event_fields(night, CALENDAR_TEXTS["en"], "en", "Group")

        assert event["all_day"] is False
        assert event["start"].replace(tzinfo=None) == datetime(2027, 1, 8, 18, 0)
        assert event["end"].replace(tzinfo=None) == datetime(2027, 1, 9, 10, 0)

    def test_the_emails_name_the_day_it_ends_on(self, car, user2):
        assert _fmt_when(_night(car, user2)) == ("08/01/2027 18:00", "09/01/2027 10:00")

    def test_a_sheds_slot_still_reads_its_day_once(self, car, user2):
        slot = _book(car, user2, FRI, SAT, time(10), time(13))

        assert _fmt_when(slot) == ("08/01/2027 10:00", "13:00")
