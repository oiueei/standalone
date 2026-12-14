"""How the demo groups look: each its own palette and wave, fixed across re-seeds.

A demo is the first group many people open, and ten groups in the same colours read as one.
The palettes are fixed rather than drawn at random: a random one would change on every
re-seed, and what changes on every re-seed cannot be checked.
"""

import pytest
from django.core.management import call_command
from rest_framework.test import APIClient

from core.management.commands.seed_data import common
from core.models import Collection, SwapRequest, Theeeme

# The twelve palettes a curator chooses from (migration 0036, recoloured in 0185).
PALETTES = {
    "BUU331",
    "3NNG31",
    "H00774",
    "K3SS44",
    "K0P4R1",
    "KU11T4",
    "M377RO",
    "S0M0UU",
    "SP4740",
    "SU0M3N",
    "V44K0N",
    "5BC8W6",
}


class TestEveryDemoGroupHasItsOwnLook:
    def test_no_palette_repeats_between_demo_groups(self):
        palettes = [c["theeeme_id"] for c in common.COLLECTIONS]
        assert len(palettes) == len(set(palettes)), palettes

    def test_every_palette_is_one_a_curator_could_pick(self):
        assert {c["theeeme_id"] for c in common.COLLECTIONS} <= PALETTES

    def test_no_two_neighbouring_groups_share_a_wave(self):
        waves = [c["koro"] for c in common.COLLECTIONS]
        for before, after in zip(waves, waves[1:], strict=False):
            assert before != after, waves


@pytest.mark.django_db
def test_the_seeded_groups_keep_their_palette_when_seeded_again():
    expected = {c["code"]: (c["theeeme_id"], c["koro"]) for c in common.COLLECTIONS}
    assert Theeeme.objects.filter(code__in=PALETTES).count() == len(PALETTES)

    call_command("seed_demo", lang="es", verbosity=0)
    Collection.objects.filter(code__in=expected).update(theeeme_id="BUU331", koro="basic")
    call_command("seed_demo", lang="es", verbosity=0)

    seeded = {
        code: (theeeme, koro)
        for code, theeeme, koro in Collection.objects.filter(code__in=expected).values_list(
            "code", "theeeme_id", "koro"
        )
    }
    assert seeded == expected


# Every demo group: a visitor can look at all of them without an account.
DEMOS = {
    *("La1aC1", "l0l0C1", "l1l1C1", "1u1uC1", "L3L3C1"),
    *("1u1uRe", "N3t0C1", "La1aOb", "l0l0Po", "l1l1Sw"),
}


@pytest.mark.django_db
class TestTheDemosAVisitorCanSee:
    def test_every_demo_can_be_seen_without_an_account(self):
        call_command("seed_demo", lang="es", verbosity=0)
        demos = Collection.objects.filter(is_onboarding=True)

        assert {c.code for c in demos if c.can_view(None)} == DEMOS

    def test_none_counts_as_listed_even_if_its_team_turns_listing_on(self):
        call_command("seed_demo", lang="es", verbosity=0)
        demos = Collection.objects.filter(code__in=DEMOS)
        assert demos.count() == len(DEMOS)
        assert not demos.filter(search_listed=True).exists()

        demos.update(search_listed=True)

        assert not [c.code for c in demos.all() if c.is_search_listed()]
        assert not demos.filter(Collection.search_listed_filter()).exists()


@pytest.mark.django_db
class TestAVisitorInThePoolAndTheSwap:
    """What someone with no account gets from the two groups whose members see the most."""

    @pytest.fixture(autouse=True)
    def seeded(self):
        call_command("seed_demo", lang="es", verbosity=0)

    @pytest.mark.parametrize(("group", "thing"), [("l0l0Po", "l0l0A1"), ("l1l1Sw", "1u1uS1")])
    def test_reads_the_group_and_a_thing_and_can_do_nothing_with_them(self, group, thing):
        visitor = APIClient()

        assert visitor.get(f"/api/v1/collections/{group}/").status_code == 200
        assert visitor.get(f"/api/v1/things/{thing}/?collection={group}").status_code == 200
        for action in ("request", "swap"):
            response = visitor.post(f"/api/v1/things/{thing}/{action}/", {}, format="json")
            assert response.status_code == 401, action

    def test_sees_when_the_van_is_taken_and_never_by_whom(self):
        taken = APIClient().get("/api/v1/things/l0l0A1/calendar/").json()

        assert taken
        assert {key for stretch in taken for key in stretch} == {
            "start_date",
            "end_date",
            "start_time",
            "end_time",
            "status",
        }

    def test_sees_no_negotiation_of_the_swap(self):
        visitor = APIClient()
        negotiations = list(SwapRequest.objects.values_list("code", flat=True))
        assert negotiations

        assert visitor.get("/api/v1/swaps/").status_code == 401
        page = visitor.get("/api/v1/collections/l1l1Sw/").content.decode()
        assert not [code for code in negotiations if code in page]
