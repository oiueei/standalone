"""The demo's shed: Lulu's space of rooms and machines, booked by the hour.

A demo whose data breaks its own rules teaches them wrong: every seeded booking has to be
one the request endpoint would have taken (inside the hours of the thing it books, on the
hour, within the space's shortest and longest), no two may hold the same thing at once,
and re-seeding has to keep them ahead.
"""

import pytest
from django.core.management import call_command
from django.utils import timezone

from core.models import BookingPeriod, Collection, Thing
from core.models.booking import spans_overlap

pytestmark = pytest.mark.django_db

SHED = "1u1uRe"
ROUTER = "1u1uR7"
PRINTER = "1u1uR6"


def _shed():
    call_command("seed_demo", lang="es", verbosity=0)
    return Collection.objects.get(code=SHED)


def test_it_is_lulus_space_by_the_hour_with_two_rooms_and_two_machines():
    shed = _shed()

    assert (shed.kind, shed.mode, shed.owner_id) == ("SHED", "PROPRIETARY", "1u1ucs")
    assert shed.reservation_unit == "HOUR"
    assert shed.things_own_schedule is True
    assert set(shed.things.values_list("code", flat=True)) == {
        "1u1uR1",
        "1u1uR2",
        "1u1uR6",
        "1u1uR7",
    }
    assert set(shed.things.values_list("type", flat=True)) == {Thing.Type.RESERVE_THING}
    assert shed.thumbnail.endswith("1u1uRe")


def test_it_opens_on_weekdays_and_the_cnc_router_keeps_shorter_hours_of_its_own():
    shed = _shed()
    router = Thing.objects.get(code=ROUTER)

    assert set(shed.opening_hours) == {"0", "1", "2", "3", "4"}
    own = shed.opening_hours_for(router)
    assert own == router.opening_hours != shed.opening_hours

    def minutes(hours):
        return sum(
            (int(e[:2]) * 60 + int(e[3:])) - (int(s[:2]) * 60 + int(s[3:]))
            for blocks in hours.values()
            for s, e in blocks
        )

    assert minutes(own) < minutes(shed.opening_hours)
    others = Thing.objects.filter(collections=shed).exclude(code=ROUTER)
    assert all(shed.opening_hours_for(t) == shed.opening_hours for t in others)


def test_every_seeded_booking_is_one_the_space_would_have_taken():
    shed = _shed()
    bookings = BookingPeriod.objects.filter(thing_code__collections=shed).select_related(
        "thing_code"
    )

    assert bookings.count() >= 5
    assert {b.thing_code_id for b in bookings} == set(shed.things.values_list("code", flat=True))
    for booking in bookings:
        assert booking.status == "ACCEPTED", booking.code
        assert booking.start_date > timezone.localdate(), booking.code
        assert shed.invites.filter(code=booking.requester_code_id).exists(), booking.code
        violation = shed.reservation_hour_violation(
            booking.start_date, booking.start_time, booking.end_time, thing=booking.thing_code
        )
        assert violation is None, (booking.code, violation)


def test_no_thing_is_held_by_more_bookings_at_once_than_it_has_units():
    shed = _shed()
    held = list(
        BookingPeriod.objects.filter(thing_code__collections=shed).select_related("thing_code")
    )

    for a in held:
        at_once = [
            b
            for b in held
            if b.thing_code_id == a.thing_code_id and spans_overlap(a.span(), b.span())
        ]
        assert len(at_once) <= a.thing_code.units, [b.code for b in at_once]
        assert len({b.requester_code_id for b in at_once}) == len(at_once), a.code


def test_the_two_3d_printers_are_both_taken_at_one_moment_so_the_calendar_shows_it():
    shed = _shed()
    printer = Thing.objects.get(code=PRINTER)
    bookings = list(BookingPeriod.objects.filter(thing_code=printer))

    assert printer.units == 2 and shed.things.filter(code=PRINTER).exists()
    assert any(
        spans_overlap(a.span(), b.span()) for a in bookings for b in bookings if a.code < b.code
    )


def test_reseeding_moves_the_bookings_ahead_and_takes_out_the_retired_things():
    from datetime import timedelta

    call_command("seed_demo", lang="es", verbosity=0)
    BookingPeriod.objects.filter(code="RSV001").update(
        start_date=timezone.localdate() - timedelta(days=30)
    )
    owner = Thing.objects.get(code="1u1uR1").owner
    for code in ("1u1uRa", "1u1uR3", "1u1uR4", "1u1uR5"):
        Thing.objects.create(code=code, owner=owner, headline="Old", type="RESERVE_THING")

    call_command("seed_demo", lang="es", verbosity=0)

    assert BookingPeriod.objects.get(code="RSV001").start_date > timezone.localdate()
    assert not Thing.objects.filter(code__in=["1u1uRa", "1u1uR3", "1u1uR4", "1u1uR5"]).exists()


def test_a_retired_code_someone_else_owns_is_left_alone():
    from core.models import User

    call_command("seed_demo", lang="es", verbosity=0)
    stranger = User.objects.create(code="REAL01", email="lila@your-domain.test", name="Real")
    Thing.objects.create(code="1u1uRb", owner=stranger, headline="Mine")

    call_command("seed_demo", lang="es", verbosity=0)

    assert Thing.objects.filter(code="1u1uRb", owner=stranger).exists()
