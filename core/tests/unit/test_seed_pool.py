"""The demo's shared things: a pool whose bookings obey its own rules.

A demo whose data breaks its rules teaches them wrong: every booking fits its thing's
lengths and grid, no two held bookings of a thing overlap, the figures of last month
have something to say, and the waiting request to give a booking up is one that can
still be answered — after every re-seed.
"""

import pytest
from django.core.management import call_command
from django.utils import timezone

from core.models import BookingPeriod, Collection, Thing
from core.models.booking import spans_overlap
from core.services.asset_stats import default_months, month_stats

pytestmark = pytest.mark.django_db

POOL = "l0l0Po"


def _seeded():
    call_command("seed_demo", lang="en", verbosity=0)
    return BookingPeriod.objects.filter(thing_code__collections__code=POOL)


def test_it_is_a_pool_lolo_runs_with_a_van_by_the_hour_and_a_drone_by_the_day():
    _seeded()

    pool = Collection.objects.get(code=POOL)
    assert (pool.kind, pool.mode, pool.owner_id) == ("POOL", "PROPRIETARY", "l0l0oh")
    units = dict(pool.things.values_list("code", "asset_unit"))
    assert units == {"l0l0A1": "HOUR", "l0l0A2": "DAY"}
    assert set(pool.things.values_list("type", flat=True)) == {Thing.Type.ASSET_THING}


def test_every_booking_fits_its_things_rules():
    for booking in _seeded().select_related("thing_code"):
        thing = booking.thing_code
        start, end = booking.span()
        if thing.asset_unit == "HOUR":
            length = (end - start).total_seconds() / 60
            assert start.minute % 30 == 0 and end.minute % 30 == 0, booking.code
        else:
            length = (end.date() - start.date()).days
        assert thing.asset_min <= length <= thing.asset_max, booking.code


def test_no_two_held_bookings_of_a_thing_overlap():
    held = list(_seeded().filter(status="ACCEPTED"))
    for a in held:
        for b in held:
            if a.code < b.code and a.thing_code_id == b.thing_code_id:
                assert not spans_overlap(a.span(), b.span()), (a.code, b.code)


def test_last_months_figures_have_something_to_say():
    _seeded()
    previous, _ = default_months(timezone.localdate())

    stats = month_stats(Collection.objects.get(code=POOL), *previous)

    used = [thing for thing in stats["things"] if thing["usage"]]
    assert len(used) == 2
    assert len({row["code"] for thing in used for row in thing["usage"]}) >= 3


def test_the_waiting_request_can_still_be_answered_and_follows_the_language():
    call_command("seed_demo", lang="es", verbosity=0)

    request = BookingPeriod.objects.get(code="ASK001")
    assert request.status == "PENDING"
    assert request.displaces_id == "AST007"
    assert spans_overlap(request.span(), request.displaces.span())
    assert request.is_valid()
    assert "mudanza" in request.project_note


def test_reseeding_gives_the_same_bookings():
    first = sorted(_seeded().values_list("code", "status", "start_date", "start_time"))

    second = sorted(_seeded().values_list("code", "status", "start_date", "start_time"))

    assert first == second


def test_it_is_the_co_ops_in_every_language_with_its_own_picture():
    from core.utils import resolve_localized

    _seeded()
    pool = Collection.objects.get(code=POOL)

    assert resolve_localized(pool.headline, "es") == "DEMO · La furgoneta y el dron de la coopi"
    assert resolve_localized(pool.headline, "ca") == "DEMO · La furgoneta i el dron de la coopi"
    assert resolve_localized(pool.headline, "en") == "DEMO · The co-op's van and drone"
    assert resolve_localized(pool.description, "es").startswith(
        "En la coopi tenemos una furgoneta y un dron para todas."
    )
    assert pool.thumbnail.endswith("/l0l0Po")
