"""How the demo groups look: each its own palette and wave, fixed across re-seeds.

A demo is the first group many people open, and ten groups in the same colours read as one.
The palettes are fixed rather than drawn at random: a random one would change on every
re-seed, and what changes on every re-seed cannot be checked.
"""

import pytest
from django.core.management import call_command

from core.management.commands.seed_data import common
from core.models import Collection, Theeeme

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


# The demo groups a visitor can look at without an account; the co-op's pool and the swap
# stay among their members.
PUBLIC_DEMOS = {"La1aC1", "l0l0C1", "l1l1C1", "1u1uC1", "L3L3C1", "1u1uRe", "N3t0C1", "La1aOb"}
PRIVATE_DEMOS = {"l0l0Po", "l1l1Sw"}


@pytest.mark.django_db
class TestTheDemosAVisitorCanSee:
    def test_every_demo_but_the_pool_and_the_swap_can_be_seen_without_an_account(self):
        call_command("seed_demo", lang="es", verbosity=0)
        demos = Collection.objects.filter(is_onboarding=True)

        assert {c.code for c in demos if c.can_view(None)} == PUBLIC_DEMOS
        assert {c.code for c in demos if not c.can_view(None)} == PRIVATE_DEMOS

    def test_none_counts_as_listed_even_if_its_team_turns_listing_on(self):
        call_command("seed_demo", lang="es", verbosity=0)
        demos = Collection.objects.filter(code__in=PUBLIC_DEMOS | PRIVATE_DEMOS)
        assert demos.count() == len(PUBLIC_DEMOS | PRIVATE_DEMOS)
        assert not demos.filter(search_listed=True).exists()

        demos.update(search_listed=True)

        assert not [c.code for c in demos.all() if c.is_search_listed()]
        assert not demos.filter(Collection.search_listed_filter()).exists()
