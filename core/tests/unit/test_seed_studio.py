"""The demo's studio: a group whose things are made to order, and the orders placed with it.

A demo whose data breaks its own rules teaches them wrong: every order has to be one the
request endpoint would have taken (inside the thing's notice, within its most per order),
and re-seeding has to keep them ahead, since a pending order lapses once its day is over.
"""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.core.management import call_command
from django.utils import timezone

from core.models import BookingPeriod, Collection, Thing
from core.services.booking_service import ORDER_HORIZON_DAYS

pytestmark = pytest.mark.django_db

STUDIO = "La1aOb"


def test_it_is_a_studio_lala_runs_with_things_made_to_order():
    call_command("seed_demo", lang="en", verbosity=0)

    studio = Collection.objects.get(code=STUDIO)
    assert studio.kind == Collection.Kind.STUDIO
    assert studio.mode == Collection.Mode.PROPRIETARY
    assert studio.owner_id == "La1aN1"
    types = set(studio.things.values_list("type", flat=True))
    assert types == {Thing.Type.ORDER_THING}
    rules = {
        t.code: (t.fee, t.order_notice_days, t.order_max_quantity) for t in studio.things.all()
    }
    # Four bakes, from the day before to three days ahead, from one per order to four.
    assert rules == {
        "La1aO1": (Decimal("12.00"), 1, 4),
        "La1aO2": (Decimal("10.00"), 1, 3),
        "La1aO3": (Decimal("18.00"), 2, 2),
        "La1aO4": (Decimal("22.00"), 3, 1),
    }


def test_it_can_be_looked_at_without_an_account_and_is_still_never_listed():
    call_command("seed_demo", lang="en", verbosity=0)
    studio = Collection.objects.get(code=STUDIO)

    assert studio.visibility == Collection.Visibility.PUBLIC
    assert studio.can_view(None)
    assert studio.is_onboarding and not studio.is_search_listed()


def test_its_title_is_the_bakery_s_in_every_language():
    from core.utils import resolve_localized

    call_command("seed_demo", lang="en", verbosity=0)
    headline = Collection.objects.get(code=STUDIO).headline

    assert resolve_localized(headline, "es") == "DEMO · Lala hornea. Tú disfrutas."
    assert resolve_localized(headline, "ca") == "DEMO · La Lala forneja. Tu gaudeixes."
    assert resolve_localized(headline, "en") == "DEMO · Lala bakes. You enjoy."


def test_reseeding_takes_out_the_fifth_thing_it_used_to_have():
    call_command("seed_demo", lang="en", verbosity=0)
    Thing.objects.create(code="La1aO5", owner_id="La1aN1", headline="Sourdough", type="ORDER_THING")

    call_command("seed_demo", lang="en", verbosity=0)

    assert not Thing.objects.filter(code="La1aO5").exists()


def test_its_rules_are_ones_the_form_would_accept():
    call_command("seed_demo", lang="en", verbosity=0)

    for thing in Thing.objects.filter(collections__code=STUDIO):
        assert 0 <= thing.order_notice_days <= 365, thing.code
        assert 1 <= thing.order_max_quantity <= 99, thing.code


def test_one_order_waits_and_one_was_accepted_each_by_a_member_within_the_rules():
    call_command("seed_demo", lang="en", verbosity=0)
    today = timezone.localdate()

    orders = BookingPeriod.objects.filter(thing_code__collections__code=STUDIO)
    assert sorted(orders.values_list("status", flat=True)) == ["ACCEPTED", "PENDING"]
    studio = Collection.objects.get(code=STUDIO)
    for order in orders.select_related("thing_code"):
        thing = order.thing_code
        assert order.thing_type == Thing.Type.ORDER_THING
        assert studio.invites.filter(code=order.requester_code_id).exists()
        assert 1 <= order.quantity <= thing.order_max_quantity
        assert today + timedelta(days=thing.order_notice_days) <= order.start_date
        assert order.start_date <= today + timedelta(days=ORDER_HORIZON_DAYS)
        assert order.end_date == order.start_date + timedelta(days=1)
        assert order.project_note
        assert order.is_valid() or order.status == BookingPeriod.Status.ACCEPTED


def test_the_note_follows_the_language_asked_for():
    call_command("seed_demo", lang="es", verbosity=0)

    assert "abuela" in BookingPeriod.objects.get(code="ORD001").project_note


def test_reseeding_keeps_the_orders_ahead_and_does_not_double_them():
    call_command("seed_demo", lang="en", verbosity=0)
    BookingPeriod.objects.filter(code="ORD002").update(
        start_date=timezone.localdate() - timedelta(days=30)
    )

    call_command("seed_demo", lang="en", verbosity=0)

    assert BookingPeriod.objects.filter(code__in=["ORD001", "ORD002"]).count() == 2
    assert BookingPeriod.objects.get(code="ORD002").start_date > timezone.localdate()
