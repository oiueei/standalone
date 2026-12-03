"""Integration tests for per-collection rental rules (#7).

A collection can constrain its LEND/RENT things to a set of fixed rental lengths
(days) and a set of allowed pickup/return weekdays. The renter picks a duration
and a pickup date; the booking view is the server-side backstop.
"""

from datetime import date, timedelta

import pytest
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from core.models import BookingPeriod, Collection, Thing, User

pytestmark = pytest.mark.django_db

REQUEST_URL = "/api/v1/things/{}/request/"


def _next_weekday(weekday):
    """First future date (from tomorrow) that falls on the given weekday (0=Mon)."""
    d = date.today() + timedelta(days=1)
    while d.weekday() != weekday:
        d += timedelta(days=1)
    return d


@pytest.fixture
def rental_setup(db):
    owner = User.objects.create(code="RNOWN1", email="lala@your-domain.test", name="Owner")
    renter = User.objects.create(code="RNTER1", email="lele@your-domain.test", name="Renter")
    # Fixed lengths 3 and 7 days; pickup/return only Mon–Fri (0–4).
    collection = Collection.objects.create(
        code="RCOL01",
        owner=owner,
        headline="Tool library",
        status="ACTIVE",
        rental_durations=[3, 7],
        rental_weekdays=[0, 1, 2, 3, 4],
    )
    collection.invites.add(renter)
    thing = Thing.objects.create(
        code="RTHG01", type=Thing.Type.RENT_THING, owner=owner, headline="Drill", fee=5
    )
    collection.things.add(thing)

    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(renter).access_token}")
    return {
        "owner": owner,
        "renter": renter,
        "collection": collection,
        "thing": thing,
        "client": client,
    }


# --- model method (pure) --------------------------------------------------


def test_rental_violation_rejects_wrong_duration(rental_setup):
    coll = rental_setup["collection"]
    start = _next_weekday(0)  # Monday
    # 4-day rental (Mon pickup, Fri return) — not in [3, 7].
    assert coll.rental_violation(start, start + timedelta(days=4)) is not None


def test_rental_violation_rejects_disallowed_pickup_weekday(rental_setup):
    coll = rental_setup["collection"]
    sat = _next_weekday(5)  # Saturday, not allowed
    # 3-day rental starting Saturday → pickup weekday violation.
    assert "pickup" in coll.rental_violation(sat, sat + timedelta(days=3)).lower()


def test_rental_violation_rejects_disallowed_return_weekday(rental_setup):
    coll = rental_setup["collection"]
    thu = _next_weekday(3)  # Thursday
    # 3-day rental Thu → return lands on Sunday (6), not allowed.
    assert "return" in coll.rental_violation(thu, thu + timedelta(days=3)).lower()


def test_rental_violation_accepts_valid(rental_setup):
    coll = rental_setup["collection"]
    mon = _next_weekday(0)
    # 3-day rental Mon → Thu return: valid length, both ends Mon–Fri.
    assert coll.rental_violation(mon, mon + timedelta(days=3)) is None


def test_week_rental_single_weekday_is_satisfiable(rental_setup):
    # Regression (#7 off-by-one): durations [7] + Wednesday-only must be bookable —
    # a one-week rental picked up on a Wednesday returns the NEXT Wednesday. With
    # the old inclusive span the return fell on Tuesday, so NO date ever passed.
    coll = rental_setup["collection"]
    coll.rental_durations = [7]
    coll.rental_weekdays = [2]  # Wednesday only
    coll.save(update_fields=["rental_durations", "rental_weekdays"])
    wed = _next_weekday(2)
    assert coll.rental_violation(wed, wed + timedelta(days=7)) is None
    # The old derivation (end = start + 6, a Tuesday return) must now be rejected
    # (as a 6-day span here; with free durations it would fail the return weekday).
    assert coll.rental_violation(wed, wed + timedelta(days=6)) is not None


def test_no_rules_never_violates(db):
    owner = User.objects.create(code="NRUL01", email="lili@your-domain.test", name="O")
    coll = Collection.objects.create(code="NRUL02", owner=owner, headline="Free")
    assert not coll.has_rental_rules()
    today = date.today()
    assert coll.rental_violation(today, today + timedelta(days=99)) is None


# --- closure days (festivos) --------------------------------------------------


def _future(base_weekday, weeks_ahead=1):
    d = date.today() + timedelta(days=7 * weeks_ahead)
    while d.weekday() != base_weekday:
        d += timedelta(days=1)
    return d


def test_closure_day_blocks_pickup_and_return_only(db):
    """Only the handoff days matter for a loan — an interior closure stops nothing."""
    owner = User.objects.create(code="CLOS01", email="lolo@your-domain.test", name="O")
    mon = _future(0)
    coll = Collection.objects.create(
        code="CLOS02",
        owner=owner,
        headline="Tool library",
        closed_dates=[(mon + timedelta(days=1)).isoformat()],  # the Tuesday
    )
    assert coll.has_rental_rules()  # closed_dates alone counts
    # 3-day loan Mon→Thu: Tuesday is interior, so it's fine
    assert coll.rental_violation(mon, mon + timedelta(days=3)) is None
    # pickup ON the closed Tuesday
    assert (
        "pickup" in coll.rental_violation(mon + timedelta(days=1), mon + timedelta(days=3)).lower()
    )
    # return ON the closed Tuesday
    assert (
        "return" in coll.rental_violation(mon - timedelta(days=1), mon + timedelta(days=1)).lower()
    )


