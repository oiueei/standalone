"""The demo's swap: a community whose negotiations obey the swap's own rules.

What is on the table is always the asker's own things in that swap, the open
negotiation is a real one (two rounds, the owner's turn, inside its week), and the done
one left its things with their new owners, hidden, with a transfer each for good.
"""

from datetime import timedelta

import pytest
from django.core.management import call_command
from django.utils import timezone

from core.models import Collection, SwapRequest, Thing, ThingTransfer
from core.services.swap_service import SWAP_EXPIRY_DAYS

pytestmark = pytest.mark.django_db


def _seeded(lang="en"):
    call_command("seed_demo", lang=lang, verbosity=0)


def test_it_is_a_community_swap_with_the_things_of_four_characters():
    _seeded()

    swap = Collection.objects.get(code="l1l1Sw")
    assert (swap.kind, swap.mode) == ("SWAP", "COMMUNITY")
    things = swap.things.all()
    assert set(things.values_list("type", flat=True)) == {"SWAP_THING"}
    assert len(set(things.values_list("owner_id", flat=True))) >= 4


def test_whatever_is_on_the_table_is_the_askers_own_and_the_asked_one_the_owners():
    _seeded()

    for swap in SwapRequest.objects.filter(collection="l1l1Sw"):
        offered = list(swap.offered.all())
        assert 1 <= len(offered) <= SwapRequest.MAX_OFFERED
        if swap.status == "OPEN":
            assert swap.thing.owner_id == swap.owner_id
            assert {t.owner_id for t in offered} == {swap.requester_id}
            assert all(t.status == "ACTIVE" for t in [swap.thing, *offered])


def test_the_open_one_has_two_rounds_is_the_owners_turn_and_has_not_lapsed():
    _seeded("es")

    swap = SwapRequest.objects.get(code="SWP001")
    moves = [entry["move"] for entry in swap.history]
    assert (swap.status, swap.turn, moves) == ("OPEN", "OWNER", ["ask", "offer", "offer"])
    assert swap.moved_at > timezone.now() - timedelta(days=SWAP_EXPIRY_DAYS - 1)
    assert "trabajo" in swap.note


def test_the_done_one_left_its_things_with_their_new_owners_hidden_for_good():
    _seeded()

    done = SwapRequest.objects.get(code="SWP002")
    assert done.status == "AGREED"
    jacket = Thing.objects.get(code="La1aS1")
    records = Thing.objects.get(code="l0l0S2")
    assert (jacket.owner_id, jacket.status) == (done.requester_id, "INACTIVE")
    assert (records.owner_id, records.status) == (done.owner_id, "INACTIVE")
    moved = set(
        ThingTransfer.objects.filter(thing__in=[jacket, records]).values_list(
            "thing_id", "from_user_id", "to_user_id", "returned_date"
        )
    )
    assert moved == {
        ("La1aS1", done.owner_id, done.requester_id, None),
        ("l0l0S2", done.requester_id, done.owner_id, None),
    }


def test_reseeding_gives_the_same_negotiations_and_no_more_transfers():
    _seeded()
    before = ThingTransfer.objects.count()

    _seeded()

    assert ThingTransfer.objects.count() == before
    assert SwapRequest.objects.filter(collection="l1l1Sw").count() == 2