def test_a_reservation_cannot_span_a_closure_day(db):
    owner = User.objects.create(code="CLOS03", email="lulu@your-domain.test", name="O")
    wed = _future(2)
    coll = Collection.objects.create(
        code="CLOS04",
        owner=owner,
        headline="Ateneu",
        allowed_thing_types=["RESERVE_THING"],
        reservation_max_days=3,
        closed_dates=[(wed + timedelta(days=1)).isoformat()],  # Thursday closed
    )
    assert coll.reservation_violation(wed, 1) is None  # just Wednesday
    assert coll.reservation_violation(wed, 2) is not None  # Wed + Thu → spans the closure


def test_parse_closed_dates_normalises_the_owners_line(db):
    from rest_framework import serializers

    from core.serializers.collection import _parse_closed_dates

    next_year = date.today().year + 1
    out = _parse_closed_dates(f" 26/12/{next_year} ,25/12/{next_year}, 25/12/{next_year} ")
    assert out == [f"{next_year}-12-25", f"{next_year}-12-26"]  # sorted, deduped
    # a garbage token is a 400 with a message naming the offending token
    with pytest.raises(serializers.ValidationError) as exc:
        _parse_closed_dates("not a date")
    assert "not a date" in str(exc.value)
    # a past date is silently dropped — a stale holiday is just noise
    assert _parse_closed_dates("01/01/2020") == []
    # ISO is accepted too (a round-tripped value from the read serializer)
    assert _parse_closed_dates(f"{next_year}-07-04") == [f"{next_year}-07-04"]
    # but a date >2 years out is a typo, not something to swallow silently
    far = date.today().year + 5
    with pytest.raises(serializers.ValidationError) as exc:
        _parse_closed_dates(f"25/12/{far}")
    assert f"25/12/{far}" in str(exc.value)


def test_parse_closed_dates_caps_the_list(db):
    """More than 60 closure days is almost certainly a paste error, not a
    calendar — the owner re-enters this year's."""
    from rest_framework import serializers

    from core.serializers.collection import _parse_closed_dates

    next_year = date.today().year + 1
    sixty_one = ", ".join(
        (date(next_year, 1, 1) + timedelta(days=n)).strftime("%d/%m/%Y") for n in range(61)
    )
    with pytest.raises(serializers.ValidationError):
        _parse_closed_dates(sixty_one)


def test_validate_opening_hours_sorts_and_normalises_blocks(db):
    from core.validators import validate_opening_hours

    out = validate_opening_hours({"0": [["16:00", "20:00"], ["10:00", "14:00"]]})
    assert out == {"0": [["10:00", "14:00"], ["16:00", "20:00"]]}


def test_validate_opening_hours_rejects_an_unknown_day_key(db):
    from rest_framework import serializers

    from core.validators import validate_opening_hours

    with pytest.raises(serializers.ValidationError):
        validate_opening_hours({"7": [["10:00", "14:00"]]})
    with pytest.raises(serializers.ValidationError):
        validate_opening_hours({"monday": [["10:00", "14:00"]]})


def test_validate_opening_hours_rejects_a_block_where_start_is_not_before_end(db):
    from rest_framework import serializers

    from core.validators import validate_opening_hours

    with pytest.raises(serializers.ValidationError):
        validate_opening_hours({"0": [["14:00", "10:00"]]})
    with pytest.raises(serializers.ValidationError):
        validate_opening_hours({"0": [["10:00", "10:00"]]})


def test_validate_opening_hours_rejects_overlapping_blocks(db):
    from rest_framework import serializers

    from core.validators import validate_opening_hours

    with pytest.raises(serializers.ValidationError):
        validate_opening_hours({"0": [["10:00", "15:00"], ["14:00", "20:00"]]})


def test_validate_opening_hours_rejects_a_malformed_time(db):
    from rest_framework import serializers

    from core.validators import validate_opening_hours

    with pytest.raises(serializers.ValidationError):
        validate_opening_hours({"0": [["10h00", "14:00"]]})


def test_validate_opening_hours_accepts_empty_and_closed_days(db):
    from core.validators import validate_opening_hours

    assert validate_opening_hours({}) == {}
    assert validate_opening_hours({"5": [], "6": []}) == {"5": [], "6": []}


# The rejections below each name the rule that fired (`match=`), not just "a
# ValidationError happened": the validator raises the same exception type for
# every shape problem, so a bare `pytest.raises` would stay green if one rule
# silently stopped firing and a different one caught the input by accident.


def test_validate_opening_hours_caps_each_day_at_four_blocks(db):
    """The only bound on how much JSON an owner can store per day. Four is
    allowed; the fifth is refused by the cap itself, not by some other rule."""
    from rest_framework import serializers

    from core.validators import validate_opening_hours

    four = [["08:00", "09:00"], ["10:00", "11:00"], ["12:00", "13:00"], ["14:00", "15:00"]]
    assert validate_opening_hours({"0": four}) == {"0": four}

    with pytest.raises(serializers.ValidationError, match="at most 4 opening blocks"):
        validate_opening_hours({"0": [*four, ["16:00", "17:00"]]})


@pytest.mark.parametrize("value", [[["10:00", "14:00"]], "10:00-14:00", None, 7])
def test_validate_opening_hours_rejects_a_body_that_is_not_a_day_keyed_object(db, value):
    from rest_framework import serializers

    from core.validators import validate_opening_hours

    with pytest.raises(serializers.ValidationError, match="day-keyed object"):
        validate_opening_hours(value)


def test_validate_opening_hours_rejects_a_day_that_is_not_a_list(db):
    from rest_framework import serializers

    from core.validators import validate_opening_hours

    with pytest.raises(serializers.ValidationError, match="Day 0: expected a list"):
        validate_opening_hours({"0": "10:00-14:00"})


@pytest.mark.parametrize(
    "block",
    [["10:00"], ["10:00", "12:00", "14:00"], "10:00", {"start": "10:00", "end": "14:00"}],
)
def test_validate_opening_hours_rejects_a_block_that_is_not_a_start_end_pair(db, block):
    from rest_framework import serializers

    from core.validators import validate_opening_hours

    with pytest.raises(serializers.ValidationError, match=r"each block is \[start, end\]"):
        validate_opening_hours({"0": [block]})


@pytest.mark.parametrize(
    "block", [[10, 14], ["25:00", "26:00"], ["10:60", "11:00"], [None, "14:00"]]
)
def test_validate_opening_hours_rejects_a_time_that_is_not_a_real_hh_mm(db, block):
    """Non-strings and out-of-range clock values fail the same HH:MM rule —
    `_parse_hhmm` refuses a non-string outright, and `time()` refuses 25:00."""
    from rest_framework import serializers

    from core.validators import validate_opening_hours

    with pytest.raises(serializers.ValidationError, match="times must be HH:MM"):
        validate_opening_hours({"0": [block]})


# --- booking enforcement (API) --------------------------------------------


def _book(setup, start, end):
    return setup["client"].post(
        REQUEST_URL.format(setup["thing"].code),
        {
            "start_date": str(start),
            "end_date": str(end),
            "collection_code": setup["collection"].code,
        },
        format="json",
    )


def test_request_accepts_valid_rental(rental_setup):
    mon = _next_weekday(0)
    res = _book(rental_setup, mon, mon + timedelta(days=3))  # 3 days, Mon → Thu return
    assert res.status_code == 201
    assert BookingPeriod.objects.filter(thing_code=rental_setup["thing"]).count() == 1


def test_request_rejects_wrong_duration(rental_setup):
    mon = _next_weekday(0)
    res = _book(rental_setup, mon, mon + timedelta(days=4))  # 4 days
    assert res.status_code == 400
    # Coded, with the lengths on offer, for the request page to say in the
    # member's language.
    assert res.data["code"] == "rental_length_not_allowed"
    assert res.data["params"] == {"allowed": "3, 7"}
    assert not BookingPeriod.objects.filter(thing_code=rental_setup["thing"]).exists()


def test_request_rejects_disallowed_weekday(rental_setup):
    sat = _next_weekday(5)
    res = _book(rental_setup, sat, sat + timedelta(days=3))  # 3 days but pickup Sat
    assert res.status_code == 400
    assert res.data["code"] == "rental_pickup_weekday"
    assert not BookingPeriod.objects.filter(thing_code=rental_setup["thing"]).exists()


def test_request_without_rules_allows_any_dates(rental_setup):
    # Drop the rules → any valid future range books fine.
    coll = rental_setup["collection"]
    coll.rental_durations = []
    coll.rental_weekdays = []
    coll.save(update_fields=["rental_durations", "rental_weekdays"])
    sat = _next_weekday(5)
    res = _book(rental_setup, sat, sat + timedelta(days=10))
    assert res.status_code == 201


# --- serializer -----------------------------------------------------------


def test_thing_serializer_exposes_rules(rental_setup):
    res = rental_setup["client"].get(f"/api/v1/things/{rental_setup['thing'].code}/")
    assert res.status_code == 200
    assert res.json()["rental_durations"] == [3, 7]
    assert res.json()["rental_weekdays"] == [0, 1, 2, 3, 4]


def test_collection_update_normalizes_rental(rental_setup):
    owner_client = APIClient()
    owner_client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(rental_setup['owner']).access_token}"
    )
    res = owner_client.patch(
        f"/api/v1/collections/{rental_setup['collection'].code}/",
        {"rental_durations": [7, 3, 3], "rental_weekdays": [4, 0, 0]},
        format="json",
    )
    assert res.status_code == 200
    rental_setup["collection"].refresh_from_db()
    assert rental_setup["collection"].rental_durations == [3, 7]
    assert rental_setup["collection"].rental_weekdays == [0, 4]
